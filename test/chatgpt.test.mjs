import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { consume } from "../dist/chatgpt.js";

test("browser consent and NeURA's own tool loop with a simulated OpenAI service", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "neura-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const mock = new URL("./mock-openai.mjs", import.meta.url).href;
  const destination=mkdtempSync(join(process.cwd(),".neura navigation-"));
  t.after(()=>rmSync(destination,{recursive:true,force:true}));
  let input = "";
  const run = (...args) =>
    spawnSync(process.execPath, ["--import", mock, cli, ...args], {
      cwd: dir,
      encoding: "utf8",
      timeout: 20000,
      input,
      env: {
        ...process.env,
        NEURA_TEST_FOLDER:destination,
        USERPROFILE: dir,
        HOME: dir,
        NEURA_PROVIDER: "chatgpt",
      },
    });
  writeFileSync(join(dir, "example.txt"), "LOCAL_TOOL_RESULT");
  const login = run("login");
  assert.equal(login.status, 0, login.stderr);
  for(const suffix of [""," stuck"]){
    const check=run("run","Check the promise fixture"+suffix);
    assert.match(check.stdout,suffix?/didn.t run a tool/:/ACTION_VERIFIED/,check.stdout+check.stderr);
    assert.doesNotMatch(check.stdout,/look for the fixture/);
  }
  const retry=run("run","inline call trial");
  assert.match(retry.stdout,/RECOVERY_VERIFIED/,retry.stdout+retry.stderr);
  assert.doesNotMatch(retry.stdout,/LEAK_SENTINEL/);
  assert.equal(run("config","set","autoApprove","true").status,0);
  const saved=run("run","/agent check tests");
  assert.match(saved.stdout,/NEURA_TOOL_OK/,saved.stderr+saved.stdout);
  assert.doesNotMatch(saved.stdout,/Let NeURA work|\[y\/N\]/);
  assert.equal(run("config","set","autoApprove","false").status,0);
  const config = readFileSync(join(dir, ".neura", "config.json"), "utf8");
  assert.equal(JSON.parse(config).provider, "chatgpt");
  assert.ok(!config.includes("fake-token"));
  input="n\n";
  if(process.platform==="win32" && !process.env.NEURA_REPAIR_TEST){
    mkdirSync(join(dir,"Desktop"),{recursive:true});
    const desktop=run("run","workspace navigation trial resolve desktop");
    assert.match(desktop.stdout,/Work in [A-Za-z]:.*for this session/,desktop.stdout+desktop.stderr);
    assert.match(desktop.stdout,/Cancelled/);
  }
  const deniedNav=run("run","workspace navigation trial");
  assert.match(deniedNav.stdout,/Cancelled/);
  input="";
  const nav=run("run","workspace navigation trial","--yes");
  assert.match(nav.stdout,/WORKSPACE_OK/,nav.stdout+nav.stderr);
  assert.equal(readFileSync(join(destination,"nested","check.txt"),"utf8"),"folder verified");
  input="Speak Korean\nActually go back to the other one\n/exit\n";
  const switched=run();
  assert.match(switched.stdout,/CONTEXT_SWITCH_OK/,switched.stderr+switched.stdout);
  assert.equal(JSON.parse(readFileSync(join(dir,".neura","config.json"),"utf8")).language,"en");
  input="";
  assert.match(run("Remember that I like violet notebooks.").stdout, /Saved as memory/);
  assert.match(run("/memories").stdout, /violet notebooks/);
  assert.match(run("check saved preference").stdout, /FOUND_NOTE/);
  if (process.platform === "win32") {
    const screen = run("What's on my screen?");
    assert.match(screen.stdout, /SCREEN_OK/, screen.stderr + screen.stdout);
  }
  assert.match(run("Forget memory one.").stdout, /Memory removed/);
  assert.match(run("check saved preference").stdout, /NO_NOTE/);
  const result = run("run", "Inspect example.txt");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /NEURA_TOOL_OK/);
  const routine=run("run","For test notes, make that a routine you remember","--yes");
  assert.match(routine.stdout,/LEARNED_ROUTINE/,routine.stdout+routine.stderr);
  input="y\n";
  run("run","undo last skill");
  input="";
  const learned=run("run","Learn how to write test notes","--yes");
  assert.match(learned.stdout,/I learned Test notes/,learned.stderr+learned.stdout);
  assert.match(run("run","What skills do you know?").stdout,/Test notes  Organize test notes/);
  assert.match(run("run","Hide the panel").stdout,/Skill List hidden/);
  const fallback=run("run","show my toolbox without a final response");
  assert.equal(fallback.status,0,fallback.stderr);
  assert.equal((fallback.stdout.match(/^Skill List$/gm)??[]).length,1,fallback.stdout);
  assert.match(fallback.stdout,/Skills printed in terminal/);
  assert.equal((fallback.stderr.match(/Retrying once/g)??[]).length,0);
  const controls=run("run","bring my toolbox back and give the terminal a quarter of the display");
  assert.match(controls.stdout,/CONTROL_RESULTS_VERIFIED/,controls.stderr+controls.stdout);
  input="n\n";
  const incomplete=run("run","Add something to the interpreter fixture");
  assert.match(incomplete.stdout,/What should the new feature do/,incomplete.stdout+incomplete.stderr);
  assert.doesNotMatch(incomplete.stdout,/Let Codex|develop_neura|install if tests pass/);
  const invalid=run("run","Activate the mystery panel","--yes");
  assert.match(invalid.stdout,/Which existing feature/,invalid.stderr+invalid.stdout);
  assert.doesNotMatch(invalid.stdout,/temporary copy|Skill List|Let Codex/);
  const delegate=run("run","Debug the parser fixture");
  assert.match(delegate.stdout,/Let Codex CLI edit and run commands .*Debug the parser fixture and run its tests/,delegate.stdout);
  assert.match(delegate.stdout,/Cancelled/);
  assert.doesNotMatch(delegate.stdout,/Codex is working/);
  if(process.platform==="win32") writeFileSync(join(dir,"codex.exe"),"mock");
  for(const task of ["Debug the parser fixture","/codex check tests"]){
    const auto=spawnSync(process.execPath,["--import",mock,cli,"run",task,"--yes"],{
      cwd:dir,encoding:"utf8",input:"",timeout:12000,
      env:{...process.env,PATH:dir+(process.platform==="win32"?";":":")+process.env.PATH,
        USERPROFILE:dir,HOME:dir,NEURA_PROVIDER:"chatgpt"}
    });
    assert.match(auto.stdout,/CODEX_FIXTURE_OK/,auto.stdout+auto.stderr);
    assert.doesNotMatch(auto.stdout,/Let Codex|\[y\/N\]/);
  }
  const declined=run("run","/agent check tests");
  input="";
  assert.match(declined.stdout,/Let NeURA work/);
  assert.doesNotMatch(declined.stdout,/Skill List|Codex is working/);
  input="y\n";
  const accepted=run("run","/agent check tests","--yes");
  assert.doesNotMatch(accepted.stdout,/Let NeURA work|\[y\/N\]/);
  assert.match(accepted.stdout,/NEURA_TOOL_OK/,accepted.stderr+accepted.stdout);
  writeFileSync(join(dir,"large.txt"),Array.from({length:1000},(_,i)=>"line "+(i+1)).join("\n"));
  const workspace=run("run","native workspace trial","--yes");
  assert.match(workspace.stdout,/WORKSPACE_VERIFIED/,workspace.stderr+workspace.stdout);
  assert.equal(readFileSync(join(dir,"large.txt"),"utf8").split("\n")[219],"UPDATED");
  const mcpFile=join(dir,".neura","mcp.json");
  writeFileSync(mcpFile,JSON.stringify({mcpServers:{local:{command:process.execPath,args:[fileURLToPath(new URL("./mock-mcp.mjs",import.meta.url)),"--fixture-stdio"]}}}));
  const mcp=run("run","native MCP trial","--yes");
  assert.doesNotMatch(mcp.stdout,/\[y\/N\]/);
  assert.match(mcp.stdout,/MCP_VERIFIED/,mcp.stdout+mcp.stderr);
  rmSync(mcpFile);
  input="";
  const recovered = run("run","recover empty response");
  assert.match(recovered.stdout,/Recovered reply/);
  assert.doesNotMatch(recovered.stderr,/Retrying once/);
  assert.match(run("run","silent recovery check").stdout,/TEXT_RECOVERED/);
  const empty = run("run","empty retry test");
  assert.doesNotMatch(empty.stderr,/Retrying once|ChatGPT returned/);
  assert.match(empty.stderr,/finish that reply/);
  const weather = run("run", "Search the web for weather in Seoul");
  assert.match(weather.stdout, /Cloudy in Seoul/);
  assert.match(weather.stdout, /Web search completed/);
  assert.ok(weather.stdout.includes("https://example.org/weather"), weather.stdout);
  if (process.platform === "win32") {
    const file = join(dir, ".neura", "config.json");
    writeFileSync(file, JSON.stringify({...JSON.parse(config), recognizer: "whisper",
      voice: "Supertonic M2", liveVoice: true}));
    const voice = spawnSync(process.execPath, ["--import", mock, "--import",
      new URL("./mock-voice.mjs", import.meta.url).href, cli], {
      cwd: dir, encoding: "utf8", input: "/voice live\n/exit\n", timeout: 12000,
      env: {...process.env, USERPROFILE: dir, HOME: dir, NEURA_PROVIDER: "chatgpt", NEURA_TEST_WEB: "1"}
    });
    assert.equal(voice.status, 0, voice.stderr);
    const autoVoice=spawnSync(process.execPath,["--import",mock,"--import",
      new URL("./mock-voice.mjs",import.meta.url).href,cli,"--yes"],{
      cwd:dir,encoding:"utf8",input:"/voice natural\n/exit\n",timeout:12000,
      env:{...process.env,USERPROFILE:dir,HOME:dir,NEURA_PROVIDER:"chatgpt",NEURA_TEST_AUTO:"1",NEURA_REPAIR_TEST:"1"}
    });
    assert.equal((autoVoice.stdout.match(/SPOKEN NeURA can already restart itself/g)??[]).length,2,autoVoice.stdout+autoVoice.stderr);
    assert.match(autoVoice.stdout,/Repairs are disabled during tests/,autoVoice.stdout+autoVoice.stderr);
    assert.doesNotMatch(autoVoice.stdout+autoVoice.stderr,/Let Codex|\[y\/N\]|Unexpected agent call/);
    const intake=spawnSync(process.execPath,["--import",mock,"--import",
      new URL("./mock-voice.mjs",import.meta.url).href,cli],{
      cwd:dir,encoding:"utf8",input:"/voice natural\n/exit\n",timeout:12000,
      env:{...process.env,USERPROFILE:dir,HOME:dir,NEURA_PROVIDER:"chatgpt",NEURA_TEST_INTAKE:"1"}
    });
    assert.equal(intake.status,0,intake.stdout+intake.stderr);
    assert.match(intake.stdout,/SPOKEN What would you like to add to Translation Mode/,intake.stdout);
    assert.match(intake.stdout,/Feature request cancelled/);
    assert.doesNotMatch(intake.stdout+intake.stderr,/Let Codex|develop_neura|install if tests pass|Unexpected agent call/);
    for(const entry of ["voice","terminal"]){
      const silent=spawnSync(process.execPath,["--import",mock,"--import",
        new URL("./mock-voice.mjs",import.meta.url).href,cli],{
        cwd:dir,encoding:"utf8",input:(entry==="voice"?"/voice natural":"/translate")+"\n/exit\n",timeout:12000,
        env:{...process.env,USERPROFILE:dir,HOME:dir,NEURA_PROVIDER:"chatgpt",NEURA_TEST_SILENT:entry}
      });
      const log=silent.stdout+silent.stderr;
      assert.equal(silent.status,0,log);
      assert.match(log,/INIT true undefined/,log);
      assert.match(log,/Take a photo. → 번역 완료/,log);
      assert.match(log,/안녕하세요. → Hello\./,log);
      assert.doesNotMatch(log,/SPOKEN|Take one webcam|Stop silent translation mode. →|unavailable|Check the microphone/);
    }
    const translation=spawnSync(process.execPath,["--import",mock,"--import",
      new URL("./mock-voice.mjs",import.meta.url).href,cli],{
      cwd:dir,encoding:"utf8",input:"/voice natural\n/exit\n",timeout:12000,
      env:{...process.env,USERPROFILE:dir,HOME:dir,NEURA_PROVIDER:"chatgpt",NEURA_TEST_TRANSLATION:"1"}
    });
    assert.equal(translation.status,0,translation.stdout+translation.stderr);
    assert.equal((translation.stdout.match(/SPOKEN Which two languages/g)??[]).length,2,translation.stdout+translation.stderr);
    assert.equal((translation.stdout.match(/SPOKEN 번역 완료/g)??[]).length,2,translation.stdout+translation.stderr);
    assert.doesNotMatch(translation.stdout,/temporary copy|Skill List|Let Codex|Take one webcam/);
    const handoff = spawnSync(process.execPath, ["--import", mock, "--import",
      new URL("./mock-voice.mjs", import.meta.url).href, cli], {
      cwd: dir, encoding: "utf8", input: "/voice normal\nn\n/exit\n", timeout: 12000,
      env: {...process.env, USERPROFILE:dir, HOME:dir, NEURA_PROVIDER:"chatgpt", NEURA_TEST_CODEX:"1"}
    });
    assert.match(handoff.stdout,/Let Codex CLI edit and run commands .*Fix the empty retry test/,handoff.stdout+handoff.stderr);
    assert.equal((handoff.stderr.match(/Retrying once/g)??[]).length,0,handoff.stdout+handoff.stderr);
    assert.doesNotMatch(handoff.stdout,/Codex is working|NEURA_TOOL_OK/);
    assert.match(voice.stdout, /WEB SEARCH INTERRUPTED/);
    assert.match(voice.stdout, /SPOKEN Cloudy in Seoul/);
    assert.doesNotMatch(voice.stdout, /SPOKEN .*https:/);
  }
  input = "/models\n99\n2\n/models\n\n/exit\n";
  const picker = run();
  assert.match(picker.stdout, /Choose a number from 1 to 2/);
  assert.match(picker.stdout, /2\. Second \(second\)  \[current\]/);
  assert.equal(JSON.parse(readFileSync(join(dir, ".neura", "config.json"), "utf8")).model, "second");
  input = "/model 1\n/exit\n";
  assert.match(run().stdout, /Model changed to mock/);
  input = "/setup\n4\n1\n2\n7\n3\n0\n/status\n/exit\n";
  const setup = run();
  assert.match(setup.stdout, /Model  second/);
  assert.match(setup.stdout, /Maximum steps  24/);
});
test("interrupted streams never dispatch partial tool calls", async () => {
  await assert.rejects(
    consume(new Response('data: {"type":"response.output_item.added"}\n')),
    /ended early/,
  );
});

