"use strict";

/**
 * Geometry of the DeepSeek logo for the `ui.canvas` indicator.
 *
 * Provenance: `LOGO_SOURCE_PATH` is the single `<path>` data of the official
 * logo SVG (`E:\temp\deepseek.svg`), kept byte-for-byte as the test fixture
 * `tests/fixtures/deepseek-logo.svg`. Its four subpaths span x in
 * [0, 56.2024], y in [0, 41.3594] in the original viewBox
 * `0 0 195.0227 41.3595`.
 *
 * `LOGO_PATH` is `LOGO_SOURCE_PATH` baked into the logical px space of the
 * `LOGO_W` x `LOGO_H` canvas element: one uniform scale followed by a
 * translation (`scaleSvgPath`), so the path draws at 1:1 without a `viewBox`
 * remapping. Absolute commands (`M`, `C`, `S`) get `scale * coordinate + tx/ty`;
 * relative commands (`c`, `s`) keep scaled deltas, computed from the rounded
 * emitted current point so 3-decimal rounding cannot accumulate drift along a
 * chain of relative segments. `Z` is copied verbatim. Numbers are serialized
 * with at most 3 decimals, trailing zeros trimmed, pairs as `x,y` separated
 * by explicit spaces (never relying on a minus sign as separator).
 *
 * Layout: horizontal margin is `LOGO_MARGIN` on each side, so
 * `LOGO_SCALE = (LOGO_W - 2 * LOGO_MARGIN) / 56.2024 ~= 0.4982` and the scaled
 * height is `41.3594 * LOGO_SCALE ~= 20.61` px. The path is vertically
 * centered with `LOGO_TY ~= 0.947`, leaving ~0.95 px at the top and bottom;
 * every edge keeps at least ~0.9 px of margin inside the 30 x 22.5 element.
 *
 * `fillRule` is "nonzero", the SVG default; the source SVG has no
 * `fill-rule` attribute, and its cutout subpaths wind opposite to the outer
 * contour, so the nonzero rule cuts them out. The shape is a flat fill with no
 * halo stroke: at 30 px the old 4-unit stroke was ~1.9 px wide and swallowed
 * the sub-pixel details (the eye cutout is ~0.35 px), collapsing the whale
 * into a blob.
 *
 * `ui.canvas` budget: the path costs max(8, len/8) ~= 340 units, far below
 * the 16384 limit, and `d` is ~2.7 KiB, under the 32 KiB cap.
 */

