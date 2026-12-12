import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { expression } from "../dist/face.js";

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
  ui.stdin.write("thinking\\nhappy\\ncurious\\nconcerned\\n");
  await delay(400);
  assert.equal(ui.exitCode, null, errors);
  owner.kill();
  assert.equal((await closed)[0], 0, errors);
});
