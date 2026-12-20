"""Local voice worker for NeURA. Model files are loaded only during /voice."""
import ctypes as ct
import json
import os
import pathlib
import re
import sys
import time
from itertools import count
import threading
from concurrent.futures import ThreadPoolExecutor
import uuid
from collections import deque
from queue import Queue, Full

import numpy as np
import onnxruntime as ort
import sounddevice as sd

ROOT = pathlib.Path(os.environ["LOCALAPPDATA"]) / "NeURA/speech/models"
RATE = 16000
ort.set_default_logger_severity(4)
sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")


def adapter():
    """Match DirectML's DXGI adapter index, including on hybrid laptops."""
    ptr = ct.c_void_p
    def method(obj, slot, *args):
        table = ct.cast(obj, ct.POINTER(ct.POINTER(ptr))).contents
        return ct.WINFUNCTYPE(ct.c_long, ptr, *args)(table[slot])

    factory = ptr()
    iid = uuid.UUID("7b7166ec-21c7-44ae-b21a-c9ae321ae369").bytes_le
    if ct.windll.dxgi.CreateDXGIFactory(iid, ct.byref(factory)):
        raise RuntimeError("DXGI adapter enumeration failed")
    try:
        for i in range(16):
            obj = ptr()
            if method(factory, 7, ct.c_uint, ptr)(factory, i, ct.byref(obj)):
                break
            buf = ct.create_unicode_buffer(256)
            try:
                if not method(obj, 8, ptr)(obj, buf) and "NVIDIA" in buf.value:
                    return i, buf.value
            finally:
                method(obj, 2)(obj)
    finally:
        method(factory, 2)(factory)
    raise RuntimeError("No NVIDIA adapter found for DirectML")


def graph(file, device=None):
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    engines = ["CPUExecutionProvider"]
    if device is not None:
        opts.enable_mem_pattern = False
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        opts.add_free_dimension_override_by_name("batch_size", 1)
        engines.insert(0, ("DmlExecutionProvider", {"device_id": device}))
    session = ort.InferenceSession(str(file), opts, providers=engines)
    if device is not None and "DmlExecutionProvider" not in session.get_providers():
        raise RuntimeError("DirectML not available")
    return session


def mel_filters():
    # Slaney mel scale, 128 bins for Whisper v3.
    top = 15 + np.log(8) * 27 / np.log(6.4)
    mel = np.linspace(0, top, 130)
    hz = np.where(mel < 15, mel * 200 / 3, 1000 * np.exp((mel - 15) * np.log(6.4) / 27))
    ramp = hz[:, None] - np.arange(201)[None, :] * 40
    widths = np.diff(hz)[:, None]
    triangles = np.minimum(-ramp[:-2] / widths[:-1], ramp[2:] / widths[1:])
    return (np.maximum(triangles, 0) * (2 / (hz[2:] - hz[:-2]))[:, None]).astype("f")


def features(samples):
    padded = np.zeros(30 * RATE, dtype="f")
    padded[:len(samples)] = samples
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(padded, 200, mode="reflect"), 400)[::160][:-1]
    spectrum = np.abs(np.fft.rfft(frames * np.hanning(401)[:-1].astype("f"))) ** 2
    log = np.log10(np.maximum(1e-10, mel_filters() @ spectrum.T))
    return ((np.maximum(log, log.max() - 8) + 4) / 4).astype("f")[None]


def token_bytes():
    data = json.loads((ROOT / "whisper/tokenizer.json").read_text("utf8"))
    kept = [*range(33,127), *range(161,173), *range(174,256)]
    mapping = {chr(i):i for i in kept}
    mapping.update({chr(256+n):i for n,i in enumerate(i for i in range(256) if i not in kept)})
    return {i: bytes(mapping[c] for c in s) for s,i in data["model"]["vocab"].items() if i < 50257}


