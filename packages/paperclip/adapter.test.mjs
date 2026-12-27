import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { assignmentTurn, chatTurn, webhook } from "./index.mjs";

function podcast(t) {
  const dir = mkdtempSync(join(tmpdir(), "podcast-paperclip-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const companyId = randomUUID(), agentId = randomUUID(), chatUserId = "listener", runId = randomUUID();
  const identity = { companyId, agentId, chatUserId, operatorId: randomUUID(), projectId: randomUUID(), webhookKey: randomUUID() };
  const issueId = randomUUID();
  const context = { issueId, conversationMode: true, wakeCommentId: randomUUID(), conversationSessionGeneration: 0 };
  const wake = { agentId, runId, context };
  const history = [], comments = [], tasks = new Map();
  const issue = { id: issueId, companyId, executionRunId: runId, conversationUserId: chatUserId,
    conversationAgentId: agentId, conversationSessionGeneration: 0 };
  const api = async (run, path, method, data) => {
    assert.equal(run, runId);
    if (method === "POST") {
      comments.push(data.body);
      return { issueId, authorAgentId: agentId, id: randomUUID() };
    }
    if (path === "issues/" + issueId) return issue;
    return { companyId, issueId, authorUserId: chatUserId, authorType: "user", id: context.wakeCommentId, body: "Find guests." };
  };
  const connect = ({ ticket, assignment }) => ({
    start(id, text, contextId) {
      history.push({ ticket, id, contextId, assignment });
      // Eve's authenticated SendMessage is idempotent for a given caller and ID.
      const key = ticket + "/" + id;
      if (!tasks.has(key)) tasks.set(key, { taskId: randomUUID(), contextId: contextId ?? randomUUID(),
        state: "TASK_STATE_COMPLETED", artifacts: [{ name: "reply", parts: [{ text: "Two guests" }] }] });
      return tasks.get(key);
    },
  });
  const route = { role: "podcast-research", identity, api, database: join(dir, "receipts.sqlite"), connect };
  return { route, wake, issue, history, comments, tasks };
}

test("a mapped webhook can reach only its installed agent and run", async t => {
  const { route, wake } = podcast(t);
  const headers = { authorization: "Bearer " + route.identity.webhookKey, "x-paperclip-run-id": wake.runId };
  const received = [];
  const handle = webhook(new Map([["/podcast", route]]), (selected, body) => {
    received.push(selected.role);
    return chatTurn({ ...selected, wake: body });
  });
  async function send(body, supplied = headers) {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: supplied, method: "POST", url: "/podcast" });
    let status;
    await handle(req, { writeHead(code) { status = code; return this; }, end() {} });
    return status;
  }
  assert.equal(await send(wake, { ...headers, authorization: "Bearer " + randomUUID() }), 403);
  assert.equal(await send({ ...wake, runId: randomUUID() }), 403);
  assert.equal(await send({ ...wake, agentId: randomUUID() }), 403);
  assert.equal(await send({ ...wake, role: "untrusted" }), 200);
  assert.deepEqual(received, ["podcast-research"]);
});

test("reopening receipts after a lost Eve reply continues one thread, a new generation starts fresh", async t => {
  const { route, wake, issue, history, comments, tasks } = podcast(t);
  const connect = options => ({
    start(...args) {
      route.connect(options).start(...args);
      throw Error("lost response");
    },
  });
  await assert.rejects(chatTurn({ ...route, wake, connect }), /lost response/);
  const send = () => chatTurn({ ...route, wake });
  assert.equal(await send(), 200);
  assert.equal(await send(), 200);
  assert.equal(tasks.size, 1);
  assert.equal(comments.length, 1);
  assert.deepEqual(history[0], history[1]);
  wake.context.wakeCommentId = randomUUID();
  assert.equal(await send(), 200);
  assert.equal(history[2].contextId, tasks.values().next().value.contextId);
  issue.conversationSessionGeneration++;
  wake.context.conversationSessionGeneration++;
  wake.context.wakeCommentId = randomUUID();
  assert.equal(await send(), 200);
  assert.notEqual(history[3].ticket, history[0].ticket);
  assert.equal(history[3].contextId, undefined);
});

test("an assignment has its own context and cannot repeat an uncertain review handoff", async t => {
  const { route, wake, history } = podcast(t);
  assert.equal(await chatTurn({ ...route, wake }), 200);
  const { projectId, companyId, agentId, chatUserId } = route.identity;
  const issue = { id: randomUUID(), companyId, projectId, executionRunId: wake.runId,
    visibility: "private", title: "Shortlist podcast guests", assigneeAgentId: agentId, createdByUserId: chatUserId,
    responsibleUserId: chatUserId, blockedBy: [], status: "todo" };
  let patches = 0;
  const api = async (run, path, method, data) => {
    if (method === "POST") Object.assign(issue, { checkoutRunId: run, status: "in_progress" });
    if (method === "PATCH") {
      patches++;
      assert.equal(data.status, "in_review");
      assert.equal(data.assigneeUserId, chatUserId);
      assert.equal(data.comment, "Two guests");
      throw Error("lost response");
    }
    return { ...issue };
  };
  const send = () => assignmentTurn({ ...route, wake: { ...wake, context: { issueId: issue.id } }, api });
  await assert.rejects(send(), /lost response/);
  assert.equal(await send(), 409);
  assert.equal(patches, 1);
  assert.equal(history.length, 2);
  assert.equal(history[1].assignment, true);
  assert.notEqual(history[1].ticket, history[0].ticket);
  assert.equal(history[1].contextId, undefined);
});
