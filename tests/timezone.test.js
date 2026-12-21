"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const INIT_PATH = path.join(__dirname, "..", "gui", "init.js");

test("timezone: gui/init.js takes the client clock and UTC offset from the System service", () => {
  const source = fs.readFileSync(INIT_PATH, "utf8");
  assert.match(source, /ctx\.GetService\("System"\)/);
  assert.match(source, /(?:const|let|var)\s+\w+\s*=\s*ctx\.GetService\("System"\)/);
  assert.match(source, /\.Now\(/);
  assert.match(source, /\.UtcOffset\(/);
  assert.doesNotMatch(source, /getTimezoneOffset/);
  assert.doesNotMatch(source, /utcOffsetHours/);
});
