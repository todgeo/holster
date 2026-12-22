"use strict";

// Tab Cleaner: decisions from tab.lastAccessed, close vs discard, skip rules,
// alarm handling and the popup's action selector / favicons.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const { readRoot, event, loadPopup, settle } = require("./helpers/extension.js");

const plain = (value) => JSON.parse(JSON.stringify(value));
const NOW = 1_800_000_000_000;
const MIN = 60 * 1000;

function loadCleaner({ data = {}, tabs = [], alarm = null, draft = async () => false, afterCheck } = {}) {
  const calls = { asked: [], removed: [], discarded: [], writes: [], alarmsCreated: [], alarmsCleared: [] };
  const chrome = {
    tabs: {
      query: async () => tabs,
      remove: async (id) => { calls.removed.push(id); },
      discard: async (id) => {
        calls.discarded.push(id);
        if (id === 666) throw new Error("cannot discard");
      },
    },
    runtime: { onInstalled: event() },
    scripting: {
      executeScript: async ({ target, func }) => {
        assert.equal(target.allFrames, true);
        assert.equal(typeof func, "function");
        calls.asked.push(target.tabId);
        const result = await draft(target.tabId);
        afterCheck?.(tabs);
        return [{ frameId: 0, result: false }, { frameId: 3, result }];
      },
    },
    alarms: {
      get: async (name) => (alarm && alarm.name === name ? alarm : undefined),
      create: (name, info) => { calls.alarmsCreated.push([name, info]); alarm = { name }; },
      clear: async (name) => { calls.alarmsCleared.push(name); if (alarm?.name === name) alarm = null; return true; },
      onAlarm: event(),
    },
    storage: {
      onChanged: event(),
      local: {
        get: async (keys) => Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])),
        set: async (value) => { calls.writes.push(value); Object.assign(data, value); },
      },
    },
  };
  const context = vm.createContext({ chrome, URL, setTimeout: (fn) => setTimeout(fn, 5), clearTimeout });
  context.globalThis = context;
  vm.runInContext(readRoot("src/background/tab-cleaner.js"), context);
  return { chrome, calls, cleaner: context.HolsterTabCleaner, data };
}

const settings = (overrides = {}) => ({ enabled: true, timeoutMin: 5, exclusions: [], action: "discard", ...overrides });
const tab = (id, fields = {}) => ({ id, windowId: 1, active: false, lastAccessed: NOW - 10 * MIN, url: `https://site${id}.example/`, ...fields });

test("tab cleaner decides from tab.lastAccessed and skips tabs without it", () => {
  const { cleaner } = loadCleaner();
  const tabs = [
    tab(1, { active: true }),
    tab(2),
    tab(3, { lastAccessed: NOW - 2 * MIN }),
    tab(4, { lastAccessed: undefined }),
    tab(5, { lastAccessed: NOW - 5 * MIN }),
  ];
  assert.deepEqual(plain(cleaner.selectTabs(tabs, settings(), NOW).map((t) => t.id)), [2, 5]);
});

test("tab cleaner never touches active, pinned, audible, private, excluded or last-in-window tabs", () => {
  const { cleaner } = loadCleaner();
  const tabs = [
    tab(1, { active: true }),
    tab(2, { pinned: true }),
    tab(3, { audible: true }),
    tab(4, { incognito: true }),
    tab(5, { url: "https://keep.example/x" }),
    tab(6, { url: "https://www.keep.example/x" }),
    tab(7, { url: "https://notkeep.example/x" }),
    tab(8, { windowId: 2 }),
    tab(9),
  ];
  const chosen = cleaner.selectTabs(tabs, settings({ exclusions: ["keep.example"] }), NOW).map((t) => t.id);
  assert.deepEqual(plain(chosen), [7, 9]);
});

test("closing keeps one tab per window; discarding does not reduce the count", () => {
  const { cleaner } = loadCleaner();
  // A window whose tabs are all inactive (e.g. a background window).
  const tabs = [tab(1, { windowId: 3 }), tab(2, { windowId: 3 }), tab(3, { windowId: 3 })];
  assert.deepEqual(plain(cleaner.selectTabs(tabs, settings({ action: "close" }), NOW).map((t) => t.id)), [1, 2]);
  assert.deepEqual(plain(cleaner.selectTabs(tabs, settings({ action: "discard" }), NOW).map((t) => t.id)), [1, 2, 3]);
});

