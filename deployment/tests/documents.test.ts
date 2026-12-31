import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "eve-documents-"));
process.env.MELON_WORLD = "local";
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
const { documents } = await import("../../apps/backend/src/workspace/documents");
const grant = {
  agent: "comparison",
  audience: "team",
  author: "editor",
  writable: true,
};
const bind = (agent = grant.agent, audience = grant.audience) =>
  documents(async () => ({ ...grant, agent, audience }));
const path = "notes/Österreich.md";
test("separate agents and audiences cannot infer or overwrite another document", async () => {
  const secret = await bind().save({ path, parent: null, body: "only here" });
  for (const other of [
    bind("brand-partner"),
    bind("ad-destination-audit"),
    bind("comparison", "other"),
  ]) {
    assert.deepEqual(await other.list({ query: "only" }), []);
    await assert.rejects(other.read(path), { status: 404 });
    await assert.rejects(
      other.save({ path, parent: secret.revision, body: "copy" }),
      { status: 404 },
    );
    await other.save({ path, parent: null, body: "independent" });
    assert.equal((await bind().read(path)).body, "only here");
  }
});
test("dashboard saves are idempotent and reject a stale draft", async () => {
  const first = {
    path: "reviews/brief.md",
    parent: null,
    body: "Initial _ 50%",
  };
  const a = await bind().save(first);
  assert.deepEqual(await bind().save(first), a);
  const reader = bind();
  const edits = await Promise.allSettled(
    ["Updated", "Changed"].map((body) =>
      bind().save({ ...first, parent: a.revision, body }),
    ),
  );
  assert.equal(edits.filter((e) => e.status === "fulfilled").length, 1);
  assert.equal(edits.find((e) => e.status === "rejected")?.reason.status, 409);
  const head = await reader.read(first.path);
  assert.notEqual(head.revision, a.revision);
  assert.deepEqual(await reader.list({ query: "50%" }), []);
  const restored = await reader.save({ ...first, parent: head.revision });
  assert.equal(restored.body, first.body);
  assert.deepEqual(await reader.list({ query: "_ 50%" }), [{ path: first.path }]);
});
test("scope loss, invalid names and oversized writes fail closed", async () => {
  let access: typeof grant | null = { ...grant, writable: false };
  const store = documents(async () => access);
  await store.list();
  await assert.rejects(store.save({ path, parent: null, body: "x" }), {
    status: 403,
  });
  access = { ...grant, audience: "changed" };
  await assert.rejects(store.list(), { status: 403 });
  access = null;
  await assert.rejects(store.list(), { status: 403 });
  for (const name of [
    "../private",
    "/etc/passwd",
    "notes//x",
    ".eve/credentials",
    "a\\b",
    "a/..",
    "%2fother",
  ]) {
    await assert.rejects(bind().save({ path: name, parent: null, body: "x" }), {
      status: 400,
    });
  }
  await assert.rejects(
    bind().save({
      path: "huge",
      body: "x".repeat(1024 * 1024 + 1),
      parent: null,
    }),
    { status: 413 },
  );
});

