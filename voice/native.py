"""Local voice worker for NeURA. Model files are loaded only during /voice."""
import ctypes as ct
import json
import os
import pathlib
import re
import sys
import time
import threading
from concurrent.futures import ThreadPoolExecutor
import uuid
from collections import deque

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
        first = logits([50258])
        lang, code = max(self.config["lang_to_id"].items(),key=lambda t:first[t[1]])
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


class Detector:
    def __init__(self):
        self.vad = graph(ROOT/"vad/model.onnx")

    def detect(self, blocks, on_start=None):
        # Silero at 16 kHz takes 512 new samples and 64 samples of context.
        state = np.zeros((2,1,128),np.float32)
        history = np.zeros(64,np.float32)
        lead = deque(maxlen=12)
        recorded = []
        voiced = quiet = 0
        for block in blocks:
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
            if quiet>=25 or len(recorded)>=920:
                if voiced>=5: return np.concatenate(recorded)
                recorded.clear()
                lead.clear()
                voiced=quiet=0
        return None

    def listen(self, on_start=None):
        with sd.InputStream(channels=1,dtype="float32",samplerate=RATE,blocksize=512) as stream:
            # Release an idle microphone after two minutes.
            return self.detect((stream.read(512)[0][:,0].copy() for _ in range(3750)), on_start)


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


def play_reply(speaker, text, language, cancelled):
    lang = "ar" if re.search(r"[\u0600-\u06ff]",text) else "ko" if re.search(r"[가-힣]",text) else language
    if lang in ("ar","ko") and not re.search(r"[\u0600-\u06ff가-힣]",text): lang="en"
    # Keep output latency low and check cancellation even during long sentences.
    parts = [p for p in re.split(r"(?<=[.!?。！？؟])\s+|\n+", text) if p.strip()]
    with ThreadPoolExecutor(max_workers=1) as synth:
        future = None
        for i, part in enumerate(parts):
            if cancelled.is_set(): break
            data, rate = future.result() if future else speaker.render(part, lang)
            if cancelled.is_set(): break
            if i+1 < len(parts):
                future = synth.submit(speaker.render, parts[i+1], lang)
            block = rate // 50
            with sd.OutputStream(channels=1, samplerate=rate, dtype="float32", latency="low") as stream:
                for pos in range(0, len(data), block):
                    if cancelled.is_set():
                        stream.abort()
                        return
                    stream.write(np.ascontiguousarray(data[pos:pos+block], dtype="float32"))


def serve():
    recognizer = detector = speaker = None
    language = "en"
    microphone = ThreadPoolExecutor(max_workers=1)
    capture = None
    speech_started = threading.Event()
    cancel = threading.Event()
    lock = threading.Lock()

    def emit(**data):
        with lock:
            print(json.dumps(data), flush=True)

    def on_start():
        speech_started.set()
        cancel.set()
        emit(event="speech")

    def playback(text, lang):
        try:
            if not speech_started.is_set():
                play_reply(speaker, text, lang, cancel)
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
                    detector = Detector()
                    result = recognizer.name
                if job.get("style"):
                    speaker = Speaker(job["style"])
            elif job["op"]=="watch":
                if capture is not None: raise RuntimeError("Already listening")
                speech_started.clear()
                capture = microphone.submit(detector.listen, on_start)
            elif job["op"]=="listen":
                audio = capture.result() if capture is not None else detector.listen()
                capture = None
                speech_started.clear()
                if audio is None:
                    result = "stop voice"
                else:
                    result,language = recognizer.decode(audio)
            elif job["op"]=="style":
                speaker.set_style(job["style"])
            elif job["op"]=="cancel":
                cancel.set()
                continue
            elif job["op"]=="speak":
                cancel.clear()
                threading.Thread(target=playback,args=(job["text"].strip(),language),daemon=True).start()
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
