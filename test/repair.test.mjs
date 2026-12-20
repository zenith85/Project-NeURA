import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, mkdir, readFile, writeFile, rm, readdir} from "node:fs/promises";
import {join,resolve} from "node:path";
import {rollback} from "../dist/features.js";
import {repair,repairRequest} from "../dist/repair.js";

test("explicit repair requests",()=>{
  assert.equal(repairRequest("Can you fix your own code?"),"");
  assert.equal(repairRequest("Neura, fix your code, voice stops."),"voice stops.");
  assert.equal(repairRequest("How do you fix your code?"),undefined);
  assert.equal(repairRequest("Don't fix your code"),undefined);
});

test("repair installs only a tested proposal and backs up both files",{skip:!!process.env.NEURA_REPAIR_TEST},async t=>{
  const root=await mkdtemp(resolve(".repair-test-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const d of ["src","dist","test"]) await mkdir(join(root,d));
  const put=(path,data)=>writeFile(join(root,path),data);
  const get=path=>readFile(join(root,path),"utf8");
  await put("package.json",'{"type":"module"}');
  await put("tsconfig.json",'{"compilerOptions":{"types":[],"target":"ES2022","outDir":"dist","rootDir":"src"},"include":["src"]}');
  await put("src/index.ts","export const x=1;");
  await put("dist/index.js","export const x=1;");
  await put("test/example.test.mjs",'import {x} from "../dist/index.js"; if(x!==2) throw Error("unexpected value");');
  for(const value of ["3","2"]){
    const ask=async (_model,messages)=>messages.length===2?
      {content:"",tool_calls:[{id:"a",function:{name:"edit_file",arguments:{path:"src/index.ts",find:"x=1",replace:"x="+value}}}]}:
      {content:"Changed x."};
    const result=await repair("change x",{feature:true,model:"mock",maxSteps:2,report:async()=>{},approve:async()=>{}},ask,root,join(root,"backup"));
    if(value==="3"){
      assert.match(result,/No changes installed/);
      assert.equal(await get("src/index.ts"),"export const x=1;");
      assert.equal(await get("dist/index.js"),"export const x=1;");
    } else {
      assert.match(result,/Build and tests passed/);
      assert.match(await get("src/index.ts"),/x=2/);
      assert.match(await get("dist/index.js"),/x = 2/);
      const [dir]=await readdir(join(root,"backup"));
      for(const p of ["src/index.ts","dist/index.js"])
        assert.equal(await get(join("backup",dir,p)),"export const x=1;");
      assert.match(await rollback(join(root,"backup"),root),/Rolled back/);
      assert.equal(await get("src/index.ts"),"export const x=1;");
    }
  }
});

test("self repair routes directly and retries compiler failures",{skip:!!process.env.NEURA_REPAIR_TEST},async t=>{
  assert.equal(repairRequest("Improve yourself"),"");
  assert.equal(repairRequest("Please fix yourself, audio cuts out"),"audio cuts out");
  assert.equal(repairRequest("Don't improve yourself"),undefined);
  const root=await mkdtemp(resolve(".repair-test-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const d of ["src","dist","test"]) await mkdir(join(root,d));
  const put=(path,data)=>writeFile(join(root,path),data);
  await put("package.json",'{"type":"module"}');
  await put("tsconfig.json",'{"compilerOptions":{"types":[],"target":"ES2022","outDir":"dist","rootDir":"src"},"include":["src"]}');
  await put("src/index.ts","export const x=1;");
  await put("dist/index.js","export const x=1;");
  await put("test/example.test.mjs",'import {x} from "../dist/index.js"; if(x!==2) throw Error("unexpected value");');
  let calls=0,approvals=0;
  const coder=async(prompt,signal,dir)=>{
    assert.notEqual(dir,root);
    if(calls++) assert.match(prompt,/TS\d+/);
    await writeFile(join(dir,"src/index.ts"),calls===1?"export const x=;":"export const x=2;");
    await writeFile(join(dir,"src/helper.ts"),"export const helper=1;");
    return "updated x";
  };
  const approve=async()=>{
    approvals++;
    assert.equal(await readFile(join(root,"src/index.ts"),"utf8"),"export const x=1;");
  };
  const result=await repair("fix yourself",{feature:true,maxSteps:0,coder,approve,report:async()=>{}},undefined,root,join(root,"backup"));
  assert.match(result,/Build and tests passed/);
  assert.equal(approvals,2);
  assert.match(await readFile(join(root,"dist/helper.js"),"utf8"),/helper/);
  await rollback(join(root,"backup"),root);
  for(const file of ["src/helper.ts","dist/helper.js"])
    await assert.rejects(readFile(join(root,file)),{code:"ENOENT"});
});
