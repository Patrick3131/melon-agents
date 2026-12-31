import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { coordination, projectAssignments } from "../sessions/coordination";

test("late peers, isolated work, dashboard view and cleanup", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "assignments-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { publish, context, workspace } = coordination(root);
  const roles = {
    lookup: { actor: "Research", responsibility: "listing" },
    verify: { actor: "Directory", responsibility: "contacts" },
  };
  const message = "[work:one] private";
  const reader = { ticket: "a", actor: "Research", message };
  const rows = (state: string) =>
    projectAssignments(
      [
        {
          callId: "1",
          name: "lookup",
          input: { request: { question: message } },
          state: "running",
        },
        {
          callId: "2",
          name: "verify",
          input: { message: "[work:two] private" },
          state: "running",
        },
        {
          callId: "3",
          name: "directory",
          kind: "agent",
          input: { message },
          state,
          output: "private result",
        },
      ] as unknown as Parameters<typeof projectAssignments>[0],
      roles,
    );
  await publish("a", rows("requested"));
  assert.equal(await context(reader), null);
  for (const status of ["running", "completed", "cancelled", "failed"]) {
    await publish("a", rows(status));
    assert.match((await context(reader)) ?? "", new RegExp(status === "running" ? "working" : status));
    assert.equal(await context({ ...reader, ticket: "b" }), null);
    assert.doesNotMatch((await context(reader)) ?? "", /private/);
  }
  const db = new DatabaseSync(join(root,"activity.sqlite"));
  try {
    assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM assignments").all()), /private|assignment|finding|request/);
    db.exec("ALTER TABLE assignments ADD COLUMN finding TEXT DEFAULT 'private result'");
  } finally { db.close(); }
  const resumed = await context(reader);
  assert.match(resumed ?? "", /Directory.*failed/);
  assert.doesNotMatch(resumed ?? "", /private/);
  assert.equal(workspace.access({ kind: "dashboard", mode: "local" }), "read");
  assert.equal(workspace.access({ kind: "dashboard", mode: "private" }), null);
  const view = async () => {
    await workspace.open();
    return readFile(join(root, "view", "coordination.json"), "utf8");
  };
  assert.doesNotMatch(await view(), /private/);
  const revision = () => stat(join(root, "view", "coordination.json")).then((s) => s.ino);
  const before = await revision();
  await view();
  assert.equal(await revision(), before);
  await publish("a", []);
  assert.deepEqual(JSON.parse(await view()), { active: [] });
});

test("twenty items keep separate contexts even with a shared company URL", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "many-assignments-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { publish, context } = coordination(root);
  const items = Array.from({ length: 20 }, (_, i) => "[work:opening-" + i + "] https://example.org/jobs");
  const rows = projectAssignments(
    items.flatMap((message, i) => [
      {
        callId: "research-" + i,
        name: "research",
        input: { question: message },
        state: "running",
      },
      {
        callId: "directory-" + i,
        name: "directory",
        input: { message: message + " item-" + i },
        state: i === 1 ? "failed" : "running",
      },
    ]) as unknown as Parameters<typeof projectAssignments>[0],
    {
      research: { actor: "Research", responsibility: "listing" },
      directory: { actor: "Directory", responsibility: "contacts" },
    },
  );
  await publish("parent", rows);
  for (const [i, message] of items.entries()) {
    const content = await context({
      actor: "Research",
      ticket: "parent",
      message,
    });
    assert.deepEqual(content?.split("\n").slice(1), [
      "Directory · contacts · " + (i === 1 ? "failed" : "working"),
    ]);
  }
});

test("a follow-up inherits its prior result scope without replaying old assignments", () => {
  const calls = [
    {
      turnId: "a",
      name: "research",
      callId: "1",
      state: "completed",
      input: { question: "[work:listing] read it" },
      output: { resultId: "known" },
    },
    {
      turnId: "b",
      name: "research",
      callId: "2",
      state: "running",
      input: { question: "Check location", resultId: "known" },
    },
    {
      turnId: "b",
      name: "research",
      callId: "3",
      state: "running",
      input: { question: "Other", resultId: "unknown" },
    },
  ] as unknown as Parameters<typeof projectAssignments>[0];
  const roles = { research: { actor: "Research", responsibility: "public evidence" } };
  const rows = projectAssignments(calls, roles, undefined, "b");
  assert.equal(rows.length, 2);
  assert.equal(rows[1]?.isolated, true);
  assert.doesNotMatch(JSON.stringify(rows), /Check location/);
  assert.equal(rows[0]?.scope, projectAssignments(calls, roles)[0]?.scope);
});

