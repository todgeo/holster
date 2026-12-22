"use strict";

// End-to-end per edition: the built popup.html in jsdom talks to the built
// background (real message router, JS Toggle, content registry, redirect
// tracer, PiP) through one fake browser state. Every page opens without an
// error, the nav is exactly the feature table, and the popup → storage /
// message → background paths work.
const test = require("node:test");
const assert = require("node:assert/strict");
const { TARGETS, features } = require("./helpers/extension.js");
const { createBrowser, settleAll } = require("./helpers/browser.js");

const rejections = [];
process.on("unhandledRejection", (reason) => rejections.push(String(reason?.stack || reason)));

async function open(t, target, options) {
  const browser = createBrowser(target, options);
  await settleAll();
  const popup = await browser.openPopup();
  t.after(() => popup.window.close());
  return { browser, popup };
}

async function click(popup, selector) {
  popup.document.querySelector(selector).click();
  await settleAll();
}

const backgroundDiagnostics = (browser) => browser.background.HolsterDiagnostics.snapshot();

for (const target of TARGETS) {
  test(`${target}: every page opens from the nav without errors, in feature-table order`, async (t) => {
    const { featuresFor } = await features();
    rejections.length = 0;
    const { browser, popup } = await open(t, target);
    const expected = featuresFor(target).filter((feature) => feature.popup).map((feature) => feature.id);
    const nav = [...popup.document.querySelectorAll("#nav button")];
    assert.deepEqual(nav.map((button) => button.dataset.page), expected);
    assert.equal(popup.document.querySelector(".page.active").id, "page-focus");

    for (const button of nav) {
      button.click();
      await settleAll();
      const active = popup.document.querySelectorAll(".page.active");
      assert.equal(active.length, 1, button.dataset.page);
      assert.equal(active[0].id, `page-${button.dataset.page}`);
      assert.ok(active[0].textContent.trim().length > 0, `${button.dataset.page} has content`);
      assert.equal(browser.state.local.last_tab, button.dataset.page);
    }
    // Tools shows the merged diagnostics: none from the popup or the background.
    assert.equal(popup.document.getElementById("diagnosticsOutput").textContent, "No errors recorded.");
    const none = (entries, label) => assert.equal(entries.length, 0, `${label}: ${JSON.stringify(entries)}`);
    none(popup.window.HolsterDiagnostics.snapshot(), "popup diagnostics");
    none(backgroundDiagnostics(browser), "background diagnostics");
    assert.deepEqual(browser.state.errors, []);
    assert.deepEqual(rejections, []);

    // A second popup restores the last page.
    const again = await browser.openPopup();
    t.after(() => again.window.close());
    assert.equal(again.document.querySelector(".page.active").id, `page-${expected.at(-1)}`);
  });

  test(`${target}: JS Toggle round trip through the background backend`, async (t) => {
    const { browser, popup } = await open(t, target);
    await click(popup, '#nav button[data-page="jstoggle"]');
    const toggle = popup.document.getElementById("jsToggle");
    assert.equal(toggle.disabled, false);
    assert.equal(toggle.checked, false, "the block switch starts off");
    toggle.checked = true;
    toggle.dispatchEvent(new popup.window.Event("change"));
    await settleAll();
    assert.equal(popup.document.getElementById("jsStatus").textContent, "JavaScript is blocked on example.com");
    assert.deepEqual(browser.state.calls.reloads, [7]);
    if (target === "chrome") {
      assert.deepEqual(browser.state.contentSettings, { "https://example.com/*": "block", "http://example.com/*": "block" });
      assert.equal("jstoggle_blocked_hosts" in browser.state.local, false);
    } else {
      assert.deepEqual(browser.state.local.jstoggle_blocked_hosts, ["example.com"]);
      assert.deepEqual(browser.state.dnrRules.map((rule) => rule.condition.requestDomains), [["example.com"]]);
    }
    // A fresh popup reads the stored state back.
    const again = await browser.openPopup();
    t.after(() => again.window.close());
    await click(again, '#nav button[data-page="jstoggle"]');
    assert.equal(again.document.getElementById("jsToggle").checked, true);
  });

  test(`${target}: pausing a site in Tools reaches the content-script registry`, async (t) => {
    const { browser, popup } = await open(t, target);
    assert.ok(browser.state.registered.has("holster-speed"), "default-on features are registered at start");
    await click(popup, '#nav button[data-page="tools"]');
    await click(popup, "#pauseSiteBtn");
    assert.deepEqual(browser.state.local.sl_paused_hosts, ["example.com"]);
    await settleAll();
    for (const id of ["holster-speed", "holster-nocookie"]) {
      assert.deepEqual(browser.state.registered.get(id).excludeMatches, ["*://example.com/*"], id);
    }
    await click(popup, "#pauseSiteBtn");
    await settleAll();
    assert.equal(browser.state.registered.get("holster-speed").excludeMatches, undefined);
  });
}

