"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  LOGO_MARGIN,
  LOGO_SCALE,
  LOGO_TX,
  LOGO_TY,
  LOGO_W,
  LOGO_H,
  LOGO_SOURCE_PATH,
  LOGO_PATH,
  scaleSvgPath,
  logoShapes,
} = require("../gui/logo.js");

const FIXTURE_PATH = path.join(__dirname, "fixtures", "deepseek-logo.svg");
const INIT_PATH = path.join(__dirname, "..", "gui", "init.js");
const TOKEN = /([A-Za-z]|-?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
const EPS = 1e-9;

/**
 * @typedef {object} Box
 * @property {number} minX
 * @property {number} minY
 * @property {number} maxX
 * @property {number} maxY
 */

/**
 * @typedef {object} ParsedPath
 * @property {string[]} commands Command letters in source order.
 * @property {Box[]} subpaths Bounding box of each subpath.
 * @property {Array<{ x: number, y: number }>} points Absolute moveto, control, and endpoint coordinates in source order.
 * @property {Box} bbox Bounding box of all subpaths.
 */

/**
 * Analytic extrema of a cubic Bezier on one axis: evaluates the endpoints and
 * any roots of the derivative inside (0, 1) and returns the min and max.
 *
 * @param {number} p0
 * @param {number} p1
 * @param {number} p2
 * @param {number} p3
 * @returns {[number, number]}
 */
function cubicRange(p0, p1, p2, p3) {
  const at = (t) => {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  };
  let min = Math.min(p0, p3);
  let max = Math.max(p0, p3);
  // B'(t) / 3 = A t^2 + B t + C.
  const a = p3 - 3 * p2 + 3 * p1 - p0;
  const b = 2 * (p2 - 2 * p1 + p0);
  const c = p1 - p0;
  /** @type {number[]} */
  const roots = [];
  if (Math.abs(a) < EPS) {
    if (Math.abs(b) >= EPS) roots.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sqrt = Math.sqrt(disc);
      roots.push((-b - sqrt) / (2 * a), (-b + sqrt) / (2 * a));
    }
  }
  for (const t of roots) {
    if (t > 0 && t < 1) {
      const value = at(t);
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return [min, max];
}

/**
 * Private SVG path parser for the commands used by the logo: M/m, C/c, S/s, Z/z.
 * Any other command throws.
 *
 * @param {string} d
 * @returns {ParsedPath}
 */
function parsePath(d) {
  const tokens = Array.from(d.matchAll(TOKEN), (match) => match[1]);
  const isCommand = (token) => /^[A-Za-z]$/.test(token);
  let index = 0;

  const nextNumber = () => {
    if (index >= tokens.length || isCommand(tokens[index])) {
      throw new Error(`expected number at token ${index} in path`);
    }
    return Number(tokens[index++]);
  };
  const hasNumber = () => index < tokens.length && !isCommand(tokens[index]);

  /** @type {string[]} */
  const commands = [];
  /** @type {Array<{ minX: number, minY: number, maxX: number, maxY: number }>} */
  const subpaths = [];
  /** @type {Array<{ x: number, y: number }>} */
  const points = [];
  /** @type {{ minX: number, minY: number, maxX: number, maxY: number } | null} */
  let current = null;
  let cur = { x: 0, y: 0 };
  let start = { x: 0, y: 0 };
  /** @type {{ x: number, y: number } | null} */
  let prevCtrl = null;

  const include = (x, y) => {
    current.minX = Math.min(current.minX, x);
    current.minY = Math.min(current.minY, y);
    current.maxX = Math.max(current.maxX, x);
    current.maxY = Math.max(current.maxY, y);
  };
  const lineTo = (x, y) => {
    points.push({ x, y });
    include(x, y);
    cur = { x, y };
  };
  const cubicTo = (p1, p2, p3) => {
    points.push({ x: p1.x, y: p1.y }, { x: p2.x, y: p2.y }, { x: p3.x, y: p3.y });
    const [minX, maxX] = cubicRange(cur.x, p1.x, p2.x, p3.x);
    const [minY, maxY] = cubicRange(cur.y, p1.y, p2.y, p3.y);
    current.minX = Math.min(current.minX, minX);
    current.maxX = Math.max(current.maxX, maxX);
    current.minY = Math.min(current.minY, minY);
    current.maxY = Math.max(current.maxY, maxY);
    prevCtrl = p2;
    cur = p3;
  };

  while (index < tokens.length) {
    const command = tokens[index++];
    if (!isCommand(command)) throw new Error(`expected command at token ${index - 1}`);
    commands.push(command);

    if (command === "M" || command === "m") {
      const relative = command === "m";
      const x = nextNumber();
      const y = nextNumber();
      const point = relative ? { x: cur.x + x, y: cur.y + y } : { x, y };
      current = { minX: point.x, minY: point.y, maxX: point.x, maxY: point.y };
      subpaths.push(current);
      points.push({ x: point.x, y: point.y });
      cur = point;
      start = point;
      prevCtrl = null;
      while (hasNumber()) {
        const lx = nextNumber();
        const ly = nextNumber();
        lineTo(relative ? cur.x + lx : lx, relative ? cur.y + ly : ly);
        prevCtrl = null;
      }
    } else if (command === "C" || command === "c") {
      if (!current) throw new Error("curve without a preceding moveto");
      const relative = command === "c";
      do {
        const x1 = nextNumber();
        const y1 = nextNumber();
        const x2 = nextNumber();
        const y2 = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        const origin = cur;
        if (relative) {
          cubicTo(
            { x: origin.x + x1, y: origin.y + y1 },
            { x: origin.x + x2, y: origin.y + y2 },
            { x: origin.x + x, y: origin.y + y },
          );
        } else {
          cubicTo({ x: x1, y: y1 }, { x: x2, y: y2 }, { x, y });
        }
      } while (hasNumber());
    } else if (command === "S" || command === "s") {
      if (!current) throw new Error("curve without a preceding moveto");
      const relative = command === "s";
      do {
        const ctrl1 = prevCtrl
          ? { x: 2 * cur.x - prevCtrl.x, y: 2 * cur.y - prevCtrl.y }
          : { x: cur.x, y: cur.y };
        const x2 = nextNumber();
        const y2 = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        const origin = cur;
        if (relative) {
          cubicTo(
            ctrl1,
            { x: origin.x + x2, y: origin.y + y2 },
            { x: origin.x + x, y: origin.y + y },
          );
        } else {
          cubicTo(ctrl1, { x: x2, y: y2 }, { x, y });
        }
      } while (hasNumber());
    } else if (command === "Z" || command === "z") {
      cur = start;
      prevCtrl = null;
    } else {
      throw new Error(`unsupported path command: ${command}`);
    }
  }

  assert.ok(subpaths.length > 0, "path has no subpaths");
  const bbox = {
    minX: Math.min(...subpaths.map((box) => box.minX)),
    minY: Math.min(...subpaths.map((box) => box.minY)),
    maxX: Math.max(...subpaths.map((box) => box.maxX)),
    maxY: Math.max(...subpaths.map((box) => box.maxY)),
  };
  return { commands, subpaths, points, bbox };
}

/**
 * @param {number} actual
 * @param {number} expected
 * @param {number} tolerance
 * @param {string} label
 */
function assertClose(actual, expected, tolerance, label) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} +/- ${tolerance}, got ${actual}`,
  );
}

/**
 * Extracts the `d` attribute and viewBox of the fixture SVG.
 *
 * @returns {{ d: string, viewBox: string }}
 */
function readFixture() {
  const svg = fs.readFileSync(FIXTURE_PATH, "utf8");
  const viewBox = svg.match(/viewBox="([^"]+)"/);
  const pathData = svg.match(/<path[^>]*\bd="([^"]+)"/);
  assert.ok(viewBox, "fixture has a viewBox");
  assert.ok(pathData, "fixture has a path with d");
  return { d: pathData[1], viewBox: viewBox[1] };
}

test("logo: path is valid, within d and op budgets, and has 4 subpaths", () => {
  const parsed = parsePath(LOGO_PATH);
  assert.equal(parsed.subpaths.length, 4);
  assert.ok(LOGO_PATH.length <= 32768, `d too long: ${LOGO_PATH.length}`);
  assert.ok(Math.max(8, LOGO_PATH.length / 8) <= 16384);
  const movetos = parsed.commands.filter((c) => c === "M" || c === "m").length;
  assert.equal(movetos, 4);
});

test("logo: geometry fits inside the 30x22.5 element with a margin", () => {
  const { bbox } = parsePath(LOGO_PATH);
  const MIN_MARGIN = 0.9;
  assert.equal(LOGO_W, 30);
  assert.equal(LOGO_H, 22.5);
  assert.equal(LOGO_MARGIN, 1);
  assert.ok(bbox.minX >= MIN_MARGIN, `minX ${bbox.minX}`);
  assert.ok(bbox.minY >= MIN_MARGIN, `minY ${bbox.minY}`);
  assert.ok(bbox.maxX <= LOGO_W - MIN_MARGIN, `maxX ${bbox.maxX}`);
  assert.ok(bbox.maxY <= LOGO_H - MIN_MARGIN, `maxY ${bbox.maxY}`);
});

test("logo: path is an affine image of the source fixture with one scale and one translation", () => {
  const { d: sourceD, viewBox } = readFixture();
  assert.equal(viewBox, "0 0 195.0227 41.3595");
  assert.equal(LOGO_SOURCE_PATH, sourceD);

  const source = parsePath(sourceD);
  const shifted = parsePath(LOGO_PATH);

  assert.equal(source.subpaths.length, 4);
  assert.deepEqual(shifted.commands, source.commands);
  assert.equal(shifted.points.length, source.points.length);
  for (let i = 0; i < source.points.length; i++) {
    assertClose(shifted.points[i].x, source.points[i].x * LOGO_SCALE + LOGO_TX, 1e-3, `point ${i} x`);
    assertClose(shifted.points[i].y, source.points[i].y * LOGO_SCALE + LOGO_TY, 1e-3, `point ${i} y`);
  }
  for (let i = 0; i < source.subpaths.length; i++) {
    const from = source.subpaths[i];
    const to = shifted.subpaths[i];
    assertClose(to.minX, from.minX * LOGO_SCALE + LOGO_TX, 1e-3, `subpath ${i} minX`);
    assertClose(to.minY, from.minY * LOGO_SCALE + LOGO_TY, 1e-3, `subpath ${i} minY`);
    assertClose(to.maxX, from.maxX * LOGO_SCALE + LOGO_TX, 1e-3, `subpath ${i} maxX`);
    assertClose(to.maxY, from.maxY * LOGO_SCALE + LOGO_TY, 1e-3, `subpath ${i} maxY`);
  }

  const width = source.bbox.maxX - source.bbox.minX;
  const height = source.bbox.maxY - source.bbox.minY;
  assertClose(width, 56.2, 1e-2, "source width");
  assertClose(height, 41.36, 1e-2, "source height");
  assertClose(LOGO_SCALE, (LOGO_W - 2 * LOGO_MARGIN) / width, 1e-4, "scale");
  assertClose(LOGO_TY, (LOGO_H - height * LOGO_SCALE) / 2, 1e-4, "vertical centering");
});

test("logo: scaleSvgPath is pure and maps absolute and relative commands affinely", () => {
  const input = "M10,20c5,0 0,5 -5,0S0,10 5,10Z";
  const first = scaleSvgPath(input, 2, 1, 3);
  const second = scaleSvgPath(input, 2, 1, 3);
  assert.equal(first, second);
  assert.doesNotMatch(first, /\d-\d/);

  const source = parsePath(input);
  const output = parsePath(first);
  assert.deepEqual(output.commands, source.commands);
  assert.equal(output.points.length, source.points.length);
  for (let i = 0; i < source.points.length; i++) {
    assertClose(output.points[i].x, source.points[i].x * 2 + 1, 1e-3, `scaled point ${i} x`);
    assertClose(output.points[i].y, source.points[i].y * 2 + 3, 1e-3, `scaled point ${i} y`);
  }
});

test("logo: gui/init.js wires the indicator slot to the logo contract", () => {
  const source = fs.readFileSync(INIT_PATH, "utf8");
  assert.match(source, /key:\s*"dot"/);
  assert.match(source, /focusReturn:\s*"dot"/);
  assert.match(source, /pin:\s*\{\s*right:\s*18,\s*bottom:\s*18\s*,?\s*\}/);
  assert.match(source, /center:\s*true/);
  const canvasCall = source.match(/ui\.canvas\(\{([\s\S]*?)\}\)/);
  assert.ok(canvasCall, "init.js uses ui.canvas");
  assert.doesNotMatch(canvasCall[1], /viewBox/);
  assert.doesNotMatch(source, /viewBox\s*:/);
  assert.match(canvasCall[1], /w:\s*LOGO_W/);
  assert.match(canvasCall[1], /h:\s*LOGO_H/);
  assert.match(canvasCall[1], /shapes:\s*logoShapes\(/);
  assert.match(source, /logoShapes\(/);
  assert.doesNotMatch(source, /LOGO_VIEW_/);
  assert.match(source, /status === "peak" \? "status-danger" : "status-success"/);
});

test("logo: logoShapes builds one flat path op per fill token without a stroke", () => {
  const danger = logoShapes("status-danger");
  const success = logoShapes("status-success");

  assert.equal(danger.length, 1);
  assert.equal(success.length, 1);
  assert.deepEqual(danger[0], {
    kind: "path",
    d: LOGO_PATH,
    fill: "status-danger",
    fillRule: "nonzero",
  });
  assert.deepEqual(success[0], {
    kind: "path",
    d: LOGO_PATH,
    fill: "status-success",
    fillRule: "nonzero",
  });
  for (const shape of [danger[0], success[0]]) {
    assert.equal("stroke" in shape, false);
    assert.equal("strokeWidth" in shape, false);
    assert.equal("join" in shape, false);
  }
  assert.notEqual(danger[0].fill, success[0].fill);
  assert.ok(danger.length <= 2048);
  assert.ok(success.length <= 2048);
  assert.deepEqual(JSON.parse(JSON.stringify(danger)), danger);
  assert.deepEqual(JSON.parse(JSON.stringify(success)), success);
});

test("logo: parser rejects unknown commands", () => {
  assert.throws(() => parsePath("M0,0 L10,10"), /unsupported path command/);
  assert.throws(() => parsePath("M0,0Q1,1 2,2"), /unsupported path command/);
  assert.throws(() => scaleSvgPath("M0,0L10,10", 1, 0, 0), /unsupported path command/);
});
