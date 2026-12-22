"use strict";

// JavaScript toggle: the declarativeNetRequest backend (Safari, Zen), Chrome's
// contentSettings backend and the shared popup page.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { readDist, distDir, ensureBuilt, chromeMock, loadPopup, settle } = require("./helpers/extension.js");

ensureBuilt();

const RULE_ID_MIN = 910000;
const RULE_ID_MAX = 919999;
const plain = (value) => JSON.parse(JSON.stringify(value));

async function flush() {
  for (let i = 0; i < 10; i += 1) await settle();
}

// In-memory dynamic rules; `reject(rule)` makes updateDynamicRules throw.
function dnrMock(initial = [], { reject } = {}) {
  const state = { rules: plain(initial), updates: [] };
  state.api = {
    getDynamicRules: async () => plain(state.rules),
    updateDynamicRules: async (options) => {
      const { removeRuleIds = [], addRules = [] } = plain(options);
      state.updates.push({ removeRuleIds, addRules });
      if (reject && addRules.some(reject)) throw new Error("Rule with id 910000 specifies an unsupported action.");
      const ids = new Set(state.rules.filter((rule) => !removeRuleIds.includes(rule.id)).map((rule) => rule.id));
      for (const rule of addRules) {
        if (ids.has(rule.id)) throw new Error(`Duplicate rule id ${rule.id}`);
        ids.add(rule.id);
      }
      state.rules = state.rules.filter((rule) => !removeRuleIds.includes(rule.id)).concat(addRules);
    },
  };
  return state;
}

// The JS Toggle background module the edition ships (one backend per edition).
const toggleFile = (target) => (target === "chrome" ? "background/js-toggle-content-settings.js" : "background/js-toggle-dnr.js");