for (const target of ["chrome", "zen"]) {
  test(`${target}: dark mode for this site registers and injects the dark mode scripts`, async (t) => {
    const { browser, popup } = await open(t, target);
    assert.equal(browser.state.registered.has("holster-darkmode"), false);
    await click(popup, '#nav button[data-page="darkmode"]');
    const toggle = popup.document.getElementById("darkToggle");
    toggle.checked = true;
    toggle.dispatchEvent(new popup.window.Event("change"));
    await settleAll();
    assert.equal(browser.state.local["darkmode_example.com"], true);
    const registration = browser.state.registered.get("holster-darkmode");
    assert.deepEqual(registration.matches, ["*://example.com/*"]);
    assert.deepEqual(registration.css, ["content/darkmode.css"]);
    // The already-open tab gets the stylesheet and the script without a reload.
    assert.deepEqual(browser.state.calls.insertCSS.map((call) => [call.target.tabId, call.files]), [[7, ["content/darkmode.css"]]]);
    assert.ok(browser.state.calls.executeScript.some((call) => call.target.tabId === 7 && call.files?.includes("content/darkmode.js")));
    assert.deepEqual(browser.state.calls.reloads, []);
  });

  test(`${target}: the redirect chain recorded by the background shows in the popup`, async (t) => {
    const { browser, popup } = await open(t, target);
    const { events } = browser;
    events.beforeRequest.fire({ tabId: 7, type: "main_frame", requestId: "1", url: "http://a.example/" });
    events.beforeRedirect.fire({ tabId: 7, type: "main_frame", requestId: "1", url: "http://a.example/", redirectUrl: "https://example.com/", statusCode: 301, statusLine: "HTTP/1.1 301" });
    events.completed.fire({ tabId: 7, type: "main_frame", requestId: "1", url: "https://example.com/", statusCode: 200 });
    await click(popup, '#nav button[data-page="redirects"]');
    const urls = [...popup.document.querySelectorAll("#redirectChain .step-url")].map((node) => node.textContent);
    assert.deepEqual(urls, ["http://a.example/", "https://example.com/"]);
    events.tabRemoved.fire(7, {});
    await settleAll();
    assert.equal("redirects_tab_7" in browser.state.session, false);
  });
}

test("chrome: redirect tracing starts once webRequest is granted from the Redirects page", async (t) => {
  const { browser, popup } = await open(t, "chrome", { granted: [] });
  const { events } = browser;
  assert.equal(events.beforeRequest.listeners.length, 0, "no webRequest listeners without the permission");
  // The nav click is the user gesture that asks for the permission.
  await click(popup, '#nav button[data-page="redirects"]');
  assert.deepEqual(browser.state.calls.permissionRequests, [["webRequest"]]);
  await settleAll();
  assert.equal(events.beforeRequest.listeners.length, 1, "listeners are added when the permission arrives");
  events.beforeRequest.fire({ tabId: 7, type: "main_frame", requestId: "9", url: "http://a.example/" });
  events.beforeRedirect.fire({ tabId: 7, type: "main_frame", requestId: "9", url: "http://a.example/", redirectUrl: "https://example.com/", statusCode: 302, statusLine: "HTTP/1.1 302" });
  events.completed.fire({ tabId: 7, type: "main_frame", requestId: "9", url: "https://example.com/", statusCode: 200 });
  await click(popup, "#btnRedirectRefresh");
  const urls = [...popup.document.querySelectorAll("#redirectChain .step-url")].map((node) => node.textContent);
  assert.deepEqual(urls, ["http://a.example/", "https://example.com/"]);
});

