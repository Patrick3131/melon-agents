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
    PARTNER_SLACK_EDITORS: "U123",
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
  assert.equal((await call("view=dm", undefined, audit)).status, 403);
  assert.equal((await call("view=" + run)).status, 403);
  assert.equal((await call("view=C456")).status, 403);
  const file = { path: "notes.md", body: "Private draft", parent: null };
  assert.equal(
    (await call("view=dm", file, brand, "dashboard", "https://outside.invalid"))
      .status,
    403,
  );
  const thread = "thread/1797204100.123456";
  const channel = documents(async () => ({
    ...grant,
    agent: brand,
    audience: "slack/T123/channel/C123",
    runId: thread,
  }));
  await channel.save({ path: "public.md", body: "Shared", parent: null });
  const views = (await (await call("")).json()).views;
  assert.ok(views.some((v: { id: string }) => v.id === "C123/" + thread));
  assert.equal((await (await call("view=C123/" + thread)).json()).length, 1);
  assert.deepEqual(await (await call("view=dm/" + thread)).json(), []);
  assert.equal((await call("view=C456/" + thread)).status, 403);
  const listing = await (await call("view=C123&q=&offset=0")).json();
  assert.deepEqual(
    listing.map((r: { path: string }) => r.path),
    ["AGENTS.md", "CONTEXT.md", "public.md"],
  );
  const guide = await (await call("view=C123&file=AGENTS.md")).json();
  assert.match(guide.body, /creators/);
  const updated = await call("view=C123", {
    path: "AGENTS.md",
    parent: guide.revision,
    body: "Custom layout",
  });
  assert.equal(updated.status, 200);
  assert.equal(
    (await (await call("view=C123&file=AGENTS.md")).json()).body,
    "Custom layout",
  );
  assert.notEqual(
    (await (await call("view=dm&file=AGENTS.md")).json()).body,
    "Custom layout",
  );
  assert.equal(
    (await (await call("view=C123&history=AGENTS.md")).json()).length,
    2,
  );
  assert.equal((await (await call("view=C123/" + thread)).json()).length, 1);
  const saved = await call("view=dm", file);
  assert.match(saved.headers.get("cache-control")!, /no-store/);
  const revision = await saved.json();
  assert.equal(revision.author, "dashboard");
  assert.equal(
    (await call("view=C123&file=notes.md&revision=" + revision.revision))
      .status,
    404,
  );
  assert.deepEqual(await (await call("view=C123&history=notes.md")).json(), []);
  assert.equal(
    (await call("view=dm", { ...file, body: "Overwritten" })).status,
    409,
  );
  process.env.PARTNER_SLACK_USERS = "U123,U456";
  assert.equal((await call("view=dm&file=notes.md")).status, 403);
  process.env.PARTNER_SLACK_USERS = "U123";
  process.env.MELON_WORKBENCH = "private";
  assert.equal((await call("view=dm&history=notes.md")).status, 403);
  assert.equal((await call("view=C123")).status, 403);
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

test("shared Slack access never acquires the editor DM audience", async () => {
  const { workspaceGrant } = await import("../../apps/backend/src/workspace/access");
  const { rosterScope } = await import("../../agents/brand-partner/host/roster");
  Object.assign(process.env, {
    PARTNER_SLACK_TEAM: "T1",
    PARTNER_SLACK_USERS: "U1,U2",
    PARTNER_SLACK_EDITORS: "U1",
    PARTNER_SLACK_CHANNELS: "C1",
    PARTNER_ROSTERS: "{}",
  });
  const caller = (channel: string, user = "U1") => ({
    authenticator: "slack-webhook",
    principalType: "user" as const,
    principalId: "slack:T1:" + user,
    attributes: { user_id: user, channel_id: channel },
  });
  const resolve = (channel: string, user?: string) =>
    workspaceGrant({
      id: "test",
      auth: {
        current: caller(channel, user),
        initiator: caller(channel, user),
      },
    });
  assert.equal(rosterScope(caller("D1")).editor, true);
  assert.equal(rosterScope(caller("C1")).editor, false);
  assert.equal(
    (await resolve("C1"))?.audience,
    (await resolve("C1", "U2"))?.audience,
  );
  assert.notEqual(
    (await resolve("D1"))?.audience,
    (await resolve("D1", "U2"))?.audience,
  );
  assert.notEqual(
    (await resolve("D1"))?.audience,
    (await resolve("C1"))?.audience,
  );
  await assert.rejects(resolve("C2"), /Unapproved/);
  await assert.rejects(resolve("C1", "U3"), /Unapproved/);
});
