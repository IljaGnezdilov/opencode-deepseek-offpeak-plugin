"use strict";

/**
 * Window half of the DeepSeek peak/off-peak indicator.
 *
 * Draws the DeepSeek logo (a whale) in the bottom-right corner of the window
 * overlay: the `status-danger` token during DeepSeek peak hours, the
 * `status-success` token otherwise. Clicking the logo opens a dialog with the
 * local peak schedule and current prices.
 */

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { isPeak, msUntilNextChange, localWeek, groupDays } = require("./schedule.js");
const { EMBEDDED_PROFILE } = require("./embedded.js");
const { parsePricing, PricingParseError, isProfile } = require("./pricing.js");
const { LOGO_W, LOGO_H, logoShapes } = require("./logo.js");

/**
 * @typedef {import("./embedded.js").Profile} Profile
 */

/**
 * State of the pricing refresh shown in the dialog. `attempt` grows on every
 * refresh() and on every applied store update; a response is applied only
 * while its attempt is still current, so a late answer cannot overwrite a
 * newer refresh or a profile set by another window.
 *
 * @typedef {object} RefreshState
 * @property {"idle" | "loading" | "error"} tag
 * @property {number} attempt
 * @property {null | "network" | "http" | "parse"} code
 * @property {number} status HTTP status for code "http", 0 otherwise
 */