/** SVG path data of the DeepSeek logo, copied byte-for-byte from the fixture SVG. */
const LOGO_SOURCE_PATH = "M55.6128,3.4712c-.5953-.2917-.8517.2642-1.1998.5466-.1191.0911-.2198.2095-.3206.3188-.8701.9292-1.8867,1.5398-3.2148,1.4668-1.9417-.1094-3.5995.5012-5.065,1.9863-.3114-1.8313-1.3463-2.9248-2.9217-3.6262-.8242-.3645-1.6577-.729-2.2348-1.5217-.403-.5647-.5129-1.1934-.7144-1.813-.1283-.3735-.2565-.7563-.687-.8201-.4671-.0728-.6503.3188-.8335.647-.7327,1.3394-1.0166,2.8154-.9892,4.3096.0641,3.3621,1.4838,6.0406,4.3047,7.9449.3206.2187.403.4372.3023.7563-.1924.656-.4214,1.2937-.6228,1.9497-.1283.4192-.3207.5103-.7694.3279-1.5479-.6467-2.8852-1.6035-4.0667-2.7605-2.0058-1.9407-3.8193-4.0818-6.0815-5.7583-.5312-.3918-1.0625-.7561-1.6121-1.1025-2.3081-2.2412.3023-4.0818.9068-4.3003.6319-.2278.2198-1.0115-1.8227-1.0022-2.0425.009-3.9109.6924-6.2922,1.6035-.348.1367-.7145.2368-1.09.3188-2.1615-.4099-4.4055-.5012-6.7502-.2368-4.4147.4919-7.9408,2.5784-10.5328,6.1409C.1914,13.1289-.5413,17.9941.3563,23.0691c.9434,5.3481,3.6727,9.7761,7.8676,13.2385,4.3506,3.5896,9.3606,5.3481,15.0758,5.011,3.4713-.2004,7.3364-.665,11.6961-4.355,1.099.5467,2.2531.7652,4.1674.9292,1.4746.1367,2.8943-.0728,3.9933-.3005,1.7219-.3645,1.6029-1.959.9801-2.2505-5.0466-2.3506-3.9385-1.394-4.9459-2.1685,2.5645-3.0339,6.4297-6.1865,7.9409-16.4001.119-.8108.0183-1.3211,0-1.9771-.0092-.4008.0824-.5556.5404-.6013,1.2639-.1458,2.4912-.4919,3.6178-1.1115,3.2698-1.7857,4.5886-4.7195,4.9-8.2364.0459-.5376-.0091-1.0935-.577-1.3757ZM27.119,35.123c-4.8909-3.8447-7.263-5.1113-8.2431-5.0566-.9159.0547-.751,1.1025-.5496,1.7859.2107.6741.4855,1.1389.8701,1.731.2656.3918.4489.9748-.2655,1.4123-1.5754.9749-4.314-.3281-4.4423-.3918-3.1872-1.877-5.8525-4.3553-7.7302-7.7444-1.8135-3.262-2.8667-6.7605-3.0408-10.4961-.0458-.9019.2198-1.221,1.1174-1.3848,1.1815-.2187,2.3997-.2644,3.5812-.0913,4.9918.729,9.2415,2.9612,12.8043,6.4963,2.0333,2.0135,3.572,4.419,5.1566,6.7696,1.6852,2.4963,3.4987,4.8745,5.8068,6.8242.8151.6833,1.4654,1.2026,2.0882,1.5854-1.8775.2095-5.01.2552-7.1532-1.4397ZM29.4637,20.0442c0-.4009.3206-.7197.7237-.7197.0916,0,.174.018.2473.0453.1008.0366.1924.0913.2656.1731.1283.1277.2015.3098.2015.5012,0,.4009-.3205.7197-.7234.7197s-.7145-.3188-.7145-.7197ZM36.7452,23.7798c-.4671.1914-.9342.3552-1.383.3735-.6961.0364-1.4563-.2461-1.8684-.5923-.6411-.5376-1.0991-.8381-1.2914-1.7766-.0825-.4009-.0367-1.0205.0367-1.3757.1648-.7654-.0184-1.2573-.5587-1.7039-.4397-.3645-.9984-.4646-1.6121-.4646-.229,0-.4395-.1003-.5953-.1823-.2565-.1275-.467-.4464-.2656-.8382.0641-.1274.3756-.4373.4489-.4919.8335-.4739,1.7952-.3189,2.6836.0364.8244.3371,1.4472.9567,2.3447,1.8313.9159,1.0568,1.0807,1.3486,1.6028,2.1411.4123.6196.7878,1.2573,1.0442,1.9863.1557.4556-.0458.8291-.5862,1.0569Z";

/** Canvas element width in logical px. */
const LOGO_W = 30;

/** Canvas element height in logical px. */
const LOGO_H = 22.5;

/** Horizontal margin between the scaled geometry and the element edge, in px. */
const LOGO_MARGIN = 1;

/** Source geometry span in source units: x in [0, 56.2024], y in [0, 41.3594]. */
const SOURCE_W = 56.2024;
const SOURCE_H = 41.3594;

/** Uniform scale from source units to logical px; width is the binding axis. */
const LOGO_SCALE = (LOGO_W - 2 * LOGO_MARGIN) / SOURCE_W;

/** Translation applied after scaling, in logical px; vertically centered. */
const LOGO_TX = LOGO_MARGIN;
const LOGO_TY = (LOGO_H - SOURCE_H * LOGO_SCALE) / 2;

