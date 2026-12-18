import assert from "node:assert/strict";
import test from "node:test";
import { slackConversations } from "../slack/conversations";

test("DM-only installations never expose a channel conversation via inspection", () => {
  const policies = (dms?: boolean | "only") => slackConversations(
    () => ({ team: "T123", users: ["U123"], channels: ["C123"], dms }),
    "fixture",
  );
  const dm = "T123/D123/1723456789.123/U123";
  const channel = "T123/C123/1723456789.123/U123";
  assert.ok(policies("only").describe(dm));
  assert.equal(policies("only").describe(channel), undefined);
  assert.equal(policies("only").describe(dm.replace("U123","U456")), undefined);
  assert.ok(policies().describe(channel));
  assert.ok(policies(true).describe(dm));
  assert.equal(policies(false).describe(dm), undefined);
  assert.ok(policies(false).describe(channel));
});
