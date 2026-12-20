"""Simulate delayed loudspeaker pickup and a second talker, without audio devices."""
from pathlib import Path
import runpy
import numpy as np

native = runpy.run_path(str(Path(__file__).parents[1] / "voice/native.py"))
# Supertonic samples random latent noise. Keep the test utterances reproducible.
np.random.seed(42)
speaker = native["Speaker"]("F5")
output, rate = speaker.render("Here are the voices that you can choose from today.", "en")
speaker.set_style("M2")
other, _ = speaker.render("Hey Echo, change the voice to M two.", "en")


def resample(data):
    return np.interp(np.arange(0, len(data), rate/16000), np.arange(len(data)), data)


def check(delay, mixed):
    detector = native["Detector"]()
    ref = detector.reference
    clean = resample(output)
    clean = clean - .72 * np.roll(clean, 1)
    mic = np.zeros(len(clean) + delay + 16000)
    for offset, gain in [(0, .34), (87, .11), (213, -.06)]:
        mic[delay+offset:delay+offset+len(clean)] += clean * gain
    mic += np.random.default_rng(3).normal(0, .0002, len(mic))
    start = 16000
    if mixed:
        speech = resample(other)
        speech = speech[np.argmax(abs(speech) > .02):]
        mic[start:start+len(speech)] += speech
    events = []
    pos = 0

    def blocks():
        nonlocal pos
        sent = 0
        for pos in range(0, len(mic)-511, 512):
            while sent < len(output) and sent * 16000 / rate < pos + 512:
                ref.push(output[sent:sent+rate//50], rate)
                sent += rate//50
            yield mic[pos:pos+512].astype("f")

    recorded = detector.detect(blocks(), lambda: events.append(pos))
    if mixed:
        assert recorded is not None and len(events) == 1 and start <= events[0] < start + 16000, events
    else:
        assert recorded is None and not events, events
    print("passed", delay, mixed, events)


for delay in (711, 2537, 5319):
    check(delay, False)
    check(delay, True)


def quiet_interruption():
    # Simultaneous speech with the playback echo 12 dB above the wake phrase.
    ref = native["PlaybackReference"]()
    voice = np.pad(resample(other).astype("f"), (8192, 0))
    speaker.set_style("R7")
    robot, _ = speaker.render("Let me explain how the weather will change during the afternoon and evening.", "en")
    playback = np.resize(resample(robot), len(voice) + 2048).astype("f")
    voice *= .25 * np.linalg.norm(playback[:len(voice)]) / np.linalg.norm(voice)
    filtered = []
    for pos in range(0, len(voice)-511, 512):
        if pos == 0:
            ref.push(playback[:1024], 16000)
        ref.push(playback[pos+1024:pos+1536], 16000)
        echo = playback[pos:pos+512]
        filtered.append(ref.filter(echo + voice[pos:pos+512]))
    result = np.concatenate(filtered)
    target = voice[:len(result)]
    error = np.linalg.norm(result-target) / np.linalg.norm(target)
    print("relative interruption error", error)
    assert error < .45, error
    text, _ = native["Whisper"]().decode(result)
    print("filtered interruption:", text)
    assert native["WAKE"].search(text), text


quiet_interruption()


def test_residual_gate():
    # Model a room where subtraction leaves intelligible playback.
    class PartialFilter:
        path = None

        def filter(self, block):
            return block * .45

    detector = native["Detector"]()
    detector.reference = PartialFilter()
    samples = np.pad(resample(output).astype("f"), (0, 16000))
    for guarded in (False, True):
        events = []
        frames = (samples[i:i+512] for i in range(0, len(samples)-511, 512))
        detector.detect(frames, lambda: events.append(True), guard_echo=guarded)
        assert bool(events) == (not guarded), (guarded, events)


test_residual_gate()
