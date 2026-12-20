import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { expression, weatherForReply } from "../dist/face.js";

test("weather comes from the answer, not a guess in the question", () => {
  const ask = reply => weatherForReply("Will it rain today?", reply);
  assert.equal(ask("No rain. Clear skies."), "sun");
  assert.equal(ask("Scattered showers later."), "rain");
  assert.equal(ask("Strong winds expected."), "wind");
  assert.equal(ask("Mostly cloudy with some sun."), "cloud");
  assert.equal(ask("I couldn't get a forecast."), undefined);
  assert.equal(ask("I can't tell whether it will rain."), undefined);
  assert.equal(ask("It won't rain. Expect sunshine."), "sun");
  assert.equal(weatherForReply("Deploy my app", "Use the cloud."), undefined);
});

test("speaking expressions reflect the response", () => {
  assert.equal(expression("Hello!"), "happy");
  assert.equal(expression("How can I help?"), "curious");
  assert.equal(expression("Sorry, that failed!"), "concerned");
  assert.equal(expression("The answer is forty two."), "speaking");
});

test("floating window closes when its owner disappears", {
  skip: process.platform !== "win32" || process.env.NEURA_FACE_TEST !== "1",
  timeout: 12000,
}, async t => {
  const owner = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { windowsHide: true });
  t.after(() => owner.kill());
  const script = fileURLToPath(new URL("../voice/face.ps1", import.meta.url));
  const ui = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass",
    "-File", script, "-OwnerPid", String(owner.pid)], { windowsHide: true });
  t.after(() => ui.kill());
  const closed = once(ui, "exit");
  let errors = "";
  ui.stderr.on("data", chunk => { errors += chunk; });
  await delay(1800);
  assert.equal(ui.exitCode, null, errors);
  ui.stdin.write("thinking\nhappy\ncurious\nconcerned\n");
  for (const state of ["sun", "wind", "cloud", "rain", "coding", "testing", "installing"]) {
    ui.stdin.write(state + "\n");
    await delay(160);
    assert.equal(ui.exitCode, null, errors);
  }
  await delay(400);
  assert.equal(ui.exitCode, null, errors);
  owner.kill();
  assert.equal((await closed)[0], 0, errors);
});
