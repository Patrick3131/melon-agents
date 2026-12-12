import { pipeline } from "@melon/agent-contract/pipeline";
import { assessWithTools, AssessmentLimitError } from "@melon/agent-runtime";
import { FatalError, getWorkflowMetadata } from "eve/workflow";
import { catalog } from "./catalog";
import { z } from "zod";
import {
  claim,
  inspectPage,
  isRunning,
  readRun,
  reportForItem,
  saveEvent,
  saveScreenshot,
  savedOutput,
  setRunTotal,
  settle,
} from "./store";
import { PermanentError, redact, type Item, type Json } from "@melon/agent-contract";

async function begin(id: string, wid: string) {
  "use step";
  if (!(await claim(id, wid))) return null;
  const run = (await readRun(id))!;
  const agent = catalog.get(run.agentId);
  if (!agent || agent.definition.version !== run.version) {
    await settle(id, "failed", undefined, "This definition or its recorded version is no longer available.");
    return null;
  }
  await saveEvent(id, {
    id: "run",
    title: run.agentName,
    data: {
      agent: run.agentId,
      version: run.version,
      ...(agent.definition.phases && { phases: agent.definition.phases }),
      ...(agent.progress && { setupLabels: agent.progress(run.input).setupLabels }),
    },
  });
  return {
    agent: run.agentId,
    version: run.version,
    items: agent.prepare(run.input),
    concurrency: agent.definition.concurrency ?? 1,
    inspect: !!agent.inspect,
    continueOnFailure: !!agent.failedItem,
  };
}

const expandedItems = z.array(
  z.object({
    label: z.string(),
    title: z.string().optional(),
    description: z.string().optional(),
    input: z.json(),
  }),
);

async function expandItem(
  id: string,
  agentId: string,
  version: string,
  index: number,
  item: Item,
  total: number,
) {
  "use step";
  if (!(await isRunning(id))) return null;
  const agent = catalog.get(agentId);
  if (!agent?.expand || agent.definition.version !== version) {
    throw new Error("Discovery definition unavailable");
  }
  const itemId = "discovery-" + index;
  const previous = await savedOutput(id, itemId);
  let items: Item[];
  if (previous) {
    items = expandedItems.parse(previous.output);
  } else {
    const report = reportForItem(id, itemId);
    await report("start", agent.definition.phases?.prepare ?? "Preparing", { label: item.label });
    try {
      items = await agent.expand(item, {
        report,
        isActive: () => isRunning(id),
        assessWithTools: assessWithTools(id, report, () => isRunning(id)),
      });
    } catch (error) {
      if (!(error instanceof PermanentError)) throw error;
      await settle(id, "failed", undefined, error.message);
      return null;
    }
    await saveEvent(id, {
      id: itemId,
      title: item.label,
      data: { output: expandedItems.parse(items) },
    });
  }
  const nextTotal = total - 1 + items.length;
  await setRunTotal(id, nextTotal);
  return { items, total: nextTotal };
}

function taskInfo({ label, title, description }: Item) {
  return { label, ...(title && { taskTitle: title }), ...(description && { description }) };
}

async function inspectItem(id: string, agentId: string, version: string, index: number, item: Item) {
  "use step";
  if (!(await isRunning(id))) return null;
  const agent = catalog.get(agentId);
  if (!agent?.inspect || agent.definition.version !== version) return null;
  const report = reportForItem(id, String(index).padStart(6, "0"));
  await report("start", "Processing " + item.label, taskInfo(item));
  // Inspection is optional. On provider failure the assessment can use its own tools.
  return agent
    .inspect(item.input, { report, inspectPage: (key, fetch) => inspectPage(id, key, fetch) })
    .catch(() => null);
}

async function runItem(
  id: string,
  agentId: string,
  version: string,
  index: number,
  item: Item,
  inspection: Json | undefined,
) {
  "use step";
  if (!(await isRunning(id))) return null;
  const agent = catalog.get(agentId);
  if (!agent || agent.definition.version !== version) throw new Error("Definition version unavailable");
  const itemId = String(index).padStart(6, "0");
  const previous = await savedOutput(id, itemId);
  if (previous) return { result: previous.output };
  const report = reportForItem(id, itemId);
  if (inspection === undefined) await report("start", "Processing " + item.label, taskInfo(item));
  const result = redact(
    await agent
      .run(item.input, {
        report,
        inspection,
        assessWithTools: assessWithTools(id, report, () => isRunning(id)),
        inspectPage: (key, fetch) => inspectPage(id, key, fetch),
        saveScreenshot: (key, image) => saveScreenshot(id, itemId + "-" + key, image),
      })
      .catch((error) => {
        if (error instanceof AssessmentLimitError || error instanceof PermanentError)
          throw new FatalError(error.message);
        throw error;
      }),
  );
  await saveEvent(id, {
    id: itemId,
    parent: "run",
    title: item.label,
    data: { input: item.input, output: result },
  });
  return { result };
}
async function recordFailedReview(id: string, agentId: string, index: number, item: Item) {
  "use step";
  if (!(await isRunning(id))) return null;
  const agent = catalog.get(agentId);
  if (!agent?.failedItem) throw new Error("No failed-item handler available.");
  const output = agent.failedItem(item.input);
  await saveEvent(id, {
    id: String(index).padStart(6, "0"),
    parent: "run",
    title: "Review failed: " + item.label,
    data: { input: item.input, output },
  });
  return output;
}
async function finish(id: string, agentId: string, results: Json[]) {
  "use step";
  if (!(await isRunning(id))) return;
  const agent = catalog.get(agentId)!;
  const result = agent.finish(results);
  if (agent.definition.phases?.finish)
    await saveEvent(id, { id: "finish", title: agent.definition.phases.finish, data: { kind: "finish" } });
  await settle(id, "completed", result);
}
async function fail(id: string, label: string) {
  "use step";
  const error = "Step failed after its available attempts";
  await saveEvent(id, { id: "error", title: label, data: { error } });
  await settle(id, "failed", undefined, error + ". Review Activity before retrying.");
}
export async function execute(id: string) {
  "use workflow";
  const plan = await begin(id, getWorkflowMetadata().workflowRunId);
  if (!plan) return;
  let label = "Aggregate results";
  try {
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
          const result = await recordFailedReview(id, plan.agent, index, item);
          return result === null ? null : { result };
        }
      },
    );
    if (!results) return;
    label = "Aggregate results";
    await finish(
      id,
      plan.agent,
      results.map((row) => row.result),
    );
  } catch {
    await fail(id, label);
  }
}
