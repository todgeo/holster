"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readRoot, readDist, ensureBuilt, event, features } = require("./helpers/extension.js");

ensureBuilt();

// Background scripts of a built edition, in load order.
function backgroundScripts(target) {
  if (target === "zen") return JSON.parse(readDist("zen", "manifest.json")).background.scripts;
  return [...readDist(target, "background.js").matchAll(/^\s+"([^"]+)",$/gm)].map((match) => match[1]);
}

// Loads every background script except the third-party tracker into one context.
function loadBackground(target, chrome) {
  const context = vm.createContext({ chrome, URL, Date, Promise, Error, TypeError });
  context.globalThis = context;
  for (const file of backgroundScripts(target).filter((name) => !name.startsWith("time-tracker/"))) {
    vm.runInContext(readDist(target, file), context, { filename: file });
  }
  return context;
}

function runtime() {
  return {
    id: "holster-test",
    getURL: (file = "") => `safari-test://holster/${file}`,
    onMessage: event(),
    onInstalled: event(),
    onStartup: event(),
  };
}

// APIs every edition's background uses (content-registry.js needs storage,
// scripting and tabs.query).
function baseApis(local = {}) {
  return {
    storage: {
      onChanged: event(),
      local: { get: async () => ({}), ...local },
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    },
    scripting: {
      getRegisteredContentScripts: async () => [],
      registerContentScripts: async () => {},
      unregisterContentScripts: async () => {},
      executeScript: async () => [],
      insertCSS: async () => {},
    },
  };
}

function send(chrome, message, sender = { id: "holster-test", url: "safari-test://holster/popup.html" }) {
  return new Promise((resolve) => {
    const handled = chrome.runtime.onMessage.listeners.map((listener) => listener(message, sender, resolve));
    if (!handled.includes(true)) resolve("unhandled");
  });
}

test("every edition loads its background in the planned order", async () => {
  const { CORE_BACKGROUND, LATE_BACKGROUND, featuresFor, featureBackground } = await features();
  for (const target of ["chrome", "safari", "zen"]) {
    assert.deepEqual(backgroundScripts(target), [
      ...CORE_BACKGROUND,
      ...featuresFor(target).flatMap((feature) => featureBackground(feature, target)),
      ...LATE_BACKGROUND,
    ], target);
  }
});

test("Safari background does not touch APIs of features it does not include", () => {
  // No tab listeners, alarms, webRequest or contentSettings mocks: loading must not access them.
  const chrome = { runtime: runtime(), ...baseApis(), tabs: { query: async () => [] } };
  loadBackground("safari", chrome);
  assert.equal(chrome.runtime.onMessage.listeners.length, 1);
  assert.equal(chrome.runtime.onInstalled.listeners.length, 2, "purge and first run");
});

test("the message router only answers Holster's own pages", async () => {
  const chrome = { runtime: runtime(), ...baseApis(), tabs: { query: async () => [] } };
  const context = loadBackground("safari", chrome);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(context.HolsterDiagnostics.snapshot().length, 0);
  context.HolsterDiagnostics.record("test", new Error("recorded"));
  const response = await send(chrome, { type: "diagnostics:get" });
  assert.equal(response.entries.length, 1);
  assert.equal(await send(chrome, { type: "diagnostics:get" }, { id: "other", url: "safari-test://holster/popup.html" }), "unhandled");
  assert.equal(await send(chrome, { type: "diagnostics:get" }, { id: "holster-test", url: "https://evil.example/" }), "unhandled");
  assert.equal(await send(chrome, { type: "settings:import", payload: {} }), "unhandled");
  assert.equal(await send(chrome, { namespace: "holster-time-tracker", code: "x" }), "unhandled");
  assert.deepEqual({ ...(await send(chrome, { type: "diagnostics:clear" })) }, { ok: true });
  // No declarativeNetRequest in this mock: the DNR backend reports why it is unavailable.
  const jstoggle = await send(chrome, { type: "jstoggle:get", host: "example.com" });
  assert.equal(jstoggle.supported, false);
  assert.match(jstoggle.reason, /declarativeNetRequest/);
});

