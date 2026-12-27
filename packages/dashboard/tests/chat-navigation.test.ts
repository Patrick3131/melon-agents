import test from "node:test";
import assert from "node:assert/strict";
import { activityChatHref, recordDraftKey, recordFromHash, chatPath, chatTitle, recentTime, writableConversations } from "../lib/chat-navigation";

test("activity retains the exact turn and only chooses a team when the membership is unambiguous", () => {
  const row = { conversationId: crypto.randomUUID(), turnId: "turn/7" };
  const external = "/s/" + row.conversationId + "#turn-turn%2F7";
  const team = "/teams/Design%20%26%20Build?tab=chats&chat=" + row.conversationId + "#turn-turn%2F7";
  const groups = ["Field", "Design & Build"];
  assert.equal(activityChatHref(row, ["Design & Build"]), team);
  assert.equal(activityChatHref(row, groups, "Design & Build"), team);
  assert.equal(activityChatHref(row, groups), external);
  assert.equal(activityChatHref(row, groups, "Other"), external);
  assert.equal(activityChatHref(row), external);
  assert.equal(activityChatHref({ turnId: "turn" }, groups), undefined);
});

test("sidebar displays readable previews even when the opening message is truncated", () => {
  assert.equal(chatTitle("Review @**[@demo](https://example.org/demo)**\n tomorrow"), "Review @demo tomorrow");
  assert.equal(chatTitle("Open [the report](https://example.org/rep"), "Open the report");
  assert.equal(chatTitle("Review this company\n\nRecord ID: " + crypto.randomUUID() + "\nSection: activity"), "Review this company");
  assert.equal(chatTitle("<https://example.org|Example>"), "Example");
});

test("linked record previews omit the ID in the header and flattened sidebar", () => {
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

test("a private record draft cannot follow the operator to a different recipient or session", () => {
  const initial = recordDraftKey("monitor", "episodes", "item", "editor", "");
  assert.notEqual(initial, recordDraftKey("monitor", "episodes", "item", "author", ""));
  assert.notEqual(initial, recordDraftKey("monitor", "episodes", "item", "editor", "thread"));
  assert.notEqual(recordDraftKey("a", "x:y", "b", "c", ""), recordDraftKey("a", "x", "y:b", "c", ""));
});

test("a record can only continue writable conversations of the selected recipient", () => {
  const contributor = { agent: "editor", name: "Editor", date: "2026-03-01", conversationId: "chat", readOnly: false };
  const item = { id: "episode", title: "Guest", contributors: [
    contributor,
    { ...contributor, conversationId: "external", readOnly: true },
    { ...contributor, conversationId: "other-chat", agent: "writer" },
  ] };
  assert.deepEqual([...writableConversations(item, "editor").keys()], ["chat"]);
  contributor.readOnly = true;
  assert.equal(writableConversations(item, "editor").has("chat"), false);
});
