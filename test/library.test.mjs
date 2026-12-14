import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {libraryAction,saveSkill,undoSkill,draftSkill} from "../dist/library.js";
import {registerFeature,rollback} from "../dist/features.js";

test("direct voice commands",()=>{
 for(const query of ["What skill do you know?","Show the panel","Show me your skills","Open the skill list panel","Neura, show the skill list."])
   assert.equal(libraryAction(query)?.kind,"show",query);
 assert.equal(libraryAction("Hide the panel.")?.kind,"hide");
 assert.equal(libraryAction("Add a new skill for organizing photos").topic,"organizing photos");
 assert.equal(libraryAction("Add a feature to count words").topic,"count words");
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
