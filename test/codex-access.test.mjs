import test from "node:test";
import assert from "node:assert/strict";
import {codexArgs} from "../dist/codex.js";

test("Codex full access requires explicit opt-in",()=>{
  for(const access of [undefined,"workspace","invalid"]){
    const args=codexArgs(access);
    assert.equal(args[args.indexOf("--sandbox")+1],"workspace-write");
    assert.ok(!args.includes("never"));
  }
  const full=codexArgs("full");
  assert.equal(full[full.indexOf("--sandbox")+1],"danger-full-access");
  assert.equal(full[full.indexOf("--ask-for-approval")+1],"never");
  assert.equal(full.at(-1),"-");
});