test("Chrome JavaScript toggle uses contentSettings for both schemes", async () => {
  const settings = {};
  const javascript = {
    get: (details, callback) => callback({ setting: settings[details.primaryUrl] || "allow" }),
    set: (details, callback) => { settings[details.primaryPattern] = details.setting; callback(); },
  };
  const chrome = {
    runtime: { ...runtime(), lastError: undefined },
    ...baseApis(),
    contentSettings: { javascript },
    tabs: { onActivated: event(), onUpdated: event(), onCreated: event(), onRemoved: event(), onReplaced: event(), query: async () => [] },
    alarms: { create() {}, onAlarm: event() },
    webNavigation: { onBeforeNavigate: event() },
    webRequest: { onBeforeRedirect: event(), onCompleted: event() },
  };
  loadBackground("chrome", chrome);
  assert.deepEqual({ ...(await send(chrome, { type: "jstoggle:get", host: "example.com" })) }, { supported: true, enabled: true });
  await send(chrome, { type: "jstoggle:set", host: "example.com", enabled: false });
  assert.deepEqual(settings, { "https://example.com/*": "block", "http://example.com/*": "block" });
  assert.deepEqual({ ...(await send(chrome, { type: "jstoggle:get", host: "example.com" })) }, { supported: true, enabled: false });
  const invalid = await send(chrome, { type: "jstoggle:set", host: "bad host/*", enabled: false });
  assert.equal(invalid.ok, false);
});

