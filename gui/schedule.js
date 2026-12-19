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

module.exports = { isPeak, msUntilNextChange };
