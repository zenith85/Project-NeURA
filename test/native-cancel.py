"""Deterministic interruption tests without microphones, speakers or models."""
import runpy
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

native = runpy.run_path(str(Path(__file__).parents[1] / "voice/native.py"))
sd, np = native["sd"], native["np"]


def check_cancel(blocked):
    rendering, release, cancel = (threading.Event() for _ in range(3))
    writes = []

    class Speaker:
        def render(self, text, lang):
            if text == blocked:
                rendering.set()
                assert release.wait(3)
            return np.zeros(16000), 16000

    class Output:
        def __init__(self, **kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def abort(self): writes.append("abort")
        def write(self, samples):
            writes.append(len(samples))
            assert rendering.wait(1)
            cancel.set()

    sd.OutputStream = Output
    with ThreadPoolExecutor(1) as synth, ThreadPoolExecutor(1) as player:
        reply = player.submit(native["play_reply"], Speaker(), "First. Second.", "en", cancel, synth)
        try:
            assert rendering.wait(1)
            if blocked == "First.":
                cancel.set()
            reply.result(timeout=.5)
        finally:
            release.set()
    assert writes == ([] if blocked == "First." else [320, "abort"]), writes


def check_speech(natural, voiced, phrase, expected):
    watching = threading.Event()
    watching.set()
    events = []

    class Input:
        def __init__(self, callback, **kwargs):
            for i in range(voiced + 25):
                callback(np.full((512, 1), float(i < voiced)), 512, None, None)

        def __enter__(self): return self
        def __exit__(self, *args): pass

    class Script:
        count = 0
        def run(self, _, inputs):
            self.count += 1
            return inputs["input"][0, -1:], inputs["state"]

        def decode(self, audio):
            return phrase, "en"

    sd.InputStream = Input
    detector = object.__new__(native["Detector"])
    detector.reference = native["PlaybackReference"]()
    detector.vad = script = Script()
    result = native["watch_for_wake"](detector, script, watching,
                                      lambda: events.append(script.count), natural=natural)
    assert events == [expected], events
    assert result == ("Stop.", "en"), result


check_cancel("First.")
check_cancel("Second.")
check_speech(True, 8, "Stop.", 13)
check_speech(True, 30, "Stop.", 15)
check_speech(False, 30, "Hey Echo, Stop.", 25)