test("local workbench validates audience, mode and origin without a second sign-in", async () => {
  const { randomUUID } = await import("node:crypto");
  const { workspaceRequest } = await import("../../apps/backend/src/workspace/api");
  const { reserve } = await import("../../apps/backend/src/store");
  const brand = "brand-partner";
  const audit = "ad-destination-audit";
  const origin = "http://localhost:3211";
  Object.assign(process.env, {
    PARTNER_SLACK_TEAM: "T123",
    PARTNER_SLACK_USERS: "U123",
    PARTNER_SLACK_CHANNELS: "C123",
    MELON_WORKBENCH: "local",
  });
  const call = (
    query: string,
    body?: object,
    agent = brand,
    caller = "dashboard",
    source = origin,
  ) =>
    workspaceRequest(
      new Request(origin + "/api/workspaces/" + agent + "?" + query, {
        headers: {
          origin: source,
          "content-type": "application/json",
          "x-melon-workbench": caller,
        },
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
      }),
      agent,
    );
  const run = randomUUID();
  await reserve(run, audit, "Audit", "0.1.0", {}, 1);
  assert.equal((await call("", undefined, brand, "")).status, 403);
  assert.equal((await call("view=shared", undefined, audit)).status, 403);
  assert.equal((await call("view=" + run)).status, 403);
  const file = { path: "notes.md", body: "Research draft", parent: null };
  assert.equal(
    (await call("view=shared", file, brand, "dashboard", "https://outside.invalid")).status,
    403,
  );
  for (const old of ["dm/U123", "channel/C123", "research"])
    await bind(brand, "slack/T123/" + old).save({ ...file, body: "Legacy private note" });
  const thread = "thread/1797204100.123456";
  const channel = documents(async () => ({
    ...grant,
    agent: brand,
    audience: "agency",
  }));
  await channel.save({ path: "public.md", body: "Shared", parent: null });
  const legacy = randomUUID();
  await reserve(legacy, brand, "Partner", "1", {}, 1);
  for (const id of ["slack", legacy, "agency"]) {
    assert.equal((await call("view=" + id)).status, 403);
    assert.equal((await call("view=" + id, file)).status, 403);
  }
  const viewer = await (await call("")).json();
  assert.equal(viewer.sharedView, "shared");
  assert.deepEqual(viewer.views, [
    { id: "shared", label: "Brand Partnerships · Shared files" },
    { id: "knowledge/coordination", label: "coordination.json", writable: false,
      audience: "Local operator", document: { file: "coordination.json", inExplorer: true, maxLength: 1024 * 1024 } },
  ]);
  const active = await (await call("view=knowledge/coordination&file=coordination.json")).json();
  assert.deepEqual(JSON.parse(active.body), { active: [] });
  assert.equal((await call("view=knowledge/coordination", {
    path: "coordination.json", parent: active.revision, body: "{}",
  })).status, 403);
  assert.equal((await call("view=slack/" + thread)).status, 403);
  assert.equal((await call("view=dm")).status, 403);
  assert.equal((await call("view=C123/" + thread)).status, 403);
  const listing = await (await call("view=shared&q=&offset=0")).json();
  assert.deepEqual(
    listing.map((r: { path: string }) => r.path),
    ["AGENTS.md", "CONTEXT.md", "public.md"],
  );
  const guide = await (await call("view=shared&file=AGENTS.md")).json();
  assert.match(guide.body, /creators/);
  const updated = await call("view=shared", {
    path: "AGENTS.md",
    parent: guide.revision,
    body: "Custom layout",
  });
  assert.equal(updated.status, 200);
  assert.equal(
    (await (await call("view=shared&file=AGENTS.md")).json()).body,
    "Custom layout",
  );
  assert.equal((await call("view=shared&history=AGENTS.md")).status, 400);
  const saved = await call("view=shared", file);
  assert.match(saved.headers.get("cache-control")!, /no-store/);
  const revision = await saved.json();
  assert.equal(revision.body, file.body);
  assert.equal((await call("view=shared", { ...file, body: "Overwritten" })).status, 409);
  process.env.PARTNER_SLACK_USERS = "U123,U456";
  assert.equal((await call("view=shared&file=notes.md")).status, 200);
  process.env.PARTNER_SLACK_USERS = "U123";
  process.env.MELON_WORKBENCH = "private";
  delete process.env.PARTNER_SLACK_TEAM;
  assert.equal((await (await call("view=shared&file=notes.md")).json()).body, file.body);
  assert.equal((await call("view=" + run, file, audit)).status, 200);
  delete process.env.MELON_WORKBENCH;
  assert.equal((await call("view=" + run, undefined, audit)).status, 403);
});

test("revoking a tool's access in flight withholds its result", async () => {
  const { checked } = await import("../../apps/backend/src/workspace/tools");
  let active = true;
  await assert.rejects(
    checked(
      async () => (active ? grant : null),
      {} as Parameters<typeof checked>[1],
      JSON.stringify([grant.agent, grant.audience, grant.author, true]),
      new AbortController().signal,
      async () => {
        active = false;
        return "restricted";
      },
    ),
    /access changed/,
  );
});

