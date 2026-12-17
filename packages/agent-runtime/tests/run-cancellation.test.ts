import assert from "node:assert/strict";
import test from "node:test";
import { watchRun } from "@melon/agent-runtime/eve-delivery";

test("a stopped run or a failed ownership check aborts observation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const failure = Error("status unavailable");
  const failed = watchRun(async () => { throw failure; }, 10);
  const inactive = watchRun(async () => false, 10);
  t.mock.timers.tick(10);
  await Promise.resolve();
  assert.equal(failed.signal.reason, failure);
  assert.ok(inactive.signal.aborted);
});

test("slow checks cannot overlap or cancel a finished turn", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers<boolean>();
  const check = t.mock.fn(() => pending.promise);
  const run = watchRun(check, 10);
  t.mock.timers.tick(100);
  assert.equal(check.mock.callCount(), 1);
  run.stop();
  pending.resolve(false);
  await Promise.resolve();
  t.mock.timers.tick(100);
  assert.equal(check.mock.callCount(), 1);
  assert.equal(run.signal.aborted, false);
});
