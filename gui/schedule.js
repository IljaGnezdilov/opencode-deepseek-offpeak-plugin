"use strict";

/**
 * Pure helpers for the DeepSeek peak/off-peak schedule.
 *
 * All times are UTC. Windows are half-open intervals `[start, end)` expressed
 * in minutes from 00:00 UTC of a given weekday.
 */

/**
 * Peak window in UTC.
 *
 * @typedef {object} UtcWindow
 * @property {number} day Day of week: 0 = Sunday, 1 = Monday, ..., 6 = Saturday (UTC).
 * @property {number} start First minute of the window relative to 00:00 UTC of `day` (inclusive), 0 <= start < end.
 * @property {number} end End minute of the window relative to 00:00 UTC of `day` (exclusive), end <= 1440.
 */

/**
 * Weekly schedule in UTC.
 *
 * @typedef {object} Schedule
 * @property {"UTC"} timezone
 * @property {UtcWindow[]} peakWindows Peak windows; interval is [start, end).
 * @property {boolean} excludesHolidays
 */

/**
 * Peak range within one local weekday.
 *
 * `from` and `to` are local wall-clock minutes from local midnight of the day
 * (`0` = 00:00, `1440` = next midnight), the local counterpart of
 * `UtcWindow.start`/`end`. The interval is half-open: `[from, to)`.
 *
 * A window that crosses local midnight is split into two ranges: the part
 * before midnight stays on this day (ending at `to: 1440`), and the part after
 * midnight becomes a separate range starting at `from: 0` on the next day.
 * Because of this split, no range extends past the end of its local day.
 *
 * @typedef {object} LocalRange
 * @property {number} from First minute of the range (inclusive), 0 <= from < to <= 1440.
 * @property {number} to End minute of the range (exclusive), from < to <= 1440.
 */

/**
 * Peak ranges of one local weekday.
 *
 * @typedef {object} LocalDay
 * @property {number} day Local day of week: 0 = Sunday, 1 = Monday, ..., 6 = Saturday.
 * @property {LocalRange[]} ranges Peak ranges inside this local day, sorted by `from`, non-overlapping, interval [from, to).
 */

/**
 * Consecutive local days with identical peak ranges.
 *
 * @typedef {object} LocalDayGroup
 * @property {number[]} days Day numbers (0 = Sunday, ..., 6 = Saturday) in Monday..Sunday order.
 * @property {LocalRange[]} ranges Peak ranges shared by all days in the group.
 */

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Days scanned ahead for the next boundary; one full week guarantees a hit for any non-empty schedule. */
const HORIZON_DAYS = 8;

/**
 * Returns whether the instant falls into at least one peak window.
 * Window membership is `start <= minutes < end` on the same UTC weekday.
 *
 * @param {Schedule} schedule
 * @param {number} ms Unix timestamp in milliseconds.
 * @returns {boolean}
 */
function isPeak(schedule, ms) {
  const date = new Date(ms);
  const day = date.getUTCDay();
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return schedule.peakWindows.some(
    (window) => window.day === day && window.start <= minutes && minutes < window.end,
  );
}

/**
 * Milliseconds from `ms` until the next peak-window boundary (start or end of
 * any window) strictly after `ms`. Always positive.
 *
 * If no boundary exists within HORIZON_DAYS (e.g. `peakWindows` is empty),
 * returns 24 hours so callers still get a bounded timer and re-evaluate daily.
 *
 * @param {Schedule} schedule
 * @param {number} ms Unix timestamp in milliseconds.
 * @returns {number}
 */
function msUntilNextChange(schedule, ms) {
  const dayStart = Math.floor(ms / DAY_MS) * DAY_MS;
  let next = Infinity;

  for (let offset = 0; offset <= HORIZON_DAYS; offset++) {
    const startOfDay = dayStart + offset * DAY_MS;
    const day = new Date(startOfDay).getUTCDay();
    for (const window of schedule.peakWindows) {
      if (window.day !== day) continue;
      for (const minute of [window.start, window.end]) {
        const boundary = startOfDay + minute * MINUTE_MS;
        if (boundary > ms && boundary < next) next = boundary;
      }
    }
  }

  return Number.isFinite(next) ? next - ms : DAY_MS;
}

/**
 * Local wall-clock minutes since local midnight of the instant's local day,
 * measured in the shifted (client-offset) domain.
 *
 * @param {number} ms Unix timestamp in milliseconds (shifted domain).
 * @returns {number}
 */
