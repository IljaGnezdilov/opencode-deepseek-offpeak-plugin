"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("module");

const INIT_PATH = path.join(__dirname, "..", "gui", "init.js");
const GOOD_MARKDOWN = fs.readFileSync(path.join(__dirname, "fixtures", "pricing.md"), "utf8");

/** Lets queued promise continuations and host frame tasks settle. */
function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Loads gui/init.js against a mocked host runtime.
 *
 * `setNotifiesOwnWindow` models two Store behaviours: true when `Set` calls the
 * local `Changed` listeners, false when it does not (the real runtime must not
 * rely on either case for the plugin's own refresh).
 *
 * With `fetchMode: "deferred"`, every Http.FetchAsync call stays pending until
 * the test resolves it through `settleFetch(index, response)`.
 *
 * @param {{
 *   ok?: boolean,
 *   status?: number,
 *   setNotifiesOwnWindow?: boolean,
 *   text?: string,
 *   utcOffsetSeconds?: number,
 *   fetchMode?: "deferred",
 * }} [options]
 */
function createHarness(options = {}) {
  let version = 0;
  let fires = 0;
  let dialog = null;
  let stored = null;
  const utcOffsetSeconds = options.utcOffsetSeconds ?? 10800;
  /** @type {Array<(value: unknown) => void>} */
  const changedListeners = [];
  /** @type {Array<{ key: string, args?: Record<string, unknown> }>} */
  const translations = [];
  /** @type {Array<(response: ReturnType<typeof harnessResponse>) => void>} */
  const pendingFetches = [];
  let fetchCount = 0;

  const ui = new Proxy(
    {},
    {
      get: (_target, name) => (props, children) => ({ name, props, children }),
    },
  );

  const setup = (() => {
    let captured = null;
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      if (request === "@opencode/plugin") {
        return {
          defineWindow: (fn) => {
            captured = fn;
            return {};
          },
        };
      }
      if (request === "@opencode/ui") return ui;
      return originalLoad.call(this, request, parent, isMain);
    };
    delete require.cache[INIT_PATH];
    try {
      require(INIT_PATH);
    } finally {
      Module._load = originalLoad;
    }
    if (captured === null) throw new Error("gui/init.js did not define a window");
    return captured;
  })();

  const store = {
    Get: () => stored,
    Set: (value) => {
      const serialized = JSON.stringify(value);
      if (serialized === JSON.stringify(stored)) return;
      stored = JSON.parse(serialized);
      if (options.setNotifiesOwnWindow === true) {
        for (const listener of changedListeners) listener(stored);
      }
    },
    Version: () => 0,
    Changed: { Connect: (listener) => changedListeners.push(listener) },
  };

  const ctx = {
    options: {},
    CreateSignal: () => ({
      Fire: () => {
        version++;
        fires++;
      },
      Version: () => version,
    }),
    GetService: (name) => {
      if (name === "System") {
        return { Now: () => 1797835757578, UtcOffset: () => utcOffsetSeconds };
      }
      if (name === "I18n") {
        return {
          Changed: { Connect() {} },
          T: (key, args) => {
            translations.push({ key, args });
            return key;
          },
          Number: (value) => String(value),
          Date: () => "DATE",
        };
      }
      if (name === "Dialog") return { Open() {} };
      if (name === "Http") {
        return {
          FetchAsync: () => {
            if (options.fetchMode === "deferred") {
              const index = fetchCount++;
              return new Promise((resolve) => {
                pendingFetches[index] = resolve;
              });
            }
            return Promise.resolve(harnessResponse(options));
          },
        };
      }
      if (name === "Store") return { Value: () => store };
      throw new Error("unexpected service: " + name);
    },
    AddSlot: () => {},
    AddDialog: (capturedDialog) => {
      dialog = capturedDialog;
    },
    Disposing: { Connect() {} },
  };

  const originalTask = global.task;
  global.task = {
    spawn: (callback, ...args) => {
      Promise.resolve()
        .then(() => callback(...args))
        .catch(() => {});
      return {};
    },
    cancel: () => {},
    delay: () => ({}),
  };

  let setupError = null;
  try {
    setup(ctx);
  } catch (error) {
    setupError = error;
    global.task = originalTask;
  }

  return {
    setupError,
    /** Number of times the window redraw signal fired. */
    fires: () => fires,
    /** Every I18n.T call recorded while rendering, in order. */
    translations: () => translations,
    /** Resolves a deferred fetch with the described response. */
    settleFetch: (index, response = {}) => {
      const resolve = pendingFetches[index];
      if (!resolve) throw new Error("no pending fetch at index " + index);
      pendingFetches[index] = undefined;
      resolve(harnessResponse(response));
    },
    /** Delivers a Changed notification carrying the currently stored profile. */
    notifyStoreChanged: () => {
      const value = stored === null ? null : JSON.parse(JSON.stringify(stored));
      for (const listener of changedListeners) listener(value);
    },
    /** Rebuilds the dialog through a plain render memo. */
    renderDialog: () =>
      dialog.render({
        Memo: (_key, _version, build) => build(),
        Handler: (handler) => handler,
      }),
    /** Restores the real task library once the test drained the mock tasks. */
    close: () => {
      global.task = originalTask;
    },
  };
}

