import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { ScheduleProviderContext } from "eve/schedules";
import { sqlSchedules } from "@melon/agent-runtime/schedule-provider";
import { scheduledAddress, slackConversations } from "@melon/agent-runtime/slack";
import { slackOrigin } from "@melon/agent-runtime/slack-schedules";
import type { Query } from "@melon/agent-runtime/host";

test("scheduled conversations follow the current installation audience", () => {
  const config = { team: "T1", channels: ["C1", "C2"], notify: "C1", users: "channel" as const };
  const chats = slackConversations(() => config, "test");
  const address = scheduledAddress("T1", "C1");
  assert.equal(chats.describe(address)?.scheduled, true);
  assert.equal(chats.describe(scheduledAddress("T2", "C1")), undefined);
  config.notify = "C2";
  assert.equal(chats.describe(address), undefined);
  config.notify = "C1";
  config.channels = [];
  assert.equal(chats.describe(address), undefined);
});

test("only a dashboard continuation in the notification channel inherits a Slack thread", () => {
  const origin = (address: string) => slackOrigin({
    id: "fixture",
    auth: {
      initiator: null,
      current: {
        authenticator: "workbench-operator", attributes: { address },
        principalId: "local-operator", principalType: "service",
      },
    },
  }, "C1");
  assert.equal(origin("dashboard"), undefined);
  assert.deepEqual(origin("T1/C1/1797457440.000001/U1"), {
    team: "T1", channel: "C1", thread: "1797457440.000001",
  });
  assert.throws(() => origin("T1/C2/1797457440.000001/U1"), /notification channel/);
});

function fixture() {
  const db = new DatabaseSync(":memory:");
  const sql: Query = async (statement, args = []) => {
    const values: (string | number)[] = [];
    const text = statement.replace(/\$(\d+)/g, (_, n) => {
      values.push(args[Number(n) - 1]);
      return "?";
    });
    return db.prepare(text).all(...values);
  };
  let now = Date.parse("2026-03-28T07:59:00Z");
  const boot = () => sqlSchedules(sql, () => now);
  const receipts: string[] = [];
  let op = 0;
  const context = (namespace = "one", collection = "reports"): ScheduleProviderContext => ({
    namespace,
    collection,
    operationId: String(++op),
    abortSignal: new AbortController().signal,
    target: {
      key: "app",
      async deliver({ occurrence }) {
        receipts.push(occurrence.executionId);
      },
    },
  });
  return {
    boot,
    context,
    receipts,
    advance: (minutes: number) => {
      now += minutes * 60000;
    },
  };
}
const task = {
  name: "test",
  payload: { private: "task" },
  expression: { type: "cron", cron: "0 9 * * *", timezone: "Europe/Berlin" },
} as const;

test("Eve schedules preserve identity and isolate tool receipts and task payloads", async () => {
  const { boot, context, receipts } = fixture();
  const { provider } = boot();
  const ctx = context();
  const record = await provider.create(ctx, task);
  assert.deepEqual(await provider.create(ctx, task), record);
  assert.equal(await provider.get(context("two"), task.name), null);
  assert.equal(await provider.get(context("one", "other"), task.name), null);
  assert.ok(provider.getPayload);
  assert.deepEqual(await provider.getPayload(context(), task.name), task.payload);
  assert.equal(await provider.getPayload(context("two"), task.name), null);
  assert.equal(await provider.getPayload(context("one", "other"), task.name), null);
  await provider.create(context("two"), task);
  const page = await provider.list(context(), {});
  assert.deepEqual(page.data, [record]);
  assert.ok(!JSON.stringify(page).includes("private"));
  await provider.disable(context(), task.name);
  const edited = await provider.update(context(), task.name, {
    expression: { ...task.expression, cron: "15 9 * * *" },
  });
  assert.deepEqual(await provider.getPayload(context(), task.name), task.payload);
  await provider.update(context(), task.name, { payload: { private: "edited" } });
  assert.deepEqual(await provider.getPayload(context(), task.name), { private: "edited" });
  assert.equal(edited.state, "inactive");
  assert.equal(edited.scheduleId, record.scheduleId);
  await provider.enable(context(), task.name);
  await provider.invoke(context(), task.name);
  assert.equal(receipts.length, 1);
  assert.ok(await provider.delete(context(), task.name));
  assert.equal(await provider.get(context(), task.name), null);
  assert.equal(await provider.getPayload(context(), task.name), null);
});

test("cold start, concurrent ticks and Berlin daylight saving preserve one daily occurrence", async () => {
  const { boot, context, receipts, advance } = fixture();
  await boot().provider.create(context(), task);
  const tick = async () => {
    const { provider, tick } = boot();
    return tick(() => provider.list(context(), {}));
  };
  advance(1);
  await Promise.all([tick(), tick()]);
  assert.equal(receipts.length, 1);
  advance(23 * 60 - 1);
  await tick();
  assert.equal(receipts.length, 1);
  advance(1);
  await tick();
  assert.equal(new Set(receipts).size, 2);
  const { dashboardList, provider } = boot();
  const list = (scope: string) => dashboardList(() => provider.list(context(scope), {}));
  assert.deepEqual((await list("two")).history, []);
  await provider.delete(context(), task.name);
  const page = await list("one");
  assert.deepEqual(page.data, []);
  assert.deepEqual(page.history.map(row => row.id), [...receipts].reverse());
  assert.ok(!JSON.stringify(page.history).includes("private"));
});

