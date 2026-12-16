import test from "node:test";
import assert from "node:assert/strict";
import { groupActivity, stepRows, totals, usageByRole } from "../lib/activity";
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
  assert.equal(groups[0].rows[0].events.length, 3);
  assert.equal(groups[1].rows[0].status, "running");
});

test("usage preserves unknown counts and totals page reuse", () => {
  const u = { kind: "model-usage", tokens: 10, inputTokens: 8, outputTokens: 2 };
  const stats = totals([event("a", u), event("b", u), event("c", { reused: true })]);
  assert.equal(stats.tokens, 20);
  assert.equal(stats.cacheReadTokens, undefined);
  assert.equal(stats.hits, 1);
});

test("rule decisions count items once and keep their evidence separate from model decisions and tool-only logs", () => {
  const groups = groupActivity([
    event("one", { observationId: "first" }),
    event("two", { observationId: "second" }),
    event("reason", { evidence: "The signatures match." }),
    event("decision", { kind: "decision", initiator: "automatic" }),
    { ...event("later", { evidence: "Unrelated note" }), time: "2026-12-11T21:10:00Z" },
    event("model", { kind: "decision", initiator: "model" }, "000002"),
    event("legacy", { observationId: "other" }, "000003"),
    event("service", { actor: { role: "automatic" } }, "000004"),
  ], false);
  assert.deepEqual(groups.filter(g => g.ruleResult).map(g => g.ruleResult?.title), ["reason"]);
  assert.equal(groups.find(g => g.id === "000001")?.rows.filter(r => r.tool).length, 2);
  assert.equal(groupActivity([event("decision", { kind: "decision", initiator: "automatic" })], false)[0].ruleResult?.title, "decision");
});

test("the recorded decision owns its explanation and a later model decision supersedes it", () => {
  const rule = event("rule", { kind: "decision", initiator: "automatic", evidence: "Required field missing." });
  const other = event("other", { evidence: "Earlier note" });
  assert.equal(groupActivity([other, rule], false)[0].ruleResult?.title, "rule");
  assert.equal(groupActivity([rule, event("model", { kind: "decision", initiator: "model" })], false)[0].ruleResult, undefined);
  assert.equal(groupActivity([other, event("another", { evidence: "Another note" }),
    event("decision", { kind: "decision", initiator: "automatic" })], false)[0].ruleResult?.title, "decision");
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

test("the run error has a direct activity target and does not complete the run header", () => {
  const groups = groupActivity([
    { id: "run", time: "2026-01-01T10:00:00Z", title: "Index" },
    { id: "error", time: "2026-01-01T10:02:00Z", title: "Agent execution", data: { error: "Stopped" } },
  ], false);
  assert.equal(groups.find(g => g.id === "run")?.rows.length, 1);
  assert.equal(groups.find(g => g.id === "error")?.rows[0].status, "failed");
});

test("an interrupted call stays interrupted when the same run resumes", () => {
  const items = [
    { ...event("previous", { kind: "tool-start", callId: "x", tool: "read" }), time: "2026-01-01T10:01:00Z" },
    { id: "resume-next", title: "Run resumed", time: "2026-01-01T10:02:00Z", data: { kind: "resume" } },
    { ...event("current", { kind: "tool-start", callId: "y", tool: "read" }), time: "2026-01-01T10:03:00Z" },
  ];
  const groups = groupActivity(items, true);
  assert.deepEqual(groups.find(g => g.id === "000001")?.rows.map(r => r.status), ["interrupted", "running"]);
  assert.equal(groups.find(g => g.phaseKey === "history")?.rows[0].title, "Run resumed");
});

test("agent shares use direct requests and group repeated specialist sessions", () => {
  const agent = (name: string, ownTokens?: number) => ({
    name, assignments: [], tools: [], status: "completed",
    metrics: { requests: 1, ownTokens },
  });
  const agents = [agent("Lead", 100), agent("Research", 50), agent("Research", 20), agent("Missing")];
  assert.deepEqual(usageByRole(agents), {
    rows: [{ role: "Lead", tokens: 100, sessions: 1 }, { role: "Research", tokens: 70, sessions: 2 }],
    recorded: 170,
  });
  assert.equal(usageByRole([]).recorded, 0);
});

test("outcomes and phases survive translated and misleading titles", () => {
  const groups = groupActivity([
    { ...event("one", { kind: "item", status: "completed", phase: "prepare" }, "run"), title: "Review failed: one" },
    { ...event("two", { kind: "item", status: "failed", phase: "run" }, "run"), title: "Complete" },
  ], false);
  const setup = groups.find(g => g.id === "one")!;
  assert.equal(setup.phaseKey, "prepare");
  assert.equal(setup.rows[0].status, "completed");
  assert.equal(groups.find(g => g.id === "two")?.rows[0].status, "failed");
});
