import test from "node:test";
import assert from "node:assert/strict";
import {localAction,resolveLocal,rememberRequest,forgetRequest} from "../dist/localActions.js";

test("only direct photo requests reach confirmation",()=>{
 for(const text of ["/photo","I want you to take a picture.","Can you take a photo of me?","Neura, snap a selfie."])
   assert.equal(localAction(text)?.kind,"photo",text);
 for(const text of ["Can you control the laptop camera?","Can you see me?","Don't take a picture","Explain /photo","What about Codex?","Don't use Codex to fix it"])
   assert.equal(localAction(text),undefined,text);
});
test("Codex task preserves code and punctuation",()=>{
 for(const text of ["Use Codex to fix tests","/codex fix tests","Ask Codex to fix tests"])
   assert.deepEqual(localAction(text),{kind:"codex",task:"fix tests"});
 assert.equal(localAction("/codex Check $HOME & 'hello'.").task,"Check $HOME & 'hello'.");
});

test("Codex can recover the request after voice removes an empty turn",()=>{
 const session=[];
 rememberRequest(session,"Fix the layout bug.");
 rememberRequest(session,"Yes, I confirm.");
 for(const text of ["Use Codex.","Okay, use codecs for that.","Use Codex to fix it.","Pass this to Codex.","Just use Codex instead."])
   assert.deepEqual(resolveLocal(text,session),{kind:"codex",task:"Fix the layout bug."},text);
 assert.equal(resolveLocal("Use Codex.",[]).task,"");
 assert.equal(resolveLocal("Use Codex to fix tests",session).task,"fix tests");
 assert.equal(resolveLocal("Don't use Codex",session),undefined);
 forgetRequest(session);
 assert.equal(resolveLocal("Use Codex",session).task,"");
});
test("Whisper Codex variants",()=>{
 for(const text of ["Use codecs. Use codecs.","Use codex.","Use Code X!"])
   assert.deepEqual(localAction(text),{kind:"codex",task:""});
 assert.deepEqual(localAction("Use codecs to be able to minimize your terminal window."),{kind:"codex",task:"be able to minimize your terminal window."});
 assert.equal(localAction("Yes, I confirm."),undefined);
});
