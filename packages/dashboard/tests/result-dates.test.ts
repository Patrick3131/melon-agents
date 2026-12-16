import test from "node:test";
import assert from "node:assert/strict";
import { dateWindow } from "../lib/result-dates";

test("local calendar windows include today and split older rows without gaps", () => {
  const now = new Date(2026, 3, 1, 15);
  const midnight = new Date(2026, 3, 1).getTime();
  const tomorrow = new Date(2026, 3, 2).getTime();
  assert.deepEqual(dateWindow("today", now), [midnight, tomorrow]);
  assert.deepEqual(dateWindow("before", now), [-Infinity, midnight]);
  assert.deepEqual(dateWindow("week", now), [new Date(2026, 2, 26).getTime(), tomorrow]);
  assert.equal(dateWindow("month", now)[0], dateWindow("older", now)[1]);
});