test("one-off retries reuse the same execution ID and complete once", async () => {
  const { boot, context, receipts, advance } = fixture();
  const { provider, tick } = boot();
  await provider.create(context(), {
    ...task,
    expression: { type: "single", at: "2026-03-28T09:00", timezone: "Europe/Berlin" },
  });
  const ctx = context();
  const bind = () => provider.list(ctx, {});
  const deliver = ctx.target.deliver!;
  const failing = {
    ...ctx,
    target: {
      ...ctx.target,
      deliver: async (input: Parameters<typeof deliver>[0]) => {
        await deliver(input);
        throw Error("offline");
      },
    },
  };
  advance(1);
  await tick(() => provider.list(failing, {}));
  await tick(bind);
  assert.equal(receipts.length, 1);
  advance(5);
  await tick(bind);
  await tick(bind);
  assert.equal(receipts.length, 2);
  assert.equal(receipts[0], receipts[1]);
  assert.equal((await provider.get(ctx, task.name))?.state, "completed");
  const fresh = boot();
  const page = await fresh.dashboardList(() => fresh.provider.list(ctx, {}));
  assert.equal(page.history.length, 1);
  assert.equal(page.history[0].ranAt - page.history[0].scheduledAt!, 300000);
});

test("an independent collection dispatches only through its own agent", async () => {
  const { boot, context, receipts, advance } = fixture();
  const { provider, tick } = boot();
  await provider.create(context(), task);
  await provider.create(context("one", "briefings"), { ...task, payload: { topic: "news" } });
  advance(1);
  const run = (collection: string) => tick(() => provider.list(context("one", collection), {}));
  await run("briefings");
  await run("briefings");
  assert.equal(receipts.length, 1);
  await run("reports");
  assert.equal(new Set(receipts).size, 2);
});

test("a reusable predefined operation can run once alongside an independent cadence", async () => {
  const { editTiming, nextOccurrence, afterOccurrence, oneTime } = await import("@melon/agent-runtime/schedules");
  const zone = "Europe/Berlin";
  const single = { type: "single", at: "2035-01-15T07:00" } as const;
  const once = oneTime(single, zone, Date.parse("2035-01-14T08:30:00Z"));
  assert.equal(new Date(once.next).toISOString(), "2035-01-15T06:00:00.000Z");
  assert.throws(() => oneTime(single, zone, once.next), /future/);
  assert.throws(() => oneTime({ type: "single", at: "2026-03-29T02:30" }, zone, 0), /does not exist/);
  const cadence = { cron: "0 9 * * *", timezone: zone, next: once.next + 7200000 };
  const saved = editTiming({ schedule: cadence }, { action: "create", expression: single }, zone);
  assert.equal(nextOccurrence(saved), once.next);
  assert.deepEqual(afterOccurrence(saved, once.next), { schedule: cadence });
  const simultaneous = { schedule: { ...cadence, next: 1 }, once: { ...once, next: 1 } };
  const updated = afterOccurrence(simultaneous, 1);
  assert.equal(updated.once, undefined);
  assert.ok(updated.schedule.next > Date.now());
});

test("schedule targets are declared by each agent and use the same timing schema", async () => {
  const { scheduleCapability } = await import("@melon/agent-runtime/schedule-tool");
  const { inputSchema } = scheduleCapability({ archive: "Archive completed projects." });
  const create = { action: "create", target: "archive" };
  for (const expression of [
    { type: "single", at: "2030-01-01T10:00", timezone: "UTC" },
    { type: "delay", minutes: 30 },
    { type: "cron", cron: "0 9 * * 1-5", timezone: "Europe/Berlin" },
  ]) assert.ok(inputSchema.safeParse({ ...create, expression }).success);
  assert.ok(!inputSchema.safeParse({ ...create, target: "other" }).success);
  assert.ok(!inputSchema.safeParse({ ...create, expression: { type: "delay", minutes: -1 } }).success);
});

test("owner reports only resolve for the configured team and sole DM owner", () => {
  const config = { team: "T1", users: ["U1"], workspaceMembers: true, dms: true };
  const chats = slackConversations(() => config, "test");
  const report = "scheduled-owner/T1/D1/U1";
  assert.equal(chats.describe(report)?.scheduled, true);
  assert.equal(chats.describe("scheduled-owner/T1/C1/U1"), undefined);
  assert.equal(chats.describe("scheduled-owner/T2/D1/U1"), undefined);
  config.users = ["U2"];
  assert.equal(chats.describe(report), undefined);
  config.users = ["U1"];
  config.dms = false;
  assert.equal(chats.describe(report), undefined);
});

test("dashboard actions never follow a reused job name into a different schedule", async () => {
  const { boot, context } = fixture();
  const { provider, editById } = boot();
  const owner = await provider.create(context("owner"), task);
  const workspace = await provider.create(context("workspace"), task);
  const remove = () => Promise.resolve(provider.delete(context("workspace"), task.name));
  await assert.rejects(editById(owner.scheduleId, remove), /changed/);
  assert.ok(await editById(workspace.scheduleId, remove));
  const replacement = await provider.create(context("workspace"), task);
  await assert.rejects(editById(workspace.scheduleId, remove), /changed/);
  assert.deepEqual(await provider.get(context("workspace"), task.name), replacement);
  assert.deepEqual(await provider.get(context("owner"), task.name), owner);
});
