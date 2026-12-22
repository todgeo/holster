"use strict";

// content-registry.js: dynamic registration from the built content table,
// per-host / paused-host rules, injection into already-open tabs, single
// flight, the webNavigation fallback and the Time Tracker's gate. Also: the
// build emits no static content scripts.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readDist, readRoot, ensureBuilt, event, features, TARGETS } = require("./helpers/extension.js");

ensureBuilt();
const plain = (value) => JSON.parse(JSON.stringify(value));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const WEB = ["http://*/*", "https://*/*"];

/**
 * Loads engine.js + settings-schema.js + content-table.js + content-registry.js of a built target.
 * options: { data, tabs, native = true, failTabs = [] }
 */
function loadRegistry(target, { data = {}, tabs = [], native = true, failTabs = [], sessionData = {}, registered = new Map(), getKeys = false } = {}) {
  const calls = { getRegistered: 0, register: [], unregister: [], executeScript: [], insertCSS: [], diagnostics: [], localReads: [] };
  const scripting = {
    executeScript: async (details) => {
      calls.executeScript.push(plain(details));
      if (failTabs.includes(details.target.tabId)) throw new Error("Cannot access contents of the page");
      return [];
    },
    insertCSS: async (details) => {
      calls.insertCSS.push(plain(details));
      if (failTabs.includes(details.target.tabId)) throw new Error("Cannot access contents of the page");
    },
  };
  if (native) {
    Object.assign(scripting, {
      getRegisteredContentScripts: async () => {
        calls.getRegistered++;
        await tick();
        return [...registered.values()].map((script) => structuredClone(script));
      },
      registerContentScripts: async (scripts) => {
        for (const script of scripts) {
          if (registered.has(script.id)) throw new Error(`Duplicate script ID '${script.id}'`);
          if (!script.matches?.length) throw new Error("matches must be non-empty");
          if (script.excludeMatches && !script.excludeMatches.length) throw new Error("empty excludeMatches");
        }
        for (const script of scripts) registered.set(script.id, structuredClone(script));
        calls.register.push(plain(scripts).map((script) => script.id));
      },
      unregisterContentScripts: async ({ ids }) => {
        for (const id of ids) registered.delete(id);
        calls.unregister.push([...ids]);
      },
    });
  }
  const onChanged = event();
  const chrome = {
    runtime: { onStartup: event() },
    storage: {
      onChanged,
      local: {
        get: async (keys) => {
          calls.localReads.push(keys === null ? null : [...keys].sort());
          if (keys === null) return structuredClone(data);
          return structuredClone(Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]])));
        },
        ...(getKeys ? { getKeys: async () => Object.keys(data) } : {}),
      },
      session: {
        get: async (key) => (key in sessionData ? { [key]: structuredClone(sessionData[key]) } : {}),
        set: async (items) => { Object.assign(sessionData, structuredClone(items)); },
      },
    },
    scripting,
    tabs: {
      query: async () => tabs,
      get: async (id) => tabs.find((tab) => tab.id === id),
    },
    webNavigation: { onCommitted: event() },
  };
  const context = vm.createContext({ chrome, URL });
  context.globalThis = context;
  context.HolsterDiagnostics = { record: (scope, error) => calls.diagnostics.push([scope, String(error?.message || error)]) };
  for (const file of ["engine.js", "shared/settings-schema.js", "background/content-table.js", "background/content-registry.js"]) {
    vm.runInContext(readDist(target, file), context, { filename: file });
  }
  const registry = context.HolsterContentRegistry;
  // Writes storage and fires onChanged like the browser does.
  async function setLocal(items) {
    const changes = Object.fromEntries(Object.keys(items).map((key) => [key, { oldValue: data[key], newValue: items[key] }]));
    Object.assign(data, items);
    onChanged.fire(changes, "local");
    await registry.reconcile();
  }
  return { chrome, registry, registered, calls, data, sessionData, setLocal };
}

const ids = (registered) => [...registered.keys()].sort();

test("the build registers every content script dynamically, the tracker's included", async () => {
  const { DYNAMIC_CONTENT_SCRIPTS } = await features();
  assert.equal(DYNAMIC_CONTENT_SCRIPTS, true);
  for (const target of TARGETS) {
    const manifest = JSON.parse(readDist(target, "manifest.json"));
    assert.equal(manifest.content_scripts, undefined, target);
    assert.ok(manifest.permissions.includes("scripting"), target);
    const context = {};
    new Function("globalThis", readDist(target, "engine.js"))(context);
    assert.equal(context.HolsterBuild.flags.dynamicContentScripts, true, target);
  }
});

