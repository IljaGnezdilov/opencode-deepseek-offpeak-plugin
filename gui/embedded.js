"use strict";

/**
 * Embedded last-resort snapshot of DeepSeek API pricing and peak schedule.
 *
 * Snapshot date: 2026-12-17.
 * Source: https://api-docs.deepseek.com/quick_start/pricing
 * All prices are USD per 1M tokens.
 *
 * This data is used only until live data is fetched from the pricing page
 * (the "update" button or the initial refresh in init.js).
 */

/**
 * @typedef {import("./schedule.js").Schedule} Schedule
 * @typedef {import("./schedule.js").UtcWindow} UtcWindow
 */

/**
 * Off-peak and peak prices for one billing category.
 *
 * @typedef {object} PricePair
 * @property {number} offPeak Price in USD per 1M tokens during off-peak hours.
 * @property {number} peak Price in USD per 1M tokens during peak hours.
 */

/**
 * @typedef {object} ModelPrice
 * @property {string} id Model identifier.
 * @property {{ cacheHit: PricePair, cacheMiss: PricePair, output: PricePair }} prices
 */

/**
 * @typedef {object} Profile
 * @property {1} schema Schema version.
 * @property {"live" | "embedded"} source Where the profile came from.
 * @property {number} at Snapshot timestamp in milliseconds.
 * @property {ModelPrice[]} models
 * @property {Schedule} schedule
 */

/** @type {UtcWindow[]} */
const peakWindows = [1, 2, 3, 4, 5].flatMap((day) => [
  { day, start: 60, end: 240 },
  { day, start: 360, end: 600 },
]);

/** @type {Profile} */
const EMBEDDED_PROFILE = {
  schema: 1,
  source: "embedded",
  at: Date.UTC(2026, 11, 17),
  models: [
    {
      id: "deepseek-flash",
      prices: {
        cacheHit: { offPeak: 0.003, peak: 0.006 },
        cacheMiss: { offPeak: 0.15, peak: 0.3 },
        output: { offPeak: 0.6, peak: 1.2 },
      },
    },
    {
      id: "deepseek-v4-pro",
      prices: {
        cacheHit: { offPeak: 0.022, peak: 0.044 },
        cacheMiss: { offPeak: 0.66, peak: 1.32 },
        output: { offPeak: 1.98, peak: 3.96 },
      },
    },
  ],
  schedule: {
    timezone: "UTC",
    peakWindows,
    excludesHolidays: true,
  },
};

module.exports = { EMBEDDED_PROFILE };