test("Slack DMs and channels share writable research without sharing private transcripts or roster grants", async () => {
  const { workspaceGrant } = await import("../../apps/backend/src/workspace/access");
  const { workingScope } = await import("../../apps/backend/src/workspace/session");
  const { rosterScope } = await import("../../agents/brand-partner/host/roster");
  Object.assign(process.env, {
    PARTNER_SLACK_TEAM: "T1",
    PARTNER_SLACK_USERS: "U1",
    PARTNER_SLACK_CHANNELS: "",
    PARTNER_ROSTERS: JSON.stringify({ U1: ["private"], C1: ["team"] }),
  });
  const caller = (channel: string, user = "U1") => ({
    authenticator: "slack-webhook",
    principalType: "user" as const,
    principalId: "slack:T1:" + user,
    attributes: { melonMount: "partner", team_id: "T1", user_id: user, channel_id: channel, thread_ts: "1797204100.123456" },
  });
  const resolve = (channel: string, user?: string) =>
    workspaceGrant({
      id: "test",
      auth: {
        current: caller(channel, user),
        initiator: caller(channel, user),
      },
    });
  for (const mount of [undefined, "tracker", "unknown"]) {
    const member = caller("D1");
    const attributes: Record<string, string> = { ...member.attributes };
    if (mount) attributes.melonMount = mount;
    else delete attributes.melonMount;
    const current = { ...member, attributes };
    assert.equal(await workspaceGrant({ id: "test", auth: { current, initiator: current } }), null);
    assert.throws(() => rosterScope(current), /Unapproved/);
  }
  const solo = await resolve("D1");
  assert.ok(solo?.writable);
  assert.equal(solo.audience, "agency");
  const original = await documents(async () => solo).save({ path, parent: null, body: "Research" });
  await documents(async () => ({ ...solo, audience: "slack/T1/dm/U1" }))
    .save({ path, parent: null, body: "Legacy private note" });

  process.env.PARTNER_SLACK_USERS = "U1,U2";
  const teammate = await resolve("D2", "U2");
  assert.ok(teammate?.writable);
  assert.equal(teammate.audience, solo.audience);
  const fromDm = documents(async () => teammate);
  assert.equal((await fromDm.read(path)).body, "Research");
  const update = await fromDm.save({ path, parent: original.revision, body: "Shared update" });

  process.env.PARTNER_SLACK_CHANNELS = "C1,G2";
  const channel = await resolve("C1");
  const dm = await resolve("D1");
  assert.ok(channel?.writable && dm?.writable);
  assert.ok(!("sessionId" in dm) && !("runId" in dm));
  assert.equal(workingScope(dm), workingScope(channel));
  assert.equal(solo.audience, channel.audience);
  assert.equal((await resolve("G2", "U2"))?.audience, channel.audience);
  const shared = documents(async () => channel);
  assert.equal((await shared.read(path)).body, "Shared update");
  const note = await shared.save({ path, parent: update.revision, body: "Channel update" });
  const reader = documents(async () => dm);
  assert.equal((await reader.read(path)).body, "Channel update");
  await reader.save({ path, parent: note.revision, body: "DM update" });
  assert.equal((await shared.read(path)).body, "DM update");
  assert.equal(rosterScope(caller("D1")).root, rosterScope(caller("C1")).root);
  assert.deepEqual(rosterScope(caller("C1")).lists, ["team"]);
  assert.deepEqual(rosterScope(caller("D1")).lists, ["private"]);
  assert.ok(!(await resolve("C2")));
  assert.deepEqual(rosterScope(caller("C2")).lists, []);
  await assert.rejects(resolve("C1", "U3"), /Unapproved/);
  process.env.PARTNER_SLACK_TEAM = "T2";
  await assert.rejects(resolve("C1"), /Unapproved/);
});

test("one live shell selects the granted directory for each call and shadows old copies", async () => {
  const { Bash, InMemoryFs } = await import("just-bash");
  const { mountDocuments, withDocuments } = await import("@melon/agent-runtime/document-mount");
  const { directoryFor } = await import("../../apps/backend/src/workspace/documents");
  const base = new InMemoryFs();
  await base.mkdir("/workspace/documents", { recursive: true });
  await base.writeFile("/workspace/documents/old.md", "old draft");
  const fs = await mountDocuments({
    justBash: await import("just-bash"), defaultFilesystem: base,
    resolveProjectPath: (path) => path, storagePath: dir,
  });
  const shell = new Bash({ fs, cwd: "/workspace" });
  const run = (audience: string, command: string) =>
    withDocuments(directoryFor({ ...grant, audience }), () => shell.exec(command));
  await assert.rejects(fs.readFile("/workspace/documents/old.md"), /workspace grant/);
  const a = bind(grant.agent, "a");
  const b = bind(grant.agent, "b");
  await Promise.all([a,b].map((store, i) => store.save({ path: "one.md", parent: null, body: "value-" + i })));
  const before = await a.read("one.md");
  assert.equal((await run("a", "cat documents/one.md")).stdout, "value-0");
  assert.equal((await run("b", "cat documents/one.md")).stdout, "value-1");
  assert.equal((await run("b", "cat documents/old.md")).exitCode, 1);
  assert.equal(await base.readFile("/workspace/documents/old.md"), "old draft");
  assert.equal((await run("a", "cd documents && echo updated >> one.md && mv one.md two.md")).exitCode, 0);
  assert.equal((await a.read("two.md")).body, "value-0updated\n");
  assert.equal((await b.read("one.md")).body, "value-1");
  await assert.rejects(a.save({ path: "one.md", parent: before.revision, body: "stale" }), {status:404});
  assert.notEqual((await run("b", "ln -s /etc/passwd documents/link")).exitCode, 0);
  assert.equal((await run("a", "rm documents/two.md")).exitCode, 0);
  assert.deepEqual(await a.list(), []);
});