function localMinuteOfDay(ms) {
  const date = new Date(ms);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

/**
 * Converts the UTC schedule into the local week (Monday..Sunday) containing
 * `ms`, using an explicit UTC offset in minutes.
 *
 * Desktop GUI VM runs UTC-pinned (`getTimezoneOffset()` is 0), so callers pass
 * the client offset from the host's System service explicitly; the default
 * falls back to the machine's current offset. Fractional offsets (e.g. `345`
 * for UTC+5:45) are supported.
 *
 * Window occurrences are matched in the shifted-instant domain: every instant
 * is shifted by `offsetMinutes`, and all day boundaries and wall-clock minutes
 * are taken with UTC getters from the shifted instant. Each UTC window is
 * turned into concrete `[startMs, endMs)` shifted instants and intersected with
 * each local day `[localMondayMidnight, nextLocalMidnight)`. The offset is
 * fixed for the whole week, so zones with DST are not tracked across
 * transitions.
 *
 * Local days are ordered Monday..Sunday, with `day` numbered 0 = Sunday,
 * 1 = Monday, ..., 6 = Saturday. Ranges are in local wall-clock minutes from
 * local midnight; the week boundary is local Monday midnight.
 *
 * @param {Schedule} schedule
 * @param {number} ms Unix timestamp in milliseconds.
 * @param {number} [offsetMinutes] Minutes from UTC (e.g. 300 for UTC+5, -300 for UTC-5); defaults to the machine's current offset.
 * @returns {LocalDay[]} Seven local days, Monday through Sunday.
 */
function localWeek(schedule, ms, offsetMinutes = -new Date().getTimezoneOffset()) {
  const offsetMs = offsetMinutes * MINUTE_MS;
  const current = new Date(ms + offsetMs);
  const mondayOffset = (current.getUTCDay() + 6) % 7;
  const mondayMs = Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate() - mondayOffset,
  );

  /** @type {Array<{ day: number, ranges: LocalRange[], startMs: number, endMs: number }>} */
  const days = [];
  for (let index = 0; index < 7; index++) {
    const dayStartMs = mondayMs + index * DAY_MS;
    days.push({
      day: (index + 1) % 7,
      ranges: [],
      startMs: dayStartMs,
      endMs: dayStartMs + DAY_MS,
    });
  }

  const weekStartMs = days[0].startMs;
  const weekEndMs = days[6].endMs;
  // UTC midnights around the shifted week; each is shifted into the same domain.
  const firstUtcDay = Math.floor((weekStartMs - offsetMs) / DAY_MS) - 1;
  const lastUtcDay = Math.floor((weekEndMs - offsetMs) / DAY_MS) + 1;

  for (let utcDayIndex = firstUtcDay; utcDayIndex <= lastUtcDay; utcDayIndex++) {
    const utcDayStartMs = utcDayIndex * DAY_MS;
    const utcDay = new Date(utcDayStartMs).getUTCDay();
    const shiftedUtcDayStartMs = utcDayStartMs + offsetMs;
    for (const window of schedule.peakWindows) {
      if (window.day !== utcDay) continue;
      const windowStartMs = shiftedUtcDayStartMs + window.start * MINUTE_MS;
      const windowEndMs = shiftedUtcDayStartMs + window.end * MINUTE_MS;
      for (const localDay of days) {
        const overlapStartMs = Math.max(windowStartMs, localDay.startMs);
        const overlapEndMs = Math.min(windowEndMs, localDay.endMs);
        if (overlapStartMs >= overlapEndMs) continue;
        localDay.ranges.push({
          from: localMinuteOfDay(overlapStartMs),
          to: overlapEndMs === localDay.endMs ? 1440 : localMinuteOfDay(overlapEndMs),
        });
      }
    }
  }

  return days.map((localDay) => {
    localDay.ranges.sort((a, b) => a.from - b.from);
    return { day: localDay.day, ranges: localDay.ranges };
  });
}

/**
 * Checks whether two range lists have the same `from`/`to` sequence.
 *
 * @param {LocalRange[]} a
 * @param {LocalRange[]} b
 * @returns {boolean}
 */
function sameRanges(a, b) {
  if (a.length !== b.length) return false;
  return a.every((range, index) => range.from === b[index].from && range.to === b[index].to);
}

/**
 * Groups consecutive local days that have identical peak ranges.
 *
 * Days are expected in Monday..Sunday order as returned by `localWeek`.
 * Grouping is linear and does not wrap around the week: Sunday is merged with
 * Saturday only, never with Monday. Days without peak ranges are omitted (the
 * UI does not need them).
 *
 * @param {LocalDay[]} localWeek
 * @returns {LocalDayGroup[]}
 */
function groupDays(localWeek) {
  /** @type {LocalDayGroup[]} */
  const groups = [];
  for (let index = 0; index < localWeek.length; index++) {
    const current = localWeek[index];
    if (current.ranges.length === 0) continue;
    const previousDay = index > 0 ? localWeek[index - 1] : null;
    const group = groups[groups.length - 1];
    if (
      group !== undefined &&
      previousDay !== null &&
      previousDay.ranges.length > 0 &&
      sameRanges(group.ranges, current.ranges)
    ) {
      group.days.push(current.day);
    } else {
      groups.push({
        days: [current.day],
        ranges: current.ranges.map((range) => ({ ...range })),
      });
    }
  }
  return groups;
}

module.exports = { isPeak, msUntilNextChange, localWeek, groupDays };
