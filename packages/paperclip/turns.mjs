import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

const mapped = id => typeof id === "string" && id.trim().length > 0;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function chatTicket({ companyId, agentId, chatUserId, operatorId }, role, issueId, generation) {
  return createHash("sha256").update(JSON.stringify([
    "operator", operatorId, companyId, agentId, chatUserId, role, issueId, generation,
  ])).digest("hex");
}

// The HTTP adapter ignores response bodies. Publish while the originating run
// is still active. Store only delivery IDs here, never a second transcript.
export async function chatTurn({ identity, role, wake, api, database, connect }) {
  const { companyId, agentId, chatUserId, operatorId } = identity;
  const { context, runId } = wake;
  const { issueId, wakeCommentId: id, conversationSessionGeneration: generation } = context;
  if (![role, operatorId, chatUserId].every(mapped) || !uuid.test(id) || !uuid.test(issueId)
      || !Number.isSafeInteger(generation) || generation < 0 || context.conversationMode !== true
      || wake.agentId !== agentId || context.wakeCommentIds?.some(other => other !== id)) return 403;
  const path = "issues/" + issueId;
  async function current() {
    const issue = await api(runId, path);
    return issue.id === issueId && issue.companyId === companyId && !issue.archivedAt
      && issue.conversationUserId === chatUserId && issue.conversationAgentId === agentId
      && issue.executionRunId === runId && issue.conversationSessionGeneration === generation;
  }
  if (!await current()) return 403;
  const comment = await api(runId, path + "/comments/" + id);
  if (comment.issueId !== issueId || comment.companyId !== companyId || comment.id !== id
      || comment.authorAgentId || comment.authorType !== "user" || comment.authorUserId !== chatUserId || comment.deletedAt
      || typeof comment.body !== "string" || !comment.body.trim() || comment.body.length > 8000) return 403;
  if (comment.body.trim() === "/new") return 204;

  const ticket = chatTicket(identity, role, issueId, generation);
  return deliver({ ticket, id, text: comment.body, current, database, connect,
    async publish(body) {
      const posted = await api(runId, path + "/comments", "POST", { body });
      return posted.issueId === issueId && posted.authorAgentId === agentId && !!posted.id;
    },
  });
}

// Eve de-duplicates SendMessage by authenticated principal and message ID.
// Retrying a working turn recovers its task even after losing the first response.
// Paperclip writes lack this guarantee. Fence ambiguous writes until reconciled.
async function deliver({ ticket, id, text, current, database, connect, publish, assignment = false }) {
  const db = new DatabaseSync(database);
  const key = assignment ? "assignment:" + ticket : id;
  try {
    db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS chat_turns(
        ticket TEXT NOT NULL, message TEXT PRIMARY KEY, context TEXT, phase TEXT NOT NULL
      )`);
    const prior = db.prepare("SELECT * FROM chat_turns WHERE message=?").get(key);
    if (prior && prior.ticket !== ticket) return 409;
    if (prior?.phase === "sent") return 200;
    if (db.prepare("SELECT 1 FROM chat_turns WHERE ticket=? AND phase!='sent' AND (message!=? OR phase='posting')").get(ticket, key)) return 409;
    const previous = db.prepare("SELECT context FROM chat_turns WHERE ticket=? AND phase='sent' LIMIT 1").get(ticket);
    db.prepare("INSERT OR IGNORE INTO chat_turns(ticket,message,phase) VALUES(?,?,'working')").run(ticket, key);
    const client = connect({ ticket, assignment });
    const answer = await runTurn(client, id, text, previous?.context, current);
    if (!answer) return 409;
    const { task, body } = answer;
    if (!db.prepare("UPDATE chat_turns SET phase='posting',context=? WHERE message=? AND ticket=? AND phase='working'")
      .run(task.contextId, key, ticket).changes) return 409;
    if (!await publish(body)) return 502;
    db.prepare("UPDATE chat_turns SET phase='sent' WHERE message=? AND ticket=?").run(key, ticket);
    return 200;
  } finally { db.close(); }
}

async function runTurn(client, id, text, contextId, current) {
  const deadline = Date.now() + 240000;
  let checkAt = Date.now() + 5000;
  let task = await client.start(id, text, contextId);
  while (["TASK_STATE_SUBMITTED","TASK_STATE_WORKING"].includes(task.state) && Date.now() < deadline) {
    await delay(1000);
    if (Date.now() >= checkAt) {
      if (!await current()) {
        await client.cancel(task.taskId);
        return null;
      }
      checkAt = Date.now() + 5000;
    }
    task = await client.read(task.taskId);
  }
  const replies = task.artifacts?.filter(a => a.name === "reply");
  const body = replies?.[0]?.parts?.[0]?.text;
  if (task.state !== "TASK_STATE_COMPLETED" || (contextId && contextId !== task.contextId)
      || replies?.length !== 1 || replies[0].parts?.length !== 1 || typeof body !== "string"
      || !body.trim() || body.length > 32000 || !await current()) return null;
  return { task, body };
}

// A private, directly assigned task is a separate Eve session. Do not copy
// operator conversations or interpret issue comments as approvals.
export async function assignmentTurn({ identity, role, wake, api, database, connect }) {
  const { agentId, companyId, projectId, chatUserId, operatorId } = identity;
  const { runId, context: { issueId } } = wake;
  if (![role, operatorId, chatUserId, projectId].every(mapped) || !uuid.test(issueId) || wake.agentId !== agentId) return 403;
  const path = "issues/" + issueId;
  const issue = await api(runId, path);
  if (issue.parentId) return null; // A child issue requires its own mapping.
  const admitted = row => row.id === issueId && row.companyId === companyId && row.projectId === projectId
    && row.assigneeAgentId === agentId && row.executionRunId === runId && !row.archivedAt
    && !row.conversationAgentId && row.visibility === "private" && !row.parentId
    && row.createdByUserId === chatUserId && !row.createdByAgentId && row.responsibleUserId === chatUserId
    && Array.isArray(row.blockedBy) && row.blockedBy.every(item => item.status === "done")
    && !row.descriptionTruncated && row.title === issue.title && row.description === issue.description;
  if (!admitted(issue) || !["todo", "in_progress"].includes(issue.status)) return 403;
  const text = [issue.title, issue.description].filter(Boolean).join("\n\n");
  if (!text.trim() || text.length > 8000) return 413;
  if (issue.status === "todo") await api(runId, path + "/checkout", "POST", { agentId, expectedStatuses: ["todo"] });
  async function current() {
    const row = await api(runId, path);
    return admitted(row) && row.status === "in_progress" && row.checkoutRunId === runId;
  }
  if (!await current()) return 409;
  const ticket = createHash("sha256").update(JSON.stringify([
    "assignment", companyId, projectId, agentId, operatorId, role, issueId, text,
  ])).digest("hex");
  return deliver({ ticket, id: issueId, text, current, database, connect, assignment: true,
    async publish(comment) {
      const updated = await api(runId, path, "PATCH", { status: "in_review", assigneeAgentId: null, assigneeUserId: chatUserId, comment });
      return updated.id === issueId && updated.status === "in_review" && updated.assigneeUserId === chatUserId;
    },
  });
}
