"use strict";

/**
 * Parser for the official DeepSeek pricing page in Markdown form
 * (`https://api-docs.deepseek.com/quick_start/pricing.md`).
 *
 * The parser is pure and host-independent (runs in Node). It extracts only the
 * data needed for a pricing profile and is atomic: either the whole document
 * is recognized and a complete `ParsedPricing` is returned, or a
 * `PricingParseError` is thrown. `schema`, `source` and `at` are not part of
 * the result; the caller adds them when building a `Profile`.
 *
 * Recognized structure:
 * - Model row: a table row whose first cell is `MODEL` (case-insensitive);
 *   cells from index 3 on hold model ids, optionally with trailing footnotes
 *   like `(1)`, backticks and extra whitespace.
 * - Price rows: table rows whose first cell starts with `PRICING` (e.g.
 *   `PRICING(2)`), `[1]` = mode description containing `CACHE HIT`,
 *   `CACHE MISS` or `OUTPUT`, `[2]` = tariff `OFF-PEAK` or `PEAK`, `[3..]` =
 *   prices in USD per 1M tokens in the model-row order. Rows with an unknown
 *   mode are ignored; unrecognized tariffs or prices fail the parse. Every
 *   model must have all three modes x both tariffs with finite values > 0.
 * - Schedule footnote: a line mentioning both "off-peak rates" and "peak
 *   hours". Peak windows are clock ranges followed by `UTC` (one `UTC` may
 *   cover a list joined by `and`, e.g. `01:00 - 04:00 and 06:00 - 10:00 UTC`;
 *   separator `-`, en dash `–` or em dash `—`; in minutes);
 *   days are an inclusive range like `Monday through Friday` (`through`, `to`
 *   or `-`/`–`/`—`); `excluding Chinese public holidays` sets
 *   `excludesHolidays`. Missing footnote, windows or day range fail the parse.
 *
 * All other page content and tables are ignored.
 */

/**
 * @typedef {import("./schedule.js").Schedule} Schedule
 * @typedef {import("./schedule.js").UtcWindow} UtcWindow
 * @typedef {import("./embedded.js").ModelPrice} ModelPrice
 */

/**
 * Pricing data parsed from the official markdown pricing page.
 *
 * @typedef {object} ParsedPricing
 * @property {ModelPrice[]} models
 * @property {Schedule} schedule
 */

/**
 * @typedef {"cacheHit" | "cacheMiss" | "output"} PriceMode
 * @typedef {"offPeak" | "peak"} Tariff
 * @typedef {{ offPeak?: number, peak?: number }} PartialPricePair
 * @typedef {{ cacheHit: PartialPricePair, cacheMiss: PartialPricePair, output: PartialPricePair }} PartialModelPrices
 */

/**
 * Error thrown when the markdown document does not match the expected
 * pricing-page structure. The whole parse is atomic: no partial result is
 * returned on failure.
 */
class PricingParseError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = "PricingParseError";
    /** @type {"format"} */
    this.code = "format";
  }
}

/**
 * Splits a markdown table row into trimmed cells, dropping empty edge cells
 * produced by the leading and trailing pipes. Returns `null` for lines that
 * are not table rows.
 *
 * @param {string} line
 * @returns {string[] | null}
 */