test("knowledge grants follow each shell call, including mixed reader and editor mounts", async () => {
  const { Bash, InMemoryFs } = await import("just-bash");
  const { mountDocuments, withDocuments } = await import("@melon/agent-runtime/document-mount");
  const { directoryFor } = await import("../../apps/backend/src/workspace/documents");
  const fs = await mountDocuments({
    justBash: await import("just-bash"), defaultFilesystem: new InMemoryFs(),
    resolveProjectPath: path => path, storagePath: dir,
  });
  const shell = new Bash({ fs, cwd: "/workspace" });
  const sources = ["reference", "team"].map(id => ({
    id, root: directoryFor({ ...grant, audience: id }), writable: id === "team",
  }));
  for (const { id } of sources)
    await bind(grant.agent, id).save({ path: "facts.md", parent: null, body: "evidence-" + id });
  const run = (command: string, allowed = sources) =>
    withDocuments(directoryFor(grant), () => shell.exec(command), allowed, false);
  assert.match((await run("ls knowledge")).stdout, /reference/);
  assert.match((await run("grep -r evidence knowledge")).stdout, /evidence-reference/);
  assert.equal((await run("cat knowledge/reference/facts.md")).stdout, "evidence-reference");
  assert.equal((await run("echo saved > knowledge/team/edit.md")).exitCode, 0);
  assert.equal((await bind(grant.agent, "team").read("edit.md")).body, "saved\n");
  for (const command of [
    "echo no > documents/no.md",
    "echo no >> knowledge/reference/facts.md",
    "rm knowledge/reference/facts.md",
    "mv knowledge/reference/facts.md knowledge/team/copy.md",
    "mv knowledge/team/edit.md knowledge/reference/facts.md",
    "ln -s /etc/passwd knowledge/team/link",
    "echo no > knowledge/team/../reference/facts.md",
  ]) {
    const result = await run(command).catch(error => {
      assert.match(error.message, /EROFS/);
      return { exitCode: 1 };
    });
    assert.notEqual(result.exitCode, 0, command);
  }
  assert.equal((await bind(grant.agent, "reference").read("facts.md")).body, "evidence-reference");
  assert.equal((await run("ls knowledge", [])).stdout, "");
  assert.notEqual((await run("cat knowledge/team/edit.md", [])).exitCode, 0);
});