test("dark mode ships its stylesheet in the content table (chrome, zen)", () => {
  for (const target of ["chrome", "zen"]) {
    const context = {};
    new Function("globalThis", readDist(target, "background/content-table.js"))(context);
    const row = context.HolsterContentTable.find((entry) => entry.id === "darkmode");
    assert.deepEqual(plain(row.css), ["content/darkmode.css"], target);
    assert.ok(readDist(target, "content/darkmode.css") !== undefined, target);
  }
});

test("defaults register the default-on features with stable ids", async () => {
  const chrome = loadRegistry("chrome");
  await chrome.registry.reconcile();
  assert.deepEqual(ids(chrome.registered), ["gmaps", "jsonformat", "nocookie", "speed", "tracker", "unhook", "viewimage", "xunhook"]
    .map((id) => `holster-${id}`));
  assert.deepEqual(plain(chrome.registered.get("holster-tracker")), {
    id: "holster-tracker", matches: WEB, js: ["time-tracker/content_scripts.js"], runAt: "document_start", allFrames: false,
  });
  const speed = chrome.registered.get("holster-speed");
  assert.equal(speed.allFrames, true);
  assert.equal(speed.runAt, "document_start");
  assert.deepEqual(speed.js, ["engine.js", "content/common.js", "content/vsc.js"]);
  assert.equal("excludeMatches" in speed, false);
  assert.equal(chrome.registered.get("holster-gmaps").runAt, "document_end");

  const zen = loadRegistry("zen");
  await zen.registry.reconcile();
  assert.deepEqual(ids(zen.registered), ["gmaps", "nocookie", "speed", "tracker", "unhook", "xunhook"].map((id) => `holster-${id}`));
  const safari = loadRegistry("safari");
  await safari.registry.reconcile();
  assert.deepEqual(ids(safari.registered), ["gmaps", "jsonformat", "nocookie", "speed", "tracker", "unhook", "xunhook"].map((id) => `holster-${id}`));
  assert.deepEqual(chrome.calls.diagnostics, []);
});

test("global dark mode covers the web except hosts turned off and paused hosts", () => {
  const { registry } = loadRegistry("zen");
  const desired = registry.desiredRegistrations(table("zen"), {
    darkmode_global: true,
    "darkmode_off.example": false,
    "darkmode_on.example": true,
    darkmode_brightness: 90,
    darkmode_skip_dark_sites: true,
    sl_paused_hosts: ["paused.example", "www.youtube.com"],
  });
  const dark = plain(desired.get("holster-darkmode"));
  assert.deepEqual(dark.matches, WEB);
  assert.deepEqual(dark.excludeMatches, ["*://off.example/*", "*://paused.example/*", "*://www.youtube.com/*"]);
  assert.deepEqual(dark.css, ["content/darkmode.css"]);
  assert.equal(dark.js[0], "engine.js");
  // Paused hosts are excluded only where the row could match them.
  assert.deepEqual(plain(desired.get("holster-unhook").excludeMatches), ["*://www.youtube.com/*"]);
  assert.deepEqual(plain(desired.get("holster-xunhook").excludeMatches), []);
});

function table(target) {
  const context = {};
  new Function("globalThis", readDist(target, "background/content-table.js"))(context);
  return context.HolsterContentTable;
}

test("per-host dark mode registers only the hosts turned on when global is off", () => {
  const { registry } = loadRegistry("chrome");
  const desired = registry.desiredRegistrations(table("chrome"), {
    "darkmode_on.example": true,
    "darkmode_also.example": true,
    "darkmode_off.example": false,
    "darkmode_paused.example": true,
    darkmode_brightness: 90,
    "darkmode_Bad Host": true,
    sl_paused_hosts: ["paused.example"],
  });
  const dark = plain(desired.get("holster-darkmode"));
  assert.deepEqual(dark.matches, ["*://also.example/*", "*://on.example/*"]);
  assert.deepEqual(dark.excludeMatches, []);
  assert.equal(registry.desiredRegistrations(table("chrome"), { "darkmode_off.example": false }).has("holster-darkmode"), false);
});

