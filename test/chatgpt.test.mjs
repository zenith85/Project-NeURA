import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { consume } from "../dist/chatgpt.js";

test("browser consent and NeURA's own tool loop with a simulated OpenAI service", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "neura-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const mock = new URL("./mock-openai.mjs", import.meta.url).href;
  let input = "";
  const run = (...args) =>
    spawnSync(process.execPath, ["--import", mock, cli, ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20000,
      input,
      env: {
        ...process.env,
        USERPROFILE: dir,
        HOME: dir,
        NEURA_PROVIDER: "chatgpt",
      },
    });
  writeFileSync(join(dir, "example.txt"), "LOCAL_TOOL_RESULT");
  const login = run("login");
  assert.equal(login.status, 0, login.stderr);
  const config = readFileSync(join(dir, ".neura", "config.json"), "utf8");
  assert.equal(JSON.parse(config).provider, "chatgpt");
  assert.ok(!config.includes("fake-token"));
  const result = run("run", "Inspect example.txt");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /NEURA_TOOL_OK/);
  input = "/models\n99\n2\n/models\n\n/exit\n";
  const picker = run();
  assert.match(picker.stdout, /Choose a number from 1 to 2/);
  assert.match(picker.stdout, /2\. Second \(second\)  \[current\]/);
  assert.equal(JSON.parse(readFileSync(join(dir, ".neura", "config.json"), "utf8")).model, "second");
  input = "/model 1\n/exit\n";
  assert.match(run().stdout, /Model changed to mock/);
  input = "/setup\n4\n1\n2\n7\n3\n0\n/status\n/exit\n";
  const setup = run();
  assert.match(setup.stdout, /Model  second/);
  assert.match(setup.stdout, /Maximum steps  24/);
});
test("interrupted streams never dispatch partial tool calls", async () => {
  await assert.rejects(
    consume(new Response('data: {"type":"response.output_item.added"}\n')),
    /ended early/,
  );
});