test("the dashboard and Eve resolve the same authorized sources, without exposing roots", async t => {
  const { installations } = await import("../../apps/backend/src/installation");
  const { workspaceRequest } = await import("../../apps/backend/src/workspace/api");
  const { workspaceGrant } = await import("../../apps/backend/src/workspace/access");
  const { directoryFor } = await import("../../apps/backend/src/workspace/documents");
  const { mounted, collections } = await import("../../apps/backend/src/workspace/knowledge");
  const { mkdirSync } = await import("node:fs");
  const root = directoryFor({ ...grant, audience: "shared-source" });
  mkdirSync(root, { recursive: true });
  const origin = "http://localhost:3211";
  process.env.MELON_WORKBENCH = "local";
  const request = (agent: string, query = "", input?: object) =>
    workspaceRequest(new Request(origin + "/api/workspaces/" + agent + "?" + query, {
      method: input ? "POST" : "GET",
      headers: { origin, "content-type": "application/json", "x-melon-workbench": "dashboard" },
      body: input ? JSON.stringify(input) : undefined,
    }), agent);
  const initial = installations.length;
  t.after(() => { installations.splice(initial); });
  for (const id of ["editor", "reader", "hidden"] as const) {
    const base = installations[0];
    installations.push({
      agent: { ...base.agent, definition: { ...base.agent.definition, id } },
      access: session => session.id === id ? grant : null,
      sharedWorkspace: {
        id: "shared", audience: grant.audience, label: "Fixture",
        movedDocument: path => path.startsWith("research/") ? { folder: "library", path: "project.md" } : undefined,
        knowledge: [{
          id: "library", label: "Library",
          access: caller => id === "hidden" || (caller.kind === "agent" && !!caller.session.parent)
            ? null : id === "editor" ? "write" : "read",
          open: () => ({ kind: "local", root }),
        }, {
          id: "snapshot", label: "Snapshot", access: () => "write",
          open: () => ({ kind: "snapshot", root: dir + "/reference-fixture", revision: "123", syncedAt: "2026-01-01" }),
        }, {
          id: "missing", label: "Missing", access: () => "read",
          open() { throw Error("private-path"); },
        }],
      },
    });
  }
  mkdirSync(dir + "/reference-fixture");
  const view = "view=knowledge/library";
  const file = { path: "project.md", body: "unique fact", parent: null };
  assert.equal((await request("editor", view, file)).status, 200);
  assert.equal((await request("reader", view, file)).status, 403);
  assert.equal((await request("editor", "view=knowledge/snapshot", file)).status, 403);
  assert.equal((await request("hidden", view + "&q=unique")).status, 403);
  const children = await (await request("reader", view + "&directory=")).json();
  assert.equal(children.view.writable, false);
  assert.deepEqual(children.files, [{ path: file.path, directory: false }]);
  assert.equal((await request("hidden", view + "&directory=")).status, 403);
  assert.equal((await request("editor", view + "&directory=../")).status, 400);
  const oldPath = "research/2027/01/advertisers/plan.md";
  assert.equal((await request("editor", "view=shared", { ...file, path: oldPath })).status, 200);
  const alias = "view=knowledge/working_documents";
  const branch = await (await request("editor", alias + "&directory=research/2027/01/advertisers")).json();
  assert.deepEqual(branch.files, [{ path: oldPath, directory: false }]);
  assert.equal((await (await request("editor", alias + "&file=" + oldPath)).json()).body, file.body);
  const moved = alias + "&file=research/moved.md";
  assert.deepEqual(await (await request("editor", moved + "&preview=1")).json(),
    { moved: { view: "folder-library", file: "project.md" } });
  assert.equal((await request("hidden", moved + "&preview=1")).status, 404);
  assert.equal((await request("editor", moved + "&download=1")).status, 404);
  assert.equal((await request("editor", moved)).status, 404);
  const original = await request("editor", alias + "&file=" + oldPath + "&download=1");
  assert.match(original.headers.get("content-disposition") ?? "", /^attachment;/);
  assert.equal(await original.text(), file.body);
  const preview = await request("editor", alias + "&file=" + oldPath + "&preview=1");
  assert.equal((await preview.json()).bytes, Buffer.byteLength(file.body));
  const metadata = await (await request("hidden")).text();
  assert.ok(!metadata.includes(root));
  assert.doesNotMatch(metadata, /Library|private-path/);
  assert.match(metadata, /"unavailable":true/);
  assert.deepEqual(await (await request("reader", view + "&q=unique")).json(), [{path: file.path}]);
  const saved = await (await request("reader", view + "&file=project.md")).json();
  assert.equal(saved.body, file.body);
  const principal = { authenticator: "fixture", attributes: {}, principalType: "user" as const, principalId: "test" };
  for (const id of ["editor","reader","hidden"]) {
    const current = await workspaceGrant({ id, auth: { current: principal, initiator: principal } });
    const library = mounted(current?.knowledge).find(s => s.id === "library");
    assert.equal(library?.writable, id === "hidden" ? undefined : id === "editor");
    if (library) {
      const bound = documents(async () => ({ ...grant, collectionRoot: library.root, writable: library.writable }));
      assert.equal((await bound.read(file.path)).body, file.body);
    }
  }
  const sources = installations[initial].sharedWorkspace!.knowledge!;
  await assert.rejects(collections([...sources, sources[0]], {kind:"dashboard", mode:"local"}), /Invalid/);
  await assert.rejects(collections([{ ...sources[0], id: "../escape" }], {kind:"dashboard", mode:"local"}), /Invalid/);
});

