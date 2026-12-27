import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "melon-activity-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
process.env.MELON_WORLD = "local";
after(() => rmSync(dir, { recursive: true, force: true }));
const { sql } = await import("../src/store");
const { activityQuery, activityPage } = await import("../src/runs/activity");
const agents = [
  { id: "writer", name: "Writer", conversation: { field: "prompt", placeholder: "" }, groups: ["North", "South"] },
  { id: "checks", name: "Checks", groups: ["South"] },
];
const receipts = [
  { id: "without-job", agent: "checks", ranAt: Date.parse("2026-01-03"), outcome: "failed" as const, name: "Nightly check" },
  { id: "linked", agent: "writer", ranAt: Date.parse("2026-01-04"), outcome: "dispatched" as const, name: "Routine" },
];
const signal = new AbortController().signal;
const allow = async (row: Record<string, unknown>) => row.session_id === "allowed"
  ? { source: "Slack", label: "Channel", readOnly: true } : undefined;
const list = (options = {}, authorize = allow) =>
  activityPage(activityQuery.parse(options), agents, receipts, authorize, signal);

test("group before paging, preserve turn/run links, and filter before grouping", async () => {
  for (const [id, agent, status] of [
    ["r1", "writer", "failed"], ["r2", "writer", "completed"],
    ["r3", "checks", "running"], ["r4", "writer", "completed"],
  ]) {
    await sql("INSERT INTO melon_runs (id,agent,version,name,input,status,created,updated) VALUES ($1,$2,'1',$2,$3,$4,'2026-01-01','2026-01-01')",
      [id, agent, JSON.stringify({ prompt: "Legacy 100%_match", secret: "hidden" }), status]);
    if (id === "r1" || id === "r2") await sql(
      "INSERT INTO melon_turns (run_id,conversation,agent,subject,turn) VALUES ($1,'chat',$2,'Grouped turn',$1)", [id, agent]);
  }
  await sql("INSERT INTO melon_channel_sessions VALUES ('thread','writer','allowed','dashboard','2026-01-05','Thread')");
  await sql("INSERT INTO melon_schedule_sessions VALUES ('writer','linked','thread','skipped:busy','Routine')");
  const all = await list();
  assert.deepEqual(all.rows.map(r => r.id), ["thread", "without-job", "r4", "chat", "r3"]);
  assert.equal(all.rows[0].status, undefined);
  assert.equal(all.rows[0].readOnly, true);
  assert.equal(all.rows[0].scheduled, true);
  assert.equal(all.rows[3].turnId, "r2");
  assert.doesNotMatch(JSON.stringify(all), /hidden|allowed|dashboard/);
  assert.deepEqual((await list({ type: "runs" })).rows.map(r => r.id),
    ["linked", "without-job", "r4", "r2", "r1", "r3"]);
  assert.deepEqual((await list({ type: "chats" })).rows.map(r => r.id), ["thread", "r4", "chat"]);
  assert.deepEqual((await list({ status: "failed" })).rows.map(r => r.id), ["linked", "without-job", "chat"]);
  assert.deepEqual((await list({ q: "%_MATCH" })).rows.map(r => r.id), ["r4"]);
  assert.equal((await list({ team: "North" })).rows.length, 3);
  assert.equal((await list({ team: "North", agent: "checks" })).rows.length, 0);
  assert.deepEqual((await list({ team: "South", agent: "checks" })).rows.map(r => r.id), ["without-job", "r3"]);
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ cursor, size: 2 });
    seen.push(...page.rows.map(r => r.id));
    cursor = page.next;
  } while (cursor);
  assert.deepEqual(seen, all.rows.map(r => r.id));
  assert.equal(activityQuery.safeParse({ cursor: "bad" }).success, false);
});

test("hidden channels never reveal titles, cursors, counts or linked scheduled work", async () => {
  for (let i = 0; i < 32; i++) await sql(
    "INSERT INTO melon_channel_sessions VALUES ($1,'writer',$1,'MCP','2026-03-01','Secret')", ["deny" + i]);
  const first = await list({ size: 1 });
  assert.equal(first.rows[0].id, "thread");
  assert.ok(first.next);
  assert.doesNotMatch(Buffer.from(first.next, "base64url").toString(), /deny|Secret/);
  assert.deepEqual(await list({ q: "Secret" }), { rows: [] });
  assert.deepEqual(await list({ type: "runs", q: "Routine" }, async () => undefined), { rows: [] });
  assert.deepEqual(await activityPage(activityQuery.parse({ q: "Thread" }), agents, [], undefined, signal), { rows: [] });
});

test("one page over 10,000 channel summaries only admits one bounded batch", async () => {
  await sql("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<10000) " +
    "INSERT INTO melon_channel_sessions SELECT 'x'||i,'writer','x'||i,'A2A','2026-04-01','Report' FROM n");
  let reads = 0;
  const page = await list({ size: 5 }, async () => {
    reads++;
    return { source: "A2A", label: "Report", readOnly: true };
  });
  assert.equal(page.rows.length, 5);
  assert.ok(page.next);
  assert.ok(reads <= 8);
});
