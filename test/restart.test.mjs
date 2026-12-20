import test from "node:test";
import assert from "node:assert/strict";
import {restartIntent} from "../dist/restart.js";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

test("only explicit app restart commands relaunch NeURA",()=>{
  for(const text of ["/restart","Reboot yourself.","Neura, please restart yourself.","Restart NeURA"])
    assert.equal(restartIntent(text),"restart");
  for(const text of ["Add a new feature. Reboot yourself.","The feature allow you to reboot yourself."])
    assert.equal(restartIntent(text),"installed");
  for(const text of ["Restart my PC","Don't restart yourself","Can you explain how to restart yourself?","Reboot Windows","restart"])
    assert.equal(restartIntent(text),undefined);
});

test("interactive restart launches exactly one fresh session",t=>{
  const home=mkdtempSync(join(tmpdir(),"neura-restart-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  mkdirSync(join(home,".neura"));
  writeFileSync(join(home,".neura/config.json"),JSON.stringify({provider:"ollama",model:"fixture"}));
  const result=spawnSync(process.execPath,[fileURLToPath(new URL("../dist/index.js",import.meta.url))],{
    cwd:home,input:"/restart\n",encoding:"utf8",timeout:10000,
    env:{...process.env,USERPROFILE:home,HOME:home,NEURA_PROVIDER:"ollama",NEURA_FACE:"0"}
  });
  assert.equal(result.status,0,result.stderr);
  assert.equal((result.stdout.match(/Restarting NeURA/g)??[]).length,1,result.stdout);
  assert.equal((result.stdout.match(/Welcome to NeURA/g)??[]).length,2,result.stdout);
});
