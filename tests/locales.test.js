"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const en = require("../gui/locales/en.json");
const ru = require("../gui/locales/ru.json");

const INIT_PATH = path.join(__dirname, "..", "gui", "init.js");
const CATALOGS = { en, ru };
const PLACEHOLDER = /{{\s*\w+\s*}}/g;

/**
 * Asserts that `key` exists in both catalogs.
 *
 * @param {string} key
 */
function assertKeyInCatalogs(key) {
  for (const [locale, catalog] of Object.entries(CATALOGS)) {
    assert.ok(Object.prototype.hasOwnProperty.call(catalog, key), `${locale}.json is missing ${key}`);
  }
}

test("locales: en and ru have the same keys with non-empty string values", () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ru).sort());
  for (const [locale, catalog] of Object.entries(CATALOGS)) {
    for (const [key, value] of Object.entries(catalog)) {
      assert.equal(typeof value, "string", `${locale}.${key} must be a string`);
      assert.ok(value.trim().length > 0, `${locale}.${key} must not be empty`);
    }
  }
});

test("locales: en and ru placeholders match for every key", () => {
  const placeholders = (value) =>
    (value.match(PLACEHOLDER) ?? []).map((token) => token.replace(/\s+/g, "")).sort();

  for (const key of Object.keys(en)) {
    assert.deepEqual(
      placeholders(en[key]),
      placeholders(ru[key]),
      `placeholders differ for ${key}`,
    );
  }
});

test("locales: every literal I18n.T key in gui/init.js exists in both catalogs", () => {
  const source = fs.readFileSync(INIT_PATH, "utf8");
  // Skip dynamic prefixes such as `I18n.T("day." + d)`: they have no literal key here.
  const keys = new Set();
  for (const match of source.matchAll(/I18n\.T\(\s*"([^"]+)"(?!\s*\+)/g)) {
    keys.add(match[1]);
  }
  assert.ok(keys.size > 0, "expected literal I18n.T keys in gui/init.js");
  for (const key of keys) assertKeyInCatalogs(key);
});

test("locales: refresh and refresh error keys exist in both catalogs", () => {
  for (const key of [
    "dialog.refresh",
    "dialog.updatedAt",
    "source.live",
    "dialog.error.network",
    "dialog.error.http",
    "dialog.error.parse",
  ]) {
    assertKeyInCatalogs(key);
  }
  for (const catalog of [en, ru]) {
    assert.ok(catalog["dialog.error.http"].includes("{{status}}"));
  }
});

test("locales: day keys used dynamically in gui/init.js exist in both catalogs", () => {
  const source = fs.readFileSync(INIT_PATH, "utf8");
  if (/I18n\.T\("day\."\s*\+/.test(source)) {
    for (let day = 0; day <= 6; day++) assertKeyInCatalogs("day." + day);
  }
  for (const key of ["day.range", "day.0", "day.1", "day.2", "day.3", "day.4", "day.5", "day.6"]) {
    assertKeyInCatalogs(key);
  }
});
