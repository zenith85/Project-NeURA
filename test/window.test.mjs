import test from "node:test";
import assert from "node:assert/strict";
import {windowAction} from "../dist/window.js";
import {consume, EmptyReply} from "../dist/chatgpt.js";

test("only explicit terminal layout commands",()=>{
  assert.equal(windowAction("Can you align your CMD screen to the left?"),"left");
  assert.equal(windowAction("Move the C M D window to the right side."),"right");
  assert.equal(windowAction("Please center this window"),"center");
  assert.equal(windowAction("Maximize the terminal"),"maximize");
  for(const text of ["Don't move the window left","How can I move the window left?", "Move Chrome left","move the window left and exit"])
    assert.equal(windowAction(text),undefined);
});
test("empty completions are distinct from interrupted streams",async()=>{
  for(const output of [[],[{type:"reasoning"}],[{type:"message",content:[{text:" "}]}]])
    await assert.rejects(consume(new Response("data: "+JSON.stringify({type:"response.completed",response:{output}}))),EmptyReply);
});
