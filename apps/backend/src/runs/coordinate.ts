import { eveAssessment } from "@melon/agent-runtime";
import { FatalError } from "eve/workflow";
import { expandedItems, itemId } from "./reviews";
import { recordedAgent } from "../catalog";
import { storage } from "../config";
import {
  inspectPage,
  isRunning,
  readRun,
  reportForItem,
  saveEvent,
  saveScreenshot,
  savedOutput,
  setRunTotal,
  settle,
  sql,
  type Owner,
} from "../store";
import { itemEvent, PermanentError, type Item, type Json } from "@melon/agent-contract";

// Eve may redeliver a step while an old process is draining. Only the newest
// delivery owns the work, including any requests that are still in flight.
async function takeOwnership(id: string, owner: Owner) {
  const rows = await sql(`INSERT INTO melon_coordination(run_id,cycle,attempt,state,workflow)
    SELECT $1,$2,$3,'running',$4 WHERE EXISTS (SELECT 1 FROM melon_runs
      WHERE id=$1 AND workflow=$4 AND status='running' ${storage.postgres ? "FOR SHARE" : ""})
    ON CONFLICT(run_id) DO UPDATE SET cycle=$2,attempt=$3,state='running',workflow=$4
    WHERE melon_coordination.workflow IS NULL OR melon_coordination.workflow!=$4
       OR (melon_coordination.cycle=$2 AND melon_coordination.attempt<$3 AND melon_coordination.state!='recovering')
       OR (melon_coordination.cycle<$2 AND melon_coordination.state='recovering') RETURNING run_id`,
    [id, owner.cycle, owner.attempt, owner.workflowId]);
  return rows.length > 0;
}

// A thrown exception records 'failed'. A worker lost before it can return
// leaves 'running'. Grant a new step only for the latter and only if another
// distinct result was committed since this cycle began.
export async function recoverInterrupted(id: string, cycle: number, previousDone: number, workflowId: string) {
  const run = await readRun(id);
  if (!run || run.status !== "running" || run.done <= previousDone) return null;
  const rows = await sql(`UPDATE melon_coordination SET state='recovering'
    WHERE run_id=$1 AND cycle=$2 AND workflow=$3 AND state IN ('running','recovering')
    AND EXISTS (SELECT 1 FROM melon_runs WHERE id=$1 AND workflow=$3 AND status='running')
    RETURNING run_id`, [id, cycle, workflowId]);
  if (!rows.length) return null;
  await saveEvent(id, {
    id: "recovery-" + cycle + "-" + workflowId,
    title: "Worker interrupted. Resuming from saved results",
    data: { kind: "recovery", completed: run.done },
  }, workflowId);
  return run.done;
}

export async function expandWork(
  id: string,
  agentId: string,
  version: string,
  index: number,
  item: Item,
  total: number,
  owner?: Owner,
) {
  const isActive = () => isRunning(id, owner);
  if (!(await isActive())) return null;
  const agent = recordedAgent(agentId, version);
  if (!agent?.expand || agent.definition.version !== version) {
    throw new Error("Discovery definition unavailable");
  }
  const discoveryId = "discovery-" + index;
  const previous = await savedOutput(id, discoveryId);
  let items: Item[];
  if (previous) {
    items = expandedItems.parse(previous.output);
  } else {
    const report = reportForItem(id, discoveryId, owner);
    await report("start", agent.definition.phases?.prepare ?? "Preparing", { phase: "prepare", label: item.label });
    try {
      items = await agent.expand(item, {
        report,
        isActive,
        assessWithTools: eveAssessment(report, isActive, id),
      });
    } catch (error) {
      if (!(error instanceof PermanentError)) throw error;
      await settle(id, "failed", undefined, error.message, owner);
      return null;
    }
    await saveEvent(id, {
      id: discoveryId,
      title: item.label,
      data: { kind: "discovery", phase: "prepare", output: expandedItems.parse(items) },
    }, owner);
  }
  const nextTotal = total - 1 + items.length;
  await setRunTotal(id, nextTotal, owner);
  return { items, total: nextTotal };
}

export async function coordinateWork(id: string, agentId: string, version: string, seeds: Item[], owner: Owner) {
  const agent = recordedAgent(agentId, version);
  const run = await readRun(id);
  if (!agent?.coordinate || !agent.itemKey || agent.definition.version !== version || !run)
    throw new FatalError("Coordinated definition unavailable");
  if (!(await takeOwnership(id, owner))) return null;
  const isActive = () => isRunning(id, owner);
  const keyOf = (item: Item) => itemId(agent, 0, item.input);
  const scope = (key: string) => {
    const report = reportForItem(id, key, owner);
    return {
      report,
      isActive,
      assessWithTools: eveAssessment(report, isActive, id),
      inspectPage: (key: string, fetch: () => Promise<Json>) => inspectPage(id, key, fetch, owner),
      saveScreenshot: (name: string, image: string) => saveScreenshot(id, key + "-" + name, image, owner),
    };
  };
  const queue: Item[] = [];
  const allowed = new Set<string>();
  let pending: Promise<Item[]> | undefined;
  async function discover() {
    let total = seeds.length;
    for (const [index, item] of seeds.entries()) {
      if (!item.expand) {
        queue.push(item);
        continue;
      }
      const result = await expandWork(id, agentId, version, index, item, total, owner);
      if (!result) throw new FatalError("Discovery stopped");
      queue.push(...result.items);
      total = result.total;
    }
    for (const item of queue) allowed.add(keyOf(item));
    if (allowed.size !== queue.length) throw new FatalError("Duplicate work identity");
    return queue;
  }
  try {
    await agent.coordinate(run.input, {
      discover: () => (pending ??= discover()),
      scope,
      task: (item) => scope(keyOf(item)),
      restored: async (item) => (await savedOutput(id, keyOf(item)))?.output,
      async checkpoint(name, value) {
        const key = "checkpoint/" + name;
        if (value !== undefined)
          await saveEvent(id, {
            id: key,
            parent: "checkpoint",
            title: "Saved state",
            data: { output: value },
          }, owner);
        return (await savedOutput(id, key))?.output;
      },
      async commit(item, output) {
        const key = keyOf(item);
        if (!allowed.has(key) || key !== itemId(agent, 0, output)) throw new Error("Wrong task identity");
        await saveEvent(id, {
          id: key,
          parent: "run",
          title: item.label,
          data: { ...itemEvent(item, "completed"), input: item.input, output },
        }, owner);
        const saved = await savedOutput(id, key);
        if (!saved) throw new Error("Run stopped");
        return saved.output;
      },
    });
    if (!pending) throw new Error("Missing work inventory");
    const items = await pending;
    return await isActive() ? items : null;
  } catch (error) {
    const rows = await sql(`UPDATE melon_coordination SET state='failed'
      WHERE run_id=$1 AND cycle=$2 AND attempt=$3 AND workflow=$4 AND state='running'
      AND EXISTS (SELECT 1 FROM melon_runs WHERE id=$1 AND workflow=$4 AND status='running') RETURNING run_id`,
      [id, owner.cycle, owner.attempt, owner.workflowId]);
    if (!rows.length) return null;
    if (error instanceof PermanentError) throw new FatalError(error.message);
    throw error;
  }
}