test("operator explorer discovers existing working documents without changing agent grants", async () => {
  const { explorerInstallation } = await import("../../apps/backend/src/workspace/explorer");
  const { collections } = await import("../../apps/backend/src/workspace/knowledge");
  const { directoryFor } = await import("../../apps/backend/src/workspace/documents");
  const { mkdirSync, writeFileSync, realpathSync } = await import("node:fs");
  const owner = { ...grant, agent: "researcher" };
  const entry = {
    agent: { definition: { id: owner.agent, name: "Researcher" } },
    sharedWorkspace: { id: "shared", audience: owner.audience, label: "Team" },
  } as import("@melon/agent-runtime/host").Installation;
  const root = directoryFor(owner);
  mkdirSync(join(root, "research", "2027"), { recursive: true });
  for (let i = 0; i < 104; i++) writeFileSync(join(root, "research", "2027", i + ".md"), "");
  const target = "research/2027/plan.md";
  writeFileSync(join(root, target), "existing");
  writeFileSync(join(root, "large.csv"), Buffer.alloc(1024 * 1024 + 1));
  const sources = explorerInstallation(entry).sharedWorkspace!.knowledge;
  assert.equal(entry.sharedWorkspace!.knowledge, undefined);
  assert.deepEqual(await collections(sources, { kind: "dashboard", mode: "private" }), []);
  const [folder] = await collections(sources, { kind: "dashboard", mode: "local" });
  assert.equal(folder.root, realpathSync(root));
  const store = documents(async () => ({ ...owner, collectionRoot: folder.root }));
  const top = await store.children("");
  assert.deepEqual(top.files.map(item => item.path), ["research", "large.csv"]);
  const page = await store.children("research/2027", undefined, target);
  assert.equal(page.files.length, 100);
  assert.equal(page.revealed?.path, target);
  assert.equal((await store.read(target)).body, "existing");
  assert.equal((await store.children("research/2027", page.cursor)).files.length, 5);
  await assert.rejects(store.children("../"), { status: 400 });
  writeFileSync(join(root, "research", "2027", "new.md"), "");
  await assert.rejects(store.children("research/2027", page.cursor), { status: 409 });
});

test("workspace search pages authorized files, isolates teams and reports offline sources", async () => {
  const { directoryFor } = await import("../../apps/backend/src/workspace/documents");
  const { searchWorkspace } = await import("../../apps/backend/src/workspace/search");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const origin = "http://localhost:3211";
  process.env.MELON_WORKBENCH = "local";
  const entries = ["first", "second"].map(agent => {
    const root = directoryFor({ agent, audience: "search" });
    mkdirSync(root, { recursive: true });
    for (let i = 0; i < 104; i++) writeFileSync(join(root, i + ".md"), "search evidence");
    writeFileSync(join(root, "large.csv"), Buffer.alloc(1024 * 1024 + 1));
    return {
      agent: { definition: { id: agent, name: agent, groups: [agent] } },
      sharedWorkspace: {
        id: "shared", audience: "search", label: "Workspace",
        knowledge: [
          { id: "missing", label: "Unavailable", access: () => "read", open: () => { throw Error("offline"); } },
          { id: "denied", label: "Denied", access: () => null, open: () => { throw Error("denied"); } },
        ],
      },
    } as unknown as import("@melon/agent-runtime/host").Installation;
  });
  const search = (query: string, signal?: AbortSignal) =>
    searchWorkspace(new Request(origin + "/api/workspaces/first?" + query, {
      signal, headers: { origin, "x-melon-workbench": "dashboard" },
    }), entries, "local");
  const first = await search("team=first&search=evidence");
  assert.deepEqual(first.unavailable, ["Unavailable"]);
  assert.equal(first.next, 100);
  const last = await search("team=first&search=evidence&offset=" + first.next);
  assert.equal(last.next, undefined);
  const files = [...first.files, ...last.files];
  assert.equal(new Set(files.map(item => item.path)).size, 104);
  assert.ok(files.every(item => item.agent === "first" && item.view === "folder-working_documents"));
  assert.equal((await search("search=large.csv")).files.length, 2);
  assert.deepEqual((await search("team=other&search=evidence")).files, []);
  await assert.rejects(search("search=large", AbortSignal.abort()), { name: "AbortError" });
});

test("cached content matches follow changes, single-file grants and revocation", async () => {
  const { writeFile, unlink } = await import("node:fs/promises");
  const { setTimeout: delay } = await import("node:timers/promises");
  const root = mkdtempSync(join(dir,"index-"));
  let allowed = true;
  const store = documents(async () => allowed ? { ...grant, collectionRoot: root } : null);
  const a = await store.save({ path:"alpha.md", parent:null, body:"first version" });
  await store.save({ path:"nested/beta.md", parent:null, body:"first version" });
  assert.equal((await store.list({query:"first"})).length, 2);
  assert.deepEqual(await store.list({query:"first", only:"alpha.md"}), [{path:"alpha.md"}]);
  await store.save({ path:a.path, parent:a.revision, body:"second version" });
  assert.deepEqual(await store.list({query:"first"}), [{path:"nested/beta.md"}]);
  await writeFile(join(root,"nested","beta.md"),"third version");
  await unlink(join(root,"alpha.md"));
  for (let i=0; i<50; i++) {
    if ((await store.list({query:"version"})).length === 1 && (await store.list({query:"third"})).length === 1) break;
    await delay(20);
  }
  assert.deepEqual(await store.list({query:"third"}), [{path:"nested/beta.md"}]);
  assert.deepEqual(await store.list({query:"second"}), []);
  allowed = false;
  await assert.rejects(store.list({query:"third"}), {status:403});
});

