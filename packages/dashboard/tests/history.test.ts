import test from "node:test";
import assert from "node:assert/strict";
import { groupRuns, turnText, type RunSummary } from "../lib/history";

test("chat displays the original structured request when an archive predates the message field", () => {
  assert.equal(turnText({ subject: "Sample", count: 2 }, "message"), "subject · Sample\ncount · 2");
  assert.equal(turnText({ message: "Hello", extra: "metadata" }, "message"), "Hello");
  assert.equal(turnText(null, "message"), "");
});

test("group only related turns, preserve jobs, filter order and separate agents", () => {
  const row: RunSummary = {
    id: "3",
    conversationId: "thread",
    agentId: "one",
    agentName: "A",
    createdAt: "now",
    status: "running",
  };
  const rows = [
    row,
    { ...row, id: "2", conversationId: undefined },
    { ...row, id: "1" },
    { ...row, id: "0", agentId: "two" },
  ];
  assert.deepEqual(
    groupRuns(rows).map((group) => group.map((r) => r.id)),
    [["3", "1"], ["2"], ["0"]],
  );
  assert.equal(groupRuns(rows, true).length, 4);
});