class Whisper:
    def __init__(self):
        device, self.name = adapter()
        path = ROOT / "whisper"
        self.config = json.loads((path/"generation_config.json").read_text("utf8"))
        self.tokens = token_bytes()
        self.encoder = graph(path/"encoder_model_fp16.onnx",device)
        self.decoder = graph(path/"decoder_model_fp16.onnx",device)

    def decode(self, samples):
        hidden = self.encoder.run(None, {"input_features":features(samples)})[0]
        def logits(ids):
            return self.decoder.run(["logits"],{"input_ids":np.array([ids],np.int64),"encoder_hidden_states":hidden})[0][0,-1]
        first = logits([50258]).astype(np.float32)
        # Whisper's no-speech token immediately precedes no-timestamps.
        no_speech = self.config["no_timestamps_token_id"] - 1
        weights = np.exp(first - first.max())
        if weights[no_speech] / weights.sum() > 0.60:
            return "", "en"
        lang, code = max(((k,self.config["lang_to_id"][k]) for k in ("<|en|>","<|ko|>")),key=lambda t:first[t[1]])
        ids = [50258,code,50360,50364]
        for n in range(min(224, int(len(samples)/RATE*10)+16)):
            scores = logits(ids)
            scores[self.config.get("suppress_tokens",[])]=-np.inf
            scores[50258:]=-np.inf
            if not n: scores[[220,50257]]=-np.inf
            token = int(scores.argmax())
            if token==50257: break
            ids.append(token)
            if len(ids)>=16 and ids[-4:]==ids[-8:-4]==ids[-12:-8]: break
        return b"".join(self.tokens[t] for t in ids[4:]).decode("utf8","replace").strip(),lang[2:-2]


ROBOTS = {r["id"]: r for r in json.loads(
    pathlib.Path(__file__).with_name("robot-voices.json").read_text("utf8"))}


def robot_effect(wave, rate, preset, cue=False):
    # Resample for pitch, then apply amplitude modulation and one short echo.
    speed = 2 ** (preset["semitones"] / 12)
    samples = np.interp(np.arange(0, len(wave), speed), np.arange(len(wave)), wave)
    phase = np.arange(len(samples)) * (2 * np.pi / rate)
    samples *= 1 + preset["depth"] * (np.cos(phase * preset["modHz"]) - 1)
    if preset["id"] == "R8":
        samples = np.round(samples * 128) / 128
    delay = round(rate * preset["delayMs"] / 1000)
    samples /= 1 + preset["echo"]
    result = np.pad(samples, (0, delay))
    result[delay:] += samples * preset["echo"]
    if cue:
        t = np.arange(round(rate * .065)) / rate
        notes = [.12 * np.hanning(len(t)) * np.sin(2 * np.pi * hz * t)
                 for hz in preset["notes"]]
        result = np.concatenate([*notes, np.zeros_like(t), result])
    return np.clip(result, -1, 1).astype("f")


class Speaker:
    def __init__(self, voice):
        from supertonic import TTS
        self.engine = TTS(model_dir=ROOT/"tts",auto_download=False,intra_op_num_threads=4)
        self.set_style(voice)

    def set_style(self, voice):
        preset = ROBOTS.get(voice)
        base = preset["base"] if preset else voice
        if not re.fullmatch("[FM][1-5]", base):
            raise ValueError("Unknown voice")
        self.style = self.engine.get_voice_style(base)
        self.preset = preset
        self.cue = bool(preset)

    def render(self, text, language):
        from supertonic.config import SUPPORTED_LANGUAGES
        lang = language if language in SUPPORTED_LANGUAGES else "en"
        wave, _ = self.engine.synthesize(text,self.style,lang=lang,total_steps=6,speed=1.04)
        data = wave.flatten()
        if self.preset and data.size:
            data = robot_effect(data, self.engine.sample_rate, self.preset, self.cue)
            self.cue = False
        return data, self.engine.sample_rate


