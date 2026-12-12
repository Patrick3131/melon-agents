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