test("each edition ships exactly one JS Toggle backend", () => {
  for (const target of ["chrome", "safari", "zen"]) {
    const scripts = target === "zen"
      ? JSON.parse(readDist(target, "manifest.json")).background.scripts
      : [...readDist(target, "background.js").matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(scripts.filter((file) => file.includes("js-toggle")), [toggleFile(target)], target);
    assert.equal(existsSync(path.join(distDir(target), target === "chrome" ? "background/js-toggle-dnr.js" : "background/js-toggle-content-settings.js")), false, target);
  }
  // Zen and Safari never reference the Chrome-only API.
  for (const target of ["safari", "zen"]) assert.doesNotMatch(readDist(target, toggleFile(target)), /contentSettings/, target);
});

// Loads the built background pieces the JS Toggle needs for `target`.
function loadToggle(target, { data = {}, session = {}, dnr, contentSettings } = {}) {
  const mock = chromeMock(data);
  const chrome = mock.chrome;
  chrome.storage.session.get = async (key) => ({ [key]: session[key] });
  chrome.storage.session.set = async (items) => { Object.assign(session, plain(items)); };
  chrome.storage.session.remove = async (key) => { delete session[key]; };
  if (dnr) chrome.declarativeNetRequest = dnr.api;
  if (contentSettings) chrome.contentSettings = contentSettings;
  const context = vm.createContext({ chrome, URL, Promise, Error, TypeError, JSON, Date });
  context.globalThis = context;
  for (const file of ["engine.js", "shared/diagnostics.js", "shared/settings-schema.js", "background/messages.js", toggleFile(target)]) {
    vm.runInContext(readDist(target, file), context, { filename: file });
  }
  return { ...mock, context };
}

function send(chrome, message) {
  const sender = { id: chrome.runtime.id, url: chrome.runtime.getURL("popup.html") };
  return new Promise((resolve) => {
    const handled = chrome.runtime.onMessage.listeners.map((listener) => listener(message, sender, resolve));
    if (!handled.includes(true)) resolve("unhandled");
  }).then(plain);
}

const ourRules = (dnr) => dnr.rules.filter((rule) => rule.id >= RULE_ID_MIN && rule.id <= RULE_ID_MAX).sort((a, b) => a.id - b.id);

for (const target of ["safari", "zen"]) {
  test(`${target}: blocking a site adds one CSP header rule for exactly that host`, async () => {
    const dnr = dnrMock();
    const { chrome, data } = loadToggle(target, { dnr });
    await flush();
    assert.deepEqual(await send(chrome, { type: "jstoggle:get", host: "Example.com" }), { supported: true, enabled: true });
    assert.deepEqual(ourRules(dnr), [], "the support probe leaves no rule behind");

    assert.deepEqual(await send(chrome, { type: "jstoggle:set", host: "example.com", enabled: false }), { supported: true, enabled: false });
    await flush();
    assert.deepEqual(plain(data.jstoggle_blocked_hosts), ["example.com"]);
    assert.deepEqual(ourRules(dnr), [{
      id: RULE_ID_MIN,
      priority: 1,
      action: {
        type: "modifyHeaders",
        responseHeaders: [{ header: "Content-Security-Policy", operation: "append", value: "script-src 'none'" }],
      },
      condition: {
        requestDomains: ["example.com"],
        regexFilter: "^https?://example\\.com(:[0-9]+)?/",
        resourceTypes: ["main_frame", "sub_frame"],
      },
    }]);
    const regex = new RegExp(ourRules(dnr)[0].condition.regexFilter);
    assert.ok(regex.test("https://example.com/"));
    assert.ok(regex.test("http://example.com:8080/a"));
    assert.ok(!regex.test("https://www.example.com/"));
    assert.ok(!regex.test("https://example.com.evil.test/"));
    assert.deepEqual(await send(chrome, { type: "jstoggle:get", host: "example.com" }), { supported: true, enabled: false });

    await send(chrome, { type: "jstoggle:set", host: "a.test", enabled: false });
    await flush();
    assert.deepEqual(ourRules(dnr).map((rule) => [rule.id, rule.condition.requestDomains[0]]), [[RULE_ID_MIN, "a.test"], [RULE_ID_MIN + 1, "example.com"]]);

    assert.deepEqual(await send(chrome, { type: "jstoggle:set", host: "example.com", enabled: true }), { supported: true, enabled: true });
    await flush();
    assert.deepEqual(plain(data.jstoggle_blocked_hosts), ["a.test"]);
    assert.deepEqual(ourRules(dnr).map((rule) => rule.condition.requestDomains[0]), ["a.test"]);
  });
}

test("rules are rebuilt from storage at start, idempotently, without touching other rules", async () => {
  const foreign = { id: 5, priority: 1, action: { type: "block" }, condition: { urlFilter: "tracker.test" } };
  const stale = { id: RULE_ID_MIN + 7, priority: 1, action: { type: "block" }, condition: { requestDomains: ["old.test"] } };
  const dnr = dnrMock([foreign, stale]);
  const { chrome } = loadToggle("zen", { dnr, data: { jstoggle_blocked_hosts: ["B.test", "a.test", "bad host", "a.test"] } });
  await flush();
  assert.deepEqual(dnr.rules.find((rule) => rule.id === 5), foreign);
  assert.deepEqual(ourRules(dnr).map((rule) => [rule.id, rule.condition.requestDomains[0]]), [[RULE_ID_MIN, "a.test"], [RULE_ID_MIN + 1, "b.test"]]);
  assert.equal(dnr.updates.length, 1);

  // A second background start with the same list changes nothing.
  const restart = loadToggle("zen", { dnr, data: { jstoggle_blocked_hosts: ["a.test", "b.test"] } });
  assert.deepEqual(await send(restart.chrome, { type: "jstoggle:get", host: "a.test" }), { supported: true, enabled: false });
  assert.equal(dnr.updates.length, 1);

  // An import (storage change) rebuilds the rules.
  await chrome.storage.local.set({ jstoggle_blocked_hosts: ["c.test"] });
  await flush();
  assert.deepEqual(ourRules(dnr).map((rule) => rule.condition.requestDomains[0]), ["c.test"]);
  assert.deepEqual(dnr.rules.find((rule) => rule.id === 5), foreign);
});

test("Safari probes once per browser session, including when the worker restarts", async () => {
  const dnr = dnrMock();
  const session = {};
  const get = { type: "jstoggle:get", host: "example.com" };
  const first = loadToggle("safari", { dnr, session });
  assert.deepEqual(await send(first.chrome, get), { supported: true, enabled: true });
  assert.deepEqual(session.jstoggle_dnr_support, { supported: true });
  assert.equal(dnr.updates.length, 2, "add and remove the probe");
  assert.deepEqual(ourRules(dnr), []);

  const restart = loadToggle("safari", { dnr, session });
  assert.deepEqual(await send(restart.chrome, get), { supported: true, enabled: true });
  assert.equal(dnr.updates.length, 2);

  const nextSession = loadToggle("safari", { dnr });
  assert.deepEqual(await send(nextSession.chrome, get), { supported: true, enabled: true });
  assert.equal(dnr.updates.length, 4);
});

test("only proven support is cached for the session; a failure is retried after a worker restart", async () => {
  let allowUpdate = true;
  const dnr = dnrMock([], { reject: () => !allowUpdate });
  const session = {};
  const get = { type: "jstoggle:get", host: "example.com" };
  const set = { ...get, type: "jstoggle:set", enabled: false };
  const first = loadToggle("safari", { dnr, session });
  assert.equal((await send(first.chrome, get)).supported, true);
  assert.deepEqual(session.jstoggle_dnr_support, { supported: true });

  allowUpdate = false;
  const failed = await send(first.chrome, set);
  assert.equal(failed.supported, false);
  assert.equal("jstoggle_dnr_support" in session, false, "a failure clears the session record");
  assert.deepEqual(await send(first.chrome, get), failed, "this worker keeps the failure in memory");

  // A transient failure does not leave the switch unavailable until the
  // browser restarts: the next worker probes again.
  allowUpdate = true;
  const restart = loadToggle("safari", { dnr, session });
  assert.deepEqual(await send(restart.chrome, get), { supported: true, enabled: true });
  assert.deepEqual(await send(restart.chrome, set), { supported: true, enabled: false });
  assert.deepEqual(session.jstoggle_dnr_support, { supported: true });
});

test("a browser that rejects header rules is reported as unsupported and no blocked host is saved", async () => {
  const dnr = dnrMock([], { reject: (rule) => rule.action.type === "modifyHeaders" });
  const session = {};
  const { chrome, data, context } = loadToggle("safari", { dnr, session });
  await flush();
  const got = await send(chrome, { type: "jstoggle:get", host: "example.com" });
  assert.equal(got.supported, false);
  assert.match(got.reason, /cannot block JavaScript/);
  assert.equal("jstoggle_dnr_support" in session, false, "failures are not cached for the session");
  assert.equal(dnr.updates.length, 1, "never removes a probe that was not added");
  const restart = loadToggle("safari", { dnr, session });
  assert.deepEqual(await send(restart.chrome, { type: "jstoggle:get", host: "example.com" }), got);
  assert.equal(dnr.updates.length, 2, "a new worker probes once more");
  const set = await send(chrome, { type: "jstoggle:set", host: "example.com", enabled: false });
  assert.equal(set.supported, false);
  assert.equal("jstoggle_blocked_hosts" in data, false);
  assert.deepEqual(ourRules(dnr), []);
  assert.ok(context.HolsterDiagnostics.snapshot().some((entry) => entry.kind === "jstoggle"));
});

test("a browser without dynamic rules is reported as unsupported", async () => {
  const { chrome } = loadToggle("zen");
  const got = await send(chrome, { type: "jstoggle:get", host: "example.com" });
  assert.equal(got.supported, false);
  assert.match(got.reason, /declarativeNetRequest/);
});

test("invalid hosts are refused by both backends", async () => {
  const dnr = dnrMock();
  const zen = loadToggle("zen", { dnr });
  for (const host of ["bad host", "a..b", "-a.test", "x/*", "", 5]) {
    assert.equal((await send(zen.chrome, { type: "jstoggle:set", host, enabled: false })).ok, false, String(host));
  }
  assert.deepEqual(ourRules(dnr), []);
  const chrome = loadToggle("chrome", { contentSettings: { javascript: { get() {}, set() {} } } });
  assert.equal((await send(chrome.chrome, { type: "jstoggle:get", host: "a b" })).ok, false);
});

test("Chrome keeps the contentSettings backend and never writes the DNR list", async () => {
  const settings = {};
  const javascript = {
    get: (details, callback) => callback({ setting: settings[details.primaryUrl] || "allow" }),
    set: (details, callback) => { settings[details.primaryPattern] = details.setting; callback(); },
  };
  const dnr = dnrMock();
  const { chrome, data } = loadToggle("chrome", { contentSettings: { javascript }, dnr });
  assert.deepEqual(await send(chrome, { type: "jstoggle:set", host: "example.com", enabled: false }), { supported: true, enabled: false });
  assert.deepEqual(settings, { "https://example.com/*": "block", "http://example.com/*": "block" });
  assert.deepEqual(await send(chrome, { type: "jstoggle:get", host: "example.com" }), { supported: true, enabled: false });
  assert.equal("jstoggle_blocked_hosts" in data, false);
  assert.deepEqual(dnr.updates, []);
  const missing = loadToggle("chrome");
  assert.equal((await send(missing.chrome, { type: "jstoggle:get", host: "example.com" })).supported, false);
});

// ---- Popup ------------------------------------------------------------------

async function openToggle(t, target, respond, options = {}) {
  const popup = await loadPopup(target, {}, { respond, ...options });
  t.after(() => popup.window.close());
  popup.document.querySelector('#nav button[data-page="jstoggle"]').click();
  await flush();
  return popup;
}

test("popup: toggling sends jstoggle:set for the host and reloads the tab", async (t) => {
  let enabled = true;
  const popup = await openToggle(t, "zen", (message) => {
    if (message.type === "jstoggle:get") return { supported: true, enabled };
    if (message.type === "jstoggle:set") {
      enabled = message.enabled;
      return { supported: true, enabled };
    }
    return { ok: true };
  });
  const toggle = popup.document.getElementById("jsToggle");
  assert.equal(toggle.disabled, false);
  assert.equal(toggle.checked, false, "the block switch starts off");
  toggle.checked = true;
  toggle.dispatchEvent(new popup.window.Event("change"));
  await flush();
  assert.ok(popup.calls.messages.some((message) => message.type === "jstoggle:set" && message.host === "example.com" && message.enabled === false));
  assert.equal(popup.document.getElementById("jsStatus").textContent, "JavaScript is blocked on example.com");
  assert.deepEqual(popup.calls.reloads, [7]);
});

test("popup: an unsupported browser gets a clear message and the switch is restored", async (t) => {
  const popup = await openToggle(t, "safari", (message) => {
    if (message.type === "jstoggle:get") return { supported: true, enabled: true };
    if (message.type === "jstoggle:set") return { supported: false, reason: "This browser cannot block JavaScript with declarativeNetRequest header rules (x)." };
    return { ok: true };
  });
  const toggle = popup.document.getElementById("jsToggle");
  toggle.checked = true;
  toggle.dispatchEvent(new popup.window.Event("change"));
  await flush();
  assert.equal(toggle.checked, false, "the switch is restored");
  assert.equal(toggle.disabled, true);
  assert.match(popup.document.getElementById("jsStatus").textContent, /Not available in this browser/);
  assert.match(popup.document.getElementById("jsMessage").textContent, /cannot block JavaScript/);
  assert.deepEqual(popup.calls.reloads, []);
});

test("popup: private Chrome windows cannot toggle JavaScript", async (t) => {
  const popup = await openToggle(t, "chrome", () => ({ supported: true, enabled: true }), { incognito: true });
  assert.equal(popup.document.getElementById("jsToggle").disabled, true);
  assert.equal(popup.calls.messages.some((message) => message.type === "jstoggle:get"), false);
});

test("popup: the <noscript> note appears only on DNR editions", async (t) => {
  for (const [target, expected] of [["chrome", false], ["safari", true], ["zen", true]]) {
    const popup = await loadPopup(target);
    t.after(() => popup.window.close());
    assert.equal(/noscript/.test(popup.document.getElementById("page-jstoggle").textContent), expected, target);
  }
});