test("discard mode skips tabs that are already discarded or not auto-discardable", () => {
  const { cleaner } = loadCleaner();
  const tabs = [tab(1, { active: true }), tab(2, { discarded: true }), tab(3, { autoDiscardable: false }), tab(4)];
  assert.deepEqual(plain(cleaner.selectTabs(tabs, settings({ action: "discard" }), NOW).map((t) => t.id)), [4]);
  assert.deepEqual(plain(cleaner.selectTabs(tabs, settings({ action: "close" }), NOW).map((t) => t.id)), [2, 3, 4]);
});

test("settings are validated with safe defaults", () => {
  const { cleaner } = loadCleaner();
  assert.deepEqual(plain(cleaner.settingsFrom({})), settings({ enabled: false, timeoutMin: 30 }), "off until switched on");
  assert.deepEqual(plain(cleaner.settingsFrom({ enabled: false, timeoutMin: 0, exclusions: ["A.example", 3], tabcleaner_action: "discard" })),
    settings({ enabled: false, timeoutMin: 30, exclusions: ["a.example"], action: "discard" }));
  assert.equal(cleaner.settingsFrom({ timeoutMin: 99999 }).timeoutMin, 1440);
  assert.equal(cleaner.settingsFrom({ tabcleaner_action: "explode" }).action, "discard", "unknown values fall back to discarding");
  assert.equal(cleaner.settingsFrom({}).action, "discard", "discarding is the default");
  assert.equal(cleaner.settingsFrom({ tabcleaner_action: "close" }).action, "close");
});

test("close action logs http(s) tabs once in closed_tabs and removes them", async () => {
  const old = Date.now() - 30 * MIN;
  const tabs = [
    tab(1, { active: true }),
    tab(2, { lastAccessed: old, title: "Two" }),
    tab(3, { lastAccessed: old, url: "chrome://settings/" }),
  ];
  const previous = [{ url: "https://earlier.example/", title: "Earlier", time: 1 }];
  const { chrome, calls } = loadCleaner({ data: { enabled: true, timeoutMin: 5, closed_tabs: previous, tabcleaner_action: "close" }, tabs, alarm: { name: "tabCleanup" } });
  await Promise.all(chrome.alarms.onAlarm.fire({ name: "tabCleanup" }));
  assert.deepEqual(calls.removed, [2, 3]);
  assert.deepEqual(calls.discarded, []);
  assert.equal(calls.writes.length, 1);
  const closed = plain(calls.writes[0].closed_tabs);
  assert.deepEqual(closed.map((entry) => entry.url), ["https://site2.example/", "https://earlier.example/"]);
  assert.equal(closed[0].title, "Two");
  assert.equal("favIconUrl" in closed[0], false);
});

test("once on, idle tabs are discarded, not closed, and nothing is logged", async () => {
  const old = Date.now() - 30 * MIN;
  const tabs = [tab(1, { active: true }), tab(2, { lastAccessed: old }), tab(666, { lastAccessed: old }), tab(4, { lastAccessed: old, discarded: true })];
  const { chrome, calls } = loadCleaner({ data: { enabled: true, timeoutMin: 5 }, tabs, alarm: { name: "tabCleanup" } });
  await Promise.all(chrome.alarms.onAlarm.fire({ name: "tabCleanup" }));
  assert.deepEqual(calls.discarded, [2, 666]);
  assert.deepEqual(calls.removed, []);
  assert.deepEqual(calls.writes, []);
});

test("disabled cleaner and foreign alarms do nothing", async () => {
  const old = Date.now() - 30 * MIN;
  const tabs = [tab(1, { active: true }), tab(2, { lastAccessed: old })];
  const disabled = loadCleaner({ data: { enabled: false }, tabs, alarm: { name: "tabCleanup" } });
  await Promise.all(disabled.chrome.alarms.onAlarm.fire({ name: "tabCleanup" }));
  await Promise.all(disabled.chrome.alarms.onAlarm.fire({ name: "other" }));
  assert.deepEqual(disabled.calls.removed, []);
});