test("multi-source handoffs reuse the original URL and structured work stays visible without leaking evidence", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "handoff-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { publish, context, workspace } = coordination(root);
  const request = "Check https://a.test/jobs";
  const message = "Compare https://other.test with https://a.test/jobs and https://a.test/jobs.";
  const rows = projectAssignments(
    [
      {
        callId: "1",
        name: "ask",
        input: { question: request },
        state: "completed",
        output: { status: "TASK_STATE_COMPLETED", evidence: "verified" },
      },
      {
        callId: "2",
        name: "sales__directory_specialist",
        kind: "agent",
        input: { message },
        state: "running",
      },
      { callId: "3", name: "ask", input: { request: { kind: "strategy" } }, state: "running" },
    ] as unknown as Parameters<typeof projectAssignments>[0],
    { ask: { actor: "Research", responsibility: "facts" } },
    undefined,
    undefined,
    request,
  );
  await publish("ticket", rows);
  const view = async () => {
    await workspace.open();
    return JSON.parse(await readFile(join(root, "view", "coordination.json"), "utf8")).active;
  };
  assert.equal((await view()).length, 2);
  const result = await context({ ticket: "ticket", actor: "Directory Specialist", message });
  assert.match(result ?? "", /Research.*completed/);
  assert.doesNotMatch(result ?? "", /verified|example|https/);
  assert.doesNotMatch(result ?? "", /strategy/);
  await publish("ticket", []);
  assert.deepEqual(await view(), []);
});

test("peer results follow the original handle across a reused lane, never the transport outcome", () => {
  const role = { ask: { actor: "Research", responsibility: "verification" } };
  const ask = (id: string, status: string) => ({
    name: "ask",
    callId: id,
    turnId: "turn",
    state: "completed",
    input: { request: { kind: "ask", question: "Check https://example.test/jobs for " + id, lane: 0 } },
    output: { status, resultId: id },
  });
  const a = ask("A", "TASK_STATE_WORKING");
  const b = ask("B", "TASK_STATE_SUBMITTED");
  const status = (state: string) => ({
    name: "ask",
    callId: "poll",
    turnId: "turn",
    state: "completed",
    input: { request: { kind: "status", resultId: "A", lane: 0 } },
    output: { status: state, resultId: "A" },
  });
  const project = (...calls: unknown[]) =>
    projectAssignments(calls as Parameters<typeof projectAssignments>[0], role, undefined, "turn");
  const initial = project(a, b);
  assert.deepEqual(
    initial.map((r) => r.status),
    ["working", "working"],
  );
  assert.ok(initial.every((r) => r.isolated));
  assert.notEqual(initial[0].scope, initial[1].scope);
  for (const [state, expected] of Object.entries({
    TASK_STATE_COMPLETED: "completed",
    TASK_STATE_FAILED: "failed",
    TASK_STATE_CANCELED: "cancelled",
    TASK_STATE_INPUT_REQUIRED: "waiting",
    unavailable: "unavailable",
    busy: "unavailable",
    unexpected: "unknown",
  })) {
    assert.equal(project(ask("A", state))[0].status, expected);
    assert.deepEqual(
      project(a, b, status(state)).map((r) => r.status),
      [expected, "working"],
    );
  }
  const continuation = { ...status("TASK_STATE_COMPLETED"), input: { resultId: "A", offset: 120 } };
  assert.deepEqual(project(a, b, continuation).map(r => r.status), ["completed", "working"]);
  assert.deepEqual(project(continuation), []);
  assert.deepEqual(project({ ...a, turnId: "previous" }, status("TASK_STATE_COMPLETED")), []);
  assert.equal(project({ ...a, outputRef: { withheld: true } })[0].status, "unknown");
  const unavailable = { ...status(""), output: { status: "unavailable" } };
  assert.equal(project(a, unavailable)[0].status, "unavailable");
  assert.equal(project(a, unavailable, status("TASK_STATE_COMPLETED"))[0].status, "completed");
  const crossed = { ...status(""), output: { status: "TASK_STATE_FAILED", resultId: "B" } };
  assert.deepEqual(
    project(a, b, crossed).map((r) => r.status),
    ["working", "working"],
  );
});