/** Builds the Http response under test. */
function harnessResponse(options) {
  if (options.ok === false) return { ok: false, status: options.status ?? 0, text: options.text ?? "" };
  return { ok: true, status: 200, text: options.text ?? GOOD_MARKDOWN };
}

/** All nodes in the returned UI tree, depth first. */
function collectNodes(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, out);
    return out;
  }
  if (node === null || typeof node !== "object") return out;
  out.push(node);
  collectNodes(node.children, out);
  return out;
}

/** Every string inside a UI tree: node props, children and nested objects. */
function collectStrings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, out);
  else if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value)) collectStrings(value[key], out);
  }
  return out;
}

function refreshButton(tree) {
  return collectNodes(tree).find((node) => node.name === "button" && node.props.text === "dialog.refresh");
}

/** Every local schedule range endpoint requested by the rendered dialog. */
function renderedRangeEndpoints(harness) {
  return harness
    .translations()
    .filter((call) => call.key === "schedule.range")
    .flatMap((call) => [call.args.from, call.args.to]);
}

test("refresh: a successful fetch applies the profile when Store.Set does not notify this window", async () => {
  const harness = createHarness();
  try {
    assert.equal(harness.setupError, null);
    await flush();

    const tree = harness.renderDialog();
    assert.equal(refreshButton(tree).props.loading, false);
    assert.ok(collectStrings(tree).join("\n").includes("source.live"));
    // Two fires: refresh start (loading) and applying the fetched profile.
    assert.equal(harness.fires(), 2);
  } finally {
    harness.close();
  }
});

test("refresh: a successful fetch applies the profile when Store.Set notifies synchronously", async () => {
  const harness = createHarness({ setNotifiesOwnWindow: true });
  try {
    assert.equal(harness.setupError, null);
    await flush();

    const tree = harness.renderDialog();
    assert.equal(refreshButton(tree).props.loading, false);
    assert.ok(collectStrings(tree).join("\n").includes("source.live"));
    assert.equal(harness.fires(), 2);
  } finally {
    harness.close();
  }
});

test("refresh: a delayed store notification about our own write does not re-apply the profile", async () => {
  const harness = createHarness();
  try {
    assert.equal(harness.setupError, null);
    await flush();
    assert.equal(harness.fires(), 2);

    harness.notifyStoreChanged();

    assert.equal(harness.fires(), 2);
    const tree = harness.renderDialog();
    assert.equal(refreshButton(tree).props.loading, false);
    assert.ok(collectStrings(tree).join("\n").includes("source.live"));
  } finally {
    harness.close();
  }
});

test("refresh: a failed fetch stops loading and shows the error banner", async () => {
  const harness = createHarness({ ok: false, status: 500 });
  try {
    assert.equal(harness.setupError, null);
    await flush();

    const tree = harness.renderDialog();
    assert.equal(refreshButton(tree).props.loading, false);
    assert.ok(collectStrings(tree).includes("dialog.error.http"));
    // Two fires: refresh start (loading) and recording the failure.
    assert.equal(harness.fires(), 2);
  } finally {
    harness.close();
  }
});