test("previews preserve complete UTF-8 revisions, bound large originals and reject linked paths", async () => {
  const { writeFile, symlink, mkdir } = await import("node:fs/promises");
  const { previewFile } = await import("../../apps/backend/src/workspace/documents");
  const root = mkdtempSync(join(dir,"originals-"));
  const store = documents(async () => ({ ...grant, collectionRoot:root }));
  const saved = await store.save({ path:"text.md", parent:null, body:"\ufeffMünchen" });
  const complete = await previewFile(store, saved.path);
  assert.ok("revision" in complete);
  assert.equal(complete.revision,saved.revision);
  await writeFile(join(root,"large.csv"),"a".repeat(1024*1024+1));
  assert.equal((await previewFile(store,"large.csv")).body.length,65536);
  await writeFile(join(root,"binary.pdf"), Buffer.from([255,0,254]));
  assert.equal((await previewFile(store,"binary.pdf")).body,"");
  const {handle} = await store.openFile("binary.pdf");
  try { assert.deepEqual(await handle.readFile(),Buffer.from([255,0,254])); }
  finally { await handle.close(); }
  await mkdir(join(root,"folder"));
  await symlink(root,join(root,"folder","link"));
  await assert.rejects(store.openFile("folder/link/text.md"),{status:404});
  await assert.rejects(store.openFile("../text.md"),{status:400});
});

test("edits preserve prior content, isolate replaced files and reconcile interrupted publication", async () => {
  const {timeline}=await import("../../apps/backend/src/workspace/timeline");
  const {writeFile,unlink}=await import("node:fs/promises");
  const root=mkdtempSync(join(dir,"history-"));
  const file=join(root,"draft.md");
  const store=documents(async()=>({...grant,collectionRoot:root}));
  const path="draft.md";
  await writeFile(file,"original");
  const initial=await store.read(path);
  const a=await store.save({path,body:"edited",parent:initial.revision});
  await store.save({path,body:"edited",parent:initial.revision});
  const rows=await store.edits(path);
  assert.ok(Array.isArray(rows));
  assert.deepEqual(rows.map(row=>row.author),["editor","Unknown"]);
  const event=String(rows[1].event);
  assert.deepEqual(await store.edits(path,0,event),{body:"original"});
  const history=await timeline(root,path,a);
  await assert.rejects(history.replace("disk full","editor",async()=>{throw Error("disk full")}));
  assert.deepEqual(await store.edits(path),rows);
  await assert.rejects(history.replace("new","editor",async()=>{await writeFile(file,"new");throw Error("interrupted")}));
  const recovered=await store.edits(path);
  assert.ok(Array.isArray(recovered));
  assert.equal(recovered.length,3);
  assert.equal(recovered[0].author,"editor");
  await writeFile(file,"external");
  await assert.rejects(store.save({path,body:"original",parent:a.revision}),{status:409});
  const changed=await store.edits(path);
  assert.ok(Array.isArray(changed));
  assert.equal(changed[0].author,"Unknown");
  await unlink(file);
  await store.save({path,body:"replacement",parent:null});
  await assert.rejects(store.edits(path,0,event),{status:404});
  await store.save({path:"script.py",body:"print(1)",parent:null});
  await assert.rejects(store.edits("script.py"),{status:400});
});