test("Live CSS registers only hosts with CSS; gate off unregisters a feature", async () => {
  const { registry, registered, setLocal, calls } = loadRegistry("safari", {
    data: { "livecss_a.example": "body { color: red }", "livecss_b.example": "  ", "livecss_c.example": 7 },
  });
  await registry.reconcile();
  assert.deepEqual(registered.get("holster-livecss").matches, ["*://a.example/*"]);
  assert.ok(registered.has("holster-nocookie"));

  await setLocal({ nocookie_enabled: false });
  assert.equal(registered.has("holster-nocookie"), false);
  assert.ok(calls.unregister.some((list) => list.includes("holster-nocookie")));

  await setLocal({ sl_paused_hosts: ["a.example"] });
  assert.equal(registered.has("holster-livecss"), false);
  assert.deepEqual(registered.get("holster-speed").excludeMatches, ["*://a.example/*"]);

  await setLocal({ sl_paused_hosts: [] });
  assert.deepEqual(registered.get("holster-livecss").matches, ["*://a.example/*"]);
  assert.equal("excludeMatches" in registered.get("holster-speed"), false);
});

test("unrelated storage changes do not reconcile; registrations of other owners are left alone", async () => {
  const { registry, registered, setLocal, calls, chrome } = loadRegistry("chrome");
  registered.set("someone-else", { id: "someone-else", matches: WEB, js: ["x.js"] });
  await registry.reconcile();
  const before = calls.getRegistered;
  chrome.storage.onChanged.fire({ closed_tabs: { newValue: [] } }, "local");
  chrome.storage.onChanged.fire({ xdim_enabled: { newValue: true } }, "session");
  await tick();
  assert.equal(calls.getRegistered, before);
  assert.ok(registered.has("someone-else"));
  await setLocal({ xdim_enabled: true });
  assert.ok(registered.has("holster-xdim"));
  assert.ok(registered.has("someone-else"));
});

test("enabling a feature injects CSS and JS into matching open tabs, skipping private and restricted pages", async () => {
  const tabs = [
    { id: 1, url: "https://news.example/a" },
    { id: 2, url: "https://secret.example/", incognito: true },
    { id: 3, url: "chrome://settings/" },
    { id: 4, url: "https://off.example/" },
    { id: 5, url: "https://store.example/", discarded: true },
    { id: 6, url: "https://blocked.example/" },
  ];
  const { registry, setLocal, calls } = loadRegistry("chrome", {
    data: { "darkmode_off.example": false }, tabs, failTabs: [6],
  });
  await registry.reconcile();
  calls.executeScript.length = 0;
  calls.insertCSS.length = 0;

  await setLocal({ darkmode_global: true });
  assert.deepEqual(calls.executeScript.map((call) => call.target.tabId), [1, 6]);
  assert.deepEqual(calls.executeScript[0], {
    target: { tabId: 1, allFrames: false },
    files: ["engine.js", "content/common.js", "content/darkmode.js"],
  });
  assert.deepEqual(calls.insertCSS.map((call) => [call.target.tabId, call.files]), [[1, ["content/darkmode.css"]], [6, ["content/darkmode.css"]]]);
  assert.deepEqual(calls.diagnostics, [], "injection errors on restricted pages are ignored");

  // No change, no injection.
  calls.executeScript.length = 0;
  await registry.reconcile();
  assert.deepEqual(calls.executeScript, []);

  // Turning a host back on injects only there.
  await setLocal({ "darkmode_off.example": true });
  assert.deepEqual(calls.executeScript.map((call) => call.target.tabId), [4]);
});

test("first registration injects into open tabs and honours allFrames", async () => {
  const tabs = [{ id: 1, url: "https://www.youtube.com/watch?v=1" }, { id: 2, url: "https://example.com/" }];
  const { registry, calls } = loadRegistry("zen", { tabs });
  await registry.reconcile();
  const byTab = (tabId) => calls.executeScript.filter((call) => call.target.tabId === tabId).map((call) => call.files.at(-1)).sort();
  assert.deepEqual(byTab(1), ["content/nocookie.js", "content/unhook.js", "content/vsc.js", "time-tracker/content_scripts.js"]);
  assert.deepEqual(byTab(2), ["content/nocookie.js", "content/vsc.js", "time-tracker/content_scripts.js"]);
  const speed = calls.executeScript.find((call) => call.files.at(-1) === "content/vsc.js");
  assert.equal(speed.target.allFrames, true);
});