/**
 * Rounds to 3 decimals for path serialization and keeps one emitted value in
 * sync with the rendered number (no "-0").
 *
 * @param {number} value
 * @returns {number}
 */
function round3(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Formats an already rounded number for SVG path data.
 *
 * @param {number} value
 * @returns {string}
 */
function formatNumber(value) {
  return String(value);
}

/**
 * Applies a uniform scale followed by a translation to SVG path data using
 * the commands `M`, `C`, `c`, `S`, `s` and `Z`/`z`. Pure and deterministic:
 * returns a new string and never mutates its input.
 *
 * Relative (`c`, `s`) deltas stay relative; each delta is measured from the
 * rounded emitted current point, so per-number rounding does not drift along
 * a chain of relative segments. The `s` reflection needs no extra work:
 * uniform scale plus translation is a similarity transformation and commutes
 * with the reflection. Number pairs are `x,y`, separated by explicit spaces.
 *
 * @param {string} d Source SVG path data.
 * @param {number} scale Uniform scale applied to both axes.
 * @param {number} tx Translation added to x after scaling.
 * @param {number} ty Translation added to y after scaling.
 * @returns {string}
 */
function scaleSvgPath(d, scale, tx, ty) {
  const tokens = Array.from(
    d.matchAll(/([A-Za-z]|-?\d*\.?\d+(?:[eE][-+]?\d+)?)/g),
    (match) => match[1],
  );
  /** @param {string} token */
  const isCommand = (token) => /^[A-Za-z]$/.test(token);
  let index = 0;

  const hasNumber = () => index < tokens.length && !isCommand(tokens[index]);
  const nextNumber = () => {
    if (!hasNumber()) throw new Error(`expected number at token ${index} in path`);
    return Number(tokens[index++]);
  };

  /** Source-space current point and subpath start; `Z` returns to the start. */
  let sourceX = 0;
  let sourceY = 0;
  let sourceStartX = 0;
  let sourceStartY = 0;
  /** Rounded emitted current point and subpath start, in the output space. */
  let emittedX = 0;
  let emittedY = 0;
  let emittedStartX = 0;
  let emittedStartY = 0;

  /**
   * @param {number} x
   * @param {number} y
   * @returns {{ text: string, x: number, y: number }}
   */
  const absolutePair = (x, y) => {
    const nx = round3(scale * x + tx);
    const ny = round3(scale * y + ty);
    return { text: `${formatNumber(nx)},${formatNumber(ny)}`, x: nx, y: ny };
  };

  /**
   * @param {number} absX Absolute source x of the target point.
   * @param {number} absY Absolute source y of the target point.
   * @param {number} baseX Emitted segment-start x.
   * @param {number} baseY Emitted segment-start y.
   * @returns {{ text: string, dx: number, dy: number }}
   */
  const relativePair = (absX, absY, baseX, baseY) => {
    const dx = round3(scale * absX + tx - baseX);
    const dy = round3(scale * absY + ty - baseY);
    return { text: `${formatNumber(dx)},${formatNumber(dy)}`, dx, dy };
  };

  let out = "";
  while (index < tokens.length) {
    const command = tokens[index++];
    if (!isCommand(command)) throw new Error(`expected command at token ${index - 1} in path`);

    if (command === "Z" || command === "z") {
      out += command;
      sourceX = sourceStartX;
      sourceY = sourceStartY;
      emittedX = emittedStartX;
      emittedY = emittedStartY;
      continue;
    }

    if (command === "M") {
      const x = nextNumber();
      const y = nextNumber();
      const first = absolutePair(x, y);
      sourceX = x;
      sourceY = y;
      sourceStartX = x;
      sourceStartY = y;
      emittedX = first.x;
      emittedY = first.y;
      emittedStartX = first.x;
      emittedStartY = first.y;
      const pairs = [first.text];
      while (hasNumber()) {
        const lx = nextNumber();
        const ly = nextNumber();
        const line = absolutePair(lx, ly);
        sourceX = lx;
        sourceY = ly;
        emittedX = line.x;
        emittedY = line.y;
        pairs.push(line.text);
      }
      out += `${command}${pairs.join(" ")}`;
      continue;
    }

    if (command === "C") {
      if (!hasNumber()) throw new Error(`expected coordinates after ${command} in path`);
      const pairs = [];
      do {
        const x1 = nextNumber();
        const y1 = nextNumber();
        const x2 = nextNumber();
        const y2 = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        const p1 = absolutePair(x1, y1);
        const p2 = absolutePair(x2, y2);
        const end = absolutePair(x, y);
        pairs.push(p1.text, p2.text, end.text);
        sourceX = x;
        sourceY = y;
        emittedX = end.x;
        emittedY = end.y;
      } while (hasNumber());
      out += `${command}${pairs.join(" ")}`;
      continue;
    }

    if (command === "S") {
      if (!hasNumber()) throw new Error(`expected coordinates after ${command} in path`);
      const pairs = [];
      do {
        const x2 = nextNumber();
        const y2 = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        const p2 = absolutePair(x2, y2);
        const end = absolutePair(x, y);
        pairs.push(p2.text, end.text);
        sourceX = x;
        sourceY = y;
        emittedX = end.x;
        emittedY = end.y;
      } while (hasNumber());
      out += `${command}${pairs.join(" ")}`;
      continue;
    }

    if (command === "c") {
      if (!hasNumber()) throw new Error(`expected coordinates after ${command} in path`);
      const pairs = [];
      do {
        const baseX = emittedX;
        const baseY = emittedY;
        const x1 = nextNumber();
        const y1 = nextNumber();
        const x2 = nextNumber();
        const y2 = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        const abs1X = sourceX + x1;
        const abs1Y = sourceY + y1;
        const abs2X = sourceX + x2;
        const abs2Y = sourceY + y2;
        const absX = sourceX + x;
        const absY = sourceY + y;
        const p1 = relativePair(abs1X, abs1Y, baseX, baseY);
        const p2 = relativePair(abs2X, abs2Y, baseX, baseY);
        const end = relativePair(absX, absY, baseX, baseY);
        pairs.push(p1.text, p2.text, end.text);
        sourceX = absX;
        sourceY = absY;
        emittedX = baseX + end.dx;
        emittedY = baseY + end.dy;
      } while (hasNumber());
      out += `${command}${pairs.join(" ")}`;
      continue;
    }

    if (command === "s") {
      if (!hasNumber()) throw new Error(`expected coordinates after ${command} in path`);
      const pairs = [];
      do {
        const baseX = emittedX;
        const baseY = emittedY;
        const x2 = nextNumber();
        const y2 = nextNumber();
        const x = nextNumber();
        const y = nextNumber();
        const abs2X = sourceX + x2;
        const abs2Y = sourceY + y2;
        const absX = sourceX + x;
        const absY = sourceY + y;
        const p2 = relativePair(abs2X, abs2Y, baseX, baseY);
        const end = relativePair(absX, absY, baseX, baseY);
        pairs.push(p2.text, end.text);
        sourceX = absX;
        sourceY = absY;
        emittedX = baseX + end.dx;
        emittedY = baseY + end.dy;
      } while (hasNumber());
      out += `${command}${pairs.join(" ")}`;
      continue;
    }

    throw new Error(`unsupported path command: ${command}`);
  }
  return out;
}

/** Baked SVG path data of the DeepSeek logo in logical px of the canvas element. */
const LOGO_PATH = scaleSvgPath(LOGO_SOURCE_PATH, LOGO_SCALE, LOGO_TX, LOGO_TY);

/**
 * Builds the `ui.canvas` shape list that draws the DeepSeek logo in `fill` as
 * a flat path (no halo stroke).
 *
 * @param {Color} fill Fill token for the logo body.
 * @returns {CanvasOp[]}
 */
function logoShapes(fill) {
  return [
    {
      kind: "path",
      d: LOGO_PATH,
      fill,
      fillRule: "nonzero",
    },
  ];
}

module.exports = {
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
};
