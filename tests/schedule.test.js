"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isPeak, msUntilNextChange, localWeek, groupDays } = require("../gui/schedule.js");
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

/**
 * Local date of the Monday of the local (Monday..Sunday) week containing `ms`.
 * Uses the machine's local time zone, like `localWeek`.
 *
 * @param {number} ms
 * @returns {{ year: number, month: number, date: number }}
 */
function localMonday(ms) {
  const date = new Date(ms);
  const offset = (date.getDay() + 6) % 7;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset);
  return { year: monday.getFullYear(), month: monday.getMonth(), date: monday.getDate() };
}

/**
 * Instant (ms) of a local boundary: `minutes` from local midnight of local
 * day `index` (0 = Monday, ..., 6 = Sunday) of the week containing `ms`.
 *
 * @param {number} ms
 * @param {number} index
 * @param {number} minutes
 * @returns {number}
 */
function localInstant(ms, index, minutes) {
  const monday = localMonday(ms);
  return new Date(monday.year, monday.month, monday.date + index, 0, minutes).getTime();
}

/**
 * Total length in minutes of all ranges in a local week.
 *
 * @param {import("../gui/schedule.js").LocalDay[]} week
 * @returns {number}
 */
function totalMinutes(week) {
  return week.reduce(
    (sum, day) => sum + day.ranges.reduce((daySum, range) => daySum + (range.to - range.from), 0),
    0,
  );
}

test("localWeek: embedded schedule has 7 local days with weekday windows", () => {
  const ms = Date.UTC(2026, 11, 23, 12, 0); // Wednesday
  const week = localWeek(schedule, ms);

  assert.equal(week.length, 7);
  assert.deepEqual(week.map((day) => day.day), [1, 2, 3, 4, 5, 6, 0]);

  // Which local days carry peaks depends on the machine's UTC offset (with a
  // negative offset Monday UTC falls on local Sunday, and windows can straddle
  // the local week boundary), so do not hardcode local weekdays here.
  const allRanges = week.flatMap((localDay) => localDay.ranges);
  assert.equal(allRanges.length, 10);
  const durations = allRanges.map((range) => range.to - range.from).sort((a, b) => a - b);
  assert.deepEqual(durations, [180, 180, 180, 180, 180, 240, 240, 240, 240, 240]);
  for (const range of allRanges) {
    assert.ok(Number.isInteger(range.from) && Number.isInteger(range.to));
    assert.ok(0 <= range.from && range.from < range.to && range.to <= 1440);
  }
  assert.equal(totalMinutes(week), 2100);
});

test("localWeek: ranges match isPeak boundaries and total 2100 minutes", () => {
  const moments = [
    Date.UTC(2026, 11, 21, 0, 10), // Monday early UTC
    Date.UTC(2026, 11, 23, 12, 0), // Wednesday midday UTC
    Date.UTC(2026, 11, 25, 23, 30), // Friday late UTC
    Date.UTC(2026, 11, 27, 12, 0), // Sunday
    Date.UTC(2026, 6, 15, 12, 0), // summer Wednesday
    Date.UTC(2026, 5, 1, 2, 0), // summer Monday
  ];

  for (const ms of moments) {
    const week = localWeek(schedule, ms);
    assert.equal(week.length, 7);
    assert.deepEqual(week.map((day) => day.day), [1, 2, 3, 4, 5, 6, 0]);
    assert.equal(totalMinutes(week), 2100);

    week.forEach((localDay, index) => {
      let previousTo = -Infinity;
      for (const range of localDay.ranges) {
        const label = `${new Date(ms).toISOString()} day ${localDay.day} ${range.from}-${range.to}`;
        assert.ok(Number.isInteger(range.from) && Number.isInteger(range.to), label);
        assert.ok(0 <= range.from && range.from < range.to && range.to <= 1440, label);
        assert.ok(range.from >= previousTo, `ranges overlap: ${label}`);
        previousTo = range.to;

        const fromMs = localInstant(ms, index, range.from);
        const toMs = localInstant(ms, index, range.to);
        assert.equal(isPeak(schedule, fromMs), true, `start must be peak: ${label}`);
        assert.equal(
          isPeak(schedule, fromMs - MINUTE_MS),
          false,
          `minute before start must be off-peak: ${label}`,
        );
        assert.equal(isPeak(schedule, toMs), false, `end must be off-peak: ${label}`);
        assert.equal(
          isPeak(schedule, toMs - MINUTE_MS),
          true,
          `minute before end must be peak: ${label}`,
        );
      }
    });
  }
});

