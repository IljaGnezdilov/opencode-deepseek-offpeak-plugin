"use strict";

/**
 * Window half of the DeepSeek peak/off-peak indicator.
 *
 * Draws a status dot in the bottom-right corner of the window overlay: danger
 * during DeepSeek peak hours, success otherwise. Clicking the dot opens a
 * dialog with the local peak schedule and current prices.
 */

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { isPeak, msUntilNextChange, localWeek, groupDays } = require("./schedule.js");
const { EMBEDDED_PROFILE } = require("./embedded.js");

/** Longest wait between status checks; a bounded delay lets the timer self-heal after system sleep. */
const MAX_TICK_SECONDS = 900;

/**
 * Currency format for USD per 1M tokens. `maxFraction: 4` keeps cache-hit
 * prices such as $0.003 from rounding to $0.00 at the default 2 digits.
 *
 * @type {NumberFormat}
 */
const PRICE_FORMAT = { style: "currency", currency: "USD", maxFraction: 4 };

/** @type {UiTextProps} */
const PRICE_CELL = { w: 84, textAlign: "end", tabular: true };

/** @type {UiTextProps} */
const PRICE_HEAD = { w: 84, textAlign: "end", color: "text-weak", size: 12 };

/**
 * Price table rows: a field of `ModelPrice.prices` and its message key.
 *
 * @type {Array<["cacheHit" | "cacheMiss" | "output", string]>}
 */
const PRICING_ROWS = [
  ["cacheHit", "pricing.cacheHit"],
  ["cacheMiss", "pricing.cacheMiss"],
  ["output", "pricing.output"],
];

/**
 * Formats local wall-clock minutes since midnight as "HH:MM".
 *
 * @param {number} minutes
 * @returns {string}
 */
function formatMinutes(minutes) {
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mins = String(minutes % 60).padStart(2, "0");
  return `${hours}:${mins}`;
}

