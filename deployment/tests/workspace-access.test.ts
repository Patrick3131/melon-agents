import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openLocalFolder, openMarkdownSnapshot, roleLessons } from "@melon/agent-runtime/document-root";
import type { Installation, KnowledgeSource } from "@melon/agent-runtime/host";

const dir = mkdtempSync(join(tmpdir(), "workspace-access-"));
after(() => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  MELON_WORLD: "local", WORKFLOW_LOCAL_DATA_DIR: dir,
  MELON_WORKBENCH: "local", MELON_INTERNAL_KEY: crypto.randomUUID(),
});
const { installations } = await import("../../apps/backend/src/installation");
const { roleGrant } = await import("../../apps/backend/src/workspace/access");
const { workspaceRequest } = await import("../../apps/backend/src/workspace/api");
const { fileResolver } = await import("../../apps/backend/src/workspace/tools");
const { legacyScope, workingScope } = await import("../../apps/backend/src/workspace/session");
const base = installations[0].agent;
const agent = "workspace-fixture";
const mount = "fixture";
const current = {
  authenticator: "workbench-operator", principalId: "local-operator", principalType: "user" as const,
  attributes: { melonMount: mount, address: "dashboard" },
};
const lead = { id: "lead", auth: { current, initiator: current } };
const child = {
  ...lead, id: "child", parent: { sessionId: lead.id, rootSessionId: lead.id, callId: "task", turn: { id: "turn", sequence: 0 } },
};
const entry: Installation = {
  agent: { ...base, definition: { ...base.definition, id: agent }, eve: {
    mount, subagents: { reviewer: {} }, workspaceRoles: ["coordinator", "reviewer"], workspaceWriters: ["coordinator"],
  } },
  sharedWorkspace: { id: "shared", label: "Fixture", audience: "team" },
};
installations.push(entry);
const scope = { agent, audience: "team", author: "member", writable: false };
const request = (query: string, input?: object) => {
  const origin = "http://localhost:3211";
  return workspaceRequest(new Request(origin + "/api/workspaces/" + agent + "?" + query, {
    method: input ? "POST" : "GET",
    headers: { origin, "content-type": "application/json", "x-melon-workbench": "dashboard" },
    body: input ? JSON.stringify(input) : undefined,
  }), agent);
};

test("missing, misspelled and misbound roles never reach installation policy", async () => {
  const callers: (string | undefined)[] = [];
  entry.access = (_, role) => {
    callers.push(role);
    return { ...scope, writable: true };
  };
  const other = { ...current, attributes: { ...current.attributes, melonMount: "other" } };
  assert.equal(await roleGrant("reviewr")(child), null);
  assert.equal(await roleGrant("reviewer")(lead), null);
  assert.equal(await roleGrant("reviewer")({ ...child, auth: { current: other, initiator: other } }), null);
  assert.equal(await roleGrant()(child), null);
  assert.deepEqual(callers, []);
  assert.equal((await roleGrant("reviewer")(child))?.writable, false);
  assert.equal((await roleGrant()(lead))?.writable, true);
  assert.deepEqual(callers, ["reviewer", "coordinator"]);
});

test("existing chats upgrade only after an exact mount match and stay pinned to the same team", () => {
  const folder = { id: "research", label: "Research", writable: true, root: "/fixture/research" };
  const grant = { ...scope, team: "Engineering", writable: true, knowledge: [folder] };
  const old = JSON.stringify([grant.agent, grant.audience, ["research", true]]);
  assert.ok(legacyScope(old, grant));
  assert.ok(!legacyScope(old, null));
  assert.ok(!legacyScope(old, { ...grant, audience: "other" }));
  assert.ok(!legacyScope(old, { ...grant, knowledge: [] }));
  assert.ok(!legacyScope(old, { ...grant, knowledge: [{ ...folder, writable: false }] }));
  const switched = { ...grant, team: "Other" };
  assert.notEqual(workingScope(grant), workingScope(switched));
  assert.ok(!legacyScope(workingScope(grant), { ...switched, binding: "new" }));
});

