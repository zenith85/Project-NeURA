import test from "node:test";
import assert from "node:assert/strict";
import {languageCommand,flip,wave} from "../dist/voiceUI.js";
test("only explicit English and Korean commands change replies",()=>{
  for(const cmd of ["Speak Korean","Hey Echo, switch to Korean.","/language ko","한국어로 말해 줘"]) assert.equal(languageCommand(cmd),"ko");
  for(const cmd of ["Speak English","영어로 바꿔줘","/language english"]) assert.equal(languageCommand(cmd),"en");
  for(const cmd of ["Speak Arabic","Teach me Korean","안녕하세요"]) assert.equal(languageCommand(cmd),undefined);
});
test("transcript keeps stable characters and settles on corrections",()=>{
  assert.ok(flip("a dog","a cat",0).startsWith("a "));
  assert.equal(flip("안녕","안녕하세요",5),"안녕하세요");
  assert.equal(wave(0,1,20),"▁".repeat(20));
  assert.notEqual(wave(.8,1,20),wave(.8,2,20));
});