module.exports = plugin.defineWindow((ctx) => {
  // Redraw trigger: fired on status change and on interface language change.
  const changed = ctx.CreateSignal();

  // Current indicator state; tick() is the only writer that fires `changed` for it.
  /** @type {"peak" | "offPeak"} */
  let status = isPeak(EMBEDDED_PROFILE.schedule, Date.now()) ? "peak" : "offPeak";

  const I18n = ctx.GetService("I18n");
  // Language change rebuilds the localized label and tooltip.
  I18n.Changed.Connect(() => changed.Fire());

  const Dialog = ctx.GetService("Dialog");

  /**
   * @param {number} value
   * @returns {string}
   */
  function formatPrice(value) {
    return I18n.Number(value, PRICE_FORMAT);
  }

  /** @type {TaskHandle | null} */
  let timer = null;

  function scheduleTick() {
    if (timer) task.cancel(timer);
    const delta = msUntilNextChange(EMBEDDED_PROFILE.schedule, Date.now());
    // Cap at MAX_TICK_SECONDS so a missed wake-up (system sleep) is corrected within 15 minutes.
    const seconds = Math.min(Math.max(1, Math.ceil(delta / 1000) + 1), MAX_TICK_SECONDS);
    timer = task.delay(seconds, tick);
  }

  function tick() {
    timer = null;
    const next = isPeak(EMBEDDED_PROFILE.schedule, Date.now()) ? "peak" : "offPeak";
    if (next !== status) {
      status = next;
      changed.Fire();
    }
    scheduleTick();
  }

  scheduleTick();

  ctx.Disposing.Connect(() => {
    if (timer) task.cancel(timer);
  });

  ctx.AddSlot({
    id: "indicator",
    at: "window.overlay",
    render: (view, props) =>
      view.Memo("indicator", String(changed.Version()), () => {
        // Key "dot" is the pricing dialog's focus return target.
        const dot = ui.box({
          key: "dot",
          pin: { right: 18, bottom: 18 },
          w: 30,
          h: 30,
          radius: 15,
          fill: status === "peak" ? "status-danger" : "status-success",
          border: "bg-base",
          borderWidth: 2,
          role: "button",
          focusable: true,
          cursor: "pointer",
          label: I18n.T(status === "peak" ? "indicator.label.peak" : "indicator.label.offPeak"),
          help: I18n.T(status === "peak" ? "indicator.help.peak" : "indicator.help.offPeak"),
          helpSide: "left",
          pressScale: 0.94,
          onPress: view.Handler(() => Dialog.Open("pricing")),
        });
        return ui.box({ w: props.width ?? "full", h: props.height ?? "full" }, [dot]);
      }),
  });

  // Modal dialog with the local peak schedule and current prices. Redraws
  // through the same `changed` signal, the single path that fires it.
  ctx.AddDialog({
    id: "pricing",
    size: "normal",
    render: (view) =>
      view.Memo("pricing", String(changed.Version()), () => {
        const groups = groupDays(localWeek(EMBEDDED_PROFILE.schedule, Date.now()));
        const statusColor = status === "peak" ? "status-danger" : "status-success";

        return ui.frame(
          { key: "pricing", focusReturn: "dot", w: "full", gap: 16, pb: 16 },
          [
            ui.dialogHeader({
              title: I18n.T("dialog.title"),
              description: I18n.T("dialog.description"),
            }),
            ui.col({ gap: 16, px: 16 }, [
              // Current status: a small colored dot and its localized label.
              ui.row({ gap: 8, align: "center" }, [
                ui.box({ w: 12, h: 12, radius: 6, fill: statusColor }),
                ui.text(I18n.T(status === "peak" ? "status.peak" : "status.offPeak")),
              ]),
              // Data source and snapshot date.
              ui.text(
                `${I18n.T("source.embedded")} · ${I18n.T("dialog.embeddedAt", {
                  date: I18n.Date(EMBEDDED_PROFILE.at, "monthDayYear"),
                })}`,
                { color: "text-weak" },
              ),
              // Local peak hours, grouped by identical weekdays.
              ui.col({ gap: 6 }, [
                ui.text(I18n.T("schedule.title"), { weight: "semibold" }),
                ...groups.map((group) => {
                  const first = I18n.T("day." + group.days[0]);
                  const last = I18n.T("day." + group.days[group.days.length - 1]);
                  const daysLabel =
                    group.days.length > 1 ? I18n.T("day.range", { from: first, to: last }) : first;
                  return ui.row(
                    { key: "group-" + group.days.join("-"), gap: 12, align: "start" },
                    [
                      ui.text(daysLabel, { w: 96, color: "text-weak" }),
                      ui.col(
                        { gap: 2 },
                        group.ranges.map((range) =>
                          ui.text(
                            I18n.T("schedule.range", {
                              from: formatMinutes(range.from),
                              to: formatMinutes(range.to),
                            }),
                            { key: String(range.from), tabular: true },
                          ),
                        ),
                      ),
                    ],
                  );
                }),
                ui.text(I18n.T("schedule.utcNote"), { color: "text-weak", size: 12 }),
                ui.text(I18n.T("schedule.offPeakNote"), { color: "text-weak", size: 12 }),
              ]),
              // Prices per 1M tokens for each model: off-peak and peak columns.
              ui.col({ gap: 6 }, [
                ui.text(I18n.T("pricing.title"), { weight: "semibold" }),
                ...EMBEDDED_PROFILE.models.map((model) =>
                  ui.col({ key: "model-" + model.id, gap: 6 }, [
                    ui.text(model.id, { mono: true, weight: "medium" }),
                    ui.col({ gap: 4 }, [
                      ui.row({ gap: 8, align: "center" }, [
                        ui.spacer({ grow: 1 }),
                        ui.text(I18n.T("pricing.offPeak"), PRICE_HEAD),
                        ui.text(I18n.T("pricing.peak"), PRICE_HEAD),
                      ]),
                      ...PRICING_ROWS.map(([field, labelKey]) => {
                        const pair = model.prices[field];
                        return ui.row({ key: field, gap: 8, align: "center" }, [
                          ui.text(I18n.T(labelKey), { grow: 1 }),
                          ui.text(formatPrice(pair.offPeak), PRICE_CELL),
                          ui.text(formatPrice(pair.peak), PRICE_CELL),
                        ]);
                      }),
                    ]),
                  ]),
                ),
              ]),
            ]),
          ],
        );
      }),
  });
});
