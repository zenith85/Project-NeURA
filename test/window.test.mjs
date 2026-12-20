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

test("terminal resize and minimize transcript",()=>{
 assert.equal(windowAction("minimize your window"),"minimize");
 assert.equal(windowAction("Restore your terminal window."),"restore");
 for(const text of ["make your window occupy 25% of the screen.","Resize your CMD window to twenty-five percent.","Make your terminal take up a quarter of the screen."])
   assert.deepEqual(windowAction(text),{percent:25});
 for(const text of ["resize your window to 2.5%","resize your window to 110%","don't minimize your window","minimize Chrome"])
   assert.equal(windowAction(text),undefined);
});

test("right alignment selects the marked window among two windows of one host",{
  skip:process.platform!=="win32",timeout:15000
},async()=>{
 const {execFile}=await import("node:child_process");
 const {promisify}=await import("node:util");
 const {readFileSync}=await import("node:fs");
 const {randomUUID}=await import("node:crypto");
 const marker="NeURA-"+randomUUID();
 const code=readFileSync(new URL("../dist/window.js",import.meta.url),"utf8");
 const body=code.split("const script = "+String.fromCharCode(96))[1].split(String.fromCharCode(96)+";")[0]
   .replace(/\$\{marker\}/g,marker).replace(/\$\{action\}/g,"right")
   .replace(/\$\{(?:percent|delta)\}/g,"0").replace(/\$\{undo[^}]+\}/g,"")
   .replace(/^\$hosts=.*$/m,"$hosts=@($PID)");
 // Both test forms belong to this one disposable PowerShell process.
 const script=[
   "Add-Type -AssemblyName System.Windows.Forms",
   "$first=New-Object Windows.Forms.Form; $second=New-Object Windows.Forms.Form",
   "$first.Text='Unrelated'; $second.Text='"+marker+"'",
   "foreach($f in @($first,$second)){$f.ShowInTaskbar=$false;$f.Opacity=0;$f.Show()}",
   "$original=$first.Bounds",
   body,
   "if($h -ne $second.Handle -or $first.Bounds -ne $original){throw 'wrong window'}",
   "if([TerminalLayout]::Find('missing-marker',[int[]]$hosts) -ne [IntPtr]::Zero){throw 'unsafe fallback'}",
   "$first.Text=$second.Text",
   "if([TerminalLayout]::Find('"+marker+"',[int[]]$hosts) -ne [IntPtr]::Zero){throw 'ambiguous marker'}"
 ].join("\n");
 assert.ok(script.includes("$hosts=@($PID)"));
 await promisify(execFile)("powershell.exe",["-NoProfile","-NonInteractive","-STA","-Command",script],
   {windowsHide:true,timeout:12000});
});
