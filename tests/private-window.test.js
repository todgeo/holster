"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readRoot, event } = require("./helpers/extension.js");

test("tab cleaner never closes or saves private tabs", async () => {
  const old = Date.now() - 60 * 60 * 1000;
  const tabs = [
    { id: 1, windowId: 1, active: true, lastAccessed: old, url: "https://normal.example/active" },
    { id: 2, windowId: 1, active: false, lastAccessed: old, url: "https://normal.example/old", title: "Old" },
    { id: 3, windowId: 2, active: false, incognito: true, lastAccessed: old, url: "https://private.example/secret", title: "Secret" },
    { id: 9, windowId: 2, active: true, incognito: true, lastAccessed: old, url: "https://private.example/other" },
    { id: 4, windowId: 3, active: true, lastAccessed: old, url: "https://normal.example/other-active" },
    { id: 5, windowId: 3, active: false, lastAccessed: old, url: "https://normal.example/other-old" },
    { id: 6, windowId: 3, active: false, pinned: true, lastAccessed: old, url: "https://normal.example/pinned" },
    { id: 7, windowId: 4, active: false, lastAccessed: old, url: "https://normal.example/last-tab" },
    { id: 8, windowId: 3, active: false, lastAccessed: old, url: "https://keep.example/excluded" },
  ];
  const removed = [];
  const writes = [];
  const chrome = {
    tabs: {
      query: async () => tabs,
      remove: async (id) => { removed.push(id); },
      discard: async () => {},
    },
    runtime: { onInstalled: event() },
    scripting: { executeScript: async () => [{ result: false }] },
    alarms: { get: async () => ({ name: "tabCleanup" }), create() {}, onAlarm: event() },
    storage: {
      local: {
        get: async () => ({ enabled: true, timeoutMin: 5, exclusions: ["keep.example"], closed_tabs: [], tabcleaner_action: "close" }),
        set: async (value) => { writes.push(value); },
      },
    },
  };
  vm.runInNewContext(readRoot("src/background/tab-cleaner.js"), { chrome, URL, Date, Number, Promise, setTimeout, clearTimeout });

  await Promise.all(chrome.alarms.onAlarm.fire({ name: "tabCleanup" }));

  assert.deepEqual(removed, [2, 5]);
  assert.equal(writes.length, 1);
  assert.deepEqual([...writes[0].closed_tabs.map((entry) => entry.url)], [tabs[1].url, tabs[5].url]);
  assert.equal(JSON.stringify(writes).includes("private.example"), false);
});

test("private popup cannot write shared local storage", async () => {
  for (const incognito of [true, false]) {
    const writes = [];
    const chrome = {
      tabs: { query: async () => [{ incognito }] },
      windows: { getCurrent: async () => ({ incognito }) },
      storage: {
        local: {
          set: async (value) => { writes.push(["set", value]); },
          remove: async (value) => { writes.push(["remove", value]); },
        },
      },
    };
    const context = vm.createContext({ chrome, document: {}, HolsterBuild: { target: "chrome" } });
    context.globalThis = context;
    vm.runInContext(readRoot("src/popup/core.js"), context);
    await vm.runInContext("HolsterPopup.saveLocal({ site: 'private.example' })", context);
    await vm.runInContext("HolsterPopup.removeLocal('closed_tabs')", context);
    assert.equal(writes.length, incognito ? 0 : 2);
  }
});

test("only Chrome popups detect private windows", async () => {
  for (const target of ["safari", "zen"]) {
    const context = vm.createContext({ chrome: {}, document: {}, HolsterBuild: { target } });
    context.globalThis = context;
    vm.runInContext(readRoot("src/popup/core.js"), context);
    assert.equal(await vm.runInContext("HolsterPopup.privatePopup", context), false, target);
  }
});

test("the tracker skips private tabs in the content script and the background", () => {
  // Vendored TypeScript (built into time-tracker/); the video controller's
  // private-window behaviour is tested in vsc-lifecycle.test.js.
  assert.match(readRoot("vendor/time-tracker-4-browser/src/content-script/index.ts"), /chrome\.extension\?\.inIncognitoContext\) return/);
  assert.match(readRoot("vendor/time-tracker-4-browser/src/background/track-server/normal.ts"), /!tab \|\| tab\.incognito/);
});
