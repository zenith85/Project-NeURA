import test from "node:test";
import assert from "node:assert/strict";
import {sessionFor,ActionLog,localSequence,codexRequest} from "../dist/agent.js";
import {parseControl} from "../dist/controls.js";
import {rememberRequest} from "../dist/localActions.js";

test("compound actions are fully parsed before execution",()=>{
 assert.deepEqual(localSequence("Move your terminal to the right and then make it occupy 25% of the screen."),[
   {action:"right"},{action:"resize",percent:25}
 ]);
 assert.deepEqual(localSequence("Show the panel and minimize your window"),[{action:"show_skills"},{action:"minimize"}]);
 for(const phrase of ["Don't open the panel and minimize your window","Show the panel and explain the voice settings","Hide the panel and take a photo","Move the terminal left and delete files"])
   assert.equal(localSequence(phrase),undefined,phrase);
});

test("observations come from actual results, are scoped, and expire for ambiguous followups",()=>{
 const history=[],session=sessionFor(history);
 const smaller=parseControl({action:"narrower"});
 session.record(smaller,"I couldn't position my terminal.");
 assert.equal(session.shortcut("a little more"),undefined);
 session.record(smaller,"Resized my terminal to be narrower.");
 assert.deepEqual(sessionFor(history).shortcut("a little more"),{action:"narrower"});
 assert.deepEqual(session.shortcut("the other way"),{action:"wider"});
 assert.deepEqual(session.shortcut("Go back to how you were."),{action:"undo_window"});
 assert.equal(sessionFor([]).shortcut("again"),undefined);
 session.loseFocus();
 assert.equal(session.shortcut("again"),undefined);
 session.record(parseControl({action:"hide_skills"}),"Skill List hidden.");
 assert.deepEqual(session.shortcut("Bring it back"),{action:"show_skills"});
 assert.equal(session.shortcut("minimize it"),undefined);
});

test("unfinished requests survive interruptions and hand off only the user task and step labels",()=>{
 const history=[],session=sessionFor(history);
 const task="Improve the voice controls";
 rememberRequest(history,task);
 session.suspend(task,"interrupted",["read_file returned","edit_file failed"]);
 assert.equal(session.resume("Try again."),task);
 assert.equal(session.resume("What time is it?"),undefined);
 assert.match(codexRequest("Let's use Codex.",history).task,/Improve the voice controls.*\nPrior attempts: read_file returned/);
 assert.equal(codexRequest("Use Codex to test something else",history).task,"test something else");
 session.clearPending();
 assert.equal(session.resume("Continue"),undefined);
 const fresh=[];
 sessionFor(fresh).requestedCodexTask=true;
 assert.equal(codexRequest("Yes, I confirm.",fresh).task,"");
 assert.equal(codexRequest("Fix the panel",fresh).task,"Fix the panel");
 assert.equal(codexRequest("Cancel",fresh),undefined);
});

test("Codex resolves a short follow-up without copying assistant text",()=>{
 const history=[];
 rememberRequest(history,"The skills panel clips the last item");
 rememberRequest(history,"Fix it.");
 rememberRequest(history,"Yes, I confirm.");
 assert.equal(codexRequest("Use Codex.",history).task,"The skills panel clips the last item\nFollow-up request: Fix it.");
 rememberRequest(history,"Cancel");
 assert.equal(codexRequest("Use Codex.",history).task,"");
});

test("recovery reports verified controls without leaking file data or replaying effects",()=>{
 const log=new ActionLog();
 const panel={action:"show_skills"};
 assert.equal(log.duplicate("neura_control",panel),false);
 log.add("neura_control",panel,"Skills printed in terminal.");
 assert.equal(log.duplicate("neura_control",panel),true);
 assert.equal(log.fallback(),"Skills printed in terminal.");
 log.add("read_file",{},"private file body");
 assert.doesNotMatch(log.fallback(),/private file body/);
 assert.match(log.fallback(),/read_file returned/);
 assert.equal(log.duplicate("neura_control",{action:"photo"}),false);
 assert.equal(log.duplicate("neura_control",{action:"photo"}),true);
});
