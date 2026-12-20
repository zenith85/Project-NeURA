import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {McpTools} from "../dist/mcp.js";
import {httpFixture} from "./mock-mcp.mjs";

test("native MCP discovery, pagination, approval, cancellation and both transports",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"neura-mcp-"));
  const file=join(dir,"mcp.json");
  const http=httpFixture();
  const mcp=new McpTools();
  t.after(async()=>{
    await mcp.close();
    http.close();
    delete process.env.NEURA_TEST_TOKEN;
    await rm(dir,{recursive:true,force:true});
  });
  await new Promise(resolve=>http.listen(0,"127.0.0.1",resolve));
  process.env.NEURA_TEST_TOKEN="test-token";
  await writeFile(file,JSON.stringify({mcpServers:{
    local:{command:process.execPath,args:[fileURLToPath(new URL("./mock-mcp.mjs",import.meta.url)),"--fixture-stdio"]},
    remote:{url:"http://127.0.0.1:"+http.address().port,bearerTokenEnv:"NEURA_TEST_TOKEN"},
    skipped:{disabled:true},invalid:{url:"http://example.invalid"}
  }}));
  await mcp.load(file,dir);
  assert.equal(mcp.warnings.length,1,mcp.warnings.join());
  assert.equal(mcp.definitions.length,4);
  for(const {function:{name}} of mcp.definitions){
    assert.ok(mcp.has(name));
    await assert.rejects(mcp.call(name,{},async()=>{throw Error("Declined")}),/Declined/);
    await assert.rejects(mcp.call(name,{},async()=>{},AbortSignal.abort()),/aborted/);
    assert.equal(await mcp.call(name,{value:"hello"},async q=>assert.match(q,/hello/)),"MCP_RESULT_hello");
  }
});