test("the cleanup alarm is created only when missing, so worker restarts do not postpone it", async () => {
  const missing = loadCleaner({ data: { enabled: true } });
  await settle();
  assert.deepEqual(plain(missing.calls.alarmsCreated), [["tabCleanup", { periodInMinutes: 1 }]]);
  const existing = loadCleaner({ data: { enabled: true }, alarm: { name: "tabCleanup" } });
  await settle();
  assert.deepEqual(existing.calls.alarmsCreated, []);
  // Listener is registered synchronously at top level.
  assert.equal(existing.chrome.alarms.onAlarm.listeners.length, 1);
});

test("the cleanup alarm exists only while the cleaner is on", async () => {
  const off = loadCleaner({ data: { enabled: false }, alarm: { name: "tabCleanup" } });
  await settle();
  assert.deepEqual(off.calls.alarmsCreated, []);
  assert.deepEqual(off.calls.alarmsCleared, ["tabCleanup"], "a disabled cleaner does not wake the worker every minute");
  off.data.enabled = true;
  off.chrome.storage.onChanged.fire({ enabled: { oldValue: false, newValue: true } }, "local");
  await settle();
  assert.deepEqual(plain(off.calls.alarmsCreated), [["tabCleanup", { periodInMinutes: 1 }]]);
  off.data.enabled = false;
  off.chrome.storage.onChanged.fire({ enabled: { oldValue: true, newValue: false } }, "local");
  await settle();
  assert.deepEqual(off.calls.alarmsCleared, ["tabCleanup", "tabCleanup"]);
});

test("a new installation leaves tabs alone", async () => {
  const tabs = [tab(1, { active: true }), tab(2, { lastAccessed: Date.now() - 300 * MIN })];
  const { chrome, calls } = loadCleaner({ tabs, alarm: { name: "tabCleanup" } });
  await Promise.all(chrome.alarms.onAlarm.fire({ name: "tabCleanup" }));
  await settle();
  assert.deepEqual([calls.discarded, calls.removed, calls.alarmsCreated], [[], [], []]);
});

test("updating from before 2.5.0 keeps the cleaner as it was", async () => {
  const update = async (data, details) => {
    const loaded = loadCleaner({ data: { ...data } });
    await Promise.all(loaded.chrome.runtime.onInstalled.fire(details));
    return loaded.data;
  };
  const from = (previousVersion) => ({ reason: "update", previousVersion });
  assert.deepEqual(plain(await update({}, from("2.4.0"))), { enabled: true, timeoutMin: 5 });
  assert.deepEqual(plain(await update({ timeoutMin: 45 }, from("1.9.3"))), { enabled: true, timeoutMin: 45 });
  assert.deepEqual(plain(await update({ enabled: false }, from("2.4.0"))), { enabled: false });
  for (const details of [from("2.5.0"), from("2.10.0"), from("3.0.0"), { reason: "install" }, { reason: "chrome_update" }]) {
    assert.deepEqual(plain(await update({}, details)), {}, JSON.stringify(details));
  }
});

test("tabs with typed text, or that cannot be asked, are neither discarded nor closed", async () => {
  const old = Date.now() - 300 * MIN;
  const draft = async (id) => {
    if (id === 2) return true;
    if (id === 3) throw new Error("Cannot access contents of the page");
    if (id === 4) return new Promise(() => {}); // never answers
    if (id === 5) return undefined; // the check failed inside the page
    return false;
  };
  for (const action of ["discard", "close"]) {
    const tabs = [tab(1, { active: true }), ...[2, 3, 4, 5].map((id) => tab(id, { lastAccessed: old })),
      tab(6, { lastAccessed: old, frozen: true }), tab(7, { lastAccessed: old, url: "chrome://settings/" }), tab(8, { lastAccessed: old })];
    const { chrome, calls } = loadCleaner({ data: { enabled: true, tabcleaner_action: action }, tabs, alarm: { name: "tabCleanup" }, draft });
    await Promise.all(chrome.alarms.onAlarm.fire({ name: "tabCleanup" }));
    assert.deepEqual(action === "close" ? calls.removed : calls.discarded, [7, 8], action);
    assert.deepEqual(calls.asked, [2, 3, 4, 5, 8], "frozen tabs and browser pages are not asked");
  }
});

