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


def listen(self, on_start=None):
    global listens
    listens += 1
    if listens == 1:
        return first
    if listens == 2:
        assert on_start and playing.wait(12), "No speech playback"
        silence = np.zeros(512, dtype="f")
        captured = self.detect([silence]*8 + blocks + [silence]*30, on_start)
        assert heard.wait(2), "Playback did not stop"
        assert captured is not None
        return captured
    raise AssertionError("Unexpected microphone request")


def synth(text):
    wave, rate = speaker.render(text, "en")
    return np.interp(np.arange(0,len(wave),rate/RATE),np.arange(len(wave)),wave).astype("f")


sd.OutputStream = TestOutput
Detector.listen = listen
speaker = Speaker("M2")
first = synth("Hello, how are you today?")
second = synth("Stop voice.")
blocks = [second[i:i+512] for i in range(0,len(second)-511,512)]
module["serve"]()
