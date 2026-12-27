import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { Installation } from "@melon/agent-runtime/host";
import { sessions } from "eve/server";

const dir = mkdtempSync(join(tmpdir(), "melon-task-links-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
process.env.MELON_WORLD = "local";
process.env.MELON_WORKBENCH = "owner";
process.env.MELON_DASHBOARD_ORIGIN = "https://studio.example";
after(() => rmSync(dir, { recursive: true, force: true }));
const { registerConversation } = await import("../src/store");
const { studioTurnUrl } = await import("../src/conversation-access");

test("a link requires both the visible external conversation and the exact consumed delivery", async t => {
  const contextId = "eve-session";
  const signal = new AbortController().signal;
  const entry = {
    agent: { definition: { id: "author" } },
    delegation: {},
    conversations: { authorizeSession: async (id: string) => id === contextId },
  } as unknown as Installation;
  const lookup = (delivery: string, agent = entry) =>
    studioTurnUrl(agent, { contextId, id: Buffer.from(contextId + "\n" + delivery).toString("base64url") }, signal);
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
  assert.equal(attach.mock.callCount(), 0);
  assert.equal(await lookup("second"), "https://studio.example/s/" + id + "#turn-latest");
  assert.equal(await lookup("first"), "https://studio.example/s/" + id + "#turn-earlier");
  assert.equal(await lookup("pending"), undefined);
  assert.equal(await studioTurnUrl(entry, { contextId, id: "future-format" }, signal), undefined);
  attach.mock.mockImplementation(() => { throw Error("offline"); });
  assert.equal(await lookup("first"), undefined);
});
