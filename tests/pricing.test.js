"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parsePricing, PricingParseError, isProfile } = require("../gui/pricing.js");
const { EMBEDDED_PROFILE } = require("../gui/embedded.js");

const FIXTURES_DIR = path.join(__dirname, "fixtures");
const WEEKDAY_WINDOWS = [1, 2, 3, 4, 5].flatMap((day) => [
  { day, start: 60, end: 240 },
  { day, start: 360, end: 600 },
]);

/**
 * @param {string} name
 * @returns {string}
 */
function readFixture(name) {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");
}

/**
 * @param {() => unknown} fn
 */
function assertFormatError(fn) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof Error);
    assert.ok(error instanceof PricingParseError);
    assert.equal(error.name, "PricingParseError");
    assert.equal(error.code, "format");
    return true;
  });
}

test("pricing: parses official markdown fixture", () => {
  const parsed = parsePricing(readFixture("pricing.md"));

  assert.deepEqual(Object.keys(parsed).sort(), ["models", "schedule"]);
  assert.deepEqual(parsed.models, [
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
  ]);
  assert.deepEqual(parsed.schedule, {
    timezone: "UTC",
    peakWindows: WEEKDAY_WINDOWS,
    excludesHolidays: true,
  });
  assert.equal(parsed.schedule.peakWindows.length, 10);
});

test("pricing: parsed data matches embedded profile", () => {
  const parsed = parsePricing(readFixture("pricing.md"));
  assert.deepEqual(parsed.models, EMBEDDED_PROFILE.models);
  assert.deepEqual(parsed.schedule, EMBEDDED_PROFILE.schedule);
});

test("pricing: valid variants parse identically to the official fixture", () => {
  const expected = parsePricing(readFixture("pricing.md"));
  for (const name of ["pricing-valid-dash-variants.md", "pricing-extra-row.md"]) {
    assert.deepEqual(parsePricing(readFixture(name)), expected, name);
  }
});

test("pricing: window dash variants include hyphen, en dash and em dash", () => {
  const official = readFixture("pricing.md");
  const dashes = readFixture("pricing-valid-dash-variants.md");
  assert.ok(official.includes("01:00 - 04:00 and 06:00 - 10:00 UTC"));
  assert.ok(dashes.includes("01:00 \u2013 04:00 and 06:00 \u2014 10:00 UTC"));
  assert.deepEqual(parsePricing(dashes).schedule, parsePricing(official).schedule);
});

for (const name of [
  "pricing-broken-no-schedule-note.md",
  "pricing-broken-no-peak.md",
  "pricing-broken-price-na.md",
  "pricing-broken-no-days.md",
  "pricing-broken-no-utc.md",
]) {
  test(`pricing: ${name} throws PricingParseError`, () => {
    assertFormatError(() => parsePricing(readFixture(name)));
  });
}

test("pricing: markdown without MODEL row throws PricingParseError", () => {
  assertFormatError(() => parsePricing("# Prices\n\nNo pricing table here.\n"));
});

test("pricing: unrelated page sections and tables are ignored", () => {
  const fixture = readFixture("pricing.md");
  assert.ok(fixture.includes("## Search & Fetch API Pricing"));
  assert.ok(fixture.includes("## Speech Pricing"));

  const parsed = parsePricing(fixture);
  assert.deepEqual(parsed.models.map((model) => model.id), ["deepseek-flash", "deepseek-v4-pro"]);

  const withOtherTable = `${fixture}\n\n## Other pricing\n\n| Service | Unit | Price |\n| --- | --- | --- |\n| Other API | Per request | $9.99 |\n`;
  assert.deepEqual(parsePricing(withOtherTable), parsed);
});

