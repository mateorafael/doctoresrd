import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampDayWindowStart,
  dayWindowIndices,
  dayWindowStartFor,
  initialDayWindowStart,
} from "./dayWindow";

test("window of 3 days never runs past Sunday", () => {
  assert.deepEqual(dayWindowIndices(0), [0, 1, 2]);
  assert.deepEqual(dayWindowIndices(3), [3, 4, 5]);
  assert.deepEqual(dayWindowIndices(6), [4, 5, 6]);
  assert.deepEqual(dayWindowIndices(-2), [0, 1, 2]);
});

test("single-day window covers every day", () => {
  assert.deepEqual(dayWindowIndices(6, 1), [6]);
  assert.equal(clampDayWindowStart(9, 1), 6);
});

test("tapping a day puts it first when possible", () => {
  assert.equal(dayWindowStartFor(2), 2);
  assert.equal(dayWindowStartFor(5), 4);
  assert.equal(clampDayWindowStart(Number.NaN), 0);
});

test("current week starts at today; other weeks at Monday", () => {
  const monday = Date.UTC(2026, 8, 21);
  const day = 24 * 60 * 60 * 1000;
  assert.equal(initialDayWindowStart(monday, monday + 2 * day + 3600_000), 2);
  assert.equal(initialDayWindowStart(monday, monday + 6 * day), 4);
  assert.equal(initialDayWindowStart(monday, monday - day), 0);
  assert.equal(initialDayWindowStart(monday, monday + 9 * day), 0);
});
