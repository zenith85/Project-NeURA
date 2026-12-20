import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

test("setup and provider switches keep keys, hosts and models separate", t => {
  const home = mkdtempSync(join(tmpdir(), "neura-providers-"));
  t.after(() => rmSync(home, {recursive:true, force:true}));
  mkdirSync(join(home,".neura"));
  const file = join(home,".neura","config.json");
  const config = () => JSON.parse(readFileSync(file,"utf8"));
  writeFileSync(file, JSON.stringify({provider:"anthropic",model:"claude-test",apiKey:"fake-claude",host:"https://example.invalid"}));
  function session(input) {
    const result = spawnSync(process.execPath,[fileURLToPath(new URL("../dist/index.js",import.meta.url))],{
      cwd:home,env:{...process.env,HOME:home,USERPROFILE:home},input:input+"\n/exit\n",encoding:"utf8",timeout:10000
    });
    assert.equal(result.status,0,result.stderr);
    assert.doesNotMatch(result.stdout,/fake-claude/);
    return result.stdout;
  }
  session("/setup\n14\n2\n0");
  assert.equal(config().language,"ko");
  session("/language english");
  assert.equal(config().language,"en");
  const menu = session("/status\n/setup\n\n/provider local\n/status\n/config");
  assert.match(menu,/Claude  \[active\]/);
  assert.match(menu,/Local \(Ollama\)  \[active\]/);
  assert.match(menu,/├─ Agent/);
  assert.match(menu,/└─ Workspace/);
  for (const label of ["Claude","Local","ChatGPT","OpenAI API"]) assert.ok(menu.includes(label));
  assert.equal(config().provider,"ollama");
  assert.equal(config().host,undefined);
  assert.equal(config().apiKey,undefined);
  session("/model local-test\n/provider claude\n/config");
  assert.equal(config().apiKey,"fake-claude");
  assert.equal(config().model,"claude-test");
  session("/provider local");
  assert.equal(config().model,"local-test");
  const output = session("/setup\n99\n6\n2\n1\n7\n3\n8\n2\n9\n1\nfake-search\n11\n2\n12\n2\n13\n0\n0\n/status");
  assert.match(output,/Choose 0 to 14/);
  assert.doesNotMatch(output,/fake-search/);
  assert.match(output,/Maximum steps  24/);
  assert.match(output,/Shell timeout  60 seconds/);
  assert.equal(config().autoApprove,false);
  assert.equal(config().searchApiKey,"fake-search");
  assert.equal(config().skillsEnabled,false);
  assert.equal(config().memoryEnabled,false);
  const restarted = session("/status");
  assert.match(restarted,/Maximum steps  24/);
  assert.match(restarted,/Memory  Disabled/);
  const before = config();
  session("/setup\n7\n0\n0");
  assert.deepEqual(config(),before);
});