test("isProfile: accepts embedded profile and rejects malformed values", () => {
  assert.equal(isProfile(EMBEDDED_PROFILE), true);

  const invalid = [
    null,
    undefined,
    {},
    "profile",
    { ...EMBEDDED_PROFILE, schema: 2 },
    { ...EMBEDDED_PROFILE, models: [] },
    { ...EMBEDDED_PROFILE, models: "none" },
    { ...EMBEDDED_PROFILE, schedule: null },
    { ...EMBEDDED_PROFILE, schedule: { peakWindows: [], excludesHolidays: true } },
    {
      ...EMBEDDED_PROFILE,
      schedule: { ...EMBEDDED_PROFILE.schedule, timezone: "Local" },
    },
    { ...EMBEDDED_PROFILE, schedule: { timezone: "UTC", excludesHolidays: true } },
    { ...EMBEDDED_PROFILE, at: "2026-12-17" },
    {
      ...EMBEDDED_PROFILE,
      schedule: { ...EMBEDDED_PROFILE.schedule, excludesHolidays: "yes" },
    },
  ];
  for (const value of invalid) {
    assert.equal(isProfile(value), false, `expected false for ${String(JSON.stringify(value))}`);
  }
});

test("isProfile: rejects malformed models and schedule windows", () => {
  /**
   * Deep copy of the valid embedded profile, so each case breaks exactly one
   * guard branch and fails only there.
   *
   * @param {(profile: any) => void} [mutate]
   */
  function copyProfile(mutate) {
    const profile = structuredClone(EMBEDDED_PROFILE);
    if (mutate) mutate(profile);
    return profile;
  }

  const invalid = [
    copyProfile((profile) => {
      profile.schedule.peakWindows = [];
    }),
    {
      ...EMBEDDED_PROFILE,
      schedule: { timezone: "UTC", excludesHolidays: true },
    },
    {
      ...EMBEDDED_PROFILE,
      schedule: {
        ...EMBEDDED_PROFILE.schedule,
        peakWindows: [null],
      },
    },
    {
      ...EMBEDDED_PROFILE,
      schedule: {
        ...EMBEDDED_PROFILE.schedule,
        peakWindows: [{ day: 1, start: 60.5, end: 240 }],
      },
    },
    {
      ...EMBEDDED_PROFILE,
      schedule: {
        ...EMBEDDED_PROFILE.schedule,
        peakWindows: [{ day: 1, start: 240, end: 60 }],
      },
    },
    {
      ...EMBEDDED_PROFILE,
      schedule: {
        ...EMBEDDED_PROFILE.schedule,
        peakWindows: [{ day: 7, start: 60, end: 240 }],
      },
    },
    copyProfile((profile) => {
      profile.schedule.peakWindows[0].day = -1;
    }),
    copyProfile((profile) => {
      profile.schedule.peakWindows[0].start = -1;
    }),
    copyProfile((profile) => {
      profile.schedule.peakWindows[0].end = 1441;
    }),
    copyProfile((profile) => {
      profile.schedule.peakWindows[0].end = 60.5;
    }),
    copyProfile((profile) => {
      delete profile.schedule.excludesHolidays;
    }),
    copyProfile((profile) => {
      delete profile.at;
    }),
    {
      ...EMBEDDED_PROFILE,
      models: [null],
    },
    {
      ...EMBEDDED_PROFILE,
      models: [{ ...EMBEDDED_PROFILE.models[0], id: 42 }],
    },
    {
      ...EMBEDDED_PROFILE,
      models: [{ ...EMBEDDED_PROFILE.models[0], id: "" }],
    },
    copyProfile((profile) => {
      profile.models[0].prices.cacheHit = null;
    }),
    copyProfile((profile) => {
      profile.models[0].prices.cacheHit.offPeak = 0;
    }),
    copyProfile((profile) => {
      delete profile.models[0].prices.output;
    }),
    {
      ...EMBEDDED_PROFILE,
      models: [
        {
          ...EMBEDDED_PROFILE.models[0],
          prices: {
            ...EMBEDDED_PROFILE.models[0].prices,
            cacheMiss: { offPeak: "0.1", peak: 0.3 },
          },
        },
      ],
    },
  ];
  for (const value of invalid) {
    assert.equal(isProfile(value), false, `expected false for ${String(JSON.stringify(value))}`);
  }
});
