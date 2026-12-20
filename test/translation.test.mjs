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
