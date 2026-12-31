import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, readdirSync, renameSync, unlinkSync } from "node:fs";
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
const { workingScope } = await import("../../apps/backend/src/workspace/session");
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
    mount, subagents: { reviewer: {}, isolated: { workspace: "none" } },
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
  assert.equal(await roleGrant("isolated")(child), null);
  assert.deepEqual(callers, []);
  assert.equal((await roleGrant("reviewer")(child))?.writable, true);
  assert.equal((await roleGrant()(lead))?.writable, true);
  assert.deepEqual(callers, ["reviewer", "coordinator"]);
});

test("only mounted parents pass the same workspace to nested specialists", async () => {
  const { rememberChild } = await import("../../apps/backend/src/workspace/session");
  entry.access = () => ({ ...scope, writable: true });
  const resolve = roleGrant("reviewer");
  const nested = { ...child, id: "nested", parent: { ...child.parent, sessionId: child.id } };
  assert.equal(await resolve(nested), null);
  await rememberChild(child, (await resolve(child))!);
  assert.equal((await resolve(nested))?.writable, true);
  assert.equal(await resolve({ ...nested, parent: { ...nested.parent, rootSessionId: "other" } }), null);
  entry.access = () => ({ ...scope, audience: "other", writable: true });
  assert.equal(await resolve(nested), null);
  entry.access = () => null;
  assert.equal(await resolve(nested), null);
});

