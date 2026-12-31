import test from "node:test";
import assert from "node:assert/strict";
import { activityFrames } from "../components/chat/activity-query";

test("split UTF-8 frames render before completion and a truncated stream fails", async () => {
  const bytes = new TextEncoder().encode('data: {"agent":{"name":"Über"},"path":"0"}\n\ndata: {"omitted":0}\n\n');
  const response = new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  }));
  const frames = activityFrames(response);
  assert.deepEqual((await frames.next()).value, { agent: { name: "Über" }, path: "0" });
  assert.deepEqual((await frames.next()).value, { omitted: 0 });
  assert.equal((await frames.next()).done, true);
  await assert.rejects(activityFrames(new Response("data: {")).next(), /interrupted/);
  await assert.rejects(activityFrames(new Response(null, { status: 403 })).next(), { status: 403 });
});