test("adding a shared folder requires matching team access and a revalidated assignment", () => {
  const prior = { id: "research", label: "Research", writable: true, root: "/fixture/research" };
  const scripts = { id: "scripts", label: "Scripts", writable: true, root: "/fixture/scripts", inheritScopeFrom: "research" };
  const grant = { ...scope, team: "Engineering", writable: true, knowledge: [prior] };
  const next = { ...grant, knowledge: [prior, scripts] };
  assert.ok(legacyScope(workingScope(grant), next));
  assert.ok(legacyScope(JSON.stringify([grant.agent, grant.audience, ["research",true]]), next));
  assert.ok(!legacyScope(workingScope(grant), { ...next, team: "Other" }));
  assert.ok(!legacyScope(workingScope(grant), { ...next, knowledge: [scripts] }));
  const limited = { ...grant, knowledge: [{ ...prior, writable: false }] };
  assert.ok(!legacyScope(workingScope(limited), { ...next, knowledge: [...limited.knowledge, scripts] }));
  const guide = { id:"team_notes", label:"AGENTS.md", root:"/fixture/notes", inheritScopeFrom:"research",
    writable:false, edit:{file:"AGENTS.md",maxLength:1000} };
  const notes = { ...next, knowledge:[prior, scripts, guide] };
  assert.ok(legacyScope(workingScope(next), notes));
  assert.ok(legacyScope(workingScope(grant), notes));
  assert.ok(!legacyScope(workingScope(limited), {...notes,knowledge:[...limited.knowledge,guide]}));
  assert.ok(!legacyScope(workingScope(next), {...notes,team:"Other"}));
  const pinned = workingScope({ ...grant, binding: "one" });
  assert.ok(legacyScope(pinned, { ...next, binding: "one" }));
  assert.ok(!legacyScope(pinned, { ...next, binding: "two" }));
});

test("layout migration requires a verified binding and never adds folder writes", () => {
  const folder = { id: "a", label: "A", writable: false, root: "/fixture/a" };
  const previous = workingScope({ ...scope, knowledge: [folder] });
  const assigned = { ...scope, binding: "original" };
  assert.ok(legacyScope(previous, assigned));
  assert.ok(!legacyScope(previous, scope));
  assert.ok(!legacyScope(previous, { ...assigned, writable: true }));
  assert.ok(!legacyScope(previous, { ...assigned, knowledge: [{ ...folder, writable: true }] }));
  assert.ok(!legacyScope(workingScope(assigned), { ...assigned, binding: "rotated" }));
  assert.equal(workingScope(assigned), workingScope({ ...assigned, knowledge: [folder] }));
  assert.notEqual(workingScope(assigned), workingScope({ ...assigned, knowledge: [{ ...folder, writable: true }] }));
  assert.notEqual(workingScope(assigned), workingScope({ ...assigned, binding: "rotated" }));
});

