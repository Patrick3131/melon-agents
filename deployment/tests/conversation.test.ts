import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const dir = mkdtempSync(join(tmpdir(), "conversation-"));
process.env.WORKFLOW_LOCAL_DATA_DIR = dir;
process.env.MELON_INTERNAL_KEY = randomUUID();
after(() => rmSync(dir, { recursive: true, force: true }));
const { bindTurn, claim, reserve, readConversation, settle } =
  await import("../../apps/backend/src/store");
const { authenticate, credential } = await import("../../agents/brand-partner/host/partnership-auth");
const { workspaceGrant } = await import("../../apps/backend/src/workspace/access");
test("conversation has one successor, stable audience, scoped write authority", async () => {
  const root = randomUUID(),
    next = randomUUID(),
    agent = "brand-partner";
  assert.ok(await bindTurn(root, agent, "First"));
  await reserve(root, agent, "Partner", "1", { question: "First" }, 1);
  await claim(root, "job");
  assert.equal(await bindTurn(randomUUID(), "other", "Wrong", root), false);
  assert.ok(await bindTurn(next, agent, "Second", root));
  assert.ok(await bindTurn(next, agent, "Second", root));
  assert.equal(await bindTurn(randomUUID(), agent, "Fork", root), false);
  await reserve(next, agent, "Partner", "1", { question: "Second" }, 1);
  const grant = (run: string, owner: string) =>
    workspaceGrant({
      id: "session",
      auth: { current: authenticate("Bearer " + credential(run, owner)) },
    } as Parameters<typeof workspaceGrant>[0]);
  assert.equal((await grant(root, root))?.audience, "agency");
  await settle(root, "completed");
  await claim(next, "second");
  assert.equal(await grant(root, root), null);
  assert.equal(await grant(next, next), null);
  assert.equal((await grant(next, root))?.audience, "agency");
  assert.equal((await readConversation(root)).length, 2);
  assert.equal((await readConversation(next)).length, 0);
  const { listConversations } = await import("../../apps/backend/src/store");
  const old = randomUUID();
  await reserve(old, agent, "Partner", "1", { question: "Older report" }, 1);
  await claim(old, "independent");
  assert.equal((await grant(old, old))?.audience, "agency");
  assert.equal(await grant(old, root), null);
  await reserve(randomUUID(), "audit", "Audit", "1", {}, 1);
  const history = await listConversations(agent, "question");
  assert.equal(history.length, 2);
  assert.equal(history.find((r) => r.id === old)?.subject, "Older report");
  assert.equal(history.find((r) => r.id === next)?.conversationId, root);
  assert.equal(
    await bindTurn(randomUUID(), agent, "No artificial link", old),
    false,
  );
});
