import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import cp from "node:child_process";
import fs from "node:fs";
const exists = fs.existsSync;
fs.existsSync = (path) =>
  String(path).endsWith("encoder_model_fp16.onnx") ||
  String(path).endsWith("python.exe") ||
  ((process.env.NEURA_TEST_AUTO || process.env.NEURA_TEST_BARGE) && String(path).endsWith("codex.exe")) ||
  String(path).includes("voice_styles") ||
  exists(path);
const turns = process.env.NEURA_TEST_VOICES ? ["Change voice.", "M two", "Change to M5.", "Mochi", "Preview voices", "Keep this one", "Stop voice."] : ["First request", "Quick answer", "Slow answer", "Stop voice."];
let turn = 0;
if(process.env.NEURA_TEST_BARGE) turns.splice(0,turns.length,
  "Did your recent change affect the interruption?", "Add a feature to count words.", "Stop voice.");
if (process.env.NEURA_TEST_WEB) turns.splice(0, turns.length,
  "Search the web for the latest Node release", "What's the weather in Seoul right now?", "Stop voice.");
if (process.env.NEURA_TEST_CODEX) turns.splice(0,turns.length,"Fix the empty retry test","Use Codex for that.","Stop voice.");
if(process.env.NEURA_TEST_AUTO) turns.splice(0,turns.length,
  "Add a new feature. Reboot yourself.", "The feature allow you to reboot yourself.",
  "Add a feature to count words.", "Stop voice.");
if(process.env.NEURA_TEST_INTAKE) turns.splice(0,turns.length,
  "Do you have feature called Translation mode?", "I want to add feature to it.", "Cancel.", "Stop voice.");
if(process.env.NEURA_TEST_SILENT) turns.splice(0,turns.length,
  ...(process.env.NEURA_TEST_SILENT==="voice"?["Start silent translation mode."]:[]),
  "", "Take a photo.", "안녕하세요.", "Stop silent translation mode.");
if(process.env.NEURA_TEST_TRANSLATION) turns.splice(0,turns.length,
  "Activate Translation Node.", "English and Korean.", "Take a photo.", "Stop translation mode.",
  "Could you interpret our conversation as we go?", "한국어와 영어", "Hello.", "Stop voice.");
if (process.env.NEURA_TEST_DESKTOP) turns.splice(0, turns.length,"Stop voice.");
cp.spawn = () => {
  let watching=false;
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => child.stdout.end();
  const reply = (data) => child.stdout.write(JSON.stringify(data) + "\n");
  child.stdin = new Writable({
    write(buf, _, done) {
      const job = JSON.parse(buf.toString());
      if(process.env.NEURA_TEST_SILENT && job.op==="init") console.log("INIT",job.whisper,job.style);
      if(process.env.NEURA_TEST_BARGE){
        if(job.op==="watch") watching=true;
        if(job.op==="pause_watch" || job.op==="listen") watching=false;
        if(job.op==="cancel") console.log("PLAYBACK CANCELLED");
        if(job.op==="speak" && watching) queueMicrotask(()=>reply({event:"speech"}));
      }
      if (job.op === "cancel") {
        done();
        return;
      }
      if (job.op === "speak") console.log("SPOKEN", job.text);
      if (job.op === "listen") queueMicrotask(() => reply({event: "partial", text: "Stop voice."}));
      const value = job.op === "listen" ? turns[turn++] : job.op==="translate" ? JSON.stringify(job.text==="안녕하세요."?["en","Hello."]:["ko","번역 완료"]) : "";
      if (job.op === "watch" && !process.env.NEURA_TEST_BARGE && !process.env.NEURA_TEST_INTAKE && !process.env.NEURA_TEST_VOICES && turn === 1)
        setTimeout(() => reply({ event: "speech" }), process.env.NEURA_TEST_WEB ? 900 : 50);
      queueMicrotask(() => reply({ value }));
      done();
    },
  });
  return child;
};
syncBuiltinESMExports();
if (!process.env.NEURA_TEST_TRANSLATION && !process.env.NEURA_TEST_CODEX && !process.env.NEURA_TEST_WEB && !process.env.NEURA_TEST_DESKTOP) global.fetch = async (url, { signal, body }) => {
  if (process.env.NEURA_TEST_AUTO || process.env.NEURA_TEST_INTAKE || process.env.NEURA_TEST_VOICES) throw Error("Unexpected agent call");
  const system = JSON.parse(body).messages.find(m => m.role === "system");
  if (!system?.content.includes("You have an animated digital face"))
    throw Error("Missing NeURA face description in voice mode");
  if(process.env.NEURA_TEST_BARGE)
    return new Response(JSON.stringify({message:{content:"Yes. I found the interruption issue. "+"Long technical report. ".repeat(30)},done:true})+"\n");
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