test("dashboard and tools load only the exact authorized path, recover and withhold revoked results", async () => {
  let binding = "scope-1";
  let outage = false;
  let revoke = false;
  const reads: string[] = [];
  const projection: KnowledgeSource = {
    id: "library", label: "Library", access: () => "read",
    open(caller) {
      if (caller?.kind === "agent") assert.ok(caller.query);
      return {
        kind: "on-demand", paths: ["a.md", "b.md"], scope: binding,
        async read(file) {
          reads.push(file);
          if (outage) throw Error("private provider details");
          if (revoke) binding += "-changed";
          return "private result " + reads.length;
        },
      };
    },
  };
  const root = join(dir, "note");
  let snapshot = "v1";
  const local: KnowledgeSource = {
    id: "style", label: "Style", access: () => "write",
    document: { file: "note.md", maxLength: 30, writerRoles: ["reviewer"] },
    open: () => openLocalFolder(root, { "note.md": "First" }),
  };
  entry.access = () => ({ ...scope, binding });
  entry.sharedWorkspace!.knowledge = [projection, local,
    roleLessons("reviewer", "Reviewer", () => join(dir, "lesson"), () => true),
    { id: "other", label: "Other", access: () => "read",
      open: () => openMarkdownSnapshot(join(dir, "snapshot"), { "other.md": snapshot }) },
  ];
  const view = "view=knowledge/library";
  const index = await (await request("folder=library")).text();
  assert.match(index, /a\.md/);
  assert.doesNotMatch(index, /scope-1|private result/);
  assert.deepEqual(await (await request(view)).json(), [{ path: "a.md" }, { path: "b.md" }]);
  assert.deepEqual(await (await request(view + "&q=private")).json(), []);
  assert.equal((await request(view + "&file=../b.md")).status, 404);
  assert.equal((await request(view, { path: "a.md", body: "forbidden", parent: null })).status, 403);
  const resolve = roleGrant("reviewer");
  const { mounted } = await import("../../apps/backend/src/workspace/knowledge");
  const { mountDocuments, withDocuments } = await import("@melon/agent-runtime/document-mount");
  const justBash = await import("just-bash");
  const fs = await mountDocuments({
    justBash, defaultFilesystem: new justBash.InMemoryFs(), resolveProjectPath: path => path, storagePath: dir,
  });
  const shell = new justBash.Bash({ fs, cwd: "/workspace" });
  const mounts = mounted((await resolve(child))?.knowledge);
  const run = (command: string) => withDocuments(join(dir, "docs"), () => shell.exec(command), mounts, false);
  assert.equal((await run("cat knowledge/style/note.md")).stdout, "First");
  assert.notEqual((await run("cat knowledge/library/a.md")).exitCode, 0);
  assert.doesNotMatch((await run("grep -r private knowledge")).stdout, /private result/);
  await assert.rejects(run("echo bypass > knowledge/style/note.md"), /EROFS/);
  assert.equal(readFileSync(join(root, "note.md"), "utf8"), "First");
  const ctx = {
    session: child, abortSignal: new AbortController().signal,
    async memo(_: unknown, load: () => Promise<unknown>) {
      const result = structuredClone(await load());
      assert.doesNotMatch(JSON.stringify(result), /private result/);
      return result;
    },
  };
  const tools = await fileResolver(resolve, roleGrant("reviewer", true))(ctx as never) as unknown as
    Record<string, { execute(input: object, context: unknown): Promise<{ content: string; revision: string }> }>;
  const call = (name: string, input: object) => tools[mount + "__" + name].execute(input, ctx);
  const read = (file: string) => call("read_file", { filePath: "/workspace/knowledge/" + file });
  assert.ok(tools.fixture__save_lessons && tools.fixture__save_document);
  const lesson = (await (await request("view=knowledge/lessons_reviewer&file=lessons.md")).json()).revision;
  for (const name of ["bash", "write_file", "edit_file"]) assert.ok(!tools["fixture__" + name]);
  const style = "style/note.md";
  const revision = (await read(style)).content.match(/Revision ([a-f0-9]+)/)![1];
  const save = (body: string, file = style) => call("save_document", {
    path: "/workspace/knowledge/" + file, revision, body,
  });
  await assert.rejects(save("bad", "style/other.md"), { status: 403 });
  await assert.rejects(save("x".repeat(31)), { status: 413 });
  snapshot = "v2";
  const saved = await save("Second");
  const edit = (body: string, path = "note.md") =>
    request("view=knowledge/style", { path, parent: saved.revision, body });
  assert.equal((await edit("x".repeat(31))).status, 413);
  assert.equal((await edit("bad", "sibling.md")).status, 403);
  assert.equal((await edit("Latest operator wording")).status, 200);
  await assert.rejects(save("stale"), { status: 409 });
  assert.equal(readFileSync(join(root, "note.md"), "utf8"), "Latest operator wording");
  assert.deepEqual(reads, []);
  assert.equal((await (await request(view + "&file=b.md")).json()).body, "private result 1");
  assert.match((await read("library/a.md")).content, /private result 2/);
  outage = true;
  await assert.rejects(read("library/a.md"), { status: 503, message: "Document temporarily unavailable" });
  outage = false;
  assert.match((await read("library/a.md")).content, /private result 4/);
  revoke = true;
  await assert.rejects(read("library/a.md"), /access changed/);
  await assert.rejects(call("save_lessons", { revision: lesson, body: "Wrong assignment" }), { status: 403 });
  assert.equal((await request(view + "&file=b.md")).status, 403);
  assert.deepEqual(reads, ["b.md", "a.md", "a.md", "a.md", "a.md", "b.md"]);
});

