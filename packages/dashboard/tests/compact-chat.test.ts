import test from "node:test";
import assert from "node:assert/strict";
import {
  createDraft,
  prepare,
  scopeKey,
  serialize,
  request,
  Denied,
} from "../compact/delivery";
const target = {
  key: "project:a",
  endpoint: "/chat",
  name: "Manager",
  agent: "manager",
  scope: "Project",
  role: "Qualify",
  revision: "a",
  context: { label: "MTR", id: crypto.randomUUID(), section: "Project leads" },
};
test("first turn budget includes the immutable reference, unlike continuations", () => {
  const draft = createDraft(target);
  const next = createDraft(target);
  assert.notEqual(draft.local, next.local);
  assert.notEqual(scopeKey(target), scopeKey({ ...target, revision: "b" }));
  draft.text = "x".repeat(8000 - serialize(draft).length);
  const attempt = prepare(draft)!;
  assert.equal(attempt.text.length, 8000);
  assert.equal(prepare({ ...draft, text: draft.text + "x" }), undefined);
  assert.equal(serialize({ ...draft, id: crypto.randomUUID() }), draft.text);
  const retry = { ...draft, attempt, state: "retry" as const };
  assert.equal(prepare(retry), attempt);
  assert.notEqual(prepare({ ...retry, text: "change" })?.key, attempt.key);
  assert.equal(prepare({ ...retry, state: "uncertain" }), undefined);
  assert.equal(prepare({ ...retry, state: "sending" }), undefined);
});
test("unverified replies and mismatched receipts cannot authorize a replay", async (t) => {
  const attempt = { key: crypto.randomUUID(), text: "test" };
  const id = crypto.randomUUID();
  let reply = new Response("Gateway", { status: 404 });
  t.mock.method(globalThis, "fetch", async () => reply);
  const send = () => request(target, id, attempt);
  await assert.rejects(send);
  reply = Response.json({ id: crypto.randomUUID() }, { status: 202 });
  await assert.rejects(send);
  reply = Response.json({ error: "denied" }, { status: 403 });
  await assert.rejects(send, Denied);
  reply = Response.json({ error: "not_dispatched" }, { status: 502 });
  assert.deepEqual(await send(), { state: "retry" });
  reply = Response.json({ id }, { status: 202 });
  assert.deepEqual(await send(), { state: "accepted", id });
});

import { resolveLink } from "../compact/discovery";
test("handoffs require one admitted destination and a valid public conversation id", () => {
  const id = crypto.randomUUID(),
    project = crypto.randomUUID();
  const params = new URLSearchParams({ chat: id, chatScope: project });
  const t = { ...target, key: "project:" + project };
  const other = { ...target, key: "campaign:" + project };
  assert.equal(resolveLink([], params), undefined);
  assert.equal(resolveLink([t, other], params), undefined);
  assert.deepEqual(resolveLink([t], params), { target: t, id });
  params.set("chatScope", other.key);
  assert.deepEqual(resolveLink([t, other], params), { target: other, id });
  params.set("chat", "not-a-chat");
  assert.equal(resolveLink([t, other], params), undefined);
});