class PlaybackReference:
    """Compare microphone frames with recent output, allowing for device latency."""
    def __init__(self):
        self.lock = threading.Lock()
        self.frames = deque(maxlen=32)
        self.last_write = -1.0
        self.written = 0
        self.path = None

    def push(self, data, rate):
        # Output is queued in 20 ms chunks. Keep a bounded history for room echo.
        samples = np.interp(np.arange(0, len(data), rate/RATE),
                            np.arange(len(data)), data).astype("f")
        with self.lock:
            now = time.monotonic()
            if now - self.last_write > .65:
                self.frames.clear()
                self.path = None
            self.frames.append(samples)
            self.written += len(samples)
            self.last_write = now

    def filter(self, block):
        with self.lock:
            if not self.frames or time.monotonic() - self.last_write > .65:
                return block
            frames = tuple(self.frames)
            written = self.written
        n = len(block)
        ref = np.concatenate(frames)
        # Track the absolute playback sample across microphone blocks, even
        # as the output history rolls over in differently sized chunks.
        origin = written - len(ref)
        previous = self.path
        self.path = None
        if previous is not None:
            offset, delays, gains = previous
            indices = offset - origin + delays
            if indices.min() >= 0 and indices.max() + n <= len(ref):
                predicted = np.stack([ref[i:i+n] for i in indices], axis=1) @ gains
                residual = block - predicted
                # During a pause in playback the other talker can dominate.
                # Keep the time alignment if subtraction adds negligible energy.
                if residual @ residual <= 1.02 * (block @ block):
                    self.path = (offset + n, delays, gains)
                    return residual
        power = float(block @ block)
        if len(ref) < n or power < 1e-10:
            return block

        # Normalized cross correlation finds the speaker-to-mic delay without
        # assuming the input and output devices share a clock or buffer size.
        sums = np.concatenate(([0.], np.cumsum(ref * ref, dtype=np.float64)))
        energy = sums[n:] - sums[:-n]
        dots = np.correlate(ref, block, mode="valid")
        similarity = np.abs(dots) / np.sqrt(power * np.maximum(energy, 1e-10))
        best = int(np.argmax(similarity))
        score = similarity[best]
        if score < .36:
            return block
        # A strong echo can hide a quieter talker. Fit a short direct path
        # and sparse reflections, keeping speech unrelated to our output.
        lo, hi = max(1, best - RATE//40), min(len(energy)-1, best + 33)
        if lo >= hi:
            return block - float(dots[best] / energy[best]) * ref[best:best+n]
        taps = []
        residual = block
        peak = best
        for _ in range(5):
            # Adjacent samples model the loudspeaker's frequency response.
            taps.extend(i for i in range(max(0, peak-1), min(len(energy), peak+2)) if i not in taps)
            basis = np.stack([ref[i:i+n] for i in taps], axis=1)
            weights = np.linalg.lstsq(basis, block, rcond=.01)[0]
            residual = block - basis @ weights
            remaining = float(residual @ residual)
            if remaining < power * .0001:
                self.path = (origin + best + n, np.array(taps) - best, weights)
            if remaining < power * .001:
                return residual
            corr = np.correlate(ref[lo:hi+n-1], residual, mode="valid")
            match = np.abs(corr) / np.sqrt(remaining * np.maximum(energy[lo:hi], 1e-10))
            peak = lo + int(np.argmax(match))
            if match[peak-lo] < .20 or peak in taps:
                break
        return residual


class Detector:
    def __init__(self):
        self.reference = PlaybackReference()
        self.vad = graph(ROOT/"vad/model.onnx")

    def detect(self, blocks, on_start=None, probe=None, guard_echo=False):
        # Silero at 16 kHz takes 512 new samples and 64 samples of context.
        state = np.zeros((2,1,128),np.float32)
        history = np.zeros(64,np.float32)
        lead = deque(maxlen=12)
        recorded = []
        voiced = quiet = 0
        energy = deque(maxlen=8)
        for block in blocks:
            if hasattr(self,"meter"): self.meter("mic",block)
            raw = block
            block = self.reference.filter(raw)
            # Room reflections can leave intelligible speech after subtraction.
            # Gate before Silero so its recurrent state cannot latch onto echo.
            if guard_echo:
                energy.append((float(raw @ raw), float(block @ block)))
            if guard_echo and self.reference.path is None:
                total = sum(pair[0] for pair in energy)
                remaining = sum(pair[1] for pair in energy)
                if remaining < .50 * total:
                    block = np.zeros_like(block)
            chunk = np.concatenate([history,block]).reshape(1,-1)
            probability,state = self.vad.run(None,{"input":chunk,"state":state,"sr":np.array(RATE,dtype=np.int64)})
            history = block[-64:]
            p = float(probability.flat[0])
            if not recorded:
                lead.append(block)
                voiced = voiced+1 if p>=0.55 else 0
                if voiced >= (5 if on_start else 3):
                    recorded.extend(lead)
                    if on_start:
                        on_start()
                continue
            recorded.append(block)
            if p>=0.35:
                voiced+=1
                quiet=0
            else:
                quiet+=1
            # Probe short commands at the first pause, before the 800 ms endpoint.
            if probe and on_start and quiet == 5:
                probe(recorded, pause=True)
            elif probe and quiet < 6 and len(recorded) >= (15 if on_start else 20) and len(recorded) % 5 == 0:
                probe(recorded)
            if quiet>=25 or len(recorded)>=920:
                if voiced>=5: return np.concatenate(recorded)
                recorded.clear()
                lead.clear()
                voiced=quiet=0
        return None

    def listen(self, on_start=None, probe=None):
        with sd.InputStream(channels=1,dtype="float32",samplerate=RATE,blocksize=512) as stream:
            # Voice sessions end on explicit stop or worker shutdown.
            return self.detect((stream.read(512)[0][:,0].copy() for _ in count()), on_start, probe)


# Whisper spells the same spoken name differently across voices.
# Quiet speech over playback can lose the initial H. Require a leading
# vocative and a following command for this weaker transcription.
WAKE = re.compile(
    r"(?:\bhey[\s,!.?:-]+(?:echo|neura|nura|nora|noora|neural|new\s+ra)\b"
    r"|^\s*a\s+echo[,!:]\s*(?=\w))[\s,!.?:-]*", re.I)


class LiveTranscript:
    """One in-flight preview per recognizer. Skip stale snapshots if decoding is slow."""
    def __init__(self, recognizer, emit):
        self.recognizer = recognizer
        self.emit = emit
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.pending = None
        self.previous = ""

    def update(self, frames):
        if self.pending is None or self.pending.done():
            self.pending = self.pool.submit(self.preview, np.concatenate(frames))

    def preview(self, samples):
        text, _ = self.recognizer.decode(samples)
        if WAKE.match(text):
            text = WAKE.sub("", text, count=1)
        if text and text != self.previous:
            self.emit(event="partial", text=text)
            self.previous = text

    def finish(self):
        # DirectML sessions cannot run two decodes concurrently. Drain the
        # preview before the final pass, including on microphone failure.
        if self.pending is not None:
            self.pending.result()
            self.pending = None
        self.previous = ""


def watch_for_wake(detector, recognizer, watching, interrupt, live=None, natural=False, paused=None):
    # Snapshot the gate when audio arrives. A reply ending during decoding
    # must never turn an old microphone echo into a fresh user request.
    frames = Queue(maxsize=1024)
    def capture(data, count, timing, status):
        try:
            frames.put_nowait((data[:, 0].copy(), watching.is_set()))
        except Full:
            pass

    gated = True
    recent = deque(maxlen=5)
    confirmed = False

    def blocks():
        while True:
            active_block, active = frames.get(timeout=5)
            if paused is not None and paused.is_set():
                return
            recent.append(active)
            yield active_block

    def started():
        nonlocal gated
        gated = any(recent)

    def meaningful(text):
        words = re.findall(r"\w+", text.lower())
        # Short acknowledgements are common noise decodes. Only suppress during replies.
        if words in (["thank"], ["thank", "you"], ["thanks"]):
            return False
        return any(not re.fullmatch(r"h*m+|u+h+|u+m+", word) for word in words)

    def probe(recorded, pause=False):
        nonlocal confirmed
        if natural and gated and not confirmed:
            # Wait for words before cancelling. Keep preview and probe decodes serial.
            if watching.is_set() and (pause or len(recorded) == 15 or len(recorded) % 25 == 0):
                text, _ = recognizer.decode(np.concatenate(recorded))
                if meaningful(text) and watching.is_set():
                    confirmed = True
                    interrupt()
        elif not gated or confirmed:
            if live:
                live.update(recorded)
        elif watching.is_set() and (pause or len(recorded) % 25 == 0):
            text, _ = recognizer.decode(np.concatenate(recorded[-80:]))
            if WAKE.search(text):
                confirmed = True
                interrupt()

    with sd.InputStream(channels=1, dtype="float32", samplerate=RATE,
                        blocksize=512, callback=capture):
        stream = blocks()
        while True:
            try:
                audio = detector.detect(stream, started, probe, guard_echo=natural)
            finally:
                if live:
                    live.finish()
            if audio is None:
                return "stop voice", "en"
            text, lang = recognizer.decode(audio)
            if natural and gated:
                if not meaningful(text) and not confirmed:
                    continue
                if not confirmed and watching.is_set():
                    interrupt()
                gated = False
            match = WAKE.search(text) if gated else WAKE.match(text)
            if match:
                if gated and not confirmed and watching.is_set():
                    interrupt()
                return text[match.end():].strip(), lang
            if gated and confirmed:
                # A partial wake detection stopped playback. Never submit the
                # full unverified transcript if the final decode disagrees.
                return "", lang
            if not gated:
                return text, lang
            # Ignore speech without the wake phrase, including residual echo.


def self_test():
    recognizer = Whisper()
    detector = Detector()
    speaker = Speaker("F1")
    silence = np.zeros(512,dtype="f")
    assert detector.detect([silence]*100) is None
    for message in ["Hello, this is a test of offline speech recognition.", "Stop voice."]:
        wave,sr = speaker.render(message, "en")
        audio = np.interp(np.arange(0,len(wave),sr/RATE),np.arange(len(wave)),wave).astype("f")
        blocks = [audio[i:i+512] for i in range(0,len(audio)-511,512)]
        captured = detector.detect([silence]*15 + blocks + [silence]*32)
        assert captured is not None
        start=time.monotonic()
        text,lang = recognizer.decode(captured)
        print(recognizer.name, lang, text, round(time.monotonic()-start,2),flush=True)
        assert re.sub(r"\W","",message.lower()) == re.sub(r"\W","",text.lower())


def play_reply(speaker, text, language, cancelled, synth, reference=None, on_play=None, meter=None):
    lang = "ko" if language == "ko" else "en"
    # Keep output latency low and check cancellation even during long sentences.
    parts = [p for p in re.split(r"(?<=[.!?。！？؟])\s+|\n+", text) if p.strip()]
    future = None
    try:
        for i, part in enumerate(parts):
            if cancelled.is_set(): break
            if future is None:
                future = synth.submit(speaker.render, part, lang)
            while not future.done():
                if cancelled.wait(.02): return
            data, rate = future.result()
            future = None
            if cancelled.is_set(): break
            if i+1 < len(parts):
                future = synth.submit(speaker.render, parts[i+1], lang)
            block = rate // 50
            with sd.OutputStream(channels=1, samplerate=rate, dtype="float32", latency="low") as stream:
                for pos in range(0, len(data), block):
                    if cancelled.is_set():
                        stream.abort()
                        return
                    samples = np.ascontiguousarray(data[pos:pos+block], dtype="float32")
                    if reference is not None:
                        reference.push(samples, rate)
                    if on_play is not None:
                        on_play()
                        on_play = None
                    stream.write(samples)
                    if meter: meter("speaker",samples)
    finally:
        if future is not None:
            future.cancel()


# Short conversational phrases often have little context in the Argos training data.
COMMON_PHRASES = {
    "안녕하세요": "Hello.", "안녕": "Hi.", "네": "Yes.", "아니요": "No.",
    "감사합니다": "Thank you.", "고맙습니다": "Thank you.", "고마워요": "Thank you.",
    "고마워": "Thanks.", "정말 감사합니다": "Thank you very much.",
    "죄송합니다": "I'm sorry.", "미안해요": "I'm sorry.", "괜찮아요": "It's okay.",
    "사랑해요": "I love you.", "사랑해": "I love you.", "얼마예요": "How much is it?",
    "얼마에요": "How much is it?", "잘 지내세요?": "How are you?",
    "만나서 반갑습니다": "Nice to meet you.", "안녕히 계세요": "Goodbye.",
    "안녕히 가세요": "Goodbye.", "다시 말씀해 주세요": "Please say that again.",
}


class OfflineTranslation:
    def __init__(self):
        directory = ROOT.parent.parent / "translation"
        sys.path.insert(0, str(directory / "lib"))
        try:
            import ctranslate2
            import sentencepiece
        finally:
            sys.path.pop(0)
        self.models = {}
        for pair in ("en_ko", "ko_en"):
            folder = directory / pair
            tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(folder / "sentencepiece.model"))
            engine = ctranslate2.Translator(str(folder / "model"), device="cpu", compute_type="int8")
            self.models[pair[:2]] = tokenizer, engine

    def translate(self, text, source):
        if source == "ko":
            phrase = COMMON_PHRASES.get(text.rstrip(".!。！"))
            if phrase:
                return phrase
        tokenizer, engine = self.models[source]
        tokens = tokenizer.encode(text, out_type=str)
        prediction = engine.translate_batch([tokens], beam_size=2)[0]
        output = tokenizer.decode(prediction.hypotheses[0]).strip()
        if not output or re.search(r"⁇|\{\{|(.)\1{9,}|^(?:login join|log in)$", output, re.I):
            raise ValueError("Unusable translation")
        return output


