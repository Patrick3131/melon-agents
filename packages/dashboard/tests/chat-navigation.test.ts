import test from "node:test";
import assert from "node:assert/strict";
import { findingDraftKey, recordFromHash, chatPath, chatTitle, recentTime } from "../lib/chat-navigation";

test("sidebar displays readable previews even when the opening message is truncated", () => {
  assert.equal(chatTitle("Review @**[@demo](https://example.org/demo)**\n tomorrow"), "Review @demo tomorrow");
  assert.equal(chatTitle("Open [the report](https://example.org/rep"), "Open the report");
  assert.equal(chatTitle("Review this company\n\nRecord ID: " + crypto.randomUUID() + "\nSection: activity"), "Review this company");
  assert.equal(chatTitle("<https://example.org|Example>"), "Example");
});

test("linked finding previews omit the ID in the header and flattened sidebar", () => {
  const title = "Review the interview";
  const linked = title + "\n\nShared work ID: " + crypto.randomUUID();
  assert.equal(chatTitle(linked), title);
  assert.equal(chatTitle(linked.replace("\n\n", " ").slice(0, -9)), title);
  assert.equal(chatTitle("Check Invoice ID: 12345678"), "Check Invoice ID: 12345678");
});

test("restore accepts local chat views and ignores unknown agents and external addresses", () => {
  const valid = ["/chat/example#agent/role/research/tools", "/s/" + crypto.randomUUID() + "#workspace/results"];
  for (const path of valid) assert.equal(chatPath(path, ["example"]), path);
  for (const path of ["https://example.com", "//example.com", "/chat/other", "/s/../../admin", "/chat/example?url=1"])
    assert.equal(chatPath(path, ["example"]), undefined);
});

test("chat times show elapsed minutes and hours", () => {
  const date = "2026-01-01T00:00:00Z";
  assert.equal(recentTime(date, Date.parse(date) + 60_000), "1m");
  assert.equal(recentTime(date, Date.parse(date) + 3600_000), "1h");
});

test("record links accept an opaque ID and reject appended instructions", () => {
  const id = crypto.randomUUID();
  assert.equal(recordFromHash("#conversation/record/" + id), id);
  assert.equal(recordFromHash("#conversation/record/" + id + "\nextra"), undefined);
});

test("a private finding draft cannot follow the operator to a different recipient or session", () => {
  const initial = findingDraftKey("monitor", "episodes", "item", "editor", "");
  assert.notEqual(initial, findingDraftKey("monitor", "episodes", "item", "author", ""));
  assert.notEqual(initial, findingDraftKey("monitor", "episodes", "item", "editor", "thread"));
  assert.notEqual(findingDraftKey("a", "x:y", "b", "c", ""), findingDraftKey("a", "x", "y:b", "c", ""));
});