test("workspace continuation rechecks eligibility at preparation and signed dispatch", async () => {
  const { registerWorkspaceJobs } = await import("../../apps/backend/src/scheduled-tools");
  const { acceptWake } = await import("../../apps/backend/src/scheduled-wake");
  const { registerConversation, sql } = await import("../../apps/backend/src/store");
  const conversation = await registerConversation(agent, lead.id, "dashboard");
  let eligible = false;
  entry.workspaceSchedules = { adapter: mount + "_jobs", audience: "Fixture" };
  entry.conversations = { dashboardChat: true, canContinueSchedule: async id => id === lead.id && eligible };
  const { definition } = registerWorkspaceJobs({
    agent, mount, allow: () => true, canContinueSchedule: entry.conversations.canContinueSchedule,
  });
  const prepare = async (mode: "new" | "continue") =>
    definition.preparePayload!({ task: "Check", mode }, { session: lead } as never);
  assert.deepEqual(await prepare("new"), { task: "Check" });
  await assert.rejects(prepare("continue"), /dashboard chat/);
  eligible = true;
  assert.deepEqual(await prepare("continue"), { task: "Check", conversation });
  eligible = false;
  const body = JSON.stringify({ agent, workspace: true, conversation, occurrence: "one", task: "Check",
    title: "Reminder", at: Date.now() });
  const token = createHmac("sha256", process.env.MELON_INTERNAL_KEY!).update("scheduled-wake/").update(body).digest("hex");
  const res = await acceptWake(new Request("http://localhost/api/scheduled-wake", {
    method: "POST", body, headers: { authorization: "Bearer wake." + token },
  }), () => assert.fail("Attached private session"), installations, () => assert.fail("Redirected stale job"));
  assert.equal(res.status, 404);
  assert.deepEqual(await sql("SELECT * FROM melon_schedule_sessions WHERE agent=$1", [agent]), []);
});

test("Eve and dashboard discover the same managed database and recheck scope on each tool call", async () => {
  const prior = entry.sharedWorkspace;
  const access = entry.access;
  entry.sharedWorkspace = { id: "shared", audience: scope.audience, label: "Notes", databaseScope: "fixture-db" };
  entry.access = () => ({ ...scope, writable: true });
  const ctx = { session: lead, abortSignal: new AbortController().signal,
    memo: (_key: unknown, load: () => Promise<unknown>) => load() };
  try {
    const tools = await fileResolver(roleGrant())(ctx as never) as unknown as
      Record<string, { execute(input: object, context: unknown): Promise<unknown> }>;
    const call = (request: object) => tools.workspace_database.execute({ request }, ctx);
    await call({ action: "create", name: "ads", statements: [{ sql: "CREATE TABLE ads(name TEXT)" }] });
    assert.deepEqual(await (await request("database")).json(), { databases: ["ads"] });
    const schema = await (await request("database", { action: "schema", name: "ads" })).json();
    assert.equal(schema.objects[0].name, "ads");
    const updated = await request("database", { action: "write", name: "ads", revision: schema.revision,
      statements: [{ sql: "INSERT INTO ads VALUES (?)", params: ["Sample"] }] });
    assert.equal(updated.status, 200);
    const rows = await call({ action: "query", name: "ads", sql: "SELECT name FROM ads" });
    assert.deepEqual((rows as { rows: string[][] }).rows, [["Sample"]]);
    const output={action:"export",name:"ads",format:"csv",path:"/workspace/documents/answers/scores.csv",
      sql:"SELECT name FROM ads WHERE name=? ORDER BY name",params:["Sample"],revision:(rows as {revision:string}).revision};
    const saved=await call(output) as {path:string;reused:boolean;bytes:number};
    assert.equal(saved.path,output.path);
    assert.equal(saved.reused,false);
    const csv=await (await request("view=shared&file=answers/scores.csv")).json();
    assert.equal(csv.body,'"name"\r\n"Sample"\r\n');
    assert.equal((await call(output) as {reused:boolean}).reused,true);
    await assert.rejects(call({...output,sql:"SELECT 1",params:[]}),{status:409});
    await assert.rejects(call({...output,path:"/workspace/knowledge/hidden/scores.csv"}),{status:403});
    await assert.rejects(call({...output,path:"/workspace/documents/../escape.csv"}));
    await assert.rejects(call({...output,path:"/workspace/documents/scores.sqlite"}),{status:400});
    await assert.rejects(call({...output,revision:schema.revision}),{status:409});
    entry.sharedWorkspace.databaseScope = "other-fixture";
    assert.deepEqual(await (await request("database")).json(), { databases: [] });
    await assert.rejects(call({ action: "list" }), /access changed/);
    entry.sharedWorkspace.databaseScope = false;
    assert.equal((await request("database")).status, 403);
    const disabled = await fileResolver(roleGrant())(ctx as never);
    assert.ok(disabled && !("workspace_database" in disabled));
  } finally {
    entry.sharedWorkspace = prior;
    entry.access = access;
  }
});