test("finalized text survives a completion without message items",async()=>{
 const events=[{type:"response.output_text.done",text:"Hello"},{type:"response.completed",response:{output:[]}}];
 const reply=await consume(new Response(events.map(e=>"data: "+JSON.stringify(e)+"\n").join("")));
 assert.equal(reply.content,"Hello");
});

function events(...list){
  return new Response(list.map(event=>"data: "+JSON.stringify(event)+"\n\n").join(""));
}
const call={type:"function_call",call_id:"one",name:"edit_file",arguments:'{"path":"sample.js"}'};
const done=item=>({type:"response.output_item.done",item});
const complete=(...output)=>({type:"response.completed",response:{output}});
const progress={type:"message",phase:"commentary",content:[{text:"I will check."}]};

test("live gateway format preserves completed calls even with empty final output",async()=>{
  const seen=[];
  const reply=await consume(events(done(progress),done(call),done({...call,call_id:"two",name:"read_file"}),complete()),delta=>seen.push(delta));
  assert.deepEqual(reply.tool_calls.map(c=>c.id),["one","two"]);
  assert.deepEqual(reply.tool_calls[0].function.arguments,{path:"sample.js"});
  assert.deepEqual(seen,[]);
  assert.equal(reply.content,"");
});

test("calls mirrored in completion execute once and conflicting or interrupted calls fail closed",async()=>{
  const reply=await consume(events(done(call),complete(call)));
  assert.equal(reply.tool_calls.length,1);
  await assert.rejects(consume(events(done(call),complete({...call,name:"shell"}))),/Conflicting/);
  await assert.rejects(consume(events(done(call))),/ended early/);
  await assert.rejects(consume(events(done(call),{type:"response.incomplete"})),/finish/);
});

test("only final text reaches display and speech, never commentary",async()=>{
  const seen=[];
  const reply=await consume(events({type:"response.output_text.delta",delta:"I will check."},done(progress),
    done({type:"message",phase:"final_answer",content:[{text:"Verified."}]}),complete()),delta=>seen.push(delta));
  assert.deepEqual(seen,["Verified."]);
  assert.equal(reply.content,"Verified.");
  await assert.rejects(consume(events(done(progress),complete())),/finish/);
});
