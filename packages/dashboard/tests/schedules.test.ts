import test from "node:test";
import assert from "node:assert/strict";
import type { Definition, ScheduleRun } from "@melon/agent-contract";
import { scheduleBatch, scheduleGroup, scheduleSources, attributedOutputs, scheduleLabel, simpleCron, scheduleHistory, scheduleRows, type Task } from "../lib/schedules";

const agent = { id: "one", name: "One" };
const task: Task = {
  name: "digest--1",
  displayName: "Digest",
  scheduleId: "1",
  expression: { type: "cron", cron: "0 9 * * 5", timezone: "Europe/Berlin" },
  state: "active",
  next: 100,
  createdAt: 1,
  updatedAt: 1,
};

test("the list contains only configured tasks with separate identities for each installation", () => {
  assert.deepEqual(scheduleRows(agent, []), []);
  const rows = scheduleRows(
    agent,
    [task, { ...task, scheduleId: "2", name: "digest--2", state: "inactive" }],
    [{ name: "Digest", state: "blocked", cron: "0 8 * * *", timezone: "UTC", next: null }],
  );
  assert.equal(
    new Set([...rows, ...scheduleRows({ ...agent, id: "two" }, [task])].map((r) => r.key)).size,
    4,
  );
  assert.deepEqual(
    rows.map((r) => [r.title, r.state, r.next, r.task?.name]),
    [
      ["Digest", "blocked", null, undefined],
      ["Digest", "active", 100, "digest--1"],
      ["Digest", "paused", null, "digest--2"],
    ],
  );
});

test("completed one-time tasks never imply a future run", () => {
  const [row] = scheduleRows(agent, [
    { ...task, state: "completed", expression: { type: "single", at: "2026-01-01T10:00" } },
  ]);
  assert.equal(row.next, null);
  assert.equal(row.state, "completed");
});

test("the timing editor uses the same presets as the table and preserves custom cron", () => {
  assert.deepEqual(simpleCron("5 7 * * 1-5"), { day: "1-5", label: "Weekdays", time: "07:05" });
  assert.equal(scheduleLabel("0 0 * * 0"), "Sundays at 00:00");
  assert.equal(scheduleLabel("30 18 * * *"), "Daily at 18:30");
  for (const cron of ["*/15 * * * *", "15 9 * * MON,WED", "0 0 1 * *"]) {
    assert.equal(simpleCron(cron), undefined);
    assert.equal(scheduleLabel(cron), cron);
  }
});

test("predefined one-time checks use the same time and timezone as the authorized schedule", () => {
  const [row] = scheduleRows(agent, [], [{
    name: "One-time check", at: "2030-01-15T07:00", timezone: "Europe/Berlin",
    next: Date.parse("2030-01-15T06:00:00Z"), state: "active",
  }]);
  assert.deepEqual(row.expression, { type: "single", at: "2030-01-15T07:00", timezone: "Europe/Berlin" });
  assert.equal(row.next, Date.parse("2030-01-15T06:00:00Z"));
  assert.equal(row.task, undefined);
});

test("history includes older completed tasks once and skips active schedules", () => {
  const completed = { ...task, scheduleId: "done", state: "completed" as const };
  const history = scheduleHistory([task, completed]);
  assert.deepEqual(history.map(run => run.id), ["done"]);
  assert.deepEqual(scheduleHistory([completed], history), history);
});

test("schedule batches limit reads and continue a busy adapter after untouched agents", async () => {
  const sources = scheduleSources(Array.from({ length: 10 }, (_, i) => ({
    ...agent, id: String(i), version: "1", description: "", inputSchema: {}, outputSchema: {},
    example: null, scheduling: { state: "ready" },
  })));
  const seen: string[] = [];
  let queue: typeof sources | undefined = sources;
  for (let batch = 0; queue && batch < 4; batch++) {
    const page = await scheduleBatch(queue, async source => {
      seen.push(source.agent + (source.cursor ?? ""));
      return { data: [], cursor: source.cursor || source.agent !== "0" ? null : "later" };
    });
    assert.ok(page.batch.length <= 4);
    queue = page.next;
  }
  assert.deepEqual(seen, [...sources.map(source => source.agent), "0later"]);
  assert.equal(queue, undefined);
});

test("workspace jobs, owner reminders and checks stay separate across adapters and failed pages", () => {
  const installed: Definition = {
    ...agent, version: "1", description: "", inputSchema: {}, outputSchema: {}, example: null,
    scheduling: { state: "ready" }, workspaceSchedules: { ownerReminders: true, audience: "Group" }, hasStatus: true,
  };
  const [workspace, jobs, checks] = scheduleSources([installed]);
  const pages = [
    { source: workspace, data: [task] },
    { source: jobs, data: [{ ...task, displayName: "Personal" }] },
    { source: checks, data: [], checks: [{ name: "Monitor", cron: "* * * * *", timezone: "UTC", state: "paused" as const, next: null, destination: "On-call" }] },
    { source: { ...jobs, agent: "two" }, data: [task] },
  ];
  const all = scheduleGroup(installed, pages);
  assert.deepEqual(all.rows.map(row => [row.title, row.destination]), [
    ["Monitor", "On-call"], ["Personal", "Private reminder"], ["Digest", "Group"],
  ]);
  assert.equal(new Set(all.rows.map(row => row.key)).size, 3);
  const revoked = scheduleGroup(installed, [...pages, { source: jobs, data: [], failed: true }]);
  assert.ok(revoked.failed);
  assert.deepEqual(revoked.rows.map(row => row.title), ["Monitor", "Digest"]);
});

test("only records explicitly attributed to the same agent, chat and turn appear as scheduled outputs", () => {
  const receipt: ScheduleRun = { id: "run", name: "Update", timezone: "UTC", ranAt: 1, outcome: "completed", conversationId: "chat", turnId: "target" };
  const values = [["a", "chat", "target"], ["b", "chat", "target"], ["a", "chat", "other"], ["a", "else", "target"]];
  const tables = [{ id: "notes", name: "Notes", columns: [], rows: [], items: values.map(([agent, conversationId, turnId], i) => ({
    id: "note-" + i, title: "Test", contributors: [{ agent, name: agent, conversationId, turnId, date: "" }],
  })) }];
  assert.deepEqual(attributedOutputs("a", receipt, tables).map(item => item.id), ["note-0"]);
  assert.deepEqual(attributedOutputs("a", { ...receipt, turnId: undefined }, tables), []);
});