test("managed moves keep identity, reject collisions and isolate replaced and deleted links",async()=>{
  const root=mkdtempSync(join(dir,"moves-"));
  const doc=()=>documents(async()=>({...grant,collectionRoot:root,fixed:["brief.md"]}));
  const path="report.md";
  const a=await doc().save({path,parent:null,body:"evidence"});
  const source={path,parent:a.revision};
  const action=async (input:object)=>await doc().manage(input) as {path:string;asset:string};
  const {asset}=await action({...source,kind:"identify"});
  const target="investigations/plan.md";
  const moved=await action({...source,kind:"move",target});
  assert.equal(moved.asset,asset);
  assert.deepEqual(await action({kind:"alias",path}),{path:target});
  assert.equal((await action({kind:"resolve",asset})).path,target);
  await assert.rejects(doc().read(path),{status:404});
  const replacement=await doc().save({path,parent:null,body:a.body});
  assert.notEqual((await action({...source,kind:"identify"})).asset,asset);
  assert.equal((await action({kind:"resolve",asset})).path,target);
  await assert.rejects(doc().save({...source,asset,body:"different"}),{status:409});
  await assert.rejects(action({...source,asset,kind:"trash"}),{status:409});
  await assert.rejects(action({kind:"alias",path}),{status:404});
  await assert.rejects(action({...source,kind:"move",target}),{status:409});
  await assert.rejects(action({...source,kind:"move",target:"../out.md"}),{status:400});
  await assert.rejects(action({...source,kind:"move",target:"brief.md"}),{status:409});
  const brief=await doc().save({path:"brief.md",parent:null,body:"default"});
  await assert.rejects(action({kind:"trash",path:brief.path,parent:brief.revision}),{status:403});
  await assert.rejects(action({kind:"trash",path:target,parent:brief.revision}),{status:409});
  const copy=await action({...source,kind:"copy",target:"another.md"});
  assert.notEqual(copy.asset,asset);
  assert.equal((await doc().read(copy.path)).body,a.body);
  await action({...source,path:target,kind:"trash"});
  await assert.rejects(action({kind:"resolve",asset}),{status:404});
  await assert.rejects(action({kind:"restore",asset,target:path}),{status:409});
  assert.deepEqual(await doc().read(path),replacement);
  const items=await doc().manage({kind:"trashList"});
  assert.ok(Array.isArray(items));
  assert.deepEqual(items.map(item=>item.path),[target]);
  await assert.rejects(bind("other").manage({kind:"restore",asset,target}),{status:404});
  const restored=await action({kind:"restore",asset,target:"recovered.md"});
  assert.equal(restored.asset,asset);
  assert.deepEqual(await doc().manage({kind:"trashList"}),[]);
  assert.equal((await action({kind:"resolve",asset})).path,restored.path);
  assert.equal((await doc().read(restored.path)).body,a.body);
  const changes=await doc().edits(restored.path);
  assert.ok(Array.isArray(changes));
  assert.deepEqual(changes.map(item=>item.kind),["restore","trash","move","edit"]);
});

test("interrupted moves reconcile from disk before resolving a link or reusing its path",async()=>{
  const {timeline}=await import("../../apps/backend/src/workspace/timeline");
  const {rename}=await import("node:fs/promises");
  const root=mkdtempSync(join(dir,"pending-move-"));
  const store=documents(async()=>({...grant,collectionRoot:root}));
  const path="source.md", target="target.md";
  const a=await store.save({path,parent:null,body:"contents"});
  const log=await timeline(root,path,a);
  const resolve=()=>store.manage({kind:"resolve",asset:log.asset});
  await assert.rejects(log.replace(a.body,"editor",async()=>{throw Error("disk full")},"move",target));
  assert.deepEqual(await resolve(),{path});
  await assert.rejects(log.replace(a.body,"editor",async()=>{
    await rename(join(root,path),join(root,target));
    throw Error("process stopped");
  },"move",target));
  await store.save({path,parent:null,body:a.body});
  assert.deepEqual(await resolve(),{path:target});
});

test("an edit refreshes ancestor listings without reading sibling evidence again", async () => {
  const { ReadWriteFs } = await import("just-bash");
  const { searchFiles, invalidateSearch } = await import("../../apps/backend/src/workspace/search-index");
  const root = mkdtempSync(join(dir,"search-siblings-"));
  const store = documents(async()=>({...grant,collectionRoot:root}));
  await store.save({path:"evidence/input.md",parent:null,body:"persisted"});
  const fs = new ReadWriteFs({root});
  let reads = 0;
  const read = fs.readFileBuffer.bind(fs);
  fs.readFileBuffer = async path => {
    if (path.endsWith("input.md")) reads++;
    return read(path);
  };
  const query = () => searchFiles(fs,root,"persisted",undefined,()=>true,1024);
  try {
    assert.equal((await query()).matches.length,1);
    assert.equal(reads,1);
    // Drain any queued creation notifications from the setup write before
    // counting file opens triggered by edits in a different branch.
    await new Promise(resolve=>setTimeout(resolve,200));
    await query();
    reads=0;
    const plan = await store.save({path:"new/topic/plan.md",parent:null,body:"persisted"});
    assert.equal((await query()).matches.length,2);
    await store.save({path:plan.path,parent:plan.revision,body:"replaced"});
    assert.deepEqual((await query()).matches,[{path:"evidence/input.md"}]);
    assert.equal(reads,0);
  } finally { invalidateSearch(root); }
});
