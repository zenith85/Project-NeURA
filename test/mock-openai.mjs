import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const realFetch = globalThis.fetch;
let params;
const originalSpawn=cp.spawn;
cp.spawn = (bin, args, options) => {
  if(args.includes("--skip-git-repo-check")){
    return originalSpawn(process.execPath,["-e",`process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'CODEX_FIXTURE_OK'}})))`],options);
  }
  if(args.includes("--fixture-stdio")) return originalSpawn(bin,args,options);
  if(bin==="powershell.exe" && args.at(-1).includes("GetFolderPath('DesktopDirectory')"))
    return originalSpawn(bin,args,options);
  params = new URL(args.at(-1)).searchParams;
  assert.match(params.get("ext_agent_host_id"), /^urn:uuid:[a-f0-9-]{36}$/);
  const callback = new URL(params.get("redirect_uri"));
  callback.search = new URLSearchParams({
    state: params.get("state"),
    code: "mock",
    client_id: "test-client",
  });
  void realFetch(callback);
  return {
    on() {
      return this;
    },
    unref() {},
  };
};
const exec = cp.execFile;
cp.execFile = function(bin,args,...rest) {
  if (bin === "powershell.exe" && args.at(-1).includes("CopyFromScreen")) {
    args = [...args];
    args[args.length-1] = args.at(-1).replace(/^.*CopyFromScreen.*$/m, "$g.Clear([Drawing.Color]::Blue)");
    assert.ok(!args.at(-1).includes("CopyFromScreen"));
  }
  return exec(bin,args,...rest);
};
cp.execFile[Symbol.for("nodejs.util.promisify.custom")] = (...args) => new Promise((resolve,reject) =>
  cp.execFile(...args,(err,stdout,stderr) => err ? reject(err) : resolve({stdout,stderr})));
