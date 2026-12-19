"use strict";

/**
 * Window half of the DeepSeek peak/off-peak indicator.
 *
 * Draws a status dot in the bottom-right corner of the window overlay: danger
 * during DeepSeek peak hours, success otherwise.
 */

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { isPeak, msUntilNextChange } = require("./schedule.js");
const { EMBEDDED_PROFILE } = require("./embedded.js");

/** Longest wait between status checks; a bounded delay lets the timer self-heal after system sleep. */
const MAX_TICK_SECONDS = 900;

module.exports = plugin.defineWindow((ctx) => {
  // Redraw trigger: fired on status change and on interface language change.
  const changed = ctx.CreateSignal();

  // Current indicator state; tick() is the only writer that fires `changed` for it.
  /** @type {"peak" | "offPeak"} */
  let status = isPeak(EMBEDDED_PROFILE.schedule, Date.now()) ? "peak" : "offPeak";

  const I18n = ctx.GetService("I18n");
  // Language change rebuilds the localized label and tooltip.
  I18n.Changed.Connect(() => changed.Fire());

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
        // Key "dot" is the future dialog's focus return target.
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
        });
        return ui.box({ w: props.width ?? "full", h: props.height ?? "full" }, [dot]);
      }),
  });
});
