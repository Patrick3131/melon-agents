import { test } from "node:test";
import assert from "node:assert/strict";
import { emptySessionView, foldEvents } from "eve/events";
import { projectTurns } from "../eve-runs";

test("follow-ups have separate run IDs and preserve the preceding turn outcome", () => {
  const events = [
    { type:"session.started", data:{runtime:{agentId:"worker",eveVersion:"1.9.0"}, parent:{sessionId:"root",callId:"delegate"}} },
    { type:"turn.started", data:{turnId:"turn_0",follows:null}, scope:{turnId:"turn_0"} },
    { type:"turn.settled", data:{turnId:"turn_0",outcome:"cancelled"}, scope:{turnId:"turn_0"} },
    { type:"turn.started", data:{turnId:"turn_1",follows:"turn_0"}, scope:{turnId:"turn_1"} },
  ].map((event,line)=>({...event,meta:{position:{line,index:0},at:new Date(line*1000).toISOString()}}));
  const view=foldEvents(emptySessionView(),events);
  const rows=projectTurns("session",view,"Root");
  assert.deepEqual(rows.map(({id,status,agentId})=>({id,status,agentId})),[
    {id:"session--turn_0",status:"cancelled",agentId:"worker"},
    {id:"session--turn_1",status:"running",agentId:"worker"}
  ]);
});

test("Eve activity distinguishes model work and failures after a completed turn", async () => {
  const { sessionStatus } = await import("@melon/agent-contract/eve-events");
  const events = [
    { type: "session.started", data: { runtime: { agentId: "worker", eveVersion: "1.11.0" } } },
    { type: "turn.started", data: { turnId: "turn_0", follows: null }, scope: { turnId: "turn_0" } },
    { type: "turn.settled", data: { turnId: "turn_0", outcome: "completed" }, scope: { turnId: "turn_0" } },
    { type: "session.ended", data: { outcome: "failed", error: { code: "SESSION_FAILED", message: "private details" } } },
  ].map((event, line) => ({ ...event, meta: { position: { line, index: 0 }, at: new Date(line * 1000).toISOString() } }));
  const running = foldEvents(emptySessionView(), events.slice(0, 2));
  assert.equal(sessionStatus(running).status, "thinking");
  const ended = foldEvents(running, events.slice(2));
  const result = sessionStatus(ended);
  assert.equal(result.status, "failed");
  assert.equal(result.failure?.code, "SESSION_FAILED");
  assert.doesNotMatch(JSON.stringify(result), /private details/);
  assert.equal(projectTurns("session", ended, "Root")[0].status, "completed");
});