test("refresh: a network failure shows the network error banner", async () => {
  const harness = createHarness({ ok: false, status: 0 });
  try {
    assert.equal(harness.setupError, null);
    await flush();

    const tree = harness.renderDialog();
    assert.equal(refreshButton(tree).props.loading, false);
    assert.ok(collectStrings(tree).includes("dialog.error.network"));
  } finally {
    harness.close();
  }
});

test("refresh: a pricing page without the model table shows the parse error banner", async () => {
  const harness = createHarness({ text: "just some text" });
  try {
    assert.equal(harness.setupError, null);
    await flush();

    const tree = harness.renderDialog();
    assert.equal(refreshButton(tree).props.loading, false);
    assert.ok(collectStrings(tree).includes("dialog.error.parse"));
  } finally {
    harness.close();
  }
});

test("refresh: the dialog schedule uses the host UTC offset (UTC+3)", async () => {
  const harness = createHarness({ utcOffsetSeconds: 10800 });
  try {
    assert.equal(harness.setupError, null);
    await flush();

    harness.renderDialog();
    const endpoints = renderedRangeEndpoints(harness);
    for (const time of ["04:00", "07:00", "09:00", "13:00"]) {
      assert.ok(endpoints.includes(time), "missing local range endpoint " + time);
    }
    for (const time of ["01:00", "06:00", "10:00"]) {
      assert.ok(!endpoints.includes(time), "unexpected UTC endpoint " + time);
    }
  } finally {
    harness.close();
  }
});

test("refresh: the dialog schedule uses the host UTC offset (UTC)", async () => {
  const harness = createHarness({ utcOffsetSeconds: 0 });
  try {
    assert.equal(harness.setupError, null);
    await flush();

    harness.renderDialog();
    const endpoints = renderedRangeEndpoints(harness);
    for (const time of ["01:00", "04:00", "06:00", "10:00"]) {
      assert.ok(endpoints.includes(time), "missing UTC range endpoint " + time);
    }
    for (const time of ["09:00", "13:00"]) {
      assert.ok(!endpoints.includes(time), "unexpected shifted endpoint " + time);
    }
  } finally {
    harness.close();
  }
});

test("refresh: the button shows loading while the request is in flight", async () => {
  const harness = createHarness({ fetchMode: "deferred" });
  try {
    assert.equal(harness.setupError, null);
    await flush();
    // Resolve the background fetch started on window open.
    harness.settleFetch(0, {});
    await flush();

    const tree = harness.renderDialog();
    assert.equal(refreshButton(tree).props.loading, false);
    assert.ok(collectStrings(tree).join("\n").includes("source.live"));

    refreshButton(tree).props.onPress();
    const loadingTree = harness.renderDialog();
    assert.equal(refreshButton(loadingTree).props.loading, true);

    await flush();
    harness.settleFetch(1, {});
    await flush();

    const doneTree = harness.renderDialog();
    assert.equal(refreshButton(doneTree).props.loading, false);
    assert.ok(collectStrings(doneTree).join("\n").includes("source.live"));
  } finally {
    harness.close();
  }
});

test("refresh: a stale failed response does not show an error over a newer refresh", async () => {
  const harness = createHarness({ fetchMode: "deferred" });
  try {
    assert.equal(harness.setupError, null);
    await flush();
    harness.settleFetch(0, {});
    await flush();

    const tree = harness.renderDialog();
    refreshButton(tree).props.onPress();
    refreshButton(tree).props.onPress();
    await flush();

    // The first refresh answers with HTTP 500, then the second one succeeds.
    harness.settleFetch(1, { ok: false, status: 500 });
    await flush();
    const afterStale = harness.renderDialog();
    assert.ok(!collectStrings(afterStale).some((s) => s.startsWith("dialog.error.")));

    harness.settleFetch(2, {});
    await flush();
    const doneTree = harness.renderDialog();
    assert.equal(refreshButton(doneTree).props.loading, false);
    assert.ok(collectStrings(doneTree).join("\n").includes("source.live"));
    assert.ok(!collectStrings(doneTree).some((s) => s.startsWith("dialog.error.")));
  } finally {
    harness.close();
  }
});
