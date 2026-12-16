import test from "node:test";
import assert from "node:assert/strict";
import { scheduleLabel, simpleCron, scheduleHistory, scheduleRows, type Task } from "../lib/schedules";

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
