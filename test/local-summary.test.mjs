import { test } from "node:test";
import assert from "node:assert/strict";
import { compactView, summarizeOlder } from "../dist/localSummary.js";

function sample(n=8) {
  const h=[{role:"system",content:"PRIVATE SAVED MEMORY"}];
  for(let i=1;i<=n;i++) h.push(
    {role:"user",content:"Workspace: D:\n\nUser request:\n"+i+". Never publish without my approval."},
    {role:"assistant",content:"Draft "+i+" is ready for review. "+"The schedule has been updated for Monday. ".repeat(5)});
  return h;
}
const ok = async () => Response.json({done:true,done_reason:"stop",message:{content:"Drafts ready."}});
test("local summary excludes system, tool data and recent turns; preserves original history",async()=>{
  const h=sample();
  h.splice(2,0,{role:"assistant",content:"",tool_calls:[{}]},{role:"tool",content:"RAW TOOL"});
  const original=structuredClone(h);
  await summarizeOlder(h,async(url,opts)=>{
    assert.equal(url,"http://127.0.0.1:11434/api/chat");
    assert.equal(JSON.parse(opts.body).model,"qwen2.5:7b");
    assert.doesNotMatch(opts.body,/PRIVATE|RAW TOOL|Draft 5/);
    return ok();
  });
  assert.deepEqual(h,original);
  const view=compactView(h);
  assert.equal(view.length,10);
  assert.equal(view[0],h[0]);
  assert.match(view[1].content,/1. Never publish without my approval/);
  assert.deepEqual(view.slice(2),h.slice(-8));
  assert.equal(compactView(original),original);
  h.push(...sample(4).slice(1));
  await summarizeOlder(h,ok);
  assert.equal(compactView(h).length,10);
  assert.match(compactView(h)[1].content,/8. Never publish/);
});
test("offline, incomplete generation and in-flight requests keep full history", async()=>{
  const h=sample();
  await summarizeOlder(h,async()=>{throw Error("offline")});
  assert.equal(compactView(h),h);
  await summarizeOlder(h,async()=>Response.json({done:true,done_reason:"length",message:{content:"partial"}}));
  assert.equal(compactView(h),h);
  let resolve;
  const pending=summarizeOlder(h,()=>new Promise(r=>{resolve=r}));
  assert.equal(compactView(h),h);
  await summarizeOlder(h,ok);
  assert.equal(compactView(h),h);
  resolve(await ok());
  await pending;
  assert.equal(compactView(h).length,10);
});
test("real local Qwen compresses synthetic history",{skip:!process.env.NEURA_QWEN_TEST},async()=>{
  const h=sample();
  await summarizeOlder(h);
  assert.equal(compactView(h).length,10);
  console.log(compactView(h)[1].content);
});
test("image turns stay intact while later text can still compact",async()=>{
  const h=sample(12);
  h[1].images=["image"];
  await summarizeOlder(h,ok);
  assert.equal(compactView(h),h);
  await summarizeOlder(h,ok);
  assert.deepEqual(compactView(h).slice(0,9),h.slice(0,9));
  assert.equal(compactView(h).length,18);
});
