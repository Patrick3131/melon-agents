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
  runId: "first",
};
const bind = (agent = grant.agent, audience = grant.audience) =>
  documents(async () => ({ ...grant, agent, audience }));
const path = "notes/Österreich.md";
test("separate agents and audiences cannot infer, overwrite or restore another document", async () => {
  const secret = await bind().save({ path, parent: null, body: "only here" });
  for (const other of [
    bind("brand-partner"),
    bind("ad-destination-audit"),
    bind("comparison", "other"),
  ]) {
    assert.deepEqual(await other.list({ query: "only" }), []);
    assert.deepEqual(await other.list({ runId: "first" }), []);
    await assert.rejects(other.read(path, secret.revision), { status: 404 });
    await assert.rejects(
      other.save({ path, parent: secret.revision, body: "copy" }),
      { status: 404 },
    );
    await other.save({ path, parent: null, body: "independent" });
    assert.equal((await bind().read(path)).body, "only here");
  }
});
test("working copies can replay, detect conflicts and restore a revision after a human edit", async () => {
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
  assert.equal(head.version, 2);
  assert.deepEqual(await reader.list({ query: "50%" }), []);
  const restored = await reader.save({ ...first, parent: head.revision });
  assert.equal(restored.version, 3);
  assert.deepEqual(
    (await reader.list({ path: first.path })).map((r) => r.version),
    [3, 2, 1],
  );
  assert.equal(
    (await reader.list({ query: "_ 50%" }))[0].revision,
    restored.revision,
  );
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
  assert.equal((await call("view=slack", undefined, audit)).status, 403);
  assert.equal((await call("view=" + run)).status, 403);
  const file = { path: "notes.md", body: "Research draft", parent: null };
  assert.equal(
    (await call("view=slack", file, brand, "dashboard", "https://outside.invalid")).status,
    403,
  );
  for (const old of ["dm/U123", "channel/C123"])
    await bind(brand, "slack/T123/" + old).save({ ...file, body: "Legacy private note" });
  const thread = "thread/1797204100.123456";
  const channel = documents(async () => ({
    ...grant,
    agent: brand,
    audience: "slack/T123/research",
    runId: thread,
  }));
  await channel.save({ path: "public.md", body: "Shared", parent: null });
  const views = (await (await call("")).json()).views;
  assert.deepEqual(views.map((v: { id: string }) => v.id), ["slack", "slack/" + thread]);
  assert.equal((await (await call("view=slack/" + thread)).json()).length, 1);
  assert.equal((await call("view=dm")).status, 403);
  assert.equal((await call("view=C123/" + thread)).status, 403);
  const listing = await (await call("view=slack&q=&offset=0")).json();
  assert.deepEqual(
    listing.map((r: { path: string }) => r.path),
    ["AGENTS.md", "CONTEXT.md", "public.md"],
  );
  const guide = await (await call("view=slack&file=AGENTS.md")).json();
  assert.match(guide.body, /creators/);
  const updated = await call("view=slack", {
    path: "AGENTS.md",
    parent: guide.revision,
    body: "Custom layout",
  });
  assert.equal(updated.status, 200);
  assert.equal(
    (await (await call("view=slack&file=AGENTS.md")).json()).body,
    "Custom layout",
  );
  assert.equal(
    (await (await call("view=slack&history=AGENTS.md")).json()).length,
    2,
  );
  const saved = await call("view=slack", file);
  assert.match(saved.headers.get("cache-control")!, /no-store/);
  const revision = await saved.json();
  assert.equal(revision.author, "dashboard");
  assert.equal((await call("view=slack", { ...file, body: "Overwritten" })).status, 409);
  process.env.PARTNER_SLACK_USERS = "U123,U456";
  assert.equal((await call("view=slack&file=notes.md")).status, 403);
  process.env.PARTNER_SLACK_USERS = "U123";
  process.env.MELON_WORKBENCH = "private";
  assert.equal((await call("view=slack&history=notes.md")).status, 403);
  assert.equal((await call("view=" + run, file, audit)).status, 200);
  delete process.env.MELON_WORKBENCH;
  assert.equal((await call("view=" + run, undefined, audit)).status, 403);
});

