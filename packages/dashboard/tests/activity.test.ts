import test from "node:test";
import assert from "node:assert/strict";
import { groupActivity, stepRows, totals, duration } from "../lib/activity";
import type { Json } from "@melon/agent-contract";

const event = (id: string, data: Json, parent = "000001") => ({ parent, id, data, time: "2026-12-11T21:09:00Z", title: id });
test("parallel calls group by parent, attempt and call even for tied timestamps", () => {
  const call = { tool: "read_page", callId: "x", attempt: "one" };
  const groups = groupActivity([
    event("end", { ...call, kind: "tool-end", status: "failed", observationId: "o" }),
    event("start", { ...call, kind: "tool-start" }),
    event("o", { observationId: "o" }),
    event("other", { ...call, kind: "tool-start" }, "000002"),
  ], true);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].rows.length, 1);
  assert.equal(groups[0].rows[0].status, "failed");
  assert.equal(groups[0].rows[0].title, "Read page");
  assert.equal(groups[0].rows[0].events.length, 3);
  assert.equal(groups[1].rows[0].status, "running");
});

test("usage preserves unknown counts and costs, totals page reuse and formats time", () => {
  const u = { kind: "model-usage", tokens: 10, inputTokens: 8, outputTokens: 2 };
  const stats = totals([event("a", { ...u, estimatedCostUsd: 1 }), event("b", u), event("c", { reused: true })]);
  assert.equal(stats.tokens, 20);
  assert.equal(stats.cacheReadTokens, undefined);
  assert.equal(stats.cost, undefined);
  assert.equal(stats.hits, 1);
  assert.equal(duration(367000), "6m 07s");
});

test("optional phases use task metadata and filtered tool calls stay visible without their model step", () => {
  const request = { attempt: "a", step: 1 };
  const id = "000001";
  const groups = groupActivity([
    { id: "run", title: "Test", time: "2026-12-11T21:08:59Z", data: { phases: { prepare: "Plan", run: "Compare" }, setupLabels: ["Inventory"] } },
    event("setup/start", { label: "Inventory" }, "setup"),
    event("request", { ...request, kind: "model-start" }),
    event("call", { ...request, callId: "x", tool: "lookup", kind: "tool-end" }),
    event("usage", { ...request, kind: "model-usage", tokens: 80 }),
    event(id + "/start", { taskTitle: "Example", description: "More detail" }),
    event(id, {}, "run"),
  ], false);
  const task = groups.find(g => g.id === id)!;
  assert.equal(groups.find(g => g.id === "setup")?.phase, "Plan");
  assert.equal(task.phase, "Compare");
  assert.equal(task.label, "Example");
  assert.equal(task.usage.tokens, 80);
  const tree = stepRows(task.rows);
  assert.equal(tree.length, 3);
  assert.equal(tree[1].children[0].tool, "lookup");
  assert.equal(stepRows(task.rows.filter(r => r.tool))[0].row.tool, "lookup");
});
