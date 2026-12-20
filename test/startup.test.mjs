import test from "node:test";
import assert from "node:assert/strict";
import {warmup} from "../dist/startup.js";

for (const mode of ["running","stopped","missing","offline"]) {
  test("desktop startup with Ollama "+mode,async()=>{
    let launches=0;
    const states=[];
    const request=async(url,init)=>{
      if(url.endsWith("/version")){
        if(!launches && ["stopped","offline"].includes(mode)) throw Error("offline");
        return Response.json({version:"test"});
      }
      if(mode==="missing") return new Response(null,{status:404});
      const payload=JSON.parse(init.body);
      assert.equal(payload.model,"qwen2.5:7b");
      assert.deepEqual(payload.messages,[]);
      return Response.json({done:true});
    };
    await warmup((...s)=>states.push(s),request,async()=>{
      launches++;
      if(mode==="offline") throw Error("unavailable");
    });
    assert.equal(launches,Number(["stopped","offline"].includes(mode)));
    assert.equal(states.at(-1)[1],mode==="missing"?"Missing model":mode==="offline"?"Not loaded · continuing":"Loaded");
  });
}