test("reconcile is single-flight", async () => {
  const { registry, calls, registered } = loadRegistry("chrome");
  await Promise.all([registry.reconcile(), registry.reconcile(), registry.reconcile(), registry.reconcile()]);
  // The top-level start-up reconcile plus at most one queued pass.
  assert.ok(calls.getRegistered <= 2, `getRegisteredContentScripts called ${calls.getRegistered} times`);
  assert.ok(registered.has("holster-speed"));
  assert.ok(calls.register.flat().filter((id) => id === "holster-speed").length === 1);
});

test("without registerContentScripts the registry injects from webNavigation.onCommitted", async () => {
  const tabs = [{ id: 1, url: "https://example.com/" }, { id: 2, url: "https://private.example/", incognito: true }];
  const { registry, chrome, calls, sessionData } = loadRegistry("safari", { native: false, tabs });
  assert.equal(registry.native, false);
  assert.equal(chrome.webNavigation.onCommitted.listeners.length, 1);
  await registry.reconcile();
  assert.ok(sessionData.content_registry_fallback.some((entry) => entry.id === "holster-nocookie"));
  calls.executeScript.length = 0;

  chrome.webNavigation.onCommitted.fire({ tabId: 1, frameId: 0, url: "https://example.com/next" });
  chrome.webNavigation.onCommitted.fire({ tabId: 2, frameId: 0, url: "https://private.example/next" });
  chrome.webNavigation.onCommitted.fire({ tabId: 1, frameId: 7, url: "https://frame.example/" });
  for (let i = 0; i < 5; i++) await tick();
  const injected = calls.executeScript.map((call) => [call.target.tabId, call.target.frameIds[0], call.files.at(-1)]).sort();
  assert.deepEqual(injected, [
    [1, 0, "content/jsonformat.js"],
    [1, 0, "content/nocookie.js"],
    [1, 0, "content/vsc.js"],
    [1, 0, "time-tracker/content_scripts.js"],
    [1, 7, "content/vsc.js"],
  ]);
});

test("match patterns follow the extension match-pattern rules used by the table", () => {
  const { registry } = loadRegistry("chrome");
  assert.equal(registry.patternMatches("*://x.com/*", "https://x.com/home"), true);
  assert.equal(registry.patternMatches("*://x.com/*", "https://mobile.x.com/home"), false);
  assert.equal(registry.patternMatches("*://*.example.com/*", "http://a.b.example.com/"), true);
  assert.equal(registry.patternMatches("https://*/*", "http://a.example/"), false);
  assert.equal(registry.patternMatches("*://*/*", "file:///etc/hosts"), false);
  assert.equal(registry.patternMatches("*://a.example/*", "not a url"), false);
});

test("a worker restarted in the same browser session keeps its registrations without reconciling", async () => {
  const sessionData = {};
  const registered = new Map();
  const first = loadRegistry("chrome", { sessionData, registered });
  await first.registry.reconcile();
  await tick();
  assert.ok(registered.has("holster-speed"));
  assert.match(sessionData.content_registry_synced, /^chrome@/);

  const again = loadRegistry("chrome", { sessionData, registered });
  await tick(); await tick();
  assert.equal(again.calls.getRegistered, 0, "no registration work on wake-up");
  assert.deepEqual(again.calls.localReads, [], "no storage read on wake-up");

  // A new browser session (empty session storage) reconciles again.
  const fresh = loadRegistry("chrome", { registered });
  await tick(); await tick();
  assert.ok(fresh.calls.getRegistered > 0);
});

test("with storage.getKeys the registry reads only the keys it depends on", async () => {
  const data = { "livecss_a.example": "p{}", __timer__PERIOD20260101: { big: true }, nocookie_enabled: false, unrelated: 1 };
  const { registry, calls } = loadRegistry("chrome", { data, getKeys: true });
  await registry.reconcile();
  assert.deepEqual(calls.localReads.at(-1), ["livecss_a.example", "nocookie_enabled"]);
});

test("editing Live CSS does not reconcile; adding or clearing a site's CSS does", async () => {
  const { registry, chrome, calls } = loadRegistry("chrome", { data: { "livecss_a.example": "p { color: red }" } });
  await registry.reconcile();
  const before = calls.getRegistered;
  const change = (oldValue, newValue) => chrome.storage.onChanged.fire({ "livecss_a.example": { oldValue, newValue } }, "local");
  change("p { color: red }", "p { color: blue }");
  await tick(); await tick();
  assert.equal(calls.getRegistered, before, "a CSS edit changes no registration");
  change("p { color: blue }", "");
  await tick(); await tick();
  assert.equal(calls.getRegistered, before + 1, "clearing the CSS unregisters the site");
  change(undefined, "p {}");
  await tick(); await tick();
  assert.equal(calls.getRegistered, before + 2, "new CSS registers the site");
});

