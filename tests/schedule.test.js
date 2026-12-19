"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isPeak, msUntilNextChange } = require("../gui/schedule.js");
const { EMBEDDED_PROFILE } = require("../gui/embedded.js");

const { schedule } = EMBEDDED_PROFILE;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// 2026-12-21 is a Monday (UTC).
const MONDAY_MS = Date.UTC(2026, 11, 21);

/**
 * Timestamp for a UTC weekday offset from Monday 2026-12-21:
 * 0 = Monday, ..., 4 = Friday, 5 = Saturday, 6 = Sunday.
 *
 * @param {number} dayOffset
 * @param {number} hours
 * @param {number} minutes
 * @returns {number}
 */
function utc(dayOffset, hours, minutes) {
  return MONDAY_MS + dayOffset * DAY_MS + hours * HOUR_MS + minutes * MINUTE_MS;
}

test("embedded schedule: weekdays and window count", () => {
  assert.deepEqual(schedule, {
    timezone: "UTC",
    excludesHolidays: true,
    peakWindows: [1, 2, 3, 4, 5].flatMap((day) => [
      { day, start: 60, end: 240 },
      { day, start: 360, end: 600 },
    ]),
  });
  assert.equal(schedule.peakWindows.length, 10);
  assert.equal(new Date(MONDAY_MS).getUTCDay(), 1);
});

test("isPeak: Monday boundaries", () => {
  assert.equal(isPeak(schedule, utc(0, 0, 59)), false);
  assert.equal(isPeak(schedule, utc(0, 1, 0)), true);
  assert.equal(isPeak(schedule, utc(0, 3, 59)), true);
  assert.equal(isPeak(schedule, utc(0, 4, 0)), false);
  assert.equal(isPeak(schedule, utc(0, 5, 0)), false);
  assert.equal(isPeak(schedule, utc(0, 6, 0)), true);
  assert.equal(isPeak(schedule, utc(0, 9, 59)), true);
  assert.equal(isPeak(schedule, utc(0, 10, 0)), false);
});

test("isPeak: second-level precision inside minutes", () => {
  assert.equal(isPeak(schedule, utc(0, 0, 59) + 59_999), false);
  assert.equal(isPeak(schedule, utc(0, 3, 59) + 59_999), true);
});

test("isPeak: all weekdays have the same windows", () => {
  for (let dayOffset = 0; dayOffset <= 4; dayOffset++) {
    assert.equal(isPeak(schedule, utc(dayOffset, 0, 59)), false);
    assert.equal(isPeak(schedule, utc(dayOffset, 1, 0)), true);
    assert.equal(isPeak(schedule, utc(dayOffset, 4, 0)), false);
    assert.equal(isPeak(schedule, utc(dayOffset, 6, 0)), true);
    assert.equal(isPeak(schedule, utc(dayOffset, 10, 0)), false);
  }
});

test("isPeak: Friday last window and weekend", () => {
  assert.equal(isPeak(schedule, utc(4, 9, 59)), true);
  assert.equal(isPeak(schedule, utc(4, 10, 0)), false);
  for (let dayOffset = 5; dayOffset <= 6; dayOffset++) {
    assert.equal(isPeak(schedule, utc(dayOffset, 0, 0)), false);
    assert.equal(isPeak(schedule, utc(dayOffset, 1, 30)), false);
    assert.equal(isPeak(schedule, utc(dayOffset, 7, 0)), false);
    assert.equal(isPeak(schedule, utc(dayOffset, 23, 59)), false);
  }
});

test("msUntilNextChange: concrete boundaries", () => {
  // Monday 00:30 -> Monday 01:00.
  assert.equal(msUntilNextChange(schedule, utc(0, 0, 30)), 30 * MINUTE_MS);
  // Monday 03:30 -> Monday 04:00 (end of first window).
  assert.equal(msUntilNextChange(schedule, utc(0, 3, 30)), 30 * MINUTE_MS);
  // Monday 01:00 (on a boundary) -> next boundary is Monday 04:00.
  assert.equal(msUntilNextChange(schedule, utc(0, 1, 0)), 3 * HOUR_MS);
  // Monday 10:00 -> Tuesday 01:00.
  assert.equal(msUntilNextChange(schedule, utc(0, 10, 0)), 15 * HOUR_MS);
  // Friday 10:00 -> Monday 01:00 (2 days 15 hours).
  assert.equal(msUntilNextChange(schedule, utc(4, 10, 0)), 63 * HOUR_MS);
  // Sunday 12:00 -> Monday 01:00 (13 hours).
  assert.equal(msUntilNextChange(schedule, utc(6, 12, 0)), 13 * HOUR_MS);
});

test("msUntilNextChange: invariants across a full week", () => {
  // Every minute of 8 days starting Monday 2026-12-21, plus a sub-minute
  // offset for a second sample of each minute.
  for (let minute = 0; minute < 8 * 24 * 60; minute++) {
    for (const extraMs of [0, 30_500]) {
      const ms = MONDAY_MS + minute * MINUTE_MS + extraMs;
      const delta = msUntilNextChange(schedule, ms);

      assert.ok(delta > 0, `delta must be positive at ${new Date(ms).toISOString()}`);
      // Status does not change strictly before the next boundary.
      assert.equal(
        isPeak(schedule, ms + delta - 1),
        isPeak(schedule, ms),
        `status changed before delta at ${new Date(ms).toISOString()}`,
      );
      // Non-empty schedule always finds a boundary within the horizon.
      assert.ok(delta <= 8 * DAY_MS, `delta exceeds 8 days at ${new Date(ms).toISOString()}`);
      // The returned instant is itself a window boundary.
      const arrived = new Date(ms + delta);
      assert.equal(arrived.getUTCSeconds(), 0);
      assert.equal(arrived.getUTCMilliseconds(), 0);
    }
  }
});

test("msUntilNextChange: fallback of 24 hours when there are no windows", () => {
  const empty = { timezone: /** @type {const} */ ("UTC"), peakWindows: [], excludesHolidays: true };
  assert.equal(msUntilNextChange(empty, utc(0, 12, 34)), DAY_MS);
});
