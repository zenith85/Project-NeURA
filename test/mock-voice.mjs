import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import cp from "node:child_process";
import fs from "node:fs";
const exists = fs.existsSync;
fs.existsSync = (path) =>
  String(path).endsWith("encoder_model_fp16.onnx") ||
  String(path).endsWith("python.exe") ||
  String(path).includes("voice_styles") ||
  exists(path);
const turns = process.env.NEURA_TEST_VOICES ? ["Change voice.", "M two", "Change to M5.", "Mochi", "Preview voices", "Keep this one", "Stop voice."] : ["First request", "Quick answer", "Slow answer", "Stop voice."];
let turn = 0;
if (process.env.NEURA_TEST_WEB) turns.splice(0, turns.length,
  "Search the web for the latest Node release", "What's the weather in Seoul right now?", "Stop voice.");
if (process.env.NEURA_TEST_CODEX) turns.splice(0,turns.length,"Fix the empty retry test","Use Codex for that.","Stop voice.");
if (process.env.NEURA_TEST_DESKTOP) turns.splice(0, turns.length,"Stop voice.");
cp.spawn = () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => child.stdout.end();
  const reply = (data) => child.stdout.write(JSON.stringify(data) + "\n");
  child.stdin = new Writable({
    write(buf, _, done) {
      const job = JSON.parse(buf.toString());
      if (job.op === "cancel") {
        done();
        return;
      }
      if (job.op === "speak") console.log("SPOKEN", job.text);
      if (job.op === "listen") queueMicrotask(() => reply({event: "partial", text: "Stop voice."}));
      const value = job.op === "listen" ? turns[turn++] : "";
      if (job.op === "watch" && !process.env.NEURA_TEST_VOICES && turn === 1)
        setTimeout(() => reply({ event: "speech" }), process.env.NEURA_TEST_WEB ? 900 : 50);
      queueMicrotask(() => reply({ value }));
      done();
    },
  });
  return child;
};
syncBuiltinESMExports();
if (!process.env.NEURA_TEST_CODEX && !process.env.NEURA_TEST_WEB && !process.env.NEURA_TEST_DESKTOP) global.fetch = async (url, { signal, body }) => {
  if (process.env.NEURA_TEST_VOICES) throw Error("Unexpected agent call");
  const system = JSON.parse(body).messages.find(m => m.role === "system");
  if (!system?.content.includes("You have an animated digital face"))
    throw Error("Missing NeURA face description in voice mode");
  if (turn === 1)
    await new Promise((ok, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          console.log("ABORTED REQUEST");
          reject(signal.reason);
        },
        { once: true },
      );
      setTimeout(ok, 4000).unref();
    });
  if (turn === 3) await new Promise((ok) => setTimeout(ok, 1600));
  return new Response(
    JSON.stringify({ message: { content: "Response " + turn }, done: true }) +
      "\n",
  );
};
