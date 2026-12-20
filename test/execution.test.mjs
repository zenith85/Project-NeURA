import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtemp,rm,readFile,mkdir,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {WorkPlan} from "../dist/execution.js";

test("plan shows ordered progress and errors",()=>{
  const p=new WorkPlan();
  assert.throws(()=>p.update(["check"],3));
  p.update(["inspect","verify"],2);
  p.observe("shell","Error: exit 1");
  assert.match(p.context(),/done.*inspect.*active.*verify.*failed/s);
});

test("native agent plans, receives a failure, writes and verifies without Codex",{skip:process.platform!=="win32"},async t=>{
  const cwd=await mkdtemp(join(tmpdir(),"neura-execute-"));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  await mkdir(join(cwd,".neura"));
  await writeFile(join(cwd,".neura","config.json"),JSON.stringify({provider:"ollama",model:"mock"}));
  const calls=[
    ["update_plan",{steps:["inspect","create","verify"],current:1}],
    ["powershell",{command:"Get-Content -LiteralPath ./check.txt"}],
    ["write_file",{path:"check.txt",content:"verified-123"}],
    ["powershell",{command:"Get-Content -LiteralPath ./check.txt"}]
  ];
  const requests=[];
  const server=createServer(async(req,res)=>{
    let raw="";
    for await(const part of req)raw+=part;
    const next=calls[requests.length];
    requests.push(JSON.parse(raw));
    const message=next?{role:"assistant",content:"",tool_calls:[{function:{name:next[0],arguments:next[1]}}]}:{role:"assistant",content:"Verified."};
    res.end(JSON.stringify({message,done:true})+"\n");
  });
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  t.after(()=>server.close());
  const running=promisify(execFile)(process.execPath,[fileURLToPath(new URL("../dist/index.js",import.meta.url)),"run","Inspect the check file and ensure it exists","--yes","--provider","ollama","--host","http://127.0.0.1:"+server.address().port],{cwd,env:{...process.env,HOME:cwd,USERPROFILE:cwd},timeout:15000});
  running.child.stdin.end();
  await running;
  assert.equal(requests.length,5);
  assert.match(requests[2].messages.at(-1).content,/Error: PowerShell/);
  assert.match(requests[4].messages.at(-1).content,/Exit 0.*verified-123/s);
  assert.equal(await readFile(join(cwd,"check.txt"),"utf8"),"verified-123");
});
