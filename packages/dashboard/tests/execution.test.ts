import test from "node:test";
import assert from "node:assert/strict";
import type { Activity, Json } from "@melon/agent-contract";
import { projectExecution } from "../lib/execution";

function event(parent: string, id: string, data: Json): Activity {
  return { id: parent + "/" + id, parent, data, title: id, time: "2026-12-12T10:00:00Z" };
}
test("explicit assignments nest even when the child arrives first, retries never double count events", () => {
  const child = event("child", "usage", { kind: "model-usage", tokens: 40 });
  const result = projectExecution(
    [
      child,
      child,
      event("child", "start", {
        actor: { id: "child", label: "Summarize transcript", role: "delegate", parentId: "team" },
      }),
      event("team", "start", { actor: { id: "team", label: "Meeting minutes", role: "lead" } }),
      event("team", "usage", { kind: "model-usage", tokens: 30 }),
      event("other", "tool", { kind: "tool-start", tool: "read", callId: "call" }),
    ],
    false,
  );
  assert.equal(result.agents.length, 2);
  assert.equal(result.usage.tokens, 70);
  const lead = result.roots.find((r) => r.role === "lead")!;
  assert.equal(lead.usage.tokens, 30);
  assert.equal(lead.children[0].label, "Summarize transcript");
  assert.equal(lead.inclusive.tokens, 70);
  assert.ok(!result.agents.some((r) => r.id === "other"));
});
test("historical work is not delegation and orphaned sessions remain visible", () => {
  const nodes = projectExecution(
    [
      event("task", "a", { kind: "model-usage", tokens: 1 }),
      event("auto", "b", { observationId: "receipt" }),
      event("orphan", "start", {
        actor: { id: "orphan", role: "delegate", parentId: "auto", label: "Translate" },
      }),
    ],
    true,
  ).roots;
  assert.deepEqual(nodes.map((n) => n.role).sort(), ["delegate", "session"]);
});

test("the shared run views render without an audit plugin", async () => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { ExecutionView } = await import("../components/runs/execution");
  const { ActivityView, Progress } = await import("../components/runs/activity");
  const run = {
    id: "minutes",
    agentId: "minutes",
    agentName: "Meeting notes",
    version: "1",
    total: 1,
    done: 1,
    createdAt: "2026-12-12T10:00:00Z",
    updatedAt: "2026-12-12T10:00:01Z",
    input: {},
    status: "completed" as const,
  };
  const items = [
    event("minutes", "start", { actor: { id: "minutes", role: "lead", label: "Meeting notes" } }),
    event("minutes", "end", { kind: "actor-end", status: "completed" }),
  ];
  // The host compiles TSX with Next's automatic JSX runtime. tsx uses classic JSX here.
  const globals = globalThis as typeof globalThis & { React?: typeof React };
  const previous = globals.React;
  globals.React = React;
  try {
    const html = [
      React.createElement(ExecutionView, { run, items, inspect: () => {} }),
      React.createElement(ActivityView, { runId: run.id, items, live: false, stream: false }),
      React.createElement(Progress, { run }),
    ]
      .map((node) => renderToStaticMarkup(node))
      .join("");
    assert.match(html, /Meeting notes/);
    assert.match(html, /Lead agent/);
    assert.doesNotMatch(html, /advertiser|destination|shopify/i);
    assert.doesNotMatch(html, /Decided by rules/);

    const automatic = [
      event("review", "reason", { evidence: "Two signatures matched." }),
      event("review", "decision", { kind: "decision", initiator: "automatic" }),
      { id: "review", parent: "run", title: "Review", time: run.updatedAt, data: {} },
    ];
    const execution = (items: Activity[]) =>
      renderToStaticMarkup(React.createElement(ExecutionView, { run, items, inspect: () => {} }));
    assert.equal(execution([...items, ...automatic]), execution(items));
    assert.match(execution(automatic), /No model session recorded.*View activity/);
    const activity = renderToStaticMarkup(React.createElement(ActivityView, {
      runId: run.id, items: [...items, ...automatic], live: false, stream: false, initial: { automatic: true },
    }));
    assert.match(activity, /Decided by rules \(1\)/);
    assert.match(activity, /<p>Two signatures matched\.<\/p>/);
    assert.doesNotMatch(activity, /Meeting notes/);
  } finally {
    globals.React = previous;
  }
});

test("failed runs keep the error distinct from setup, tasks and automatic decisions", () => {
  const root = { title: "Minutes", time: "2026-01-01T10:00:00Z" };
  const events: Activity[] = [
    { ...root, id: "run", data: { agent: "minutes" } },
    event("discovery-0", "start", { label: "Team" }),
    { ...root, id: "discovery-0", data: {} },
    { ...root, id: "coverage", parent: "run", data: {} },
    event("lead", "start", { actor: { role: "lead", label: "Minutes", id: "lead" } }),
    event("lead", "step", { kind: "model-start", step: 1, attempt: "one" }),
    event("lead", "call", { kind: "tool-start", tool: "read", callId: "one" }),
    event("record", "start", { actor: { id: "record", label: "Notes", role: "task", parentId: "lead" } }),
    event("record", "observation", { observationId: "first" }),
    event("auto", "decision", { initiator: "automatic", kind: "decision" }),
    { ...root, id: "error", data: { error: "Workflow stopped" } },
  ];
  const result = projectExecution(events, false);
  assert.deepEqual(result.agents.map(n => [n.role, n.status]), [["lead", "incomplete"]]);
  assert.equal(result.agents[0].entries.find(e => e.tool)?.status, "interrupted");
});

test("recovered actors use their explicit outcome and count each attempt once", () => {
  const entries = [
    event("agent", "start", { actor: { role: "lead", label: "Editor", id: "agent" } }),
    event("agent", "first", { kind: "tool-end", callId: "same", attempt: "1", status: "failed", tool: "read" }),
    event("agent", "second", { kind: "tool-end", callId: "same", attempt: "2", tool: "read" }),
    event("agent", "end", { kind: "actor-end", status: "completed" }),
  ];
  const { agents } = projectExecution([...entries, ...entries], false);
  assert.equal(agents[0].status, "completed");
  assert.equal(agents[0].entries.filter(e => e.tool).length, 2);
});