test("a session is pinned to one team, assignment and set of writable folders", () => {
  const folder = { id: "a", label: "A", writable: false, root: "/fixture/a" };
  const assigned = { ...scope, team: "Engineering", binding: "original" };
  assert.notEqual(workingScope(assigned), workingScope({ ...assigned, team: "Other" }));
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
  entry.access = () => scope;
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
    getSandbox: async () => ({
      resolvePath: (path: string) => path,
      run: ({ command }: {command:string}) => shell.exec(command),
      readFile: async ({path}:{path:string}) => new Blob([await fs.readFile(path)]).stream(),
      writeTextFile: ({path,content}:{path:string;content:string}) => fs.writeFile(path, content),
    }),
    async memo(_: unknown, load: () => Promise<unknown>) {
      const result = structuredClone(await load());
      assert.doesNotMatch(JSON.stringify(result), /private result/);
      return result;
    },
  };
  const tools = await fileResolver(resolve)(ctx as never) as unknown as
    Record<string, { execute(input: object, context: unknown): Promise<{ content: string; revision: string }> }>;
  const call = (name: string, input: object) => tools[mount + "__" + name].execute(input, ctx);
  const read = (file: string) => call("read_file", { filePath: "/workspace/knowledge/" + file });
  assert.ok(!tools.fixture__save_lessons && !tools.fixture__save_document && !tools.fixture__bash);
  assert.ok(tools.fixture__write_file && tools.fixture__edit_file);
  const style = "style/note.md";
  assert.match((await read(style)).content, /1: First/);
  const save = (newText: string, file = style) => call("edit_file", {
    path: "/workspace/knowledge/" + file, edits: [{oldText:"First", newText}],
  });
  const lesson = (content:string) => call("write_file", {
    filePath: "/workspace/knowledge/lessons_reviewer/lessons.md", content,
  });
  await lesson("Use clear headings");
  await assert.rejects(lesson("Replace"), /edit_file/);
  await assert.rejects(save("bad", "style/other.md"), { status: 403 });
  await assert.rejects(save("x".repeat(31)), { status: 413 });
  snapshot = "v2";
  await save("Second");
  const saved = await (await request("view=knowledge/style&file=note.md")).json();
  const edit = (body: string, path = "note.md") =>
    request("view=knowledge/style", { path, parent: saved.revision, body });
  assert.equal((await edit("x".repeat(31))).status, 413);
  assert.equal((await edit("bad", "sibling.md")).status, 403);
  assert.equal((await edit("Latest operator wording")).status, 200);
  await assert.rejects(save("stale"), /not find|not found|match/i);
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
  await assert.rejects(lesson("Wrong assignment"), /access changed/);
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
    {id:"scripts",label:"Helpers",archiveSupportFor:"research",access:()=>"read",
      open:()=>openLocalFolder(join(dir,"script-dir"),{"score.py":"print(42)"})},
    {id:"closed",label:"Closed",archiveSupportFor:"research",access:()=>null,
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

test("standard team storage follows the installation ID across members and isolates other teams", async () => {
  const { provisionTeam } = await import("../../apps/backend/src/workspace/guide-source");
  const { databaseScope } = await import("../../apps/backend/src/workspace/databases");
  const { collections } = await import("../../apps/backend/src/workspace/knowledge");
  async function member(id: string, team: string) {
    const installed = provisionTeam({
      agent: { ...base, definition: { ...base.definition, id, groups: [team], teamGuides: { [team]: "Use shared notes" } } },
      access: () => ({ audience: team, author: id, writable: true }),
      teamWorkspace: { id: team, files: { "agent.md": id } },
    });
    const shared = installed.sharedWorkspace!;
    assert.deepEqual(await collections(shared.knowledge, { kind: "dashboard", mode: "private" }), []);
    const mounts = await collections(shared.knowledge, { kind: "dashboard", mode: "local" });
    const folder = mounts.find(source => source.id === "team");
    assert.ok(folder?.writable && folder.root);
    assert.deepEqual(mounts.map(m => m.id), ["team", "instructions"]);
    assert.equal(mounts.find(source => source.id === "instructions")?.writable, false);
    return { root: folder.root, database: databaseScope(id, shared) };
  }
  const first = await member("author", "publishing");
  assert.ok(first.database);
  assert.deepEqual(readdirSync(first.root).sort(), ["AGENTS.md", "CONTEXT.md"]);
  renameSync(join(first.root, "AGENTS.md"), join(first.root, "Notes.md"));
  unlinkSync(join(first.root, "CONTEXT.md"));
  assert.deepEqual(first, await member("editor", "publishing"));
  assert.deepEqual(readdirSync(first.root), ["Notes.md"]);
  const other = await member("editor", "marketing");
  assert.notEqual(first.root, other.root);
  assert.notEqual(first.database, other.database);
});

test("the team catalog follows connected files, lesson owners and participating roles", async () => {
  const { provisionTeam } = await import("../../apps/backend/src/workspace/guide-source");
  const { catalogEntry } = await import("../../apps/backend/src/eve-catalog");
  const { collections } = await import("../../apps/backend/src/workspace/knowledge");
  const agent = {
    ...entry.agent,
    definition: { ...base.definition, id: "editors", groups: ["Books"], teamGuides: { Books: "Edit" } },
    eve: { mount, subagents: { reviewer: { id: "editor" }, isolated: { workspace: "none" as const } } },
  };
  const installed = provisionTeam({
    agent, access: () => ({ ...scope, writable: true }),
    teamWorkspace: {
      id: "books", files: { "agent.md": "Edit" }, lessons: true,
      connected: { folder: "Library", sources: { style: "Style.md" } },
      knowledge: [{
        id: "style", label: "Editorial style",
        document: { file: "style.md", maxLength: 100, writerRoles: ["reviewer"], inExplorer: true },
        access: caller => caller.kind === "agent" && caller.role === "reviewer" ? "write" : "read",
        open: () => openLocalFolder(join(dir, "editorial-style")),
      }],
    },
  });
  const rows = catalogEntry(agent.definition, installed, true).access!;
  assert.deepEqual(rows.filter(r => r.resourceId === "folder-style").map(r => [r.actor, r.actions, r.scope]), [
    ["coordinator", "Read only", "/workspace/Library/Style.md"],
    ["editor", "Read and write", "/workspace/Library/Style.md"],
  ]);
  assert.ok(!rows.some(r => r.actor === "isolated"));
  assert.equal(catalogEntry(agent.definition, installed, false).access, agent.definition.access);
  const sources = installed.sharedWorkspace!.knowledge!.filter(s => s.lesson);
  assert.deepEqual(sources.map(s => s.id), ["lessons_coordinator", "lessons_reviewer"]);
  const notes = await collections(sources, { kind: "agent", session: child, role: "reviewer", ...scope });
  assert.deepEqual(notes.map(n => n.id), ["lessons_reviewer"]);
  assert.ok(notes[0].edit);
});

test("one team mount serves shell, dashboard, connected sources and old bookmarks", async () => {
  const { provisionTeam } = await import("../../apps/backend/src/workspace/guide-source");
  const { lessonContext } = await import("../../apps/backend/src/workspace/lessons");
  const { mountDocuments, withDocuments } = await import("@melon/agent-runtime/document-mount");
  const { mounted } = await import("../../apps/backend/src/workspace/knowledge");
  const justBash = await import("just-bash");
  const fs = await mountDocuments({
    justBash, defaultFilesystem: new justBash.InMemoryFs(), resolveProjectPath: path => path, storagePath: dir,
  });
  const shell = new justBash.Bash({ fs, cwd: "/workspace" });
  let allowed = true;
  entry.access = () => ({ ...scope, writable: true });
  entry.sharedWorkspace = provisionTeam({ ...entry, sharedWorkspace: {
    id:"shared", label:"Books", audience:scope.audience,
    teamFiles:{ id:"books", connected:{folder:"Publisher",sources:{library:""}}, agreements:"Use references.", allow:()=>allowed },
    knowledge:[roleLessons("reviewer", "Reviewer", () => join(dir,"book-lesson"), () => true),
      {id:"library",label:"Publisher",access:()=>allowed ? "read" : null,
        open:async ()=>(await import("@melon/agent-runtime/document-root")).openMarkdownSnapshot(join(dir,"publisher"),{"Brief.md":"Read me"})}],
    movedFolder: (folder,path) => folder === "research" ? {folder:"team",path:path ? "Reviews/" + path : "Reviews"} : undefined,
    movedDocument: path => ({folder:"team", path:path ? "Reviews/" + path : "Reviews"}),
  }}).sharedWorkspace;
  const resolve = roleGrant("reviewer");
  const grant = (await resolve(child))!;
  const root = grant.teamRoot!;
  const { workspaceMounts } = await import("../../apps/backend/src/workspace/tools");
  const run = (command:string) => withDocuments(root, () => shell.exec(command),
    mounted(grant.knowledge).filter(s=>s.root!==root),true,undefined,true,workspaceMounts(grant));
  assert.match((await lessonContext(resolve,child))!, /Use references/);
  assert.equal((await run("mkdir Reviews && echo verified > Reviews/a.md")).exitCode,0);
  assert.equal((await run("cat /agent/lessons_reviewer/lessons.md")).exitCode,0);
  assert.doesNotMatch((await run("ls")).stdout,/knowledge|lessons/);
  assert.match((await lessonContext(resolve,child))!,/\/workspace\/Publisher\//);
  assert.equal((await request("view=knowledge/team",{path:"Publisher/Brief.md",body:"x",parent:null})).status,403);
  assert.equal((await run("cat Publisher/Brief.md")).stdout,"Read me");
  await assert.rejects(run("echo no > Publisher/Brief.md"),/EROFS/);
  assert.equal((await (await request("view=knowledge/library&file=Brief.md")).json()).body,"Read me");
  assert.notEqual((await run("cat knowledge/team/Reviews/a.md")).exitCode,0);
  assert.equal((await (await request("view=knowledge/team&file=Reviews/a.md")).json()).body,"verified\n");
  assert.equal((await request("view=shared&file=Reviews/a.md")).status,403);
  const viewer = await (await request("documents=1")).json();
  assert.equal(viewer.sharedView,"knowledge/team");
  assert.ok(viewer.views.some((v:{id:string}) => v.id===viewer.sharedView));
  assert.ok(viewer.views.every((v:{id:string}) => v.id!=="shared" && v.id!=="knowledge/working_documents"));
  for (const id of ["working_documents","research"]) {
    assert.deepEqual(await (await request("view=knowledge/"+id+"&file=a.md&preview=1")).json(),
      { moved: {view:"folder-team",file:"Reviews/a.md"} });
    assert.equal((await request("view=knowledge/"+id,{path:"a.md",body:"x",parent:null})).status,403);
  }
  assert.deepEqual(await (await request("view=knowledge/research&preview=1")).json(),
    { moved: {view:"folder-team",directory:"Reviews"} });
  assert.equal((await request("view=knowledge/team",{path:"knowledge/hidden.md",body:"x",parent:null})).status,403);
  const name = "team/Reviews/ratings";
  assert.equal((await request("database", {action:"create", name, statements:[{sql:"CREATE TABLE ratings(score INTEGER)"}]})).status,200);
  assert.equal((await run("echo 'print(42)' > Reviews/report.py")).exitCode,0);
  const bundle = await request("view=knowledge/team&bundle=Reviews");
  assert.equal(bundle.status,200);
  const { writeFile } = await import("node:fs/promises");
  const { restoreArchive } = await import("@melon/agent-runtime/workspace-archive");
  const path = join(dir,"team-archive");
  await writeFile(path + ".zip",new Uint8Array(await bundle.arrayBuffer()));
  const manifest = await restoreArchive(path + ".zip",path);
  assert.deepEqual(manifest.files.map(f=>f.path).sort(), ["files/a.md","files/ratings.sqlite","files/report.py"]);
  allowed = false;
  const reviewer = await resolve(child);
  assert.equal(reviewer?.teamRoot,null);
  assert.equal(reviewer?.database,undefined);
  assert.equal(reviewer?.writable,false);
  assert.deepEqual(reviewer?.knowledge?.map(s=>s.id), ["lessons_reviewer"]);
});

test("standard team leads and specialists share the dashboard roster and published role files", async t => {
  const { attachGuides, provisionTeam } = await import("../../apps/backend/src/workspace/guide-source");
  const { mountDocuments, withDocuments } = await import("@melon/agent-runtime/document-mount");
  const { workspaceMounts } = await import("../../apps/backend/src/workspace/tools");
  const justBash = await import("just-bash");
  const fs = await mountDocuments({
    justBash, defaultFilesystem: new justBash.InMemoryFs(), resolveProjectPath: path => path, storagePath: dir,
  });
  const shell = new justBash.Bash({ fs, cwd: "/workspace" });
  const member = (id: string, name: string, team = "writers") => provisionTeam({
    agent: { ...entry.agent, definition: { ...base.definition, id, name, groups: ["Books"], teamGuides: { Books: "Edit together" } } },
    access: () => ({ ...scope, writable: true }),
    teamWorkspace: { id: team, audience: scope.audience, lessons: true,
      files: { "agent.md": name, "subagents/reviewer/agent.md": "Review for " + name } },
  });
  const [installed] = attachGuides([member(agent, "Writer"), member("editor", "Book Editor"), member("outside", "Other", "other")]);
  const index = installations.indexOf(entry);
  installations[index] = installed;
  t.after(() => { installations[index] = entry; });
  const roster = await (await request("view=knowledge/roster&file=TEAM.md")).json();
  assert.match(roster.body, /Book Editor/);
  assert.doesNotMatch(roster.body, /Other/);
  for (const grant of [await roleGrant()(lead), await roleGrant("reviewer")(child)]) {
    assert.ok(grant?.teamRoot);
    const run = (command: string) => withDocuments(grant.teamRoot!, () => shell.exec(command),
      [], true, undefined, true, workspaceMounts(grant));
    assert.equal((await run("cat TEAM.md")).stdout, roster.body);
    assert.equal((await run("cat 'Agents/Book Editor/subagents/reviewer/agent.md'")).stdout, "Review for Book Editor");
    assert.equal((await run("cat Agents/Writer/agent.md")).stdout, "Writer");
    assert.notEqual((await run("cat Agents/Other/agent.md")).exitCode, 0);
    await assert.rejects(run("echo no > TEAM.md"), /EROFS/);
    await assert.rejects(run("echo no > Agents/Writer/agent.md"), /EROFS/);
  }
  assert.equal(await roleGrant("isolated")(child), null);
  assert.equal((await request("view=knowledge/team", { path: "TEAM.md", body: "duplicate", parent: null })).status, 403);
});
