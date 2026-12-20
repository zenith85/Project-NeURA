import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { spokenStyle, installedStyles, voiceAction, voiceLabel } from "../dist/nativeVoice.js";

test("spoken voice controls require a clear command", () => {
  assert.equal(spokenStyle("Change your voice to M two."), "M2");
  assert.equal(spokenStyle("Switch voice to F5!"), "F5");
  assert.equal(spokenStyle("What is F5?"), undefined);
  assert.equal(spokenStyle("Change voice to M6"), undefined);
});

for (const local of [false, true]) test(
  local ? "voice selection and previews stay local and save the chosen style" : "live mode cancels pending inference, skips fast cues and speaks one slow cue",
  {
    skip: process.platform !== "win32",
  },
  (t) => {
    const home = mkdtempSync(join(tmpdir(), "neura-voice-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    mkdirSync(join(home, ".neura"));
    writeFileSync(
      join(home, ".neura/config.json"),
      JSON.stringify({
        provider: "ollama",
        model: "test",
        voice: "Supertonic F1",
        recognizer: "whisper",
      }),
    );
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        new URL("./mock-voice.mjs", import.meta.url).href,
        fileURLToPath(new URL("../dist/index.js", import.meta.url)),
      ],
      {
        input: local ? "/voice\n/exit\n" : "/voice live\n/exit\n",
        encoding: "utf8",
        timeout: 12000,
        cwd: home,
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          NEURA_PROVIDER: "ollama",
          NEURA_TEST_VOICES: local ? "1" : "",
        },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    if (local) {
      assert.doesNotMatch(result.stdout + result.stderr, /Unexpected agent call/);
      assert.match(result.stdout, /Which voice would you like/);
      assert.equal(result.stdout.match(/Preview: /g)?.length, 18);
      assert.deepEqual(result.stdout.match(/Voice changed to Supertonic [FMR]\d/g),
        ["M2","M5","R1","R8"].map(id => "Voice changed to Supertonic " + id));
      assert.equal(JSON.parse(readFileSync(join(home, ".neura/config.json"), "utf8")).voice, "Supertonic R8");
      return;
    }
    assert.match(result.stdout, /ABORTED REQUEST/);
    assert.deepEqual(result.stdout.match(/SPOKEN .+/g), [
      "SPOKEN Response 2",
      "SPOKEN Let me think...",
      "SPOKEN Response 3",
    ]);
    assert.match(result.stdout, /Voice mode stopped/);
  },
);

const python = join(process.env.LOCALAPPDATA ?? "", "NeURA/speech/native/python.exe");
test("short interruptions and cancellation during synthesis need no audio devices", {
  skip: !existsSync(python),
}, () => {
  const result = spawnSync(python, [fileURLToPath(new URL("./native-cancel.py", import.meta.url))],
    {encoding: "utf8", timeout: 10000});
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test(
  "GPU wake phrase interrupts playback and preserves the following command",
  {
    skip:
      process.env.NEURA_GPU_TEST !== "1" || !installedStyles().includes("M2"),
    timeout: 70000,
  },
  async (t) => {
    const child = spawn(
      process.env.LOCALAPPDATA + "/NeURA/speech/native/python.exe",
      ["-u", fileURLToPath(new URL("./native-interrupt.py", import.meta.url))],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const send = (job) => child.stdin.write(JSON.stringify(job) + "\n");
    const read = async () => {
      let v;
      do { v = JSON.parse((await lines.next()).value); } while (v.event === "meter");
      assert.ok(!v.error, v.error);
      return v;
    };
    send({ op: "init", whisper: true, style: "F1" });
    await read();
    send({ op: "style", style: "M2" });
    await read();
    send({ op: "listen" });
    const previews = [];
    let message = await read();
    while (message.event === "partial") {
      previews.push(message.text);
      message = await read();
    }
    assert.match(message.value, /hello/i);
    assert.ok(previews.length >= 2, JSON.stringify(previews));
    assert.ok(previews.some(text => text.length < message.value.length));
    t.diagnostic("Live previews: " + previews.join(" | "));
    send({ op: "watch" });
    await read();
    send({
      op: "speak",
      text: "One moment while I find out how this works for you.",
    });
    assert.equal((await read()).event, "playback");
    assert.equal((await read()).event, "speech");
    await read();
    send({ op: "listen" });
    do { message = await read(); } while (message.event === "partial");
    assert.match(message.value, /stop voice/i);

    send({ op: "watch", natural: true });
    await read();
    send({ op: "speak", text: "Here is another long answer for you to interrupt." });
    assert.equal((await read()).event, "playback");
    assert.equal((await read()).event, "speech");
    do { message = await read(); } while (message.event === "partial");
    send({ op: "listen" });
    do { message = await read(); } while (message.event === "partial");
    assert.match(message.value, /hello/i);
  },
);

test("voice commands are local and ordinary conversation stays in chat", () => {
  for (const phrase of ["Change voice.", "change your voice", "List the voices in here.",
    "All the voices you have, listen.", "What voices do you have?"])
    assert.equal(voiceAction(phrase, false), "list");
  assert.equal(spokenStyle("Change to M5."), "M5");
  assert.equal(spokenStyle("M two"), "M2");
  assert.equal(spokenStyle("Switch to Mochi"), "R1");
  assert.equal(spokenStyle("ar eight"), "R8");
  assert.equal(voiceAction("Let me hear them", true), "preview");
  assert.equal(voiceAction("Keep this one", true), "keep");
  assert.equal(voiceAction("Keep this one", false), "chat");
  assert.equal(voiceAction("How do I change voice?", false), "chat");
  assert.equal(voiceAction("Stop talking", false), "stop");
  for (let i = 1; i <= 8; i++)
    assert.equal(spokenStyle(voiceLabel("R"+i).split(" ")[1]), "R"+i);
});

test("echo filter suppresses playback and retains a second voice for wake detection", {
  skip: process.env.NEURA_GPU_TEST !== "1" || !installedStyles().includes("F5") || !installedStyles().includes("M2"),
}, () => {
  const result = spawnSync(join(process.env.LOCALAPPDATA, "NeURA/speech/native/python.exe"),
    [fileURLToPath(new URL("./native-echo.py", import.meta.url))],
    {encoding: "utf8", timeout: 30000});
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("speech skips commands, extensions and paths",async()=>{
  const {spokenText}=await import("../dist/nativeVoice.js");
  assert.equal(spokenText('Checking.{"action":"powershell","args":{"command":"Get-ChildItem"}}'),"Checking.");
  assert.doesNotMatch(spokenText("Found it.\nC:\\Users\\test\\file.json\nGet-ChildItem .\nfile.txt"),/Users|ChildItem|json|txt/);
});

test("natural speech interrupts both a change question and a protected feature result",{skip:process.platform!=="win32"}, t=>{
  const home=mkdtempSync(join(tmpdir(),"neura-barge-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  mkdirSync(join(home,".neura"));
  writeFileSync(join(home,".neura/config.json"),JSON.stringify({
    provider:"ollama",model:"test",voice:"Supertonic R7",recognizer:"whisper",autoApprove:true
  }));
  const result=spawnSync(process.execPath,["--import",new URL("./mock-voice.mjs",import.meta.url).href,
    fileURLToPath(new URL("../dist/index.js",import.meta.url))],{
    cwd:home,input:"/voice natural\n/exit\n",encoding:"utf8",timeout:12000,
    env:{...process.env,USERPROFILE:home,HOME:home,NEURA_PROVIDER:"ollama",NEURA_TEST_BARGE:"1",NEURA_REPAIR_TEST:"1"}
  });
  const log=result.stdout+result.stderr;
  assert.equal(result.status,0,log);
  assert.match(log,/Long technical report/,log);
  assert.doesNotMatch(log,/SPOKEN .*Long technical report/);
  assert.match(log,/SPOKEN Repairs are disabled during tests/,log);
  assert.equal((log.match(/PLAYBACK CANCELLED/g)??[]).length,2,log);
  assert.equal((log.match(/Interrupted\./g)??[]).length,2,log);
});
