import {createInterface} from "node:readline";
import {createServer} from "node:http";

function reply({id,method,params}){
  if(id===undefined) return;
  const result=method==="initialize"
    ? {protocolVersion:params.protocolVersion,serverInfo:{name:"fixture",version:"1"},capabilities:{tools:{}}}
    :method==="tools/list"
      ? {tools:[{name:params.cursor?"second":"echo",description:"Echo a test value",inputSchema:{type:"object",properties:{value:{type:"string"}},required:["value"]}}],nextCursor:params.cursor?undefined:"next"}
      :{content:[{type:"text",text:"MCP_RESULT_"+params.arguments.value}]};
  return {jsonrpc:"2.0",id,result};
}

export function httpFixture(){
  return createServer(async(req,res)=>{
    if(req.headers.authorization!=="Bearer test-token"){res.writeHead(401).end();return;}
    if(req.method!=="POST"){res.writeHead(405).end();return;}
    let body="";
    for await(const part of req) body+=part;
    const result=reply(JSON.parse(body));
    if(!result) res.writeHead(202).end();
    else res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(result));
  });
}
if(process.argv[2]==="--fixture-stdio"){
  for await(const line of createInterface({input:process.stdin})){
    const result=reply(JSON.parse(line));
    if(result) console.log(JSON.stringify(result));
  }
}