test("reconciliation preserves concurrent drafts and accepts clean human changes", async () => {
  const { reconcile } = await import("../../apps/backend/src/workspace/sync");
  const db = bind("comparison", "drafts");
  const local = new Map<string, string>();
  const sandbox = {
    run: async () => ({ exitCode: 0, stdout: [...local.keys()].join("\0") }),
    readBinaryFile: async ({ path }: { path: string }) =>
      Buffer.from(local.get(path)!),
    writeTextFile: async ({
      path,
      content,
    }: {
      path: string;
      content: string;
    }) => local.set(path, content),
  } as unknown as Parameters<typeof reconcile>[0];
  const path = "comparison.md";
  const first = await db.save({ path, body: "Initial", parent: null });
  const initial = await reconcile(sandbox, db, {}, false);
  const edited = await db.save({
    path,
    body: "Human edit",
    parent: first.revision,
  });
  const clean = await reconcile(sandbox, db, initial.files, false);
  assert.equal(local.get("documents/" + path), "Human edit");
  local.set("documents/" + path, "Agent draft");
  await db.save({ path, body: "Human revision", parent: edited.revision });
  const conflict = await reconcile(sandbox, db, clean.files, true);
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(local.get("documents/" + path), "Human revision");
  const [saved] = await db.list({ query: "Agent draft" });
  assert.match(saved.path, /^conflicts\//);
  assert.equal((await db.read(saved.path)).body, "Agent draft");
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

test("JustBash scratch and symlinks never enter the document store", async () => {
  const { Bash } = await import("just-bash");
  const { reconcile } = await import("../../apps/backend/src/workspace/sync");
  const shell = new Bash({ cwd: "/workspace" });
  const db = bind("comparison", "links");
  const sandbox = {
    run: ({ command }: { command: string }) => shell.exec(command),
    readBinaryFile: async () => {
      throw Error("unexpected file access");
    },
  } as unknown as Parameters<typeof reconcile>[0];
  await shell.exec("mkdir -p documents && echo temporary > scratch");
  await reconcile(sandbox, db, {}, true);
  assert.equal((await db.list()).length, 0);
  await shell.exec("ln -s ../scratch documents/draft.md");
  await assert.rejects(
    reconcile(sandbox, db, {}, true),
    /Cannot inspect workspace/,
  );
  assert.equal((await db.list()).length, 0);
});

test("Slack DMs and channels share writable research without sharing private transcripts or roster grants", async () => {
  const { workspaceGrant } = await import("../../apps/backend/src/workspace/access");
  const { workingScope } = await import("../../apps/backend/src/workspace/sync");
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
    attributes: { user_id: user, channel_id: channel, thread_ts: "1797204100.123456" },
  });
  const resolve = (channel: string, user?: string) =>
    workspaceGrant({
      id: "test",
      auth: {
        current: caller(channel, user),
        initiator: caller(channel, user),
      },
    });
  const solo = await resolve("D1");
  assert.ok(solo?.writable);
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
  assert.equal(dm.sessionId, undefined);
  assert.equal(dm.runId, undefined);
  assert.equal(workingScope(dm), workingScope(channel));
  assert.equal(solo.audience, channel.audience);
  assert.equal((await resolve("G2", "U2"))?.audience, channel.audience);
  const shared = documents(async () => channel);
  assert.equal((await shared.read(path)).body, "Shared update");
  const note = await shared.save({ path, parent: update.revision, body: "Channel update" });
  const reader = documents(async () => dm);
  assert.equal((await reader.read(path)).body, "Channel update");
  await reader.recordRead(path, note.revision, "dm-only");
  const [history] = await shared.list({ path });
  assert.ok("reads" in history);
  assert.deepEqual(history.reads, []);
  await reader.save({ path, parent: note.revision, body: "DM update" });
  assert.equal((await shared.read(path)).body, "DM update");
  assert.equal(rosterScope(caller("D1")).root, rosterScope(caller("C1")).root);
  assert.deepEqual(rosterScope(caller("C1")).lists, ["team"]);
  assert.deepEqual(rosterScope(caller("D1")).lists, ["private"]);
  await assert.rejects(resolve("C2"), /Unapproved/);
  await assert.rejects(resolve("C1", "U3"), /Unapproved/);
  process.env.PARTNER_SLACK_TEAM = "T2";
  await assert.rejects(resolve("C1"), /Unapproved/);
});
