import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const realFetch = globalThis.fetch;
let params;
cp.spawn = (bin, args) => {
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
  if(body.input.at(-1).content==="write test notes") {
    const text=JSON.stringify({name:"Test notes",description:"Organize test notes",body:"Read the supplied notes and group observations by topic. Check that each observation is included."});
    return new Response("data: "+JSON.stringify({type:"response.completed",response:{output:[{type:"message",content:[{text}]}]}})+"\n");
  }
  if (body.input.at(-1).content?.includes("empty retry test"))
    return new Response('data: {"type":"response.completed","response":{"output":[]}}\n');
  assert.match(JSON.stringify(body.input), /You have an animated digital face/);
  assert.ok(body.tools.some((t) => t.name === "read_file"));
  assert.deepEqual(body.tools.filter(t => t.type === "web_search" || t.name === "web_search"),
    [{type: "web_search", external_web_access: true}]);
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