test("the dashboard only serves the installed attachment through its authorized folder", async () => {
  const prior = entry.sharedWorkspace;
  const { DatabaseSync } = await import("node:sqlite");
  const source = join(dir, "business.sqlite");
  const db = new DatabaseSync(source);
  db.exec("CREATE TABLE notes(message TEXT, principal TEXT); INSERT INTO notes VALUES('decision','internal')");
  db.close();
  let active = true;
  entry.sharedWorkspace = { id:"shared", label:"Notes", audience:"test",
    knowledge: [{ id:"research", label:"Research", access: () => active ? "read" : null,
      open: () => openLocalFolder(join(dir,"notes")) }],
    attachedDatabases: [{ id:"notebook", label:"Notebook", folder:"research", source:() => source,
      fields: { notes:["message"] } }],
  };
  try {
    const endpoint = "database&attached=notebook";
    const name = "notebook";
    const schema = await (await request(endpoint, { name, action:"schema" })).json();
    assert.equal(schema.readOnly, true);
    assert.doesNotMatch(JSON.stringify(schema), /principal|internal/);
    const sql = "SELECT * FROM notes";
    const csv = await request(endpoint + "&download=notebook", { sql, revision:schema.revision, format:"csv" });
    assert.equal(await csv.text(), '"message"\r\n"decision"\r\n');
    assert.equal((await request(endpoint + "&download=notebook")).status,403);
    assert.equal((await request("database&attached=unknown", { name,action:"schema" })).status,403);
    active = false;
    assert.equal((await request(endpoint, { name,action:"query",sql })).status,403);
  } finally { entry.sharedWorkspace = prior; }
});

test("folder archive exports authorized contents and scoped databases, never sibling or restricted data",async()=>{
  const prior=entry.sharedWorkspace;
  const { writeFile, mkdir }=await import("node:fs/promises");
  const { restoreArchive }=await import("@melon/agent-runtime/workspace-archive");
  const root=join(dir,"export-test");
  const folder=join(root,"cases","test");
  await mkdir(folder,{recursive:true});
  await writeFile(join(root,"AGENTS.md"),"Guide");
  await writeFile(join(root,"other.md"),"Other project");
  await writeFile(join(folder,"plan.md"),"Verified plan");
  await Promise.all(Array.from({length:104},(_,n)=>writeFile(join(folder,n+".txt"),String(n))));
  let allowed=true;
  entry.sharedWorkspace={id:"shared",label:"Cases",audience:"export",knowledge:[
    {id:"research",label:"Research",access:()=>allowed?"read":null,open:()=>openLocalFolder(root)},
    {id:"fresh",label:"Fresh",access:()=>"write",open:()=>openLocalFolder(join(dir,"fresh-destination"))},
    {id:"scripts",label:"Helpers",inheritScopeFrom:"research",access:()=>"read",
      open:()=>openLocalFolder(join(dir,"script-dir"),{"score.py":"print(42)"})},
    {id:"closed",label:"Closed",inheritScopeFrom:"research",access:()=>null,
      open:()=>openLocalFolder(join(dir,"closed"),{"hidden.md":"hidden"})},
  ]};
  try {
    const name="research/cases/test/ratings";
    assert.equal((await request("database",{action:"create",name,statements:[{sql:"CREATE TABLE ratings(id INTEGER PRIMARY KEY)"}]})).status,200);
    const query="view=knowledge/research&bundle=cases/test";
    assert.equal((await request("view=knowledge/research&bundle=../bad")).status,400);
    for (const support of [true,false]) {
      const result=await request(query+(support?"&support=1":""));
      assert.equal(result.status,200);
      const path=join(dir,"case-"+support);
      await writeFile(path+".zip",new Uint8Array(await result.arrayBuffer()));
      const manifest=await restoreArchive(path+".zip",path);
      const names=manifest.files.map(file=>file.path);
      assert.equal(names.length,support?108:106);
      assert.ok(names.includes("files/ratings.sqlite") && names.includes("files/plan.md"));
      assert.equal(names.includes("support/scripts/score.py"),support);
      assert.equal(names.includes("support/research/AGENTS.md"),support);
      assert.doesNotMatch(names.join(),/other|hidden/);
    }
    function upload(folder:string,name:string,body:Buffer) {
      const origin="http://localhost:3211";
      return workspaceRequest(new Request(origin+"/api/workspaces/"+agent+"?view=knowledge/"+folder+"&restoreFolder="+name,{
        method:"POST",headers:{origin,"content-type":"application/zip","x-melon-workbench":"dashboard"},
        body:new Uint8Array(body),
      }),agent);
    }
    const archive=readFileSync(join(dir,"case-true.zip"));
    assert.equal((await upload("research","copy",archive)).status,403);
    assert.equal((await upload("fresh","../escape",archive)).status,400);
    assert.equal((await upload("fresh","copy",Buffer.from("not a ZIP"))).status,400);
    const restored=await upload("fresh","copy",archive);
    assert.equal(restored.status,200);
    assert.equal((await restored.json()).first,"copy/plan.md");
    assert.equal((await upload("fresh","copy",archive)).status,409);
    assert.equal((await (await request("view=knowledge/fresh&file=copy/plan.md")).json()).body,"Verified plan");
    assert.equal((await (await request("view=knowledge/fresh&file=copy/support/scripts/score.py")).json()).body,"print(42)");
    assert.equal((await request("view=knowledge/fresh&file=copy/ratings.sqlite")).status,404);
    assert.equal((await request("database",{action:"query",name:"fresh/copy/ratings",sql:"SELECT * FROM ratings"})).status,200);
    allowed=false;
    assert.equal((await request(query)).status,403);
  } finally {entry.sharedWorkspace=prior;}
});

