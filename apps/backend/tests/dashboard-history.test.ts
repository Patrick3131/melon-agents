import test from "node:test";
import assert from "node:assert/strict";
import type { SessionStreamEvent } from "eve/client";
import { calls, position } from "eve/events";
import { historyReader } from "../src/dashboard-history";
import { activityPart, activityStream, leadActivity, unchangedTail } from "../src/inspection";

function call(line: number): SessionStreamEvent {
  return {
    type: "call.requested",
    data: { callId: "c" + line, owner: { turnId: "t" },
      capability: { kind: "tool", name: "lookup" }, input: { query: "private " + line } },
    meta: { position: { line, index: 0 }, at: "2026-12-17T23:00:00Z", endOfLine: true },
  } as SessionStreamEvent;
}

test("dashboard readers coalesce, survive one disconnect, resume at the tail and discard expired history", async () => {
  const starts: number[] = [];
  const events = [call(0), call(1), call(2)];
  const read = historyReader(async function* (_, start, signal) {
    starts.push(start);
    await Promise.resolve();
    signal.throwIfAborted();
    yield* events.slice(start);
  });
  const a = new AbortController(), b = new AbortController();
  const first = read("chat", a.signal);
  const second = read("chat", b.signal);
  a.abort();
  await assert.rejects(first, { name: "AbortError" });
  const root = (await second)!;
  assert.equal(position(root.view), 3);
  assert.equal(await read("chat", b.signal), root);
  events.push(call(3));
  assert.equal(calls((await read("chat", b.signal))!.view).length, 4);
  events.length = 0;
  assert.equal(await read("chat", b.signal), undefined);
  assert.deepEqual(starts, [0, 2, 2, 3]);
});

test("summary skips payload processing and long detail pages stay scoped to the selected visible call", async () => {
  const signal = new AbortController().signal;
  const root = (await historyReader(async function* () { yield call(0); yield call(1); })("chat", signal))!;
  let previews = 0;
  const channel = { tool: () => { previews++; return { request: "x".repeat(2000) }; } };
  assert.equal(leadActivity(root, channel).specialists, 0);
  const stream = await activityStream("chat", root, channel, signal).text();
  assert.equal(previews, 0);
  assert.doesNotMatch(stream, /private|request":/);
  assert.match(stream, /"omitted":0/);
  const url = new URL("https://example.test/?part=0:1");
  const part = await activityPart("chat", root, channel, signal, url);
  assert.ok(part && "agents" in part);
  assert.equal(previews, 1);
  const detail = part.agents[0].tools[0].requestDetail!;
  url.searchParams.set("detail", detail.key);
  url.searchParams.set("offset", "1400");
  assert.deepEqual(await activityPart("chat", root, channel, signal, url), { text: "x".repeat(600) });
  for (const invalid of ["0:0", "0:3", "0.1:0", "session:1"]) {
    url.searchParams.set("part", invalid);
    assert.equal(await activityPart("chat", root, channel, signal, url), undefined);
  }
});

test("a specialist summary can only be reused at the same durable line", async () => {
  const signal = new AbortController().signal;
  const tail = async function* () { yield call(19); };
  assert.equal(await unchangedTail("id", 20, signal, tail), true);
  assert.equal(await unchangedTail("id", 19, signal, tail), false);
  assert.equal(await unchangedTail("id", 20, signal, async function* () {}), false);
});
