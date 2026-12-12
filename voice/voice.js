import { AudioTranscriber, FilesetResolver } from "./audio.mjs";
const state = document.querySelector("#state"),
  start = document.querySelector("#start"),
  stop = document.querySelector("#stop");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let ended = false,
  mic,
  context,
  transcriber;
const heartbeat = setInterval(async () => {
  try {
    if ((await post("state")) === "done") shutdown();
  } catch {
    shutdown();
  }
}, 3000);
const post = async (path, body = "") => {
  const r = await fetch(path, { method: "POST", body });
  if (!r.ok) throw Error("Voice session closed.");
  return r.text();
};
function shutdown(message = "Voice session ended") {
  if (ended) return;
  ended = true;
  clearInterval(heartbeat);
  state.textContent = message;
  start.disabled = stop.disabled = true;
  mic?.getTracks().forEach((t) => t.stop());
  context?.close();
  transcriber?.close();
}
function fail(error) {
  if (ended) return;
  post("error", error.message).catch(() => {});
  shutdown(error.message);
}
stop.onclick = () => {
  post("stop").catch(() => {});
  shutdown();
};
window.addEventListener("pagehide", () => {
  if (!ended) navigator.sendBeacon("stop");
  shutdown();
});

async function record() {
  const track = mic.getAudioTracks()[0];
  track.enabled = true;
  state.textContent = "Listening…";
  const recorder = new MediaRecorder(mic);
  const chunks = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const endedRecording = new Promise((ok, fail) => {
    recorder.onstop = ok;
    recorder.onerror = fail;
  });
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  const source = context.createMediaStreamSource(mic);
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let lastSound = 0,
    frames = 0;
  const began = performance.now();
  recorder.start();
  while (!ended && performance.now() - began < 30000) {
    await sleep(40);
    analyser.getFloatTimeDomainData(samples);
    const rms = Math.sqrt(
      samples.reduce((sum, x) => sum + x * x, 0) / samples.length,
    );
    if (rms > 0.012) {
      lastSound = performance.now();
      frames++;
    }
    if (frames >= 3 && performance.now() - lastSound > 900) break;
  }
  if (recorder.state !== "inactive") recorder.stop();
  track.enabled = false;
  source.disconnect();
  await endedRecording;
  if (ended || frames < 3) return "";
  state.textContent = "Transcribing locally…";
  const decoded = await context.decodeAudioData(
    await new Blob(chunks).arrayBuffer(),
  );
  return (
    await transcriber.transcribe(decoded.getChannelData(0), true)
  ).text.trim();
}

start.onclick = async () => {
  start.disabled = true;
  try {
    context = new AudioContext({ sampleRate: 16000 });
    await context.resume();
    mic = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    if (ended) {
      mic.getTracks().forEach((t) => t.stop());
      return;
    }
    while (!ended) {
      const status = await post("state");
      if (status === "done") break;
      if (status === "wait") {
        await sleep(400);
        continue;
      }
      const text = await record();
      if (!text || ended) continue;
      document.querySelector("#transcript").textContent = text;
      state.textContent = "Waiting for NeURA…";
      await post("text", text);
    }
    shutdown();
  } catch (e) {
    fail(e);
  }
};
try {
  const files = await FilesetResolver.forAudioTasks(
    new URL("wasm", location.href).href,
  );
  transcriber = await AudioTranscriber.createFromOptions(files, {
    baseOptions: {
      modelAssetPath: new URL("model", location.href).href,
      delegate: "CPU",
    },
    sampleRateHz: 16000,
  });
  if (ended) transcriber.close();
  else {
    state.textContent = "Ready for speech";
    start.disabled = false;
  }
} catch (e) {
  fail(e);
}
