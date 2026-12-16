// Eve uses this path in durable workflow and step IDs. Keep this entry point stable.
import { pipeline } from "@melon/agent-runtime/pipeline";
import { eveAssessment } from "@melon/agent-runtime";
import { sleep, FatalError, getStepMetadata, getWorkflowMetadata } from "eve/workflow";
import { itemId, noteAttemptError, reconcileReviews } from "./runs/reviews";
import { recordedAgent } from "./catalog";
import {
  claim,
  claimResume,
  inspectPage,
  isRunning,
  readRun,
  reportForItem,
  saveEvent,
  saveScreenshot,
  savedOutput,
  settle,
} from "./store";
import { itemEvent, PermanentError, redact, type Item, type Json } from "@melon/agent-contract";

async function waitingForPrevious(id: string) {
  "use step";
  const { sql } = await import("./store");
  const [row] = await sql(`SELECT prior.status,t.turn FROM melon_turns next_turn
    JOIN melon_runs current_run ON current_run.id=next_turn.run_id
    JOIN melon_runs prior ON prior.id=next_turn.predecessor
    JOIN melon_turns t ON t.run_id=prior.id
    WHERE next_turn.run_id=$1 AND current_run.status='queued'`,[id]);
  if (!row) return false;
  if (row.status==="running" || row.status==="queued") return true;
  if (row.status!=="completed" || !row.turn) {
    await sql("UPDATE melon_runs SET status='failed',error=$2 WHERE id=$1 AND status='queued'",[id,"Previous turn did not finish. Start a new chat."]);
  }
  return false;
}

async function begin(id: string, wid: string, previousWorkflowId?: string) {
  "use step";
  if (previousWorkflowId !== undefined) {
    if (!(await claimResume(id, wid, previousWorkflowId, getStepMetadata().attempt > 1))) return null;
  } else if (!(await claim(id, wid))) return null;
  const run = (await readRun(id))!;
  if (run.workflowId !== wid || run.status !== "running") return null;
  const agent = recordedAgent(run.agentId,run.version);
  if (!agent || agent.definition.version !== run.version) {
    await settle(id, "failed", undefined, "This definition or its recorded version is no longer available.", wid);
    return null;
  }
  await saveEvent(id, {
    id: "run",
    title: run.agentName,
    data: {
      agent: run.agentId,
      version: run.version,
      ...(agent.definition.phases && { phases: agent.definition.phases }),
      phase: "prepare",
    },
  }, wid);
  return {
    agent: run.agentId,
    version: run.version,
    items: agent.prepare(run.input),
    coordinated: !!agent.coordinate,
    done: run.done,
    concurrency: agent.definition.concurrency ?? 1,
    inspect: !!agent.inspect,
    continueOnFailure: !!agent.failedItem,
  };
}

async function expandItem(
  id: string,
  agentId: string,
  version: string,
  index: number,
  item: Item,
  total: number,
) {
  "use step";
  const { expandWork } = await import("./runs/coordinate");
  return expandWork(id, agentId, version, index, item, total);
}

function taskInfo(item: Item) {
  const { label, title, description } = item;
  return { ...itemEvent(item, "running"), label, ...(title && { taskTitle: title }), ...(description && { description }) };
}

async function inspectItem(id: string, agentId: string, version: string, index: number, item: Item) {
  "use step";
  if (!(await isRunning(id))) return null;
  const agent = recordedAgent(agentId,version);
  if (!agent?.inspect || agent.definition.version !== version) return null;
  const key = itemId(agent, index, item.input);
  const report = reportForItem(id, key);
  await report("start", "Processing " + item.label, taskInfo(item));
  // Inspection is optional. On provider failure the assessment can use its own tools.
  const inspection = await agent
    .inspect(item.input, { report, inspectPage: (key, fetch) => inspectPage(id, key, fetch) })
    .catch(() => null);
  return { key, inspection };
}

