import test from "node:test";
import assert from "node:assert/strict";
import {TranslationMode} from "../dist/translation.js";

test("translation consumes commands locally until stopped",async()=>{
  const replies=[], inputs=[];
  const mode=new TranslationMode(async(...args)=>{replies.push(args)},()=>replies.push(["closed"]));
  const worker={prepareTranslation:async()=>"",translate:async text=>{
    inputs.push(text);
    return ["ko","사진을 찍어 주세요."];
  }};
  assert.equal(await mode.handle("Start translation mode.",worker),true);
  await mode.handle("English and Spanish",worker);
  assert.match(replies.at(-1)[0],/supports/);
  await mode.handle("한국어와 영어",worker);
  assert.match(replies.at(-1)[0],/ready/);
  await mode.handle("Take a photo",worker);
  assert.deepEqual(inputs,["Take a photo"]);
  assert.equal(replies.at(-1)[3],"ko");
  assert.ok(await mode.handle("Stop translation mode!",worker));
  assert.equal(await mode.handle("Hello",worker),false);
});

test("missing models keep speech in pair selection until cancelled",async()=>{
  const replies=[];
  const mode=new TranslationMode(async text=>{replies.push(text)},()=>{});
  const worker={prepareTranslation:async()=>{throw Error()}};
  for(const text of ["Translation mode","English and Korean."])
    assert.ok(await mode.handle(text,worker));
  assert.match(replies.at(-1),/translation:install/);
  assert.ok(mode.enabled);
  await mode.handle("Cancel",worker);
  assert.ok(!mode.enabled);
});

test("Whisper activation variants stay local and ask for a pair",async()=>{
  for(const text of ["Activate Translation Node.", "Activate translation mode!", "Start translation node",
    "Hey Neura, could you please turn on the translation mode?", "Translation node"]){
    const replies=[];
    const mode=new TranslationMode(async message=>{replies.push(message)},()=>{});
    const worker={prepareTranslation:async()=>""};
    assert.equal(await mode.handle(text,worker),true,text);
    assert.match(replies[0],/Which two languages/);
    await mode.handle("English, Korean.",worker);
    assert.match(replies[1],/ready/);
    assert.ok(await mode.handle("Deactivate Translation Node.",worker));
    assert.equal(mode.enabled,false);
    assert.equal(await mode.handle("Build a translation node.",worker),false);
  }
});

test("text-only translation requests select the silent microphone workflow",async()=>{
  const {silentTranslationRequest}=await import("../dist/translation.js");
  for(const prompt of ["Start silent translation mode.", "Activate text-only translation node","/translate"])
    assert.ok(silentTranslationRequest(prompt));
  assert.equal(silentTranslationRequest("Can you build a silent translation mode?"),false);
  assert.equal(silentTranslationRequest("Explain Silent Translation Mode."),false);
});