function tableCells(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return null;
  const cells = trimmed.split("|").map((cell) => cell.trim());
  while (cells.length > 0 && cells[0] === "") cells.shift();
  while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

/**
 * Extracts a model id from a model-row cell: removes backticks, trailing
 * numeric footnotes like `(1)` and extra whitespace.
 *
 * @param {string} cell
 * @returns {string}
 */
function parseModelId(cell) {
  const id = cell
    .replace(/`/g, "")
    .replace(/(?:\s*\(\d+\))+$/, "")
    .trim()
    .replace(/\s+/g, " ");
  if (id.length === 0) {
    throw new PricingParseError("Empty model id in MODEL row");
  }
  return id;
}

/**
 * @param {string} cell
 * @returns {PriceMode | null} Mode key, or `null` for modes the parser ignores.
 */
function parseMode(cell) {
  if (/CACHE\s*HIT/i.test(cell)) return "cacheHit";
  if (/CACHE\s*MISS/i.test(cell)) return "cacheMiss";
  if (/OUTPUT/i.test(cell)) return "output";
  return null;
}

/**
 * @param {string} cell
 * @returns {Tariff}
 */
function parseTariff(cell) {
  if (/^OFF-PEAK$/i.test(cell)) return "offPeak";
  if (/^PEAK$/i.test(cell)) return "peak";
  throw new PricingParseError(`Unrecognized tariff: ${JSON.stringify(cell)}`);
}

/**
 * @param {string} cell
 * @returns {number}
 */
function parsePrice(cell) {
  const match = /^\$?\s*(\d+(?:\.\d+)?)$/.exec(cell);
  if (match === null) {
    throw new PricingParseError(`Unrecognized price: ${JSON.stringify(cell)}`);
  }
  return Number(match[1]);
}

/**
 * @param {number | undefined} value
 * @param {string} modelId
 * @param {PriceMode} mode
 * @param {Tariff} tariff
 * @returns {number}
 */
function requirePrice(value, modelId, mode, tariff) {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    throw new PricingParseError(`Missing or invalid ${mode}.${tariff} price for ${modelId}`);
  }
  return value;
}

/**
 * @param {string} hoursText
 * @param {string} minutesText
 * @returns {number} Minutes from 00:00 UTC.
 */
function clockToMinutes(hoursText, minutesText) {
  const hours = Number(hoursText);
  const minutes = Number(minutesText);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
    throw new PricingParseError(`Invalid window time: ${hoursText}:${minutesText}`);
  }
  return hours * 60 + minutes;
}

const DAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/**
 * Parses the official pricing page markdown into models and schedule.
 *
 * Required: at least one model in the `MODEL` row, all three modes x both
 * tariffs for every model with finite prices > 0, the off-peak/peak footnote
 * line, at least one UTC-qualified `HH:MM <dash> HH:MM` peak window with
 * 0 <= start < end <= 1440, and at least one inclusive day range.
 *
 * @param {string} markdown
 * @returns {ParsedPricing}
 */
function parsePricing(markdown) {
  const lines = markdown.split(/\r?\n/);

  /** @type {string[] | null} */
  let modelIds = null;
  const rows = [];

  for (const line of lines) {
    const cells = tableCells(line);
    if (cells === null || cells.length === 0) continue;
    if (modelIds === null && cells[0].toUpperCase() === "MODEL") {
      modelIds = cells.slice(3).map(parseModelId);
      continue;
    }
    if (/^PRICING\b/i.test(cells[0])) {
      rows.push(cells);
    }
  }

  if (modelIds === null) {
    throw new PricingParseError("MODEL row not found");
  }
  if (modelIds.length === 0) {
    throw new PricingParseError("MODEL row has no models");
  }

  /** @type {PartialModelPrices[]} */
  const collected = modelIds.map(() => ({ cacheHit: {}, cacheMiss: {}, output: {} }));

  for (const cells of rows) {
    const mode = parseMode(cells[1] ?? "");
    if (mode === null) continue;
    if (cells.length < 3 + modelIds.length) {
      throw new PricingParseError("PRICING row has fewer price cells than models");
    }
    const tariff = parseTariff(cells[2] ?? "");
    for (let index = 0; index < modelIds.length; index++) {
      collected[index][mode][tariff] = parsePrice(cells[3 + index] ?? "");
    }
  }

  /** @type {ModelPrice[]} */
  const models = modelIds.map((id, index) => {
    const prices = collected[index];
    /**
     * @param {PriceMode} mode
     * @returns {{ offPeak: number, peak: number }}
     */
    const pairFor = (mode) => ({
      offPeak: requirePrice(prices[mode].offPeak, id, mode, "offPeak"),
      peak: requirePrice(prices[mode].peak, id, mode, "peak"),
    });
    return {
      id,
      prices: {
        cacheHit: pairFor("cacheHit"),
        cacheMiss: pairFor("cacheMiss"),
        output: pairFor("output"),
      },
    };
  });

  const footnote = lines.find(
    (line) => /off-peak rates/i.test(line) && /peak hours/i.test(line),
  );
  if (footnote === undefined) {
    throw new PricingParseError("Schedule footnote not found");
  }

  /** @type {Array<{ start: number, end: number }>} */
  const windows = [];
  // A list of ranges followed by `UTC`; one suffix may cover ranges joined by `and`.
  for (const listMatch of footnote.matchAll(
    /(?:\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2})(?:\s*(?:and|,)\s*\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2})*(?=\s*UTC)/gi,
  )) {
    for (const match of listMatch[0].matchAll(
      /(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})/g,
    )) {
      const start = clockToMinutes(match[1], match[2]);
      const end = clockToMinutes(match[3], match[4]);
      if (!(0 <= start && start < end && end <= 1440)) {
        throw new PricingParseError(`Invalid peak window: ${match[0]}`);
      }
      windows.push({ start, end });
    }
  }
  if (windows.length === 0) {
    throw new PricingParseError("No UTC peak windows in schedule footnote");
  }

  /** @type {Set<number>} */
  const days = new Set();
  for (const match of footnote.matchAll(
    /(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s*(?:through|to|[-–—])\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/gi,
  )) {
    const startDay = DAY_NAMES.indexOf(match[1].toLowerCase());
    const endDay = DAY_NAMES.indexOf(match[2].toLowerCase());
    let day = startDay;
    for (let count = 0; count < 7; count++) {
      days.add(day);
      if (day === endDay) break;
      day = (day + 1) % 7;
    }
  }
  if (days.size === 0) {
    throw new PricingParseError("No day range in schedule footnote");
  }

  const orderedDays = [...days].sort((a, b) => a - b);
  /** @type {UtcWindow[]} */
  const peakWindows = orderedDays.flatMap((day) =>
    windows.map((window) => ({ day, start: window.start, end: window.end })),
  );

  /** @type {Schedule} */
  const schedule = {
    timezone: "UTC",
    peakWindows,
    excludesHolidays: /excluding\s+Chinese\s+public\s+holidays/i.test(footnote),
  };

  return { models, schedule };
}

/**
 * @param {unknown} x
 * @returns {boolean}
 */
function isRecord(x) {
  return x !== null && typeof x === "object";
}

/**
 * @param {unknown} x
 * @returns {boolean}
 */
function isPricePair(x) {
  if (!isRecord(x)) return false;
  const pair = /** @type {{ offPeak?: unknown, peak?: unknown }} */ (x);
  return [pair.offPeak, pair.peak].every(
    (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
  );
}

/**
 * @param {unknown} x
 * @returns {boolean}
 */
function isModelPrice(x) {
  if (!isRecord(x)) return false;
  const model = /** @type {{ id?: unknown, prices?: unknown }} */ (x);
  if (typeof model.id !== "string" || model.id.length === 0) return false;
  if (!isRecord(model.prices)) return false;
  const prices = /** @type {{ cacheHit?: unknown, cacheMiss?: unknown, output?: unknown }} */ (
    model.prices
  );
  return (
    isPricePair(prices.cacheHit) && isPricePair(prices.cacheMiss) && isPricePair(prices.output)
  );
}

/**
 * @param {unknown} x
 * @returns {boolean}
 */
function isUtcWindow(x) {
  if (!isRecord(x)) return false;
  const window = /** @type {{ day?: unknown, start?: unknown, end?: unknown }} */ (x);
  if (typeof window.day !== "number" || !Number.isInteger(window.day)) return false;
  if (window.day < 0 || window.day > 6) return false;
  if (typeof window.start !== "number" || !Number.isInteger(window.start)) return false;
  if (typeof window.end !== "number" || !Number.isInteger(window.end)) return false;
  return 0 <= window.start && window.start < window.end && window.end <= 1440;
}

/**
 * Checks whether `x` is a well-formed `Profile` produced by the plugin.
 *
 * The wrapper is still checked shallowly, but the elements are validated too
 * because the store may be corrupted from outside: `schema === 1`, numeric
 * `at`, `schedule` with `timezone === "UTC"`, boolean `excludesHolidays` and
 * non-empty `peakWindows` whose entries have integer `day` 0..6 and integer
 * `start`/`end` with `0 <= start < end <= 1440`; every model has a non-empty
 * string `id` and an object `prices` with `cacheHit`/`cacheMiss`/`output`
 * pairs of finite numbers > 0. `source` is not checked; full validation of
 * parsed data still happens in `parsePricing`.
 *
 * @param {unknown} x
 * @returns {boolean}
 */
function isProfile(x) {
  if (!x || typeof x !== "object") return false;
  const candidate = /** @type {{ schema?: unknown, models?: unknown, schedule?: unknown, at?: unknown }} */ (x);
  if (candidate.schema !== 1) return false;
  if (!Array.isArray(candidate.models) || candidate.models.length === 0) return false;
  if (!candidate.models.every(isModelPrice)) return false;
  if (!isRecord(candidate.schedule)) return false;
  const schedule = /** @type {{ peakWindows?: unknown, timezone?: unknown, excludesHolidays?: unknown }} */ (
    candidate.schedule
  );
  return (
    Array.isArray(schedule.peakWindows) &&
    schedule.peakWindows.length > 0 &&
    schedule.peakWindows.every(isUtcWindow) &&
    schedule.timezone === "UTC" &&
    typeof schedule.excludesHolidays === "boolean" &&
    typeof candidate.at === "number"
  );
}

module.exports = { parsePricing, PricingParseError, isProfile };