def serve():
    translator = None
    recognizer = detector = speaker = None
    language = "en"
    microphone = ThreadPoolExecutor(max_workers=1)
    # An in-flight render can outlive a cancelled reply. Serialize all access
    # to the speaker without holding up the microphone or playback completion.
    synth = ThreadPoolExecutor(max_workers=1)
    capture = None
    watching = threading.Event()
    paused = threading.Event()
    speech_started = threading.Event()
    cancel = threading.Event()
    lock = threading.Lock()

    def emit(**data):
        with lock:
            print(json.dumps(data), flush=True)

    last = {}
    def meter(channel, samples):
        now = time.monotonic()
        if now-last.get(channel,0) < .045: return
        last[channel] = now
        rms = float(np.sqrt(np.mean(samples**2)))
        emit(event="meter",channel=channel,level=min(1, (rms*12)**.5))

    def on_start():
        speech_started.set()
        cancel.set()
        emit(event="speech")

    def playback(text, lang):
        try:
            if not speech_started.is_set():
                safe_text = WAKE.sub("the wake phrase, ", text)
                play_reply(speaker, safe_text, lang, cancel, synth, detector.reference if detector else None,
                           lambda: emit(event="playback"),meter)
            emit(value="")
        except Exception as exc:
            emit(error=str(exc))

    for line in sys.stdin:
        try:
            job = json.loads(line)
            result = ""
            if job["op"]=="init":
                if job.get("whisper"):
                    recognizer = Whisper()
                    live = LiveTranscript(recognizer, emit)
                    detector = Detector()
                    detector.meter = meter
                    result = recognizer.name
                if job.get("style"):
                    speaker = Speaker(job["style"])
            elif job["op"]=="translation":
                if translator is None:
                    translator = OfflineTranslation()
            elif job["op"]=="translate":
                source = language
                if re.search("[가-힣]", job["text"]):
                    source = "ko"
                result = json.dumps(["ko" if source == "en" else "en", translator.translate(job["text"], source)])
            elif job["op"]=="pause_watch":
                watching.clear()
                paused.set()
                if capture is not None:
                    pending, capture = capture, None
                    pending.result()
                speech_started.clear()
            elif job["op"]=="watch":
                paused.clear()
                if capture is not None: raise RuntimeError("Already listening")
                speech_started.clear()
                watching.set()
                capture = microphone.submit(watch_for_wake, detector, recognizer, watching, on_start, live, job.get("natural") is True, paused)
            elif job["op"]=="listen":
                watching.clear()
                if capture is not None:
                    pending, capture = capture, None
                    result, language = pending.result()
                else:
                    try:
                        audio = detector.listen(probe=live.update)
                    finally:
                        live.finish()
                    if audio is None:
                        result = "stop voice"
                    else:
                        result, language = recognizer.decode(audio)
                        result = WAKE.sub("", result, count=1) if WAKE.match(result) else result
                speech_started.clear()
            elif job["op"]=="style":
                synth.submit(speaker.set_style, job["style"]).result()
            elif job["op"]=="cancel":
                cancel.set()
                continue
            elif job["op"]=="speak":
                cancel.clear()
                threading.Thread(target=playback,args=(job["text"].strip(),job.get("language","en")),daemon=True).start()
                continue
            else:
                raise ValueError("Invalid operation")
            emit(value=result)
        except Exception as exc:
            emit(error=str(exc))


if __name__=="__main__":
    if "--test" in sys.argv:
        self_test()
    else:
        serve()