test("chrome: the JavaScript switch asks for contentSettings on first use", async (t) => {
  const { browser, popup } = await open(t, "chrome", { granted: [] });
  await click(popup, '#nav button[data-page="jstoggle"]');
  const toggle = popup.document.getElementById("jsToggle");
  assert.equal(toggle.disabled, false);
  assert.equal(toggle.checked, false, "the block switch starts off (the browser default)");
  assert.match(popup.document.getElementById("jsStatus").textContent, /Asks for permission on first use/);
  assert.deepEqual(browser.state.calls.permissionRequests, [], "opening the page asks for nothing");
  toggle.checked = true;
  toggle.dispatchEvent(new popup.window.Event("change"));
  await settleAll();
  assert.deepEqual(browser.state.calls.permissionRequests, [["contentSettings"]]);
  assert.deepEqual(browser.state.contentSettings, { "https://example.com/*": "block", "http://example.com/*": "block" });
  assert.equal(popup.document.getElementById("jsStatus").textContent, "JavaScript is blocked on example.com");
});

test("chrome: cookies, webRequest and contentSettings are optional permissions", () => {
  const browser = createBrowser("chrome");
  for (const permission of ["cookies", "webRequest", "contentSettings"]) {
    assert.equal(browser.manifest.permissions.includes(permission), false, permission);
    assert.ok(browser.manifest.optional_permissions.includes(permission), permission);
  }
});

test("chrome: Picture-in-Picture runs the page toggle in the active tab", async (t) => {
  const { browser, popup } = await open(t, "chrome");
  await click(popup, '#nav button[data-page="pip"]');
  await click(popup, "#pipBtn");
  const call = browser.state.calls.executeScript.find((details) => details.func);
  assert.equal(call.target.tabId, 7);
  assert.equal(popup.document.getElementById("pipStatus").textContent, "Video in Picture-in-Picture");
});

test("settings exported by one edition import into another through the Tools page", async (t) => {
  const { browser: chrome, popup: chromePopup } = await open(t, "chrome", {
    local: { nocookie_enabled: false, vsc_enabled: false, "livecss_example.com": "body{color:red}", timeoutMin: 9 },
  });
  let exported;
  chromePopup.window.Blob = class extends chromePopup.window.Blob {
    constructor(parts, options) { super(parts, options); exported = parts.join(""); }
  };
  await click(chromePopup, '#nav button[data-page="tools"]');
  await click(chromePopup, "#settingsExport");
  assert.equal(chrome.state.calls.downloads.length, 1);
  const payload = JSON.parse(exported);
  assert.equal(payload.settings.timeoutMin, 9);

  const { browser: zen, popup: zenPopup } = await open(t, "zen");
  await click(zenPopup, '#nav button[data-page="tools"]');
  const input = zenPopup.document.getElementById("settingsImport");
  const file = new zenPopup.window.File([JSON.stringify(payload)], "backup.json", { type: "application/json" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new zenPopup.window.Event("change"));
  await settleAll();
  assert.match(zenPopup.document.querySelector(".confirm-dialog").textContent, /not supported by this edition/);
  await click(zenPopup, ".confirm-dialog .btn-save");
  assert.equal(zen.state.local.nocookie_enabled, false);
  assert.equal(zen.state.local["livecss_example.com"], "body{color:red}");
  assert.equal("timeoutMin" in zen.state.local, false, "Tab Cleaner settings are not imported into Zen");
  await settleAll();
  // The imported Live CSS host and the disabled features reach the registry.
  assert.deepEqual(zen.state.registered.get("holster-livecss").matches, ["*://example.com/*"]);
  assert.equal(zen.state.registered.has("holster-nocookie"), false);
  assert.equal(zen.state.registered.has("holster-speed"), false);
});