test("localWeek: week starts at local Monday midnight and is stable within the week", () => {
  const wednesday = Date.UTC(2026, 11, 23, 12, 0);
  const mondayMs = localInstant(wednesday, 0, 0);
  assert.equal(new Date(mondayMs).getDay(), 1);
  assert.equal(new Date(mondayMs).getHours(), 0);

  const week = localWeek(schedule, mondayMs);
  assert.deepEqual(localWeek(schedule, wednesday), week);
  assert.deepEqual(localWeek(schedule, mondayMs + 3 * DAY_MS), week);
});

test("localWeek: window crossing local midnight is split into two days", () => {
  const ms = Date.UTC(2026, 11, 23, 12, 0); // Wednesday
  const monday = localMonday(ms);
  // Local Monday 23:30, i.e. the instant 30 minutes before local Tuesday midnight.
  const mondayLateMs = new Date(monday.year, monday.month, monday.date, 23, 30).getTime();
  const utcBoundary = new Date(mondayLateMs);
  const utcStart = utcBoundary.getUTCHours() * 60 + utcBoundary.getUTCMinutes();
  const crossingSchedule = {
    timezone: /** @type {const} */ ("UTC"),
    excludesHolidays: true,
    peakWindows: [{ day: utcBoundary.getUTCDay(), start: utcStart, end: utcStart + 60 }],
  };

  const week = localWeek(crossingSchedule, ms);
  assert.deepEqual(week[0].ranges, [{ from: 1410, to: 1440 }]);
  assert.deepEqual(week[1].ranges, [{ from: 0, to: 30 }]);
  for (const index of [2, 3, 4, 5, 6]) {
    assert.deepEqual(week[index].ranges, []);
  }
  assert.equal(totalMinutes(week), 60);
  assert.deepEqual(groupDays(week).map((group) => group.days), [[1], [2]]);
});

test("localWeek: explicit UTC+5 offset shifts windows to 06:00-09:00 and 11:00-15:00", () => {
  const ms = Date.UTC(2026, 11, 23, 12, 0); // Wednesday
  const week = localWeek(schedule, ms, 300);

  assert.deepEqual(week.map((day) => day.day), [1, 2, 3, 4, 5, 6, 0]);
  const weekday = [
    { from: 360, to: 540 }, // 06:00-09:00
    { from: 660, to: 900 }, // 11:00-15:00
  ];
  for (const localDay of week.slice(0, 5)) {
    assert.deepEqual(localDay.ranges, weekday);
  }
  assert.deepEqual(week[5].ranges, []);
  assert.deepEqual(week[6].ranges, []);
  assert.equal(totalMinutes(week), 2100);
});

test("localWeek: explicit UTC-5 offset shifts windows to previous local day evening", () => {
  const ms = Date.UTC(2026, 11, 23, 12, 0); // Wednesday
  const week = localWeek(schedule, ms, -300);

  assert.deepEqual(week.map((day) => day.day), [1, 2, 3, 4, 5, 6, 0]);
  // 01:00-05:00 from the same UTC day's second window, plus 20:00-23:00
  // from the next UTC day's first window.
  const monThu = [
    { from: 60, to: 300 }, // 01:00-05:00
    { from: 1200, to: 1380 }, // 20:00-23:00
  ];
  for (const localDay of week.slice(0, 4)) {
    assert.deepEqual(localDay.ranges, monThu);
  }
  // Friday has no following UTC weekday window.
  assert.deepEqual(week[4].ranges, [{ from: 60, to: 300 }]);
  assert.deepEqual(week[5].ranges, []);
  // Sunday gets the Monday UTC first window shifted back a day.
  assert.deepEqual(week[6].ranges, [{ from: 1200, to: 1380 }]);
  assert.equal(totalMinutes(week), 2100);
});

