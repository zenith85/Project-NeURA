import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {libraryAction,saveSkill,undoSkill,draftSkill,showPanel} from "../dist/library.js";
import {registerFeature,rollback} from "../dist/features.js";

test("built-in skill list includes offline object recognition with setup guidance",async()=>{
 const logs=[];
 const original=console.log;
 console.log=(message)=>logs.push(String(message));
 try { await showPanel([],[],"Ready"); }
 finally { console.log=original; }
 assert.match(logs.join("\\n"),/Object recognition.*approved photo offline.*object-recognition\/README\.md/i);
});

test("direct voice commands",()=>{
 for(const query of ["What skill do you know?","Show the panel","Show me your skills","Open the skill list panel","Neura, show the skill list."])
   assert.equal(libraryAction(query)?.kind,"show",query);
 assert.equal(libraryAction("Hide the panel.")?.kind,"hide");
 assert.equal(libraryAction("Add a new skill for organizing photos").topic,"organizing photos");
 assert.equal(libraryAction("Add a feature to count words").topic,"count words");
 for(const request of ["Implement a new feature to save notes","Please add silent translation mode","I want you to create a feature for NeURA to export notes"])
   assert.equal(libraryAction(request)?.kind,"feature",request);
 for(const query of ["Don't hide the panel","How can I add a feature to this app?","close the window","learn about clouds"])
   assert.equal(libraryAction(query),undefined);
});
test("skill validation and rollback protect manual edits",async t=>{
 const dir=await mkdtemp(join(tmpdir(),"library-"));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const skill={name:"Notes",description:"Review",body:"Review the notes and summarize the important points."};
 await assert.rejects(draftSkill("notes","mock",undefined,async()=>({content:"{}"})),/Invalid/);
 await saveSkill(dir,skill);
 assert.match(await undoSkill(dir),/Archived Notes/);
 const file=await saveSkill(dir,skill);
 await writeFile(file,"manual");
 await assert.rejects(undoSkill(dir),/edited/);
 const backup=join(dir,"before-123");
 await mkdir(join(backup,"src"),{recursive:true});
 await mkdir(join(dir,"src"));
 const target=join(dir,"src/index.ts");
 await writeFile(join(backup,"src/index.ts"),"original");
 await registerFeature(backup,"example",new Map([["src/index.ts","new"]]),dir);
 await writeFile(target,"manual");
 await assert.rejects(rollback(dir,dir),/changed/);
 await writeFile(target,"new");
 await rollback(dir,dir);
 assert.equal(await readFile(target,"utf8"),"original");
});

test("spoken panel requests use recent context",()=>{
 for(const phrase of ["Well, show the panel.","Can you open your list of skills?","Show the panel skills.","Okay, could you please pull up your skills?"])
   assert.equal(libraryAction(phrase)?.kind,"show",phrase);
 assert.equal(libraryAction("Open it.","I have a skill panel.")?.kind,"show");
 assert.equal(libraryAction("Hide it.","Here are my skills. Take a look at the panel.")?.kind,"hide");
 for(const phrase of ["Open it.","Don't show the panel.","When I say show the panel, open it.","Show the control panel."])
   assert.equal(libraryAction(phrase),undefined);
});
