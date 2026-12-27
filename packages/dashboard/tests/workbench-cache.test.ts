import assert from "node:assert/strict";
import test from "node:test";
import { createChatClient, refreshAfterWork } from "../components/chat/chat-queries";
import { activityKey, refreshHistory } from "../components/runs/use-activity-page";

const chats = { type: "chats" as const, team: "North", agent: "", status: "", q: "" };

test("sidebar and feed reuse the same reads within a workbench, scoped by membership, team and filter", async () => {
  const client = createChatClient();
  let requests = 0;
  const read = (members: string[], filters = chats) => client.fetchQuery({
    queryKey: activityKey(members, filters), queryFn: async () => ++requests,
  });
  const north = ["one", "two"];
  try {
    assert.equal(await read(north), 1);
    assert.equal(await read([...north]), 1);
    assert.equal(await read(north, { ...chats, team: "South" }), 2);
    assert.equal(await read(north, { ...chats, q: "reply" }), 3);
    assert.equal(await read(["one"]), 4);
    const solo = { ...chats, team: "", agent: "one" };
    assert.equal(await read(["one"], solo), 5);
    assert.equal(await read(north, solo), 5);
    refreshHistory(client, "two");
    assert.equal(await read(north), 6);
    assert.equal(await read(["one"], solo), 5);
    assert.equal(createChatClient().getQueryData(activityKey(north, chats)), undefined);
  } finally { client.clear(); }
});

test("completion marks shared data stale even if the reader and writer differ, preserving warm content", () => {
  const client = createChatClient();
  const affected = [
    activityKey(["worker", "reader"], chats),
    ["schedules", "", [{ agent: "worker" }]], ["results", "reader", "leads"],
    ["folder", "reader", "notes"], ["folder-files", "reader", "notes", "operator"],
    ["workspace-file", "reader", "knowledge/notes", "operator", "draft.md"],
  ];
  const other = activityKey(["other"], { ...chats, team: "South" });
  try {
    for (const key of [...affected, other]) client.setQueryData(key, "prior");
    refreshAfterWork(client, "worker");
    for (const key of affected) {
      assert.equal(client.getQueryState(key)?.isInvalidated, true);
      assert.equal(client.getQueryData(key), "prior");
    }
    assert.equal(client.getQueryState(other)?.isInvalidated, false);
  } finally { client.clear(); }
});
