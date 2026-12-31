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

test("the lead renders while the specialist response is pending and appears once after completion", async t => {
  const { QueryClient } = await import("@tanstack/react-query");
  const { activityQuery } = await import("../components/chat/activity-query");
  const lead = { agent: { name: "Lead" }, path: "0", revision: 1, specialists: 1, agentId: "owner" };
  const child = { agent: { name: "Research" }, path: "0.0", revision: 3 };
  const ready = Promise.withResolvers<void>();
  const rest = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (path: string) => {
    if (path.endsWith("summary=lead")) return Response.json(lead);
    ready.resolve();
    return rest.promise;
  });
  const client = new QueryClient();
  const options = activityQuery("test");
  try {
    const complete = client.fetchQuery(options);
    await ready.promise;
    assert.deepEqual(client.getQueryData(options.queryKey)?.agents, [lead.agent]);
    assert.equal(client.getQueryData(options.queryKey)?.rows[0].specialists, 1);
    rest.resolve(new Response([{ path: "0", agent: lead.agent }, child, { omitted: 0 }].map(row => "data: " + JSON.stringify(row) + "\n\n").join("")));
    const report = await complete;
    assert.deepEqual(report.agents, [lead.agent, child.agent]);
    assert.equal(report.rows[0].agentId, "owner");
    assert.equal(report.rows[0].specialists, 1);
    assert.equal(report.omitted, 0);
  } finally { client.clear(); }
});