test("localWeek: fractional UTC+5:45 offset shifts windows by 45 minutes", () => {
  const ms = Date.UTC(2026, 11, 23, 12, 0); // Wednesday
  const week = localWeek(schedule, ms, 345);

  assert.deepEqual(week.map((day) => day.day), [1, 2, 3, 4, 5, 6, 0]);
  const weekday = [
    { from: 405, to: 585 }, // 06:45-09:45
    { from: 705, to: 945 }, // 11:45-15:45
  ];
  for (const localDay of week.slice(0, 5)) {
    assert.deepEqual(localDay.ranges, weekday);
  }
  assert.deepEqual(week[5].ranges, []);
  assert.deepEqual(week[6].ranges, []);
  assert.equal(totalMinutes(week), 2100);
});

test("groupDays: embedded week groups consecutive local peak days", () => {
  const week = localWeek(schedule, Date.UTC(2026, 11, 23, 12, 0));
  const groups = groupDays(week);

  // Expected group layout derived from the local week itself: runs of
  // consecutive non-empty local days (TZ-independent, no hardcoded days).
  const expectedDays = [];
  week.forEach((localDay, index) => {
    if (localDay.ranges.length === 0) return;
    const previous = expectedDays[expectedDays.length - 1];
    const sameAsPreviousDay =
      previous !== undefined &&
      previous.lastIndex === index - 1 &&
      JSON.stringify(week[index - 1].ranges) === JSON.stringify(localDay.ranges);
    if (sameAsPreviousDay) {
      previous.days.push(localDay.day);
      previous.lastIndex = index;
    } else {
      expectedDays.push({ days: [localDay.day], lastIndex: index });
    }
  });

  assert.deepEqual(groups.map((group) => group.days), expectedDays.map((entry) => entry.days));
  assert.equal(
    groups.reduce((count, group) => count + group.days.length, 0),
    week.filter((localDay) => localDay.ranges.length > 0).length,
  );
  for (const group of groups) {
    const day = week.find((localDay) => localDay.day === group.days[0]);
    assert.ok(day !== undefined);
    assert.deepEqual(group.ranges, day.ranges);
  }
});

test("groupDays: merges only adjacent identical days and omits empty days", () => {
  const peak = [{ from: 60, to: 120 }];
  const other = [{ from: 300, to: 360 }];
  /** @type {import("../gui/schedule.js").LocalDay[]} */
  const week = [
    { day: 1, ranges: peak },
    { day: 2, ranges: peak },
    { day: 3, ranges: other },
    { day: 4, ranges: [] },
    { day: 5, ranges: peak }, // not adjacent to Monday: separate group
    { day: 6, ranges: [] },
    { day: 0, ranges: other }, // Sunday never wraps to Monday
  ];

  const groups = groupDays(week);
  assert.deepEqual(groups.map((group) => group.days), [[1, 2], [3], [5], [0]]);
  assert.deepEqual(groups.map((group) => group.ranges), [peak, other, peak, other]);
});

test("groupDays: Saturday and Sunday group together when identical", () => {
  const peak = [{ from: 0, to: 60 }];
  /** @type {import("../gui/schedule.js").LocalDay[]} */
  const week = [
    { day: 1, ranges: [] },
    { day: 2, ranges: [] },
    { day: 3, ranges: [] },
    { day: 4, ranges: [] },
    { day: 5, ranges: [] },
    { day: 6, ranges: peak },
    { day: 0, ranges: peak },
  ];

  assert.deepEqual(groupDays(week).map((group) => group.days), [[6, 0]]);
});
