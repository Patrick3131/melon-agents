import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { mcpService } from "@melon/agent-runtime/mcp-service";
import { callPeer } from "@melon/agent-runtime/peer-client";
import type { Query } from "@melon/agent-runtime/host";

test("an extension can read only its own latest completed action, respecting withheld results", async t => {
  const { sessions } = await import("eve/server");
  const { lastToolOutput } = await import("../../apps/backend/src/inspection");
  const events: { type: string; data: object }[] = [];
  function record(name: string, output: string, withheld = false) {
    const callId = "call-" + events.length;
    events.push(
      { type: "call.requested", data: { callId, owner: { turnId: "t" }, capability: { kind: "tool", name } } },
      { type: "call.settled", data: { callId, outcome: "completed", output, outputRef: withheld ? { withheld } : undefined } },
    );
  }
  t.mock.method(sessions, "attach", () => ({
    async *stream() {
      for (const [line, event] of events.entries())
        yield { ...event, meta: { position: { line, index: 0 }, at: "2026-12-01T10:00:00Z", endOfLine: true } };
    },
  }));
  const read = lastToolOutput("shelf", "save");
  const signal = new AbortController().signal;
  record("save", "first");
  record("shelf__save", "second");
  record("shelf__service__save", "remote");
  record("other__save", "other");
  assert.equal(await read("own-session", signal), "second");
  record("shelf__save", "private", true);
  assert.equal(await read("own-session", signal), undefined);
});

test("discovery separates missing, ambiguous and connected grants with no permitted actions", async t => {
  const temp = mkdtempSync(join(tmpdir(), "service-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const file = join(temp, "grants.json");
  const resource = "https://library.invalid/mcp";
  const caller = { mount: "reader", authenticator: "workbench-operator", principalId: "local-operator" };
  const binding = { ...caller, resource, expiresAt: Date.now() + 60000, account: "Library", token: "fixture-token" };
  const service = mcpService({
    id: "books", name: "Books", description: "Search the catalog.", setup: "Connect a library.",
    operations: ["books.find"], config: () => ({ file, resource }),
  });
  const worker = { id: "overnight", name: "Overnight", authenticator: "weekly-job", principalId: "job/reader" };
  const discover = service.catalog("reader", ["lead"], [worker]);
  assert.equal(discover.serviceForAction("reader__books__books.find"), "books");
  assert.equal(discover.serviceForAction("books__books.find"), "books");
  assert.equal(discover.serviceForAction("other__books__books.find"), undefined);
  assert.equal(discover.serviceForAction("reader__books__books.delete"), undefined);
  const catalog = () => discover(new AbortController().signal);
  const request = t.mock.method(globalThis, "fetch", async () => {
    const event = JSON.stringify({ id: 1, result: { tools: [{ name: "books.delete", inputSchema: {} }] } });
    return new Response("data: " + event + "\n\n", { headers: { "content-type": "text/event-stream" } });
  });
  writeFileSync(file, JSON.stringify([{ ...binding, expiresAt: 1 }]));
  assert.equal((await catalog()).connections?.[0].status, "not-configured");
  writeFileSync(file, JSON.stringify([binding, { ...binding, account: "Other" }]));
  assert.equal(await service.connect(caller), null);
  assert.equal((await catalog()).connections?.[0].status, "unavailable");
  assert.equal(request.mock.callCount(), 0);
  const job = { ...binding, authenticator: worker.authenticator, principalId: worker.principalId, account: "Job account" };
  writeFileSync(file, JSON.stringify([binding, job, { ...job, token: "duplicate" }]));
  const result = await catalog();
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(result.connections?.[0].contexts, [{ id: "overnight", name: "Overnight", status: "unavailable" }]);
  assert.equal(result.connections?.[0].status, "connected");
  assert.equal(result.connections?.[0].actions, 0);
  assert.deepEqual(result.tools, []);
  assert.doesNotMatch(JSON.stringify(result), /fixture-token|local-operator|library\.invalid|grants\.json|Job account|weekly-job|duplicate/);
});

test("peer references isolate destinations and an interrupted status subscription cancels only its task", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const sql: Query = async (statement, args) =>
    db.prepare(statement.replace(/\$\d+/g, "?")).all(...(args ?? []));
  const stop = new AbortController();
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).pathname, "/eve/v1/studio/a2a/editor");
    const { method, params } = JSON.parse(String(init.body));
    calls.push(method);
    if (method === "SubscribeToTask") {
      stop.abort();
      throw stop.signal.reason;
    }
    if (method === "CancelTask") {
      assert.equal(init.signal?.aborted, false);
      assert.equal(params.id, "task-a");
    }
    return Response.json({ result: { id: "task-a", contextId: "editor-thread", status: { state: "TASK_STATE_WORKING" } } });
  });
  const client = {
    sql, session: "chat", authorization: "Bearer fixture", endpoint: "editor", signal: stop.signal,
  };
  const first = await callPeer({
    ...client, call: "first", messageId: "1", request: { kind: "ask", text: "Take a look?" },
  });
  if (!("resultId" in first)) assert.fail();
  const follow = {
    ...client, call: "follow", messageId: "2", request: { kind: "status" as const, resultId: first.resultId },
  };
  assert.equal((await callPeer({ ...follow, endpoint: "translator" })).status, "unknown result");
  await assert.rejects(callPeer(follow), { name: "AbortError" });
  assert.deepEqual(calls, ["SendMessage", "GetTask", "SubscribeToTask", "CancelTask"]);
});

test("MCP namespaces follow the caller's paginated inventory on reconnect and catalog refresh", async t => {
  const temp = mkdtempSync(join(tmpdir(), "service-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const file = join(temp, "grants.json");
  const resource = "https://example.test/mcp";
  const caller = { mount: "demo", authenticator: "workbench-operator", principalId: "local-operator" };
  writeFileSync(file, JSON.stringify([{ ...caller, resource, token: "operator", account: "test", expiresAt: Date.now() + 60000 }]));
  const service = mcpService({ id: "demo", name: "Demo", description: "Test", setup: "Test",
    operations: { namespace: "records" }, config: () => ({ resource, file }) });
  let field = "first";
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { id, params } = JSON.parse(String(init.body));
    const result = params.cursor
      ? { tools: [{ name: "records." + field, inputSchema: { properties: { [field]: {} } } }] }
      : { tools: [{ name: "other.send", inputSchema: {} }], nextCursor: "next" };
    return Response.json({ id, result });
  });
  const catalog = service.catalog("demo", ["coordinator"]);
  for (field of ["first", "replacement"]) {
    const connection = await service.connect(caller);
    assert.deepEqual(connection?.tools, { allow: ["records." + field] });
    const result = await catalog(new AbortController().signal);
    assert.deepEqual(result.tools.map(tool => tool.name), ["demo__demo__records." + field]);
    assert.deepEqual(result.tools[0].schema, { properties: { [field]: {} } });
  }
  writeFileSync(file, "[]");
  assert.equal(await service.connect(caller), null);
  assert.deepEqual((await catalog(new AbortController().signal)).tools, []);
});