test("install/update purges every deleted-feature key, writes no defaults and marks only a new install", async () => {
  const PURGED = ["ai_provider", "ai_length", "ai_model_openai", "ai_model_anthropic", "ai_model_xai",
    "ai_key_openai", "ai_key_anthropic", "ai_key_xai", "acr_host", "acr_key", "acr_secret", "music_history"];
  for (const target of ["chrome", "safari", "zen"]) {
    const removed = { local: [], session: [] };
    const written = [];
    const apis = baseApis();
    const chrome = {
      runtime: runtime(),
      ...apis,
      storage: {
        onChanged: event(),
        local: {
          remove: async (keys) => { removed.local.push(...keys); },
          get: (keys, callback) => (callback ? callback({}) : Promise.resolve({})),
          set: async (value) => { written.push(value); },
        },
        session: { remove: async (keys) => { removed.session.push(...keys); } },
      },
      tabs: { onActivated: event(), onUpdated: event(), onCreated: event(), onRemoved: event(), onReplaced: event(), query: async () => [] },
      alarms: { create() {}, onAlarm: event() },
      webNavigation: { onBeforeNavigate: event() },
      webRequest: { onBeforeRedirect: event(), onCompleted: event() },
    };
    loadBackground(target, chrome);
    chrome.runtime.onInstalled.fire({ reason: "update", previousVersion: "2.5.0" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const area of ["local", "session"]) {
      assert.deepEqual([...removed[area]].sort(), [...PURGED].sort(), `${target} ${area}`);
    }
    // Readers apply their own defaults; an update writes nothing.
    assert.deepEqual(written, [], target);
    // A new installation only marks its Welcome panel.
    chrome.runtime.onInstalled.fire({ reason: "install" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(JSON.parse(JSON.stringify(written)), [{ first_run_pending: true }], target);
  }
});

test("tracker ignores sleep gaps and unfocused browser windows", () => {
  const tracker = readRoot("vendor/time-tracker-4-browser/src/content-script/tracker/normal/index.ts");
  const server = readRoot("vendor/time-tracker-4-browser/src/background/track-server/normal.ts");
  assert.match(tracker, /interval > INTERVAL \* 2/);
  assert.match(server, /if \(await windowNotFocused\(windowId\)\) return/);
  assert.match(server, /if \(!active\) return/);
  assert.match(server, /!tab \|\| tab\.incognito/);
  assert.match(server, /return !window\?\.focused/);
});

test("tracker storage, messages, and alarms are namespaced", () => {
  assert.match(readRoot("vendor/time-tracker-4-browser/src/api/sw/common.ts"), /holster-time-tracker/);
  assert.match(readRoot("vendor/time-tracker-4-browser/src/api/chrome/runtime.ts"), /holster-time-tracker/);
  assert.match(readRoot("vendor/time-tracker-4-browser/src/background/alarm-manager.ts"), /holster-tt4b-/);
  assert.match(readRoot("vendor/time-tracker-4-browser/src/content-script/tracker/normal/pause/manual-pause-detector.ts"), /__holster_tt4b_paused/);
});

// Background of an edition with scripting.insertCSS/removeCSS recorded.
function pageCssBackground(target, local) {
  const sessionData = {};
  const css = [];
  const chrome = {
    runtime: runtime(),
    ...baseApis({ get: async (keys) => Object.fromEntries([].concat(keys ?? []).filter((key) => key in local).map((key) => [key, local[key]])) }),
    tabs: { query: async () => [], onRemoved: event(), onReplaced: event() },
  };
  chrome.storage.session = {
    get: async (key) => (key in sessionData ? { [key]: structuredClone(sessionData[key]) } : {}),
    set: async (items) => { Object.assign(sessionData, structuredClone(items)); },
  };
  chrome.scripting.insertCSS = async (details) => { css.push(["insert", JSON.parse(JSON.stringify(details))]); };
  chrome.scripting.removeCSS = async (details) => { css.push(["remove", JSON.parse(JSON.stringify(details))]); };
  loadBackground(target, chrome);
  return { chrome, css, sessionData };
}

const page = (url, tabId = 4, frameId = 0) => ({ id: "holster-test", url, tab: { id: tabId }, frameId });

test("Live CSS is inserted by the background into the asking frame and swapped on edits", async () => {
  const local = { "livecss_example.com": "p { color: red }" };
  const { chrome, css, sessionData } = pageCssBackground("safari", local);
  const target = { tabId: 4, frameIds: [0] };
  assert.deepEqual({ ...(await send(chrome, { type: "livecss:apply" }, page("https://example.com/a"))) }, { ok: true, applied: true });
  assert.deepEqual(css, [["insert", { target, css: "p { color: red }" }]]);

  local["livecss_example.com"] = "p { color: blue }";
  await send(chrome, { type: "livecss:apply", css: "body { display: none }" }, page("https://example.com/a"));
  assert.deepEqual(css.slice(1), [
    ["remove", { target, css: "p { color: red }" }],
    ["insert", { target, css: "p { color: blue }" }],
  ], "the stored CSS is used, never CSS from the message");

  local.sl_paused_hosts = ["example.com"];
  assert.equal((await send(chrome, { type: "livecss:apply" }, page("https://example.com/a"))).applied, false);
  assert.deepEqual(css.at(-1), ["remove", { target, css: "p { color: blue }" }]);
  assert.deepEqual(sessionData.applied_livecss_sheets, {});
});

test("content-script routes refuse extension pages, other extensions and non-web frames", async () => {
  const { chrome, css } = pageCssBackground("safari", { "livecss_example.com": "p {}" });
  assert.equal(await send(chrome, { type: "livecss:apply" }), "unhandled", "the popup is not a content script");
  assert.equal(await send(chrome, { type: "livecss:apply" }, { ...page("https://example.com/"), id: "other" }), "unhandled");
  assert.equal(await send(chrome, { type: "livecss:apply" }, page("file:///etc/passwd")), "unhandled");
  assert.equal(await send(chrome, { type: "livecss:apply" }, { id: "holster-test", url: "https://example.com/" }), "unhandled");
  // Extension-page routes stay closed to content scripts.
  assert.equal(await send(chrome, { type: "diagnostics:get" }, page("https://example.com/")), "unhandled");
  assert.deepEqual(css, []);
});

test("the cookie-banner sheet is inserted and removed only in the asking frame", async () => {
  const { chrome, css } = pageCssBackground("safari", {});
  await send(chrome, { type: "nocookie:css", hide: true }, page("https://news.example/", 9, 3));
  await send(chrome, { type: "nocookie:css", hide: false }, page("https://news.example/", 9, 3));
  assert.deepEqual(css, [
    ["insert", { target: { tabId: 9, frameIds: [3] }, files: ["content/nocookie.css"] }],
    ["remove", { target: { tabId: 9, frameIds: [3] }, files: ["content/nocookie.css"] }],
  ]);
});