syncBuiltinESMExports();
globalThis.fetch = async (url, opts) => {
  const path = new URL(url).pathname;
  if (path === "/.well-known/jwks.json")
    return Response.json({ keys: [await exportJWK(publicKey)] });
  if (path === "/api/accounts/oauth/token") {
    assert.equal(
      createHash("sha256")
        .update(opts.body.get("code_verifier"))
        .digest("base64url"),
      params.get("code_challenge"),
    );
    const id_token = await new SignJWT({ nonce: params.get("nonce") })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject("test")
      .setAudience("test-client")
      .setIssuer("https://auth.openai.com")
      .setExpirationTime("1h")
      .sign(privateKey);
    return Response.json({
      id_token,
      scope: params.get("scope"),
      access_token: "fake-token",
      refresh_token: "mock-refresh",
      expires_in: 3600,
    });
  }
  assert.equal(opts.headers.Authorization, "Bearer fake-token");
  if (path === "/v1/models")
    return Response.json({
      models: [{ visibility: "list", slug: "mock", display_name: "Test" },
        { visibility: "list", slug: "second", display_name: "Second" }],
    });
  assert.equal(path, "/v1/responses");
  const body = JSON.parse(opts.body);
  assert.equal(body.store, false);
  if(body.input.at(-1).content?.includes("Add something to the interpreter fixture")){
    const output=[{type:"function_call",name:"develop_neura",call_id:"incomplete",arguments:JSON.stringify({kind:"feature",task:"The user has not specified what feature. Ask what specific capability or change they'd like added; do not modify anything yet."})}];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if(body.input.at(-1).content?.includes("Debug the parser fixture")){
    const output=[{type:"function_call",name:"delegate_codex",call_id:"delegate",arguments:JSON.stringify({task:"Debug the parser fixture and run its tests."})}];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if(process.env.NEURA_TEST_TRANSLATION || body.input.at(-1).content?.includes("Activate the mystery panel")){
    const voice=!!process.env.NEURA_TEST_TRANSLATION;
    assert.equal(body.tools.some(t=>t.name==="develop_neura"),false);
    if(voice){
      assert.match(body.input.at(-1).content,/interpret our conversation/);
      assert.ok(body.tools.some(t=>t.name==="start_translation"));
      assert.doesNotMatch(JSON.stringify(body.input),/Take a photo\./);
    }
    const output=[{type:"function_call",name:"develop_neura",call_id:"wrong",arguments:JSON.stringify({kind:"feature",task:"build a panel"})}];
    if(voice) output.push({type:"function_call",name:"start_translation",call_id:"mode",arguments:"{}"});
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if(body.input.at(-1).content==="write test notes") {
    const text=JSON.stringify({name:"Test notes",description:"Organize test notes",body:"Read the supplied notes and group observations by topic. Check that each observation is included."});
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output:[{type:"message",content:[{text}]}]}})+"\n");
  }
  if (body.input.at(-1).content?.includes("recover empty response") && body.input[0].role!=="developer")
    return new Response('data: {"type":"response.completed","response":{"output":[]}}\n');
  if (body.input.at(-1).content?.includes("recover empty response"))
    return new Response('data: {"type":"response.completed","response":{"output":[{"type":"message","content":[{"text":"Recovered reply"}]}]}}\n');
  if(body.input.at(-1).content?.includes("silent recovery check")){
    assert.ok(body.tools.some(t=>t.name==="read_file"));
    const output=body.input[0].role!=="developer"?[]:[{type:"message",content:[{text:"TEXT_RECOVERED"}]}];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if (body.input.at(-1).content?.includes("empty retry test"))
    return new Response('data: {"type":"response.completed","response":{"output":[]}}\n');
  const answer = text => new Response("data: " + JSON.stringify({type:"response.completed",
    response:{output:[{type:"message",content:[{text}]}]}}) + "\n");
  assert.ok(!body.tools.find(t=>t.name==="neura_control")?.parameters.properties.action.enum.includes("codex"));
  const promise=body.input.find(i=>typeof i.content==="string" && i.content.includes("Check the promise fixture"));
  if(promise){
    if(body.input.at(-1).type==="function_call_output"){
      assert.match(body.input.at(-1).output,/LOCAL_TOOL_RESULT/);
      return answer("ACTION_VERIFIED");
    }
    if(!body.input.at(-1).content.includes("only announced work") || promise.content.includes("stuck"))
      return answer("I’ll look for the fixture now.");
    const output=[{type:"function_call",name:"read_file",call_id:"check",arguments:'{"path":"example.txt"}'}];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if(body.input.some(i=>i.content?.includes("native workspace trial"))){
    const results=body.input.filter(i=>i.type==="function_call_output");
    if(results.length){
      assert.deepEqual(results.map(r=>r.call_id),["read","find","list","edit","verify"]);
      assert.match(results[0].output,/line 220/);
      assert.doesNotMatch(results[0].output,/line 221/);
      assert.match(results[1].output,/large.txt:220:/);
      assert.match(results[2].output,/large.txt/);
      assert.match(results[3].output,/Modified/);
      assert.match(results[4].output,/UPDATED/);
      return answer("WORKSPACE_VERIFIED");
    }
    const path="large.txt";
    const output=[
      ["read","read_file",{path,line:220,limit:1}],
      ["find","search",{path,query:"line 220"}],
      ["list","list_files",{}],
      ["edit","edit_file",{path,find:"line 220",replace:"UPDATED"}],
      ["verify","read_file",{path,line:220,limit:1}]
    ].map(([call_id,name,args])=>({type:"function_call",name,call_id,arguments:JSON.stringify(args)}));
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if(body.input.some(i=>i.content?.includes("native MCP trial"))){
    const tool=body.tools.find(t=>t.name?.startsWith("mcp_local_echo_"));
    assert.ok(tool);
    const result=body.input.find(i=>i.type==="function_call_output");
    if(result){
      assert.equal(result.output,"MCP_RESULT_check");
      return answer("MCP_VERIFIED");
    }
    const output=[{type:"function_call",name:tool.name,call_id:"echo",arguments:'{"value":"check"}'}];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if(body.input.some(i=>i.content?.includes("inline call trial"))){
    if(body.input.at(-1).type==="function_call_output"){
      assert.match(body.input.at(-1).output,/LOCAL_TOOL_RESULT/);
      return answer("RECOVERY_VERIFIED");
    }
    if(body.input.at(-1).content.includes("did not run")){
      const output=[{type:"function_call",name:"read_file",call_id:"retry",arguments:'{"path":"example.txt"}'}];
      return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
    }
    return answer('Checking.{"action":"powershell","args":{"command":"LEAK_SENTINEL"}}');
  }
  if(body.input.some(i=>i.content?.includes("make that a routine you remember"))){
    assert.ok(body.tools.some(t=>t.name==="develop_neura"));
    if(body.input.at(-1).type==="function_call_output"){
      assert.match(body.input.at(-1).output,/I learned Test notes/);
      return answer("LEARNED_ROUTINE");
    }
    const output=[{type:"function_call",name:"develop_neura",call_id:"learn1",arguments:JSON.stringify({kind:"learn",task:"write test notes"})}];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if(body.input.some(i=>i.content?.includes("workspace navigation trial"))){
    assert.ok(body.tools.some(t=>t.name==="change_workspace"));
    const target=body.input.at(-1).content?.includes("resolve desktop")?"@desktop":process.env.NEURA_TEST_FOLDER;
    const results=body.input.filter(i=>i.type==="function_call_output");
    const actions=[
      ["change_workspace",{path:target}],
      ["write_file",{path:"nested/check.txt",content:"folder verified"}],
      ["shell",{command:process.platform==="win32"?"type nested\\check.txt":"cat nested/check.txt"}]
    ];
    if(results.length===3){
      assert.match(results[2].output,/folder verified/);
      return answer("WORKSPACE_OK");
    }
    if(results.length) assert.ok(results[0].output.includes(target),results[0].output);
    const [name,args]=actions[results.length];
    const output=[{type:"function_call",name,call_id:"nav"+results.length,arguments:JSON.stringify(args)}];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if (body.input.at(-1).content?.[0]?.type === "input_image") {
    assert.deepEqual(body.tools, []);
    assert.match(body.input.at(-1).content?.[0].image_url, /^data:image\/jpeg;base64,\/9j/);
    assert.doesNotMatch(JSON.stringify(body.input), /violet notebooks/);
    return answer("SCREEN_OK");
  }
  if (body.input.at(-1).content?.includes("check saved preference"))
    return answer(JSON.stringify(body.input).includes("violet notebooks") ? "FOUND_NOTE" : "NO_NOTE");
  assert.match(JSON.stringify(body.input), /You have an animated digital face/);
  assert.ok(body.tools.some((t) => t.name === "read_file"));
  assert.deepEqual(body.tools.filter(t => t.type === "web_search" || t.name === "web_search"),
    [{type: "web_search", external_web_access: true}]);
  if(body.input.some(i=>typeof i.content==="string" && i.content.includes("Actually go back to the other one"))){
    const context=JSON.stringify(body.input);
    assert.match(context,/Speak Korean/);
    if(body.input.at(-1).type==="function_call_output"){
      assert.match(body.input.at(-1).output,/Saved English/);
      assert.match(context,/Reply exclusively in English/);
      return answer("CONTEXT_SWITCH_OK");
    }
    assert.match(context,/Reply exclusively in Korean/);
    assert.ok(body.tools.some(t=>t.name==="set_reply_language"));
    const output=[{type:"function_call",name:"set_reply_language",call_id:"lang1",arguments:'{"language":"en"}'}];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if (body.input.at(-1).content?.includes("latest Node release")) {
    await new Promise((_, reject) => opts.signal.addEventListener("abort", () => {
      console.log("WEB SEARCH INTERRUPTED");
      reject(opts.signal.reason);
    }, {once: true}));
  }
  if (body.input.at(-1).content?.includes("weather in Seoul")) {
    const output = [
      { type: "web_search_call", status: "completed" },
      { type: "message", content: [{ text: "Cloudy in Seoul.", annotations: [
        { type: "url_citation", url: "https://example.org/weather" }
      ] }] }
    ];
    return new Response("data: " + JSON.stringify({type:"response.completed", response:{output}}) + "\n");
  }
  if(body.input.some(i=>typeof i.content==="string" && i.content.includes("show my toolbox without a final response"))){
    const output=body.input.some(i=>i.type==="function_call_output") ? [] : [{
      type:"function_call",name:"neura_control",call_id:"panel_once",arguments:JSON.stringify({action:"show_skills"})
    }];
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  if(body.input.some(i=>typeof i.content==="string" && /bring my toolbox back/.test(i.content))){
    const control=body.tools.find(t=>t.name==="neura_control");
    assert.ok(control.parameters.properties.action.enum.includes("show_skills"));
    const results=body.input.filter(i=>i.type==="function_call_output");
    if(results.length){
      assert.match(results[0].output,/Skills printed/);
      assert.match(results[1].output,/interactive Windows terminal/);
      return answer("CONTROL_RESULTS_VERIFIED");
    }
    const actions=[{action:"show_skills"},{action:"resize",percent:25}];
    const output=actions.map((args,i)=>({type:"function_call",name:"neura_control",call_id:"control_"+i,arguments:JSON.stringify(args)}));
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output}})+"\n");
  }
  const result = body.input.find((i) => i.type === "function_call_output");
  if (result) {
    assert.match(result.output, /LOCAL_TOOL_RESULT/);
    assert.equal(result.call_id, "call_test");
  }
  const output = result
    ? [{ type: "message", content: [{ text: "NEURA_TOOL_OK" }] }]
    : [
        {
          type: "function_call",
          call_id: "call_test",
          name: "read_file",
          arguments: JSON.stringify({ path: "example.txt" }),
        },
      ];
  return new Response(
    "data: " +
      JSON.stringify({ type: "response.completed", response: { output } }) +
      "\n\n",
  );
};