/** Default pricing source; the `sourceUrl` plugin option can point at a mirror or proxy. */
const DEFAULT_SOURCE_URL = "https://api-docs.deepseek.com/quick_start/pricing.md";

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
  // Redraw trigger: fired on status change, refresh state change and interface language change.
  const changed = ctx.CreateSignal();

  // Pricing source URL; the `sourceUrl` option lets a mirror or proxy stand in
  // for the official page when it is unreachable.
  const sourceUrl =
    typeof ctx.options?.sourceUrl === "string" && ctx.options.sourceUrl.length > 0
      ? ctx.options.sourceUrl
      : DEFAULT_SOURCE_URL;

  // The Desktop GUI VM runs UTC-pinned, so its `Date` reports a zero offset;
  // the host's System service supplies the client clock and local UTC offset.
  const System = ctx.GetService("System");

  const I18n = ctx.GetService("I18n");
  // Language change rebuilds the localized label and tooltip.
  I18n.Changed.Connect(() => changed.Fire());

  const Dialog = ctx.GetService("Dialog");
  const Http = ctx.GetService("Http");
  const Store = ctx.GetService("Store");

  const profileStore = Store.Value("profile", /** @type {Profile | null} */ (null));

  // Effective profile: the saved live profile when valid, else the built-in snapshot.
  /** @type {Profile} */
  let profile = isProfile(profileStore.Get())
    ? /** @type {Profile} */ (profileStore.Get())
    : EMBEDDED_PROFILE;

  // Current indicator state; tick() and applyProfile() are its writers, both fire `changed`.
  /** @type {"peak" | "offPeak"} */
  let status = isPeak(profile.schedule, System.Now()) ? "peak" : "offPeak";

  /** @type {RefreshState} */
  let refreshState = { tag: "idle", attempt: 0, code: null, status: 0 };

  /**
   * @param {number} value
   * @returns {string}
   */
  function formatPrice(value) {
    return I18n.Number(value, PRICE_FORMAT);
  }

  /** @type {TaskHandle | null} */
  let timer = null;

  // Last observed local UTC offset in minutes; a change means a DST transition has shifted the local schedule.
  let timezoneOffsetMinutes = System.UtcOffset(System.Now()) / 60;

  function scheduleTick() {
    if (timer) task.cancel(timer);
    const delta = msUntilNextChange(profile.schedule, System.Now());
    // Cap at MAX_TICK_SECONDS so a missed wake-up (system sleep) is corrected within 15 minutes.
    const seconds = Math.min(Math.max(1, Math.ceil(delta / 1000) + 1), MAX_TICK_SECONDS);
    timer = task.delay(seconds, tick);
  }

  function tick() {
    timer = null;
    const now = System.Now();
    // A changed UTC offset (DST) shifts the local schedule; firing invalidates the dialog memo.
    const currentOffset = System.UtcOffset(now) / 60;
    const offsetChanged = currentOffset !== timezoneOffsetMinutes;
    timezoneOffsetMinutes = currentOffset;
    const next = isPeak(profile.schedule, now) ? "peak" : "offPeak";
    if (next !== status || offsetChanged) {
      status = next;
      changed.Fire();
    }
    scheduleTick();
  }

  /**
   * Applies a profile to status, timer and dialog. Used for store updates from
   * other windows, and directly by refresh() after its own store write: the
   * store may not notify this window about that write, or the notification
   * may not repaint the open dialog.
   *
   * @param {Profile} next
   */
  function applyProfile(next) {
    profile = next;
    /**
     * Incrementing attempt invalidates a late in-flight refresh of this
     * window: when the store has just been updated (including by another
     * window), the old response must not overwrite fresher data or show a
     * stale error. The store is shared by all windows (StoreValue d.ts:
     * "Fires also when another window sets it").
     */
    refreshState = { tag: "idle", attempt: refreshState.attempt + 1, code: null, status: 0 };
    status = isPeak(profile.schedule, System.Now()) ? "peak" : "offPeak";
    scheduleTick();
    changed.Fire();
  }

  // Set by refresh() around its own store write so the local window applies the
  // new profile explicitly after the write, not through the Changed dispatch.
  let ownStoreWrite = false;

  profileStore.Changed.Connect((value) => {
    if (ownStoreWrite) return;
    if (!isProfile(value)) return;
    // A delayed notification about our own write must not re-apply (or clobber
    // an in-flight refresh): the profile it carries is already applied.
    if (JSON.stringify(value) === JSON.stringify(profile)) return;
    applyProfile(/** @type {Profile} */ (value));
  });

  /** @type {TaskHandle | null} */
  let fetchTask = null;

  /**
   * Fetches the pricing page and stores a live profile on success, else keeps
   * the current profile and records the failure for the dialog.
   */
  function refresh() {
    const attempt = refreshState.attempt + 1;
    refreshState = { tag: "loading", attempt, code: null, status: 0 };
    changed.Fire();

    /**
     * Records a failure unless a newer refresh took over.
     *
     * @param {"network" | "http" | "parse"} code
     * @param {number} httpStatus
     */
    const fail = (code, httpStatus) => {
      if (refreshState.attempt !== attempt) return;
      refreshState = { tag: "error", attempt, code, status: httpStatus };
      changed.Fire();
    };

    fetchTask = task.spawn(async () => {
      try {
        const res = await Http.FetchAsync({
          url: sourceUrl,
          method: "GET",
          headers: {
            Accept: "text/markdown, text/plain;q=0.9, */*;q=0.1",
            "Cache-Control": "no-cache",
          },
          timeout: 15,
        });
        if (res.status === 0) {
          fail("network", 0);
          return;
        }
        if (!res.ok) {
          fail("http", res.status);
          return;
        }
        const parsed = parsePricing(res.text);
        if (refreshState.attempt !== attempt) return;
        const next = /** @type {Profile} */ ({
          schema: 1,
          source: "live",
          at: System.Now(),
          models: parsed.models,
          schedule: parsed.schedule,
        });
        // Saving may not notify this window, so the profile is applied directly
        // after the write; profileStore.Changed covers updates from other windows.
        ownStoreWrite = true;
        try {
          profileStore.Set(next);
        } finally {
          ownStoreWrite = false;
        }
        applyProfile(next);
      } catch (error) {
        fail(error instanceof PricingParseError ? "parse" : "network", 0);
      }
    });
  }

  scheduleTick();
  // Background load on window open; the UI renders from the store or embedded data at once.
  task.spawn(refresh);

  ctx.Disposing.Connect(() => {
    if (timer) task.cancel(timer);
    // Cancel a pending fetch when the window half is unloaded.
    if (fetchTask) task.cancel(fetchTask);
  });

  ctx.AddSlot({
    id: "indicator",
    at: "window.overlay",
    render: (view, props) =>
      // Overlay size is part of the memo version: the host passes new dimensions
      // on resize, and a stale cache would keep the old wrapper bounds.
      view.Memo(
        "indicator",
        String(changed.Version()) + ":" + (props.width ?? "full") + "x" + (props.height ?? "full"),
        () => {
          // Key "dot" is the pricing dialog's focus return target and the indicator button's key.
          const dot = ui.box(
            {
              key: "dot",
              pin: { right: 18, bottom: 18 },
              w: 30,
              h: 30,
              center: true,
              role: "button",
              focusable: true,
              cursor: "pointer",
              label: I18n.T(status === "peak" ? "indicator.label.peak" : "indicator.label.offPeak"),
              help: I18n.T(status === "peak" ? "indicator.help.peak" : "indicator.help.offPeak"),
              helpSide: "left",
              pressScale: 0.94,
              onPress: view.Handler(() => Dialog.Open("pricing")),
            },
            [
              ui.canvas({
                w: LOGO_W,
                h: LOGO_H,
                shapes: logoShapes(status === "peak" ? "status-danger" : "status-success"),
              }),
            ],
          );
          return ui.box({ w: props.width ?? "full", h: props.height ?? "full" }, [dot]);
        },
      ),
  });

  // Modal dialog with the local peak schedule and current prices. Redraws
  // through the same `changed` signal, the single path that fires it.
  ctx.AddDialog({
    id: "pricing",
    size: "normal",
    render: (view) =>
      view.Memo("pricing", String(changed.Version()), () => {
        const now = System.Now();
        const groups = groupDays(localWeek(profile.schedule, now, System.UtcOffset(now) / 60));
        const statusColor = status === "peak" ? "status-danger" : "status-success";

        return ui.frame(
          { key: "pricing", focusReturn: "dot", w: "full", gap: 16, pb: 16 },
          [
            ui.dialogHeader({
              title: I18n.T("dialog.title"),
              description: I18n.T("dialog.description"),
            }),
            ui.col({ gap: 16, px: 16, w: "full" }, [
              // Current status: a small colored dot and its localized label.
              ui.row({ gap: 8, align: "center" }, [
                ui.box({ w: 12, h: 12, radius: 6, fill: statusColor }),
                ui.text(I18n.T(status === "peak" ? "status.peak" : "status.offPeak")),
              ]),
              // Data source: live fetch with update time, else the built-in snapshot date.
              ui.text(
                profile.source === "live"
                  ? `${I18n.T("source.live")} · ${I18n.T("dialog.updatedAt", {
                      time: I18n.Date(profile.at, "dateTime"),
                    })}`
                  : `${I18n.T("source.embedded")} · ${I18n.T("dialog.embeddedAt", {
                      date: I18n.Date(EMBEDDED_PROFILE.at, "monthDayYear"),
                    })}`,
                { color: "text-weak" },
              ),
              // Last refresh failure; stays until a refresh succeeds.
              ...(refreshState.tag === "error"
                ? [
                    ui.box({ fill: "status-danger-bg", radius: 8, px: 12, py: 8 }, [
                      ui.text(
                        I18n.T(
                          "dialog.error." + refreshState.code,
                          refreshState.code === "http"
                            ? { status: refreshState.status }
                            : {},
                        ),
                        { color: "status-danger-strong", size: 12, wrap: true },
                      ),
                    ]),
                  ]
                : []),
              // Local peak hours, grouped by identical weekdays.
              ui.col({ gap: 6, w: "full" }, [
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
                ui.text(I18n.T("schedule.utcNote"), { color: "text-weak", size: 12, wrap: true }),
                ui.text(I18n.T("schedule.offPeakNote"), { color: "text-weak", size: 12, wrap: true }),
              ]),
              // Prices per 1M tokens for each model: off-peak and peak columns.
              ui.col({ gap: 6, w: "full" }, [
                ui.text(I18n.T("pricing.title"), { weight: "semibold" }),
                ...profile.models.map((model) =>
                  ui.col({ key: "model-" + model.id, gap: 6, w: "full" }, [
                    ui.text(model.id, { mono: true, weight: "medium" }),
                    ui.col({ gap: 4, w: "full" }, [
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
              // Manual refresh; shows the loader while a fetch is running.
              ui.row({ justify: "end" }, [
                ui.button({
                  text: I18n.T("dialog.refresh"),
                  icon: "refresh",
                  variant: "primary",
                  size: "small",
                  loading: refreshState.tag === "loading",
                  onPress: view.Handler(() => refresh()),
                }),
              ]),
            ]),
          ],
        );
      }),
  });
});
