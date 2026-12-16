import { test } from "node:test";
import assert from "node:assert/strict";
import { monitoring } from "../agent/lib/monitoring";

test("watchlist membership and the last check never imply automatic checks", () => {
  const snapshot = { profiles: ["a"], lastCheck: "2026-12-16T16:29:00Z", schedule: null };
  const ready = { enabled: true, notificationChannel: "C1" };
  const schedule = { cron: "0 9 * * *", timezone: "Europe/Berlin", next: Date.parse("2026-12-17T08:00:00Z") };
  assert.equal(monitoring(snapshot, ready).status, "off");
  assert.equal(monitoring({ ...snapshot, profiles: [] }, ready).label, "No profiles yet");
  const paused = monitoring({ ...snapshot, schedule: { ...schedule, next: null } }, ready);
  assert.equal(paused.status, "paused");
  assert.equal(paused.schedule?.cron, schedule.cron);
  assert.equal(paused.nextCheck, null);
  const active = monitoring({ ...snapshot, schedule, profiles: ["a", "b"] }, ready);
  assert.equal(active.nextCheck, "2026-12-17T08:00:00.000Z");
  for (const grant of [{ enabled: false }, { enabled: true }]) {
    const blocked = monitoring({ ...snapshot, schedule }, grant);
    assert.equal(blocked.status, "active");
    assert.ok(blocked.issue);
    assert.equal(blocked.nextCheck, null);
    assert.equal(blocked.label, "Automatic checks blocked");
  }
});
