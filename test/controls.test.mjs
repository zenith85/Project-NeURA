import test from "node:test";
import assert from "node:assert/strict";
import {parseControl,followUp} from "../dist/controls.js";
import {windowAction} from "../dist/window.js";

test("follow-ups require recent terminal context",()=>{
 const previous="Moved my terminal to the left.";
 for(const [text,expected] of [["Now the other side.","right"],["Make it a little smaller","narrower"],["Actually, 25% instead.",{percent:25}],["Center it","center"],["minimize it","minimize"]]){
   assert.deepEqual(windowAction(followUp(text,previous)),expected);
   assert.equal(followUp(text,"Here are my skills."),undefined);
 }
 assert.equal(followUp("Don't minimize it",previous),undefined);
});
test("model actions have typed, limited arguments",()=>{
 for(const invalid of [{action:"shell"},{action:"resize",percent:101},{action:"resize",percent:"25"},{action:"codex",task:" "},{action:"photo",yes:true},{action:"hide_skills",task:"run"}])
   assert.throws(()=>parseControl(invalid));
 assert.deepEqual(parseControl({action:"resize",percent:25}),{kind:"window",layout:{percent:25}});
 assert.deepEqual(parseControl({action:"show_skills"}),{kind:"panel",open:true});
});
