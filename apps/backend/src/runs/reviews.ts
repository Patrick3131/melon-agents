import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { itemEvent, reviewFailure, reviewReasons, type Agent, type Item, type Json, type Run } from "@melon/agent-contract";
import { reviewRecords, saveEvent, savedOutput } from "../store";

export const expandedItems = z.array(
  z.object({
    label: z.string(),
    phase: z.enum(["prepare", "run"]).optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    input: z.json(),
  }),
);

export function itemId(agent: Agent, index: number, value: Json) {
  return agent.itemKey
    ? "item-" + createHash("sha256").update(agent.itemKey(value)).digest("hex")
    : String(index).padStart(6, "0");
}

export async function noteAttemptError(run: string, id: string, error: unknown) {
  const reason = reviewFailure(error);
  await saveEvent(run, {
    id: id + "/error-" + randomUUID(), parent: id, title: "Review attempt failed",
    data: { kind: "review-error", reason, error: reviewReasons[reason] },
  });
}

// Completion of a workflow step and committing its verdict are separate writes.
// Only the durable verdict belongs to this item, even if a retry finished later.
export async function reconcileReviews(
  run: string, agent: Agent, queue: Item[], mode: "commit" | "read" = "commit", workflowId?: string,
) {
  const { outputs, errors } = await reviewRecords(run);
  const items = new Map<string, Item>();
  for (const [index, item] of queue.entries()) {
    const id = itemId(agent, index, item.input);
    if (items.has(id)) throw new Error("Duplicate item in the review queue.");
    items.set(id, item);
  }
  const saved = new Map<string, Json>();
  for (const [recordId, row] of outputs) {
    // Historical records have numeric IDs. Match those by their original input.
    const id = agent.itemKey ? itemId(agent, 0, row.input) : recordId;
    if (!items.has(id) || saved.has(id) || (!/^\d+$/.test(recordId) && id !== recordId) ||
        (agent.itemKey && id !== itemId(agent, 0, row.output)))
      throw new Error("Saved review does not match the queue.");
    const output = mode === "read" && row.failed && agent.failedItem
      ? agent.failedItem(row.input, errors.get(recordId) ?? "interrupted") : row.output;
    saved.set(id, output);
  }
  const results: Json[] = [];
  for (const [id, item] of items) {
    let output = saved.get(id);
    if (output === undefined) {
      if (!agent.failedItem) throw new Error("Missing step result.");
      const reason = errors.get(id) ?? "interrupted";
      output = agent.failedItem(item.input, reason);
      if (mode === "commit") {
        await saveEvent(run, {
          id, parent: "run", title: "Review failed: " + item.label,
          data: { ...itemEvent(item, "failed"), reason, input: item.input, output, error: reviewReasons[reason] },
        }, workflowId);
        // A late worker may have committed between the read and insert.
        output = (await savedOutput(run, id))?.output;
      }
    }
    if (output === undefined || (agent.itemKey && itemId(agent, 0, output) !== id))
      throw new Error("Review result does not match the queued item.");
    results.push(output);
  }
  return results;
}

// Older workflows recorded queue positions and could finish with fewer committed
// items than discovery selected. Reconstruct only from matching input/output
// pairs and a complete inventory. Never rewrite historical activity or results.
export async function recoverReport(run: Run, agent: Agent): Promise<void> {
  if (run.status !== "completed" || run.done >= run.total || !agent.itemKey ||
      !agent.failedItem || !agent.expand || agent.definition.version !== run.version) return;
  const queue: Item[] = [];
  for (const [index, item] of agent.prepare(run.input).entries()) {
    if (!item.expand) return;
    const discovery = await savedOutput(run.id, "discovery-" + index);
    const items = expandedItems.safeParse(discovery?.output);
    if (!items.success) return;
    queue.push(...items.data);
  }
  if (queue.length !== run.total) return;
  run.result = agent.finish(await reconcileReviews(run.id, agent, queue, "read"));
  run.reportNote = "Report rebuilt from saved work. Items without a saved result are marked as failed. Original activity is unchanged.";
  if (run.progress) run.progress.failed += run.total - run.done;
  run.done = run.total;
}