const LIMIT = "__holster_tt4b__LIMIT";
const rule = (enabled, usage = {}) => ({ i: 1, n: "News", c: ["news.example"], t: 600, e: enabled, l: false, ad: false, r: usage });

test("the tracker ignores paused hosts and stays while tracking, a limit rule or a focus session needs it", async () => {
  const tabs = [{ id: 1, url: "https://news.example/" }, { id: 2, url: "https://secret.example/", incognito: true }];
  for (const target of TARGETS) {
    const { registry, registered, setLocal, calls } = loadRegistry(target, { data: { sl_paused_hosts: ["news.example"] }, tabs });
    await registry.reconcile();
    assert.equal("excludeMatches" in registered.get("holster-tracker"), false, `${target}: tracking continues on paused hosts`);
    assert.deepEqual(plain(registered.get("holster-speed").excludeMatches), ["*://news.example/*"], target);
    const tracker = () => registered.has("holster-tracker");

    await setLocal({ __holster_tt4b_paused: true });
    assert.equal(tracker(), false, `${target}: tracking paused, nothing else needs the script`);
    await setLocal({ [LIMIT]: { 1: rule(false) } });
    assert.equal(tracker(), false, `${target}: a disabled rule blocks nothing`);

    calls.executeScript.length = 0;
    await setLocal({ [LIMIT]: { 1: rule(true) } });
    assert.ok(tracker(), `${target}: an enabled limit rule`);
    assert.deepEqual(calls.executeScript, [{ target: { tabId: 1, allFrames: false }, files: ["time-tracker/content_scripts.js"] }],
      `${target}: open tabs get the script, private tabs do not`);
    await setLocal({ [LIMIT]: {} });
    assert.equal(tracker(), false, target);

    await setLocal({ __holster_tt4b_focus_active: true });
    assert.ok(tracker(), `${target}: a running or paused focus session`);
    await setLocal({ __holster_tt4b_focus_active: false });
    assert.equal(tracker(), false, target);
    await setLocal({ __holster_tt4b_paused: false });
    assert.ok(tracker(), `${target}: tracking resumed`);
    assert.deepEqual(calls.diagnostics, [], target);
  }
});

test("limit usage updates do not reconcile; enabling or removing the last enabled rule does", async () => {
  const { registry, chrome, calls, registered } = loadRegistry("chrome", {
    data: { __holster_tt4b_paused: true, [LIMIT]: { 1: rule(true) } },
  });
  await registry.reconcile();
  assert.ok(registered.has("holster-tracker"));
  const before = calls.getRegistered;
  const change = (oldValue, newValue) => chrome.storage.onChanged.fire({ [LIMIT]: { oldValue, newValue } }, "local");
  change({ 1: rule(true) }, { 1: rule(true, { 20261222: { m: 60000, c: 3 } }) });
  await tick(); await tick();
  assert.equal(calls.getRegistered, before, "time spent on a limited site changes no registration");
  change({ 1: rule(true) }, { 1: rule(false) });
  await tick(); await tick();
  assert.equal(calls.getRegistered, before + 1, "disabling the only rule reconciles");
});

test("the tracker script guards against a second instance and publishes focus sessions", () => {
  const index = readRoot("vendor/time-tracker-4-browser/src/content-script/index.ts");
  const guard = index.indexOf("if (getOrSetFlag()) return");
  assert.ok(guard > 0 && guard < index.indexOf("new NormalTracker("), "the injection guard runs before the tracker starts");
  assert.equal(index.split("if (getOrSetFlag())").length - 1, 1, "one guard");
  const holder = readRoot("vendor/time-tracker-4-browser/src/background/service/focus/holder.ts");
  assert.match(holder, /const FOCUS_ACTIVE_KEY = '__holster_tt4b_focus_active'/);
  for (const method of ["async #init()", "async start(", "async stop()", "async #handleAlarmTick()"]) {
    const body = holder.slice(holder.indexOf(method), holder.indexOf("\n    }\n", holder.indexOf(method)));
    assert.match(body, /#publishAlive\(\)/, method);
  }
  for (const target of TARGETS) assert.match(readDist(target, "time-tracker/background.js"), /__holster_tt4b_focus_active/, target);
});
