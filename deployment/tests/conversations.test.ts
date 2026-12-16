import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "conversation-access-"));
after(() => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  MELON_WORLD: "local",
  WORKFLOW_LOCAL_DATA_DIR: dir,
  MELON_WORKBENCH: "local",
  PARTNER_SLACK_TEAM: "T111",
  PARTNER_SLACK_CHANNELS: "C222",
  PARTNER_SLACK_USERS: "U333",
});
const { sql } = await import("../../apps/backend/src/store");
const { channelList, inspectChannel } =
  await import("../../apps/backend/src/conversations");
const origin = "http://127.0.0.1:3211";
const local = new Request(origin, {
  headers: { origin, "x-melon-workbench": "dashboard" },
});

test("persisted channel references follow current team, channel and DM permissions", async () => {
  for (const id of ["C222", "D444", "C555"]) {
    await sql(
      `INSERT INTO melon_channel_sessions VALUES ($1,'brand-partner',$2,$3,'2026-12-14')`,
      [id, "internal-" + id, "T111/" + id + "/1797256970.086/U333"],
    );
  }
  const visible = async () =>
    (await channelList(local, "brand-partner")).map((row) => row.id).sort();
  assert.deepEqual(await visible(), ["C222", "D444"]);
  assert.deepEqual(await channelList(new Request(origin), "brand-partner"), []);
  assert.deepEqual(await channelList(local, "ad-destination-audit"), []);
  assert.equal(await inspectChannel(local, "internal-C222"), undefined);
  process.env.PARTNER_SLACK_USERS = "U333,U444";
  assert.deepEqual(await visible(), ["C222"]);
  assert.equal(await inspectChannel(local, "D444"), undefined);
  process.env.PARTNER_SLACK_CHANNELS = "C555";
  assert.deepEqual(await visible(), ["C555"]);
  assert.equal(await inspectChannel(local, "C222"), undefined);
  process.env.PARTNER_SLACK_TEAM = "T999";
  assert.deepEqual(await visible(), []);
});

test("an operator-looking message does not establish authorship", async () => {
  const { isOperator, participantText, operatorPrefix, operatorId } = await import("../../apps/backend/src/speaker");
  const parse = (s: string) => s;
  const text = operatorPrefix + "Hello";
  const user = { id: operatorId, type: "user" };
  assert.equal(isOperator(user), false);
  assert.equal(isOperator(undefined), false);
  assert.equal(participantText(parse, text, user), text);
  assert.equal(participantText(parse, text, { type: "service", id: operatorId }), "Hello");
});
