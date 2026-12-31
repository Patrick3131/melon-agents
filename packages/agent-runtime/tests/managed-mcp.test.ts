import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { managedMcpService, type ManagedCaller } from "../sessions/mcp-service";
import { digest } from "../sessions/mcp-grants";

const issuer = "https://identity.test/app", resource = "https://library.test/mcp";
const scopes = ["items.read", "offline_access"];
const caller: ManagedCaller = {mount:"books", roleId:"editor", authenticator:"workbench-operator",
  principalId:"local-operator", sessionId:"one"};

test("OAuth is bound to the initiating browser, survives restart and rotates once across simultaneous mounts", async t => {
  const temp = mkdtempSync(join(tmpdir(),"managed-mcp-"));
  t.after(() => rmSync(temp,{recursive:true,force:true}));
  const config = {
    issuer, scopes, clientId:"reader", redirectUri:"https://studio.test/api/connections/library/callback",
    installation: "test", store: join(temp, "links.sqlite"), key:randomBytes(32).toString("base64"),
  };
  let refreshes = 0, challenge = "", deny = 0, calls = 0, revocations = 0;
  let refresh = "refresh-first";
  let schema = "url";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, "error");
    const path = new URL(url).pathname;
    if (path === "/.well-known/oauth-protected-resource/mcp")
      return Response.json({resource, authorization_servers:[issuer]});
    if (path === "/.well-known/oauth-authorization-server/app")
      return Response.json({issuer, authorization_endpoint:issuer+"/authorize",token_endpoint:issuer+"/token",
        revocation_endpoint:issuer+"/revoke",code_challenge_methods_supported:["S256"]});
    if (path === "/mcp") {
      calls++;
      if (deny) return new Response(null,{status: deny});
      const {id} = JSON.parse(String(init.body));
      return Response.json({id,result:{tools:[
        {name:"mail.send",inputSchema:{}},
        {name:"items.read",description:"Inspect a book.",inputSchema:{type:"object",
          properties:{[schema]:{type:"string"},operationId:{type:"string"}},required:[schema,"operationId"]}},
      ]}});
    }
    const params = init.body as URLSearchParams;
    assert.equal(params.get("resource"), resource);
    assert.equal(params.get("client_id"), "reader");
    if (path === "/app/revoke") {
      revocations++;
      return new Response(null, {status:200});
    }
    assert.equal(path, "/app/token");
    if (params.get("grant_type") === "authorization_code") {
      assert.equal(params.get("redirect_uri"), config.redirectUri);
      assert.equal(digest(params.get("code_verifier")!), challenge);
    } else {
      assert.equal(params.get("refresh_token"), refresh);
      refresh = "refresh-next-" + ++refreshes;
    }
    const claims = {iss:issuer,sub:"owner-private",aud:resource,scope:scopes.join(" "),client_id:"reader",
      exp: Math.floor(Date.now()/1000) + (refreshes ? 900 : 20)};
    return Response.json({access_token:"test."+Buffer.from(JSON.stringify(claims)).toString("base64url")+".test",
      refresh_token:refresh,token_type:"Bearer"});
  });
  const create = () => managedMcpService({
    id:"library",name:"Library",description:"Read books",operations:{namespace:"items"},
    oauth:()=>config,resource:()=>resource,operationId:({sessionId,callId})=>sessionId+callId,
    async resolve(context, linked) {
      if (context.roleId !== "editor") return null;
      const link = await linked();
      return link && {...link,key:link.account};
    },
  });
  const service = create(), load = service.catalog("books",["reader","editor"]);
  const catalog = () => load(AbortSignal.timeout(2000));
  assert.equal((await catalog()).connections?.[0].status,"not-configured");
  const browser = "private-browser", start = await load.manage({action:"connect",browser});
  if (start.status !== "redirect") assert.fail();
  const url = new URL(start.url);
  assert.equal(url.origin,"https://identity.test");
  assert.equal(url.searchParams.get("code_challenge_method"),"S256");
  challenge = url.searchParams.get("code_challenge")!;
  const finish = {action:"callback" as const,browser,state:url.searchParams.get("state")!,code:"one"};
  await assert.rejects(load.manage({...finish,browser:"other"}));
  await assert.rejects(load.manage({...finish,issuer:"https://other.invalid"}));
  await assert.rejects(load.manage({...finish,state:"other"}));
  const resumed = create().catalog("second",["editor"]);
  assert.deepEqual(await resumed.manage(finish),{status:"connected"});
  await assert.rejects(load.manage(finish));
  const [inventory, native] = await Promise.all([catalog(),create().connect({...caller,mount:"second"})]);
  assert.equal(refreshes,1);
  assert.deepEqual(native?.tools,{allow:["items.read"]});
  assert.equal(inventory.tools.length,1);
  assert.deepEqual(inventory.tools[0].roleIds,["editor"]);
  assert.deepEqual(inventory.tools[0].schema?.required,["url"]);
  assert.doesNotMatch(JSON.stringify(inventory), /owner-private|refresh-next|operationId|local-operator/);
  assert.doesNotMatch(readFileSync(config.store).toString(),/owner-private|refresh-next|private-browser/);
  const old = await service.connect(caller);
  schema = "domain";
  assert.notEqual((await service.connect(caller))?.instanceKey,old?.instanceKey);
  deny = 403;
  const before = calls;
  assert.equal(await service.connect(caller),null);
  assert.equal(calls,before+1);
  deny = 401;
  assert.equal(await service.connect(caller),null);
  assert.equal(calls,before+3);
  assert.equal(refreshes,2);
  assert.deepEqual(await load.manage({action:"disconnect"}),{status:"disconnected"});
  assert.equal(revocations,2);
  assert.equal((await catalog()).connections?.[0].status,"not-configured");
  assert.equal((await catalog()).connections?.[0].linked,false);
  assert.equal(await service.connect(caller),null);
  const auth = old?.auth;
  assert.ok(auth && typeof auth !== "function");
  await assert.rejects(async () => auth.getToken({principal:{type:"app"},connection:{url:resource}}));
});

test("a service can use its own credentials while the dashboard is disconnected",async t=>{
  let token = "job";
  t.mock.method(globalThis,"fetch",async (_url:string, init:RequestInit)=>{
    assert.equal(new Headers(init.headers).get("authorization"),"Bearer job");
    return Response.json({id:1,result:{tools:[{name:"notes.find",inputSchema:{}}]}});
  });
  const service = managedMcpService({
    id:"notes",name:"Notes",description:"Search notes",operations:["notes.find"],
    resource:()=>resource,oauth:()=>undefined,
    async resolve(actor) {
      return actor.authenticator === "schedule" && token ? {key:"job",token,expiresAt:Date.now()+60000}: null;
    },
  });
  const load = service.catalog("books",["editor"],[{id:"jobs",name:"Jobs",status:"configured"}]);
  assert.deepEqual((await load(AbortSignal.timeout(2000))).tools,[]);
  const native = await service.connect({...caller,authenticator:"schedule"});
  const auth = native?.auth;
  assert.ok(auth && typeof auth !== "function");
  token = "";
  await assert.rejects(async()=>auth.getToken({principal:{type:"app"},connection:{url:resource}}));
});
