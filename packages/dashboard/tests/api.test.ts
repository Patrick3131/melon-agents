import test from "node:test";
import assert from "node:assert/strict";
import { readWhenReady } from "../lib/api";

test("the catalog recovers from a temporary backend outage without a page reload", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () =>
    ++calls === 1 ? new Response(null, { status: 503 }) : Response.json(["ready"]));
  const messages: string[] = [];
  const data = await readWhenReady("catalog", AbortSignal.timeout(5000), msg => messages.push(msg));
  assert.deepEqual(data, ["ready"]);
  assert.equal(messages.length, 1);
});

test("a denied conversation is never retried", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));
  await assert.rejects(readWhenReady("conversations/test", AbortSignal.timeout(1000), assert.fail), { status: 403 });
  assert.equal(request.mock.callCount(), 1);
});

test("the catalog keeps recovering through a long build and stops when cancelled", async t => {
  const controller = new AbortController();
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  t.mock.method(globalThis, "setTimeout", (callback: () => void) => {
    queueMicrotask(() => {
      if (request.mock.callCount() === 10) controller.abort();
      else callback();
    });
  });
  await assert.rejects(readWhenReady("catalog", controller.signal, () => {}), { name: "AbortError" });
  assert.equal(request.mock.callCount(), 10);
});
