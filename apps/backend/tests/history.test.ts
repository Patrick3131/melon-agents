import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "melon-history-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
process.env.MELON_WORLD = "local";
after(() => rmSync(dir, { recursive: true, force: true }));
const { sql, listRuns } = await import("../src/store");
const { historyQuery, runHistory } = await import("../src/runs/history");

test("run pages search all records, order ties consistently and keep conversations intact", async () => {
  const page = (params: Record<string, string>) =>
    runHistory(historyQuery.parse({ page: "1", ...params }), ["chat"]);
  const empty = await page({});
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.rows, []);
  for (let n = 0; n < 203; n++) {
    const id = String(n).padStart(3, "0");
    await sql(`INSERT INTO melon_runs (id,agent,version,name,input,status,created,updated)
      VALUES ($1,'job','1',$2,'{}',$3,'2026-01-01','2026-01-01')`,
      [id, n ? "Test" : "Old 100%_match", n ? "completed" : "failed"]);
  }
  assert.equal((await listRuns()).length, 200);
  const last = await page({page: "21"});
  assert.equal(last.pages, 21);
  assert.deepEqual(last.rows.map(r => r.id), ["002","001","000"]);
  assert.equal((await page({q: "%_MATCH"})).total, 1);
  assert.equal((await page({status: "failed"})).rows[0].id, "000");
  for (const id of ["a","b"]) {
    await sql(`INSERT INTO melon_runs (id,agent,version,name,input,status,created,updated)
      VALUES ($1,'chat','1','Chat','{}','completed',$2,$2)`,[id,id === "a" ? "2025" : "2027"]);
    await sql("INSERT INTO melon_turns (run_id,conversation,agent,subject) VALUES ($1,'thread','chat','Conversation')",[id]);
  }
  assert.equal((await page({})).total, 203);
  const grouped = await page({chats:"1",size:"1"});
  assert.equal(grouped.total, 205);
  assert.equal(grouped.pages, 204);
  assert.deepEqual(grouped.rows.map(r => r.id), ["b","a"]);
  assert.equal((await page({chats:"1",size:"1",flat:"1"})).pages, 205);
  assert.equal((await page({chats:"1",q:"conversation"})).pages, 1);
  assert.deepEqual((await listRuns("thread")).map(r => r.id), ["a","b"]);
});

test("reject invalid page numbers and unbounded sizes", () => {
  for (const page of ["-1", "0", "1.5", "abc"]) assert.equal(historyQuery.safeParse({page}).success, false);
  assert.equal(historyQuery.safeParse({page: "1", size: "101"}).success, false);
});

test("a verified owner reply upgrades a pending DM in either arrival order", async () => {
  const { registerConversation } = await import("../src/store");
  const pending = "scheduled-owner/T1/D1/U1";
  const thread = "T1/D1/1797839769.537379/U1";
  const address = async (id: string) => (await sql("SELECT address FROM melon_channel_sessions WHERE id=$1", [id]))[0]?.address;
  const id = await registerConversation("alpha", "first", pending);
  for (const other of ["T1/D2/1797839769.537379/U1", "T1/D1/1797839769.537379/U2", "dashboard"]) {
    await registerConversation("alpha", "first", other);
    assert.equal(await address(id), pending);
  }
  assert.equal(await registerConversation("alpha", "first", thread), id);
  assert.equal(await address(id), thread);
  const early = await registerConversation("alpha", "second", thread);
  assert.equal(await registerConversation("alpha", "second", pending), early);
  assert.equal(await address(early), thread);
  assert.notEqual(await registerConversation("beta", "first", pending), id);
});

test("schedule history follows the receipt's own turn across follow-ups", async () => {
  const { emptySessionView, foldEvents } = await import("eve/events");
  const { scheduledOutcome } = await import("../src/scheduled-outcome");
  const events = ["completed", "failed", "cancelled"].flatMap((outcome, i) => {
    const turnId = "turn_" + i, deliveryId = "delivery_" + i;
    const scope = { turnId };
    return [
      { type: "delivery.admitted", data: { deliveryId } },
      { type: "turn.started", data: { turnId }, scope },
      { type: "delivery.consumed", data: { deliveryId, turnId, parts: [] }, scope },
      { type: "turn.settled", data: { turnId, outcome }, scope },
      { type: "delivery.settled", data: { deliveryId, turnId, outcome: "handled" } },
    ];
  }).map((event,line) => ({...event, meta:{position:{line,index:0},at:new Date(line*1000).toISOString()}}));
  const view = foldEvents(emptySessionView(), events);
  assert.deepEqual(scheduledOutcome(view, "delivery_0"), {
    turnId: "turn_0", outcome: "completed", startedAt: 1000, durationMs: 2000,
  });
  assert.equal(scheduledOutcome(view, "delivery_1").outcome, "failed");
  assert.equal(scheduledOutcome(view, "delivery_2").outcome, "cancelled");
  assert.equal(scheduledOutcome(view, "missing").outcome, "unavailable");
});

test("wake admission checks owner, idle state, approvals, queued input and expiry", async () => {
  const { eligibleAddress, wakeBlocked } = await import("../src/scheduled-wake");
  const { emptySessionView, foldEvents } = await import("eve/events");
  assert.ok(eligibleAddress("dashboard","T1","U1","D1"));
  assert.ok(eligibleAddress("T1/D1/1797839769.537379/U1","T1","U1","D1"));
  for (const address of ["MCP","A2A","T1/C1/1797839769.537379/U1","T1/D1/1797839769.537379/U2",
    "T1/D2/1797839769.537379/U1","T2/D1/1797839769.537379/U1"])
    assert.equal(eligibleAddress(address,"T1","U1","D1"),false);
  const state = (events: {type:string;data:object}[]) => foldEvents(emptySessionView(), [
    { type:"session.started", data:{ runtime:{agentId:"worker",eveVersion:"1.20.0"} } }, ...events
  ].map((event,line)=>({...event,meta:{position:{line,index:0},at:new Date(line*1000).toISOString()}})));
  assert.equal(wakeBlocked(state([])),undefined);
  assert.equal(wakeBlocked(state([{type:"session.ended",data:{outcome:"completed"}}])),"expired");
  assert.equal(wakeBlocked(state([{type:"turn.started",data:{turnId:"turn_0",follows:null}}])),"busy");
  assert.equal(wakeBlocked(state([{type:"delivery.admitted",data:{deliveryId:"incoming"}}])),"busy");
  for (const kind of ["approval","question","budget"])
    assert.equal(wakeBlocked(state([{type:"interaction.opened",data:{
      interactionId:"pending", subject:{turnId:"turn_0"}, request:{kind,prompt:"Pending"}
    }}])),"busy");
});
