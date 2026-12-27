import { randomUUID } from "node:crypto";
import { verifyWake } from "./transport.mjs";

// A checked-out issue can span several Paperclip HTTP runs. Keep the existing
// ledger names so an upgrade can resume work without copying or resetting it.
export function assignmentReceipts({ db, grant, api, ready, beforeClose }) {
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS research_receipts (
      run TEXT PRIMARY KEY, issue TEXT NOT NULL, company TEXT NOT NULL, project TEXT NOT NULL,
      agent TEXT NOT NULL, operation TEXT NOT NULL UNIQUE, message TEXT NOT NULL UNIQUE,
      phase TEXT NOT NULL, task TEXT, context TEXT
    );
    CREATE TABLE IF NOT EXISTS research_handoffs (
      run TEXT PRIMARY KEY, successor TEXT NOT NULL, operation TEXT NOT NULL
    )`);
  const { agentId, projectId, companyId } = grant;
  const get = run => db.prepare("SELECT * FROM research_receipts WHERE run=? AND company=? AND project=? AND agent=?")
    .get(run, companyId, projectId, agentId);
  const step = (run, from, to, result = {}) => {
    const changed = db.prepare(`UPDATE research_receipts SET phase=?,task=coalesce(?,task),context=coalesce(?,context)
        WHERE run=? AND phase=? AND company=? AND project=? AND agent=?`)
      .run(to, result.taskId ?? null, result.contextId ?? null, run, from, companyId, projectId, agentId);
    if (!changed.changes) throw Error("Already handled or changed");
  };
  function admitted(record, id) {
    return record?.id === id && record.companyId === companyId && record.projectId === projectId
      && record.assigneeAgentId === agentId && !record.archivedAt
      && (!grant.parentId || record.parentId === grant.parentId);
  }
  const available = (record, id) => admitted(record, id) && (!ready || ready(record) === true);
  async function check(run, id) {
    const issue = await api(run, "issues/" + id);
    if (!available(issue, id) || issue.status !== "in_progress" || issue.checkoutRunId !== run || issue.executionRunId !== run)
      throw Error("Assignment no longer owned");
    return issue;
  }
  return {
    close: () => db.close(),
    get,
    async claim(headers, body, operation) {
      if (!verifyWake(headers, body, grant)) throw Error("Unauthorized wake");
      const { runId: run, context: { issueId: issue } } = body;
      const prior = get(run);
      if (prior) {
        if (prior.issue !== issue || prior.operation !== operation) throw Error("Conflicting receipt");
        await check(run, issue);
        return prior;
      }
      const record = await api(run, "issues/" + issue);
      const preclaimed = record.status === "in_progress" && record.checkoutRunId === run;
      if (!available(record, issue) || (!preclaimed && record.status !== "todo") || record.executionRunId !== run)
        throw Error("Not assigned to this active run");
      if (preclaimed) {
        const previous = db.prepare("SELECT * FROM research_receipts WHERE operation=? AND issue=? AND company=? AND project=? AND agent=?")
          .get(operation, issue, companyId, projectId, agentId);
        if (previous) {
          // A successful HTTP return ends the run. Only the new checked-out
          // owner can continue a recorded step. Never replay a partial write.
          if (!["ready", "working"].includes(previous.phase)) throw Error("Reconcile pending effect");
          db.exec("BEGIN IMMEDIATE");
          try {
            if (db.prepare("SELECT 1 FROM research_handoffs WHERE run=?").get(run)) throw Error("Expired run");
            db.prepare("INSERT INTO research_handoffs VALUES (?,?,?)").run(previous.run, run, operation);
            const moved = db.prepare("UPDATE research_receipts SET run=? WHERE run=? AND phase=?")
              .run(run, previous.run, previous.phase);
            if (!moved.changes) throw Error("Ownership changed");
            db.exec("COMMIT");
          } catch (e) {
            db.exec("ROLLBACK");
            throw e;
          }
          return get(run);
        }
      }
      // Persist intent before checkout. Ambiguous writes require reconciliation.
      db.prepare(`INSERT INTO research_receipts(run,issue,company,project,agent,operation,message,phase)
        VALUES(?,?,?,?,?,?,?,'claiming')`).run(run, issue, companyId, projectId, agentId, operation, randomUUID());
      if (!preclaimed) await api(run, "issues/" + issue + "/checkout", "POST", { agentId, expectedStatuses: ["todo"] });
      await check(run, issue);
      step(run, "claiming", "ready");
      return get(run);
    },
    async start(run, client, text, active = () => true) {
      const row = get(run);
      await check(run, row.issue);
      if (!active()) throw Error("Inactive grant");
      step(run, "ready", "dispatching");
      const task = await client.start(row.message, text);
      step(run, "dispatching", "working", task);
      return get(run);
    },
    // Trusted operator only. A change of Paperclip owner must not prevent
    // stopping our own previous Eve task. Never mutate the board here.
    async cancel(run, client) {
      const row = get(run);
      if (!row) throw Error("No scoped receipt");
      if (row.phase === "cancelled" || row.phase === "quarantined") return row.phase;
      if (row.phase === "ready") {
        step(run, "ready", "cancelled");
        return "cancelled";
      }
      if (!["working", "cancelling"].includes(row.phase)) throw Error("Reconcile pending effect");
      const first = row.phase === "working";
      if (first) step(run, "working", "cancelling");
      const read = async () => {
        const task = await client.read(row.task);
        if (task.contextId !== row.context || task.taskId !== row.task) throw Error("Wrong task");
        return task.state;
      };
      let state = await read();
      if (first && ["TASK_STATE_SUBMITTED", "TASK_STATE_WORKING", "TASK_STATE_INPUT_REQUIRED",
          "TASK_STATE_AUTH_REQUIRED"].includes(state)) {
        await client.cancel(row.task);
        state = await read();
      }
      if (state === "TASK_STATE_CANCELED") step(run, "cancelling", "cancelled");
      else if (["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_REJECTED"].includes(state))
        step(run, "cancelling", "quarantined");
      return get(run).phase;
    },
    async complete(run, client, verifyResult, active = () => true) {
      const row = get(run);
      if (row?.phase !== "working") throw Error("Task not active");
      await check(run, row.issue);
      const task = await client.read(row.task);
      if (task.contextId !== row.context || task.taskId !== row.task) throw Error("Wrong task");
      if (task.state !== "TASK_STATE_COMPLETED") return task.state;
      if (verifyResult && await verifyResult(task, row) !== true) throw Error("Result not verified");
      await check(run, row.issue);
      if (!active()) throw Error("Inactive grant");
      step(run, "working", "completing");
      const completion = { status: "done" };
      if (beforeClose) {
        // Persist intent before any installation-specific write. A lost
        // response must be reconciled, never retried by a successor run.
        const comment = await beforeClose({ client, task, row });
        if (comment) completion.comment = comment;
        await check(run, row.issue);
        if (!active()) throw Error("Inactive grant");
      }
      const result = await api(run, "issues/" + row.issue, "PATCH", completion);
      if (!admitted(result, row.issue) || result.status !== "done") throw Error("Unconfirmed issue update");
      step(run, "completing", "done");
      return "done";
    },
  };
}