async function runItem(
  id: string,
  agentId: string,
  version: string,
  index: number,
  item: Item,
  page: { key: string; inspection: Json } | null | undefined,
) {
  "use step";
  if (!(await isRunning(id))) return null;
  const agent = recordedAgent(agentId,version);
  if (!agent || agent.definition.version !== version) throw new Error("Definition version unavailable");
  const key = itemId(agent, index, item.input);
  if (await savedOutput(id, key)) return true;
  const report = reportForItem(id, key);
  // A replay can deliver an earlier inspection from another queue position.
  const inspection = page?.key === key ? page.inspection : undefined;
  if (inspection === undefined) await report("start", "Processing " + item.label, taskInfo(item));
  try {
    const result = redact(await agent.run(item.input, {
      runId: id, isActive: () => isRunning(id),
      report,
      inspection,
      assessWithTools: eveAssessment(report, () => isRunning(id), id),
      inspectPage: (key, fetch) => inspectPage(id, key, fetch),
      saveScreenshot: (name, image) => saveScreenshot(id, key + "-" + name, image),
    }));
    if (itemId(agent, index, result) !== key) throw new Error("Review identity changed.");
    await saveEvent(id, {
      id: key, parent: "run", title: item.label,
      data: { ...itemEvent(item, "completed"), input: item.input, output: result },
    });
    return true;
  } catch (error) {
    await noteAttemptError(id, key, error);
    if (error instanceof PermanentError) throw new FatalError(error.message);
    throw error;
  }
}
async function coordinate(id: string, agentId: string, version: string, seeds: Item[], cycle = 0) {
  "use step";
  const { coordinateWork } = await import("./runs/coordinate");
  return coordinateWork(id, agentId, version, seeds, {
    workflowId: getWorkflowMetadata().workflowRunId, cycle, attempt: getStepMetadata().attempt,
  });
}
async function recover(id: string, cycle: number, done: number) {
  "use step";
  const { recoverInterrupted } = await import("./runs/coordinate");
  return recoverInterrupted(id, cycle, done, getWorkflowMetadata().workflowRunId);
}
async function finish(id: string, agentId: string, version: string, queue: Item[], resumed = false) {
  "use step";
  const wid = getWorkflowMetadata().workflowRunId;
  if (!(await isRunning(id, wid))) return;
  const agent = recordedAgent(agentId,version);
  if (!agent || agent.definition.version !== version) throw new FatalError("Definition version unavailable");
  const result = agent.finish(await reconcileReviews(id, agent, queue, "commit", wid));
  if (agent.definition.phases?.finish)
    await saveEvent(id, { id: resumed ? "finish-" + wid : "finish", title: agent.definition.phases.finish,
      data: { kind: "finish" } }, wid);
  await settle(id, "completed", result, undefined, wid);
}
async function fail(id: string, label: string, resumed = false) {
  "use step";
  const wid = getWorkflowMetadata().workflowRunId;
  const error = "Step failed after its available attempts";
  await saveEvent(id, { id: resumed ? "error-" + wid : "error", title: label,
    data: { kind: "run-error", error } }, wid);
  await settle(id, "failed", undefined, error + ". Review Activity before retrying.", wid);
}
export async function execute(id: string, previousWorkflowId?: string) {
  "use workflow";
  const wid = getWorkflowMetadata().workflowRunId;
  // Serial report validation prevents queued inputs sharing one evidence ledger.
  while (await waitingForPrevious(id)) await sleep("2s");
  const plan = previousWorkflowId === undefined ? await begin(id, wid) : await begin(id, wid, previousWorkflowId);
  if (!plan) return;
  let label = "Aggregate results";
  try {
    if (plan.coordinated) {
      label = "Agent execution";
      let done = plan.done ?? 0;
      for (let cycle = 0; ; cycle++) {
        let items: Item[] | null;
        try {
          items = await coordinate(id, plan.agent, plan.version, plan.items, cycle);
        } catch (error) {
          const progress = await recover(id, cycle, done);
          if (progress === null) throw error;
          done = progress;
          continue;
        }
        label = "Aggregate results";
        if (items) await finish(id, plan.agent, plan.version, items, previousWorkflowId !== undefined);
        return;
      }
    }
    let total = plan.items.length;
    const queue: Item[] = [];
    for (const [index, item] of plan.items.entries()) {
      label = item.label;
      if (item.expand) {
        const expanded = await expandItem(id, plan.agent, plan.version, index, item, total);
        if (!expanded) return;
        queue.push(...expanded.items);
        total = expanded.total;
      } else queue.push(item);
    }
    const results = await pipeline(
      queue.length,
      plan.concurrency,
      async (index) =>
        plan.inspect
          ? inspectItem(id, plan.agent, plan.version, index, queue[index]).catch(() => null)
          : undefined,
      async (index, inspection) => {
        const item = queue[index];
        try {
          return await runItem(id, plan.agent, plan.version, index, item, inspection);
        } catch (error) {
          if (!plan.continueOnFailure) {
            label = item.label;
            throw error;
          }
          // A replayed rejection carries no reliable destination identity.
          // Reconcile missing outcomes against discovery after workers drain.
          return false;
        }
      },
    );
    if (!results) return;
    label = "Aggregate results";
    await finish(id, plan.agent, plan.version, queue);
  } catch {
    await fail(id, label, previousWorkflowId !== undefined);
  }
}