test("a tab the user returns to during the check is left alone", async () => {
  const old = Date.now() - 300 * MIN;
  const tabs = [tab(1, { active: true }), tab(2, { lastAccessed: old })];
  const { chrome, calls } = loadCleaner({
    data: { enabled: true }, tabs, alarm: { name: "tabCleanup" },
    afterCheck: (list) => { list[0].active = false; list[1].active = true; },
  });
  await Promise.all(chrome.alarms.onAlarm.fire({ name: "tabCleanup" }));
  assert.deepEqual(calls.discarded, []);
});

test("the page check finds text the user typed and ignores text the page set", () => {
  const { cleaner } = loadCleaner();
  const check = (html, act) => {
    const { window } = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: "outside-only" });
    act?.(window.document);
    const result = window.eval(`(${cleaner.pageHasDraft})()`);
    window.close();
    return result;
  };
  const type = (selector, value) => (document) => { document.querySelector(selector).value = value; };
  assert.equal(check("<textarea>from the page</textarea><input value='x'><input type=hidden><p>text</p>"), false);
  assert.equal(check("<textarea></textarea>", type("textarea", "draft")), true);
  assert.equal(check("<input>", type("input", "name")), true);
  assert.equal(check("<input>", (document) => {
    const input = document.querySelector("input");
    input.value = input.defaultValue = "typed"; // React keeps both in step
    input.focus();
  }), true, "a focused field counts even when the page synced its default");
  assert.equal(check("<input type=search>", type("input", "query")), false, "a search is easy to repeat");
  assert.equal(check("<input type=hidden>", type("input", "token")), false);
  assert.equal(check("<div contenteditable>my comment</div>"), true);
  assert.equal(check("<div contenteditable> </div><div contenteditable=false>text</div>"), false);
  assert.equal(check("<x-editor></x-editor>", (document) => {
    const root = document.querySelector("x-editor").attachShadow({ mode: "open" });
    root.innerHTML = "<textarea></textarea>";
    root.firstChild.value = "draft";
  }), true, "fields inside web components count");
});

test("Tab Cleaner says when a site to exclude is not valid", async (t) => {
  const popup = await loadPopup("chrome", { last_tab: "tabcleaner" });
  t.after(() => popup.window.close());
  await settle();
  const { document } = popup;
  assert.equal(document.getElementById("enabled").checked, false, "off by default");
  assert.equal(document.getElementById("timeout").value, "30");
  const input = document.getElementById("hostInput");
  input.value = "not a site";
  document.getElementById("addBtn").click();
  await settle();
  assert.match(document.getElementById("hostError").textContent, /example\.com/);
  assert.equal(document.getElementById("hostError").hidden, false);
  assert.equal("exclusions" in popup.data, false);
  input.value = "https://Mail.example/inbox";
  input.dispatchEvent(new popup.window.Event("input"));
  assert.equal(document.getElementById("hostError").hidden, true);
  document.getElementById("addBtn").click();
  await settle();
  assert.deepEqual([...popup.data.exclusions], ["mail.example"]);
});

test("Chrome popup saves the action and shows closed-tab icons through _favicon", async (t) => {
  const closed = [{ url: "https://news.example/a?b=1", title: "News", time: Date.now() }];
  const popup = await loadPopup("chrome", { tabcleaner_action: "discard", closed_tabs: closed, last_tab: "tabcleaner" });
  t.after(() => popup.window.close());
  await settle();
  const select = popup.document.getElementById("tabcleanerAction");
  assert.equal(select.value, "discard");
  assert.equal(popup.document.getElementById("timeoutLabel").textContent, "Discard after");
  select.value = "close";
  select.dispatchEvent(new popup.window.Event("change"));
  await settle();
  assert.equal(popup.data.tabcleaner_action, "close");
  assert.equal(popup.document.getElementById("timeoutLabel").textContent, "Close after");

  const icon = popup.document.querySelector("#closedSection .closed-item img.favicon");
  assert.ok(icon, "closed tab rendered");
  assert.match(icon.getAttribute("src"), /^chrome-extension:\/\/holster-test\/+_favicon\/\?pageUrl=https%3A%2F%2Fnews\.example%2Fa%3Fb%3D1&size=16$/);
  assert.equal(icon.hasAttribute("onerror"), false);
  assert.equal(popup.document.querySelector("#closedSection .closed-title").textContent, "News");
});
