"use strict";

// A fake browser for end-to-end tests: one shared state (storage, tabs,
// registered content scripts, DNR rules, cookies, content settings) behind a
// chrome.* API, the built background of an edition running in its own vm
// context, and built popups in jsdom whose runtime.sendMessage reaches that
// background's real message router. The vendored Time Tracker is not loaded;
// its namespaced requests get a minimal stub answer.
const vm = require("node:vm");
const { JSDOM, VirtualConsole } = require("jsdom");
const { readDist, ensureBuilt, event } = require("./extension.js");

const clone = (value) => (value === undefined ? undefined : structuredClone(value));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settleAll(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await tick();
}

function backgroundScripts(target) {
  if (target === "zen") return JSON.parse(readDist("zen", "manifest.json")).background.scripts;
  return [...readDist(target, "background.js").matchAll(/^\s+"([^"]+)",$/gm)].map((match) => match[1]);
}

function createBrowser(target, { local = {}, tabs, granted } = {}) {
  ensureBuilt();
  const manifest = JSON.parse(readDist(target, "manifest.json"));
  const state = {
    local: clone(local),
    session: {},
    tabs: tabs || [{ id: 7, windowId: 1, url: "https://example.com/", title: "Example", active: true, incognito: false, lastAccessed: Date.now() }],
    registered: new Map(),
    dnrRules: [],
    contentSettings: {},
    cookies: [{ name: "sid", value: "1", domain: "example.com", hostOnly: true, path: "/", secure: true, httpOnly: true, sameSite: "lax", session: true, storeId: "0" }],
    calls: { executeScript: [], insertCSS: [], removeCSS: [], reloads: [], created: [], downloads: [], permissionRequests: [] },
    errors: [],
  };
  const optional = manifest.optional_permissions || [];
  state.granted = new Set(granted || optional);
  const isGranted = (permission) => !optional.includes(permission) || state.granted.has(permission) ||
    manifest.permissions.includes(permission);
  const origin = target === "zen" ? "moz-extension://holster-e2e/" : target === "safari"
    ? "safari-web-extension://holster-e2e/" : "chrome-extension://holster-e2e/";
  const events = {
    storageChanged: event(), message: event(), installed: event(), startup: event(),
    tabRemoved: event(), tabReplaced: event(), tabActivated: event(), tabUpdated: event(), tabCreated: event(),
    alarm: event(), beforeRequest: event(), beforeRedirect: event(), completed: event(), beforeNavigate: event(), committed: event(),
    permissionsAdded: event(),
  };
  const pick = (store, keys) => {
    if (keys === null || keys === undefined) return clone(store);
    if (typeof keys === "string") keys = [keys];
    if (Array.isArray(keys)) return clone(Object.fromEntries(keys.filter((key) => key in store).map((key) => [key, store[key]])));
    return clone(Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, key in store ? store[key] : fallback])));
  };
  const reply = (value, callback) => {
    if (callback) {
      setTimeout(() => callback(value), 0);
      return undefined;
    }
    return Promise.resolve(value);
  };
  function area(name) {
    const store = state[name];
    const changed = (changes) => {
      if (Object.keys(changes).length) setTimeout(() => events.storageChanged.fire(changes, name), 0);
    };
    return {
      get: (keys, callback) => reply(pick(store, keys), callback),
      set(items, callback) {
        const changes = {};
        for (const [key, value] of Object.entries(clone(items))) {
          changes[key] = { oldValue: clone(store[key]), newValue: clone(value) };
          store[key] = value;
        }
        changed(changes);
        return reply(undefined, callback);
      },
      remove(keys, callback) {
        const changes = {};
        for (const key of [].concat(keys)) {
          if (key in store) changes[key] = { oldValue: clone(store[key]) };
          delete store[key];
        }
        changed(changes);
        return reply(undefined, callback);
      },
    };
  }

  // One chrome.* object per extension context (background, each popup).
  function api(contextUrl) {
    const runtime = {
      id: "holster-e2e",
      lastError: undefined,
      getURL: (path = "") => origin + String(path).replace(/^\//, ""),
      getManifest: () => clone(manifest),
      onMessage: events.message,
      onInstalled: events.installed,
      onStartup: events.startup,
      // Messages from extension pages reach the background's listeners with
      // a sender that names the page, like the real runtime.
      sendMessage(message) {
        const sender = { id: runtime.id, url: origin + contextUrl };
        return new Promise((resolve) => {
          let async = false;
          for (const listener of events.message.listeners) {
            if (listener(clone(message), sender, (response) => resolve(clone(response))) === true) async = true;
          }
          if (async) return;
          if (message?.namespace === "holster-time-tracker") {
            resolve({ code: "success", data: message.code === "stat.sites" ? [] : null });
          } else {
            resolve(undefined);
          }
        });
      },
    };
    const chrome = {
      runtime,
      storage: { local: area("local"), session: area("session"), onChanged: events.storageChanged },
      tabs: {
        query: async (query = {}) => clone(state.tabs.filter((tab) => !query.active || tab.active)),
        get: async (id) => clone(state.tabs.find((tab) => tab.id === id)),
        reload: async (id) => { state.calls.reloads.push(id); },
        create: async (details) => { state.calls.created.push(details.url); },
        remove: async () => {},
        discard: async () => {},
        onRemoved: events.tabRemoved, onReplaced: events.tabReplaced, onActivated: events.tabActivated,
        onUpdated: events.tabUpdated, onCreated: events.tabCreated,
      },
      windows: { getCurrent: async () => ({ id: 1, incognito: false }) },
      // Optional permissions are granted unless `granted` lists the ones that are.
      permissions: {
        contains: async ({ permissions = [] } = {}) => permissions.every(isGranted),
        request: async ({ permissions = [] } = {}) => {
          state.calls.permissionRequests.push(clone(permissions));
          for (const permission of permissions) state.granted.add(permission);
          events.permissionsAdded.fire({ permissions: clone(permissions) });
          return true;
        },
        onAdded: events.permissionsAdded,
      },
      alarms: { get: async () => undefined, create() {}, onAlarm: events.alarm },
      scripting: {
        getRegisteredContentScripts: async () => clone([...state.registered.values()]),
        registerContentScripts: async (scripts) => {
          for (const script of scripts) {
            if (state.registered.has(script.id)) throw new Error(`Duplicate script ID '${script.id}'`);
          }
          for (const script of scripts) state.registered.set(script.id, clone(script));
        },
        unregisterContentScripts: async ({ ids }) => { for (const id of ids) state.registered.delete(id); },
        executeScript: async (details) => {
          state.calls.executeScript.push(details);
          return details.func ? [{ result: { action: "entered" } }] : [];
        },
        insertCSS: async (details) => { state.calls.insertCSS.push(clone(details)); },
      },
      webNavigation: { onBeforeNavigate: events.beforeNavigate, onCommitted: events.committed },
      cookies: {
        getAll: async () => clone(state.cookies),
        getAllCookieStores: async () => [{ id: "0", tabIds: state.tabs.map((tab) => tab.id) }],
        set: async (details) => clone(details),
        remove: async (details) => {
          state.cookies = state.cookies.filter((cookie) => cookie.name !== details.name);
          return clone(details);
        },
      },
      declarativeNetRequest: {
        getDynamicRules: async () => clone(state.dnrRules),
        updateDynamicRules: async ({ removeRuleIds = [], addRules = [] }) => {
          state.dnrRules = state.dnrRules.filter((rule) => !removeRuleIds.includes(rule.id)).concat(clone(addRules));
        },
      },
    };
    // APIs behind optional permissions appear once granted, as in Chrome.
    const webRequest = { onBeforeRequest: events.beforeRequest, onBeforeRedirect: events.beforeRedirect, onCompleted: events.completed };
    Object.defineProperty(chrome, "webRequest", { get: () => (isGranted("webRequest") ? webRequest : undefined) });
    const contentSettings = {
      javascript: {
        get: (details, callback) => setTimeout(() => callback({ setting: state.contentSettings[details.primaryUrl] || "allow" }), 0),
        set: (details, callback) => {
          state.contentSettings[details.primaryPattern] = details.setting;
          setTimeout(callback, 0);
        },
      },
    };
    const offersContentSettings = [...manifest.permissions, ...optional].includes("contentSettings");
    Object.defineProperty(chrome, "contentSettings", {
      get: () => (offersContentSettings && isGranted("contentSettings") ? contentSettings : undefined),
    });
    return chrome;
  }

  // The edition's background, in load order, without the vendored tracker.
  const backgroundContext = vm.createContext({
    chrome: api("background"), URL, setTimeout, clearTimeout, structuredClone, console,
  });
  backgroundContext.globalThis = backgroundContext;
  const loadedBackground = backgroundScripts(target).filter((file) => !file.startsWith("time-tracker/"));
  for (const file of loadedBackground) vm.runInContext(readDist(target, file), backgroundContext, { filename: file });

  /** Opens dist/<target>-extension/popup.html wired to the background. */
  async function openPopup() {
    const virtualConsole = new VirtualConsole();
    virtualConsole.on("jsdomError", (error) => state.errors.push(`popup jsdom: ${error.message}`));
    virtualConsole.on("error", (...args) => state.errors.push(`popup console.error: ${args.join(" ")}`));
    const dom = new JSDOM(readDist(target, "popup.html"), {
      runScripts: "outside-only", url: `${origin}popup.html`, virtualConsole,
    });
    const { window } = dom;
    window.chrome = api("popup.html");
    window.URL.createObjectURL = () => "blob:holster-e2e";
    window.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = function click() { state.calls.downloads.push(this.download); };
    window.addEventListener("error", (event) => state.errors.push(`popup error: ${event.message}`));
    const context = dom.getInternalVMContext();
    const scripts = [...window.document.querySelectorAll("script[src]")].map((script) => script.getAttribute("src"));
    for (const file of scripts) vm.runInContext(readDist(target, file), context, { filename: file });
    await settleAll();
    return { dom, window, document: window.document, scripts };
  }

  return { target, manifest, state, events, background: backgroundContext, loadedBackground, openPopup, settleAll };
}

module.exports = { createBrowser, settleAll };
