"""Exercise the native playback and interruption protocol without audio devices."""
import runpy
import time
import threading
from pathlib import Path

module = runpy.run_path(str(Path(__file__).parents[1] / "voice/native.py"))
Detector = module["Detector"]
Speaker = module["Speaker"]
sd = module["sd"]
np = module["np"]
RATE = module["RATE"]
playing = threading.Event()
heard = threading.Event()
spoken = []
listens = 0


class TestOutput:
    def __init__(self, **kwargs):
        self.rate = kwargs["samplerate"]

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def abort(self):
        heard.set()

    def write(self, samples):
        playing.set()
        spoken.append(len(samples))
        time.sleep(len(samples) / self.rate)


def listen(self, on_start=None, probe=None):
    global listens
    listens += 1
    if listens == 1:
        def paced():
            for pos in range(0, len(first)-511, 512):
                time.sleep(.032)
                yield first[pos:pos+512]
            yield from [np.zeros(512, dtype="f")]*30
        return self.detect(paced(), probe=probe)
    raise AssertionError("Unexpected microphone request")


def synth(text):
    wave, rate = speaker.render(text, "en")
    return np.interp(np.arange(0,len(wave),rate/RATE),np.arange(len(wave)),wave).astype("f")


class TestInput:
    def __init__(self, callback, **kwargs):
        self.callback = callback

    def __enter__(self):
        natural_run = heard.is_set()
        playing.clear()
        def feed():
            assert playing.wait(12)
            silence = np.zeros(512, dtype="f")
            for samples in ((ordinary,) if natural_run else (ordinary, second)):
                blocks = [samples[i:i+512] for i in range(0,len(samples)-511,512)]
                for block in [silence]*8 + blocks + [silence]*32:
                    self.callback(block[:,None], 512, None, None)
                if samples is ordinary and not natural_run:
                    assert not heard.wait(.15), "Ordinary speech stopped playback"
        threading.Thread(target=feed, daemon=True).start()
        return self

    def __exit__(self, *args):
        return False


def test_gate(transcripts, expected, interrupted, natural=False):
    watching = threading.Event()
    watching.set()
    events = []

    class Script:
        def detect(self, stream, started, probe, guard_echo=False):
            assert guard_echo == natural
            for _ in range(5):
                next(stream)
            started()
            return transcripts.pop(0)

        def decode(self, text):
            return text, "en"

        def __init__(self, callback=None, **kwargs):
            self.callback = callback

        def __enter__(self):
            for active in [True] * 5 + [False] * 5:
                if not active and len(transcripts) == 2:
                    watching.clear()
                self.callback(np.zeros((512, 1)), 512, None, None)
            return self

        def __exit__(self, *args):
            pass

    sd.InputStream = Script
    result = module["watch_for_wake"](Script(), Script(), watching, lambda: events.append(True), natural=natural)
    assert result[0] == expected and events == interrupted, (result, events)


test_gate(["Thank you.", "Next question"], "Next question", [], natural=True)
test_gate(["Thank you, stop now."], "Thank you, stop now.", [True], natural=True)
test_gate(["Hmm.", "Next question"], "Next question", [], natural=True)
test_gate(["Mmm.", "Next question"], "Next question", [], natural=True)
test_gate(["Wait, go back."], "Wait, go back.", [True], natural=True)
test_gate(["A Echo, change the voice to M2."], "change the voice to M2.", [True])
test_gate(["I heard a echo, yesterday.", "Next question"], "Next question", [])
test_gate(["Hey Echo!"], "", [True])
test_gate(["Hey, Echo, change to M2."], "change to M2.", [True])
test_gate(["Echo!", "What time is it?"], "What time is it?", [])
test_gate(["Hey, Nura, change to M2."], "change to M2.", [True])
test_gate(["Hey there!", "What time is it?"], "What time is it?", [])
test_gate(["Neura can help.", "Change voice."], "Change voice.", [])


assert module["WAKE"].sub("the wake phrase, ", "Hey Echo, hi") == "the wake phrase, hi"
sd.InputStream = TestInput
sd.OutputStream = TestOutput
Detector.listen = listen
# Supertonic samples random latent noise. Keep the test utterances reproducible.
np.random.seed(42)
speaker = Speaker("M2")
first = synth("Hello, how are you doing today? I would like to hear about the weather tomorrow morning.")
ordinary = synth("Hello, how are you today?")
second = synth("Hey Echo, stop voice.")

module["serve"]()
