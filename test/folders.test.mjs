import test from "node:test";
import assert from "node:assert/strict";
import {folderRequest,folderAction} from "../dist/folders.js";

test("Desktop requests and follow-ups",()=>{
  assert.deepEqual(folderRequest("Create a folder named test on the desktop."),{operation:"create",path:"@desktop/test"});
  for(const operation of ["open","close"]){
    assert.deepEqual(folderRequest(operation+" it","C:/example"),{operation,path:"C:/example"});
    assert.equal(folderRequest(operation+" it"),undefined);
  }
  for(const text of ["don't close it","open it and close it","create a folder named ../test on my desktop","how do I open it?"])
    assert.equal(folderRequest(text,"C:/example"),undefined);
});
test("folder approval can stop actions",{skip:process.platform!=="win32"},async()=>{
  await assert.rejects(folderAction("create","example",process.cwd(),async()=>{throw Error("Declined")}),/Declined/);
});

test("spoken Desktop checks resolve without model calls",()=>{
  for(const prompt of ["Locate folder named Test on desktop.","Could you search for a folder called Test on my Desktop?","Can you see a folder named Test on desktop?","There is a folder called Test on Desktop. Do you see it?","There is a folder named Test on my desktop."])
    assert.deepEqual(folderRequest(prompt),{operation:"exists",path:"@desktop/Test"});
  assert.equal(folderRequest("Can you show the path of the desktop?").operation,"path");
  assert.equal(folderRequest("Yes, check the desktop contents, come on!").operation,"list");
  assert.equal(folderRequest("Did you find it?","C:/Test").path,"C:/Test");
  assert.equal(folderRequest("Did you find it?"),undefined);
  assert.equal(folderRequest("Do you see it? Yes or no?","C:/Test").path,"C:/Test");
  assert.equal(folderRequest("Can you see a folder named ../test on desktop?"),undefined);
});

test("existence checks distinguish files and missing directories",{skip:process.platform!=="win32"},async()=>{
  const check=name=>folderAction("exists",name,process.cwd(),async()=>assert.fail());
  assert.match((await check("src")).result,/^Yes/);
  for(const name of ["package.json","missing-neura-example-folder"]) assert.match((await check(name)).result,/^No/);
});