test("a same-turn follow-up replaces its prior assignment without losing other actors", () => {
  const calls = [
    {
      callId: "1",
      name: "ask",
      input: { question: "Check https://example.test/jobs" },
      state: "completed",
      output: { status: "TASK_STATE_COMPLETED", resultId: "A" },
    },
    {
      callId: "2",
      name: "directory",
      kind: "agent",
      taskId: "native",
      input: { message: "Save https://example.test/jobs" },
      state: "completed",
    },
    {
      callId: "3",
      name: "ask",
      input: { question: "Follow up", resultId: "A" },
      state: "completed",
      output: { status: "TASK_STATE_WORKING", resultId: "B" },
    },
    {
      callId: "4",
      name: "directory",
      kind: "agent",
      input: { taskId: "native", message: "Save the source" },
      state: "running",
    },
    {
      callId: "5",
      name: "ask",
      input: { request: { kind: "status", resultId: "A" } },
      state: "completed",
      output: { status: "TASK_STATE_COMPLETED", resultId: "A" },
    },
  ] as unknown as Parameters<typeof projectAssignments>[0];
  const rows = projectAssignments(calls, { ask: { actor: "Research", responsibility: "verification" } });
  assert.deepEqual(
    rows.map((row) => [row.actor, row.status]),
    [
      ["Research", "working"],
      ["Directory", "working"],
    ],
  );
  assert.ok(rows.every((row) => !row.isolated && row.scope === rows[0].scope));
});

test("same-role specialists match their native call ID even with identical follow-up messages", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "same-role-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { publish, context } = coordination(root);
  const rows = projectAssignments(
    ["a", "b"].flatMap((id) => [
      {
        name: "web",
        kind: "agent",
        callId: id,
        state: "running",
        input: { message: "[work:" + id + "] find it" },
      },
      {
        name: "check",
        kind: "agent",
        callId: id + "-check",
        state: id === "a" ? "failed" : "running",
        input: { message: "[work:" + id + "] verify" },
      },
    ]) as unknown as Parameters<typeof projectAssignments>[0],
    {},
  );
  await publish("ticket", rows);
  const reader = { ticket: "ticket", actor: "Web", message: "Follow up" };
  assert.equal(await context(reader), null);
  assert.match((await context({ ...reader, callId: "a" })) ?? "", /Check.*failed/);
  assert.match((await context({ ...reader, callId: "b" })) ?? "", /Check.*working/);
  assert.equal(await context({ ...reader, callId: "missing", message: "[work:a] find it" }), null);
});

test("history survives restart, late hooks and 40 concurrent specialists without repeating work",async t=>{
  const dir = await mkdtemp(join(tmpdir(),"assignment-replay-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const tasks = projectAssignments(Array.from({length:40},(_,i)=>({
    kind:"agent",name:"team__expert_"+i,callId:String(i),state:"running",input:{message:"private request"},
  })) as unknown as Parameters<typeof projectAssignments>[0],{});
  const first = coordination(dir);
  const at="2026-12-31T12:00:00Z";
  await first.publish("session",tasks,{position:1,at,lead:"Research"});
  const second=coordination(dir);
  const db = new DatabaseSync(second.activity.source(),{readOnly:true});
  t.after(()=>db.close());
  function count(table:string) { return db.prepare("SELECT count(*) AS n FROM "+table).get()?.n; }
  assert.equal(count("active"),40);
  await second.publish("session",tasks.map(row=>({...row,status:"completed"})),{position:2,at:"2026-12-31T12:00:05Z"});
  await first.publish("session",tasks,{position:1,at});
  assert.equal(count("active"),0);
  assert.equal(count("history"),40);
  assert.equal(db.prepare("SELECT count(*) AS n FROM history WHERE seconds=5 AND parent='Research'").get()?.n,40);
  await second.publish("session",[],{position:3});
  await second.publish("session",tasks,{position:3});
  assert.equal(count("active"),0);
  assert.equal(count("history"),40);
  await first.publish("session",tasks.slice(0,1),{branch:"peer",position:1});
  await first.publish("session",[],{position:4,ended:"cancelled"});
  assert.equal(count("active"),1);
  await second.publish("session",[],{branch:"peer",position:2,ended:"cancelled"});
  assert.equal(count("active"),0);
  assert.equal(count("history"),41);
  assert.equal(db.prepare("SELECT count(*) AS n FROM history WHERE status='cancelled'").get()?.n,1);
});

test("repair a missed settlement from a final Eve view without reopening the assignment",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"assignment-recover-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const calls = [{callId:"id",kind:"agent",name:"expert",state:"running"}];
  const view=()=>projectAssignments(calls as unknown as Parameters<typeof projectAssignments>[0],{});
  await coordination(dir).publish("ticket",view(),{position:1});
  calls[0].state="completed";
  const restarted=coordination(dir);
  await restarted.publish("ticket",view(),{position:5,ended:"unknown"});
  calls[0].state="running";
  await restarted.publish("ticket",view(),{position:2});
  const db=new DatabaseSync(restarted.activity.source(),{readOnly:true});
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM active").get()?.n,0);
    assert.deepEqual(db.prepare("SELECT status FROM history").all().map(row=>row.status),["completed"]);
  } finally { db.close(); }
});
