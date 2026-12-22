"use strict";

// Shared test helpers: paths, the feature table, a chrome.* mock and loaders
// that run built popup / content scripts inside jsdom.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { execFileSync } = require("node:child_process");
const { JSDOM } = require("jsdom");

const root = path.join(__dirname, "..", "..");
const TARGETS = ["chrome", "safari", "zen"];
const distDir = (target) => path.join(root, "dist", `${target}-extension`);
const readRoot = (file) => fs.readFileSync(path.join(root, file), "utf8");
const readDist = (target, file) => fs.readFileSync(path.join(distDir(target), file), "utf8");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// `npm test` builds first; a direct `node --test` run builds once if needed.
function ensureBuilt() {
  if (TARGETS.every((target) => fs.existsSync(path.join(distDir(target), "manifest.json")))) return;
  execFileSync(process.execPath, ["scripts/build.mjs", "--target", "all"], { cwd: root, stdio: "ignore" });
}

let featureTable;
async function features() {
  featureTable ??= await import(path.join(root, "scripts", "features.mjs"));
  return featureTable;
}

function event() {
  const listeners = [];
  return {
    listeners,
    addListener: (fn) => listeners.push(fn),
    removeListener: (fn) => listeners.splice(listeners.indexOf(fn) >>> 0, 1),
    fire: (...args) => listeners.map((fn) => fn(...args)),
  };
}

/**
 * Minimal promise + callback chrome.* mock backed by `data` (local storage).
 * options: { tabs, incognito, permissionsAllowed, respond(message) }
 */
function chromeMock(data = {}, options = {}) {
  const onChanged = event();
  const tabs = options.tabs || [{ id: 7, url: "https://example.com/", incognito: !!options.incognito }];
  const calls = { messages: [], reloads: [], tabMessages: [] };
  const pick = (keys) => {
    if (keys === null || keys === undefined) return { ...data };
    if (typeof keys === "string") keys = [keys];
    if (Array.isArray(keys)) return Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]]));
    return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, key in data ? data[key] : fallback]));
  };
  const callbackOrPromise = (value, callback) => {
    if (callback) {
      callback(value);
      return undefined;
    }
    return Promise.resolve(value);
  };
  const chrome = {
    runtime: {
      id: "holster-test",
      lastError: undefined,
      getURL: (file = "") => `chrome-extension://holster-test/${file}`,
      onMessage: event(),
      onInstalled: event(),
      sendMessage: async (message) => {
        calls.messages.push(message);
        if (options.respond) return options.respond(message);
        if (message?.namespace) return { code: "success", data: message.code === "stat.sites" ? [] : undefined };
        if (message?.type === "diagnostics:get") return { entries: [] };
        if (message?.type === "jstoggle:get") return { supported: false };
        return { ok: true };
      },
    },
    storage: {
      onChanged,
      local: {
        get: (keys, callback) => callbackOrPromise(pick(keys), callback),
        set: (value, callback) => {
          Object.assign(data, value);
          onChanged.fire(Object.fromEntries(Object.entries(value).map(([key, newValue]) => [key, { newValue }])), "local");
          return callbackOrPromise(undefined, callback);
        },
        remove: (keys, callback) => {
          for (const key of [].concat(keys)) delete data[key];
          onChanged.fire(Object.fromEntries([].concat(keys).map((key) => [key, {}])), "local");
          return callbackOrPromise(undefined, callback);
        },
      },
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    },
    tabs: {
      query: (query, callback) => callbackOrPromise(tabs, callback),
      reload: async (id) => { calls.reloads.push(id); },
      create: async () => {},
      sendMessage: async (id, message) => { calls.tabMessages.push(message); },
    },
    windows: { getCurrent: async () => ({ incognito: !!options.incognito }) },
    permissions: {
      contains: async () => options.permissionsAllowed !== false,
      request: async () => options.permissionsAllowed !== false,
    },
    cookies: { getAll: async () => [], remove: async () => {}, set: async () => {} },
  };
  return { chrome, data, calls };
}

// Runs `files` (paths inside dist/<target>-extension) in a jsdom window.
function runScripts(dom, target, files) {
  const context = dom.getInternalVMContext();
  for (const file of files) vm.runInContext(readDist(target, file), context, { filename: file });
}

/** Loads dist/<target>-extension/popup.html with every script it references. */
async function loadPopup(target, data = {}, options = {}) {
  ensureBuilt();
  const dom = new JSDOM(readDist(target, "popup.html"), { runScripts: "outside-only", url: "https://extension.test/popup.html" });
  const mock = chromeMock(data, options);
  dom.window.chrome = mock.chrome;
  options.setup?.(dom.window);
  const scripts = [...dom.window.document.querySelectorAll("script[src]")].map((script) => script.getAttribute("src"));
  runScripts(dom, target, scripts);
  await settle();
  await settle();
  return { dom, window: dom.window, document: dom.window.document, scripts, ...mock };
}

/** Runs engine.js, content/common.js and `file` for `target` on a page at `url`. */
async function loadContent(target, file, url, { html = "<!doctype html><html><head></head><body></body></html>", data = {}, setup } = {}) {
  ensureBuilt();
  const dom = new JSDOM(html, { runScripts: "outside-only", url });
  const mock = chromeMock(data);
  dom.window.chrome = mock.chrome;
  // Browsers always have animation frames; jsdom only with pretendToBeVisual.
  dom.window.requestAnimationFrame ??= (fn) => dom.window.setTimeout(fn, 0);
  dom.window.cancelAnimationFrame ??= (id) => dom.window.clearTimeout(id);
  setup?.(dom.window);
  runScripts(dom, target, ["engine.js", "content/common.js", file]);
  await settle();
  return { dom, window: dom.window, document: dom.window.document, ...mock };
}

/**
 * Stands in for background/livecss.js and background/nocookie.js in content
 * tests: answers their messages the same way and records what would be
 * inserted with scripting.insertCSS into this frame in `window.__pageCss`.
 * Call it from `setup`, after `window.chrome` exists.
 */
function fakePageCss(window) {
  const state = { livecss: [], nocookie: false, messages: [] };
  window.__pageCss = state;
  const chrome = window.chrome;
  const original = chrome.runtime.sendMessage.bind(chrome.runtime);
  chrome.runtime.sendMessage = async (message) => {
    if (message?.type === "livecss:apply") {
      state.messages.push(message.type);
      const host = window.location.hostname;
      const key = `livecss_${host}`;
      const data = await chrome.storage.local.get([key, "sl_paused_hosts"]);
      const paused = Array.isArray(data.sl_paused_hosts) && data.sl_paused_hosts.includes(host);
      const css = !paused && typeof data[key] === "string" && data[key].trim() ? data[key] : "";
      state.livecss = css ? [css] : [];
      return { ok: true, applied: !!css };
    }
    if (message?.type === "nocookie:css") {
      state.messages.push(message.type);
      state.nocookie = message.hide === true;
      return { ok: true };
    }
    return original(message);
  };
}

module.exports = {
  root, TARGETS, distDir, readRoot, readDist, settle, ensureBuilt, features, event, chromeMock,
  runScripts, loadPopup, loadContent, fakePageCss,
};
