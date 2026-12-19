import test from "node:test";
import assert from "node:assert/strict";
import { launchContext, chatPath, chatTitle, recentTime } from "../lib/chat-navigation";

test("sidebar displays readable previews even when the opening message is truncated", () => {
  assert.equal(chatTitle("Review @**[@demo](https://example.org/demo)**\n tomorrow"), "Review @demo tomorrow");
  assert.equal(chatTitle("Open [the report](https://example.org/rep"), "Open the report");
  assert.equal(chatTitle("Review this company\n\nRecord ID: " + crypto.randomUUID() + "\nSection: activity"), "Review this company");
  assert.equal(chatTitle("<https://example.org|Example>"), "Example");
});

test("restore accepts local chat views and ignores unknown agents and external addresses", () => {
  const valid = ["/chat/example#agent/role/research/tools", "/s/" + crypto.randomUUID() + "#results"];
  for (const path of valid) assert.equal(chatPath(path, ["example"]), path);
  for (const path of ["https://example.com", "//example.com", "/chat/other", "/s/../../admin", "/chat/example?url=1"])
    assert.equal(chatPath(path, ["example"]), undefined);
});

test("chat times show elapsed minutes and hours", () => {
  const date = "2026-01-01T00:00:00Z";
  assert.equal(recentTime(date, Date.parse(date) + 60_000), "1m");
  assert.equal(recentTime(date, Date.parse(date) + 3600_000), "1h");
});

test("embedded launch only accepts a record ID and a display label", () => {
  const record = crypto.randomUUID();
  assert.deepEqual(launchContext({ record, label: "Example", text: "send", id: "another" }),
    { id: record, label: "Example", section: undefined });
  assert.equal(launchContext({ record: record + "\nextra" }), undefined);
  assert.equal(launchContext({ record: ["invalid"] }), undefined);
});