test("uploaded evidence is immutable on collision, SQLite is validated privately and cancellation leaves no files",async()=>{
  const prior=entry.sharedWorkspace;
  const {DatabaseSync}=await import("node:sqlite");
  const {readdir,symlink}=await import("node:fs/promises");
  const root=join(dir,"incoming");
  entry.sharedWorkspace={id:"shared",label:"Cases",audience:"upload",knowledge:[
    {id:"research",label:"Research",access:()=>"write",open:()=>openLocalFolder(root)},
    {id:"reference",label:"Reference",access:()=>"read",open:()=>openLocalFolder(join(dir,"reference"))},
  ]};
  const upload=(path:string,data:Uint8Array|string,folder="research")=>{
    const origin="http://localhost:3211";
    return workspaceRequest(new Request(origin+"/api/workspaces/"+agent+"?"+new URLSearchParams({view:"knowledge/"+folder,upload:path}),{
      method:"POST",headers:{origin,"content-type":"application/octet-stream","x-melon-workbench":"dashboard"},
      body:typeof data==="string"?data:new Uint8Array(data),
    }),agent);
  };
  try {
    assert.equal((await upload("brief.md","bad","reference")).status,403);
    assert.equal((await upload("../escape.csv","bad")).status,400);
    assert.equal((await upload("data.db-wal","bad")).status,400);
    assert.equal((await upload("case/list.csv","hello")).status,200);
    assert.equal((await upload("case/list.csv","other")).status,409);
    assert.equal(readFileSync(join(root,"case/list.csv"),"utf8"),"hello");
    assert.equal((await upload("case/scores.sqlite","fake")).status,400);
    const file=join(dir,"scores.sqlite");
    const db=new DatabaseSync(file);
    db.exec("CREATE TABLE scores(id INTEGER);INSERT INTO scores VALUES(17)");
    db.close();
    const data=readFileSync(file);
    assert.equal((await upload("case/disguised.csv",data)).status,400);
    assert.equal((await upload("case/scores.sqlite",data)).status,200);
    assert.equal((await upload("case/scores.sqlite",data)).status,409);
    assert.deepEqual(await readdir(join(root,"case")),["list.csv"]);
    const rows=await request("database",{action:"query",name:"research/case/scores",sql:"SELECT * FROM scores"});
    assert.deepEqual((await rows.json()).rows,[[17]]);
    await symlink(join(root,"case/list.csv"),join(root,"shortcut.csv"));
    assert.equal((await upload("shortcut.csv","hello")).status,409);
    const {receiveFile}=await import("../../apps/backend/src/workspace/receive");
    const {Readable}=await import("node:stream");
    const controller=new AbortController();
    await assert.rejects(receiveFile(Readable.from(["start"]),{root,path:"aborted.csv",author:"editor",
      signal:controller.signal,check:async()=>controller.abort()}),{name:"AbortError"});
    assert.ok(!(await readdir(root)).includes("aborted.csv"));
    assert.deepEqual(await readdir(join(dir,"workspace-staging")),[]);
  } finally {entry.sharedWorkspace=prior;}
});
