import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { ResultContributor } from "@melon/agent-contract";
import type { Installation } from "@melon/agent-runtime/host";
import { sessions } from "eve/server";

const dir = mkdtempSync(join(tmpdir(), "melon-task-links-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
process.env.MELON_WORLD = "local";
process.env.MELON_WORKBENCH = "owner";
process.env.MELON_DASHBOARD_ORIGIN = "https://studio.example";
after(() => rmSync(dir, { recursive: true, force: true }));
const { registerConversation } = await import("../src/store");
const { dashboardTurnUrl } = await import("../src/conversation-access");

test("a link requires both the visible external conversation and the exact consumed delivery", async t => {
  const contextId = "eve-session";
  const signal = new AbortController().signal;
  const entry = {
    agent: { definition: { id: "author" } },
    delegation: {},
    conversations: { authorizeSession: async (id: string) => id === contextId },
  } as unknown as Installation;
  const lookup = (delivery: string, agent = entry) =>
    dashboardTurnUrl(agent, { contextId, id: Buffer.from(contextId + "\n" + delivery).toString("base64url") }, signal);
  const attach = t.mock.method(sessions, "attach", () => ({
    async *stream() {
      yield { type: "delivery.consumed", data: { deliveryId: "first", turnId: "earlier" } };
      yield { type: "delivery.consumed", data: { deliveryId: "second", turnId: "latest" } };
    },
  }));
  await registerConversation("other-agent", contextId, "A2A");
  assert.equal(await lookup("first"), undefined);
  const id = await registerConversation("author", contextId, "MCP");
  const denied = { ...entry, conversations: { ...entry.conversations!, authorizeSession: async () => false } };
  assert.equal(await lookup("first", denied), undefined);
  const request = new AbortController();
  const slow = { ...entry, conversations: { authorizeSession: () => {
    request.abort();
    return new Promise<boolean>(() => {});
  } } };
  assert.equal(await dashboardTurnUrl(slow, { contextId, id: "pending" }, request.signal), undefined);
  assert.equal(attach.mock.callCount(), 0);
  assert.equal(await lookup("second"), "https://studio.example/s/" + id + "#turn-latest");
  assert.equal(await lookup("first"), "https://studio.example/s/" + id + "#turn-earlier");
  assert.equal(await lookup("pending"), undefined);
  assert.equal(await dashboardTurnUrl(entry, { contextId, id: "future-format" }, signal), undefined);
  attach.mock.mockImplementation(() => { throw Error("offline"); });
  assert.equal(await lookup("first"), undefined);
});

test("shared results link only admitted sources and restrict follow-ups to ordinary dashboard chats", async t => {
  const { installations } = await import("../src/installation");
  const { sharedResults } = await import("../src/conversations");
  const { registerScheduledChat } = await import("../src/scheduled-wake");
  const length = installations.length;
  const previous = process.env.MELON_DASHBOARD_KEY;
  const key = crypto.randomUUID();
  process.env.MELON_DASHBOARD_KEY = key;
  t.after(() => {
    installations.splice(length);
    if (previous === undefined) delete process.env.MELON_DASHBOARD_KEY;
    else process.env.MELON_DASHBOARD_KEY = previous;
  });
  const agent = "contributor";
  const base = installations[0]!.agent;
  let allowed = true;
  const sources = { native: "dashboard", external: "MCP", peer: "A2A", scheduled: "dashboard", private: "MCP" };
  installations.push({
    agent: { ...base, definition: { ...base.definition, id: agent } },
    delegation: { authenticate: () => null },
    conversations: {
      dashboardChat: true, identify: () => undefined, describe: address => ({ source: address, label: address }),
      participantText: text => text,
      authorizeSession: async id => allowed && id !== "private",
    },
    resources: [{
      id: "notes", name: "Notes", audience: "Team", actions: "Read", storage: "Files",
      async read(resolve) {
        const contributors = await Promise.all(Object.keys(sources).map(async id => ({
          agent, name: "Contributor", date: "2026-03-01", ...await resolve!(agent, id),
        })));
        return { id: "notes", name: "Notes", columns: [{ id: "title", label: "Title", type: "text" }],
          rows: [["Shared"]], items: [{ id: "note", title: "Shared", contributors }] };
      },
    }],
  });
  const ids = await Promise.all(Object.entries(sources).map(([id, address]) => registerConversation(agent, id, address)));
  await registerScheduledChat(agent, "job", "Review", "dashboard", { sessionId: "scheduled", deliveryId: "receipt" });
  const origin = "https://studio.example";
  const read = async (): Promise<ResultContributor[]> => {
    const response = await sharedResults(new Request(origin, {
      headers: { origin, authorization: "Bearer " + key, "x-melon-workbench": "dashboard" },
    }), agent);
    return (await response!.json())[0].items[0].contributors;
  };
  const contributors = await read();
  assert.deepEqual(contributors.map(c => [c.conversationId, c.readOnly]),
    [[ids[0], false], [ids[1], true], [ids[2], true], [ids[3], true], [undefined, undefined]]);
  delete installations[length]!.delegation;
  assert.deepEqual((await read()).map(c => c.conversationId), [ids[0], undefined, undefined, ids[3], undefined]);
  allowed = false;
  assert.doesNotMatch(JSON.stringify(await read()), /conversationId|readOnly/);
});
