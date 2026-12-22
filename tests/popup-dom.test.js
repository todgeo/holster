"use strict";

// Built popups in jsdom: navigation, confirm dialog, edition notices and panels.
const test = require("node:test");
const assert = require("node:assert/strict");
const { TARGETS, features, loadPopup, settle } = require("./helpers/extension.js");

async function open(t, target, data, options) {
  const popup = await loadPopup(target, data, options);
  t.after(() => popup.window.close());
  return popup;
}

async function click(popup, selector) {
  popup.document.querySelector(selector).click();
  await settle();
  await settle();
}

test("every page opens from the nav, is remembered, and falls back to Time", async (t) => {
  for (const target of TARGETS) {
    const popup = await open(t, target);
    assert.equal(popup.document.querySelector(".page.active").id, "page-focus", target);
    for (const button of popup.document.querySelectorAll("#nav button")) {
      button.click();
      await settle();
      assert.equal(popup.document.querySelector(".page.active").id, `page-${button.dataset.page}`, target);
      assert.equal(popup.document.querySelectorAll(".page.active").length, 1, target);
      assert.equal(popup.data.last_tab, button.dataset.page, target);
    }
    await settle();
    assert.equal(popup.window.HolsterDiagnostics.snapshot().length, 0, target);
  }
  const restored = await open(t, "chrome", { last_tab: "speed" });
  assert.equal(restored.document.querySelector(".page.active").id, "page-speed");
  const unavailable = await open(t, "zen", { last_tab: "tabcleaner" });
  assert.equal(unavailable.document.querySelector(".page.active").id, "page-focus");
});

test("the in-popup confirm dialog is accessible and resolves on every path", async (t) => {
  const popup = await open(t, "safari");
  const { HolsterPopup } = popup.window;
  const answer = HolsterPopup.confirm("Delete everything?", { confirmLabel: "Delete", danger: true });
  const dialog = popup.document.querySelector('.confirm-dialog[role="dialog"]');
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.equal(popup.document.getElementById(dialog.getAttribute("aria-labelledby")).textContent, "Delete everything?");
  assert.equal(popup.document.activeElement.textContent, "Cancel");
  dialog.dispatchEvent(new popup.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(await answer, false);
  assert.equal(popup.document.querySelector('.confirm-dialog[role="dialog"]'), null);

  const accepted = HolsterPopup.confirm("Export?", { confirmLabel: "Export" });
  assert.equal(popup.document.activeElement.textContent, "Export");
  popup.document.activeElement.click();
  assert.equal(await accepted, true);
});

test("Delete all cookies asks first and does nothing when cancelled", async (t) => {
  const removed = [];
  const popup = await open(t, "chrome");
  popup.chrome.cookies.getAll = async () => [
    { name: "a", value: "1", domain: "example.com", path: "/", secure: true },
    { name: "b", value: "2", domain: "example.com", path: "/", secure: true },
  ];
  popup.chrome.cookies.remove = async (details) => { removed.push(details.name); };
  await click(popup, '#nav button[data-page="cookies"]');
  await click(popup, "#btnDeleteAll");
  assert.match(popup.document.querySelector('.confirm-dialog[role="dialog"]').textContent, /Delete all 2 cookies for example\.com/);
  await click(popup, ".confirm-dialog .btn-cancel");
  assert.deepEqual(removed, []);
  await click(popup, "#btnDeleteAll");
  await click(popup, ".confirm-dialog .confirm-danger");
  assert.deepEqual(removed, ["a", "b"]);
});

test("private Chrome windows get a notice and Zen reports restricted website access", async (t) => {
  const privatePopup = await open(t, "chrome", {}, { incognito: true });
  assert.match(privatePopup.document.body.firstElementChild.textContent, /Private window/);
  const zen = await open(t, "zen", {}, { permissionsAllowed: false });
  assert.match(zen.document.getElementById("permissionStatus").textContent, /restricted/);
  const allowed = await open(t, "zen");
  assert.equal(allowed.document.getElementById("permissionStatus").textContent, "");
});

test("Tools pauses the current site and saves Google toggles on every edition", async (t) => {
  for (const target of TARGETS) {
    const popup = await open(t, target);
    await click(popup, '#nav button[data-page="tools"]');
    assert.equal(popup.document.getElementById("healthCurrentSite").textContent, "example.com", target);
    await click(popup, "#pauseSiteBtn");
    assert.deepEqual([...popup.data.sl_paused_hosts], ["example.com"], target);
    // Content scripts react to the storage change; the tab is not reloaded.
    assert.deepEqual(popup.calls.reloads, [], target);
    assert.equal(popup.document.getElementById("pauseSiteBtn").textContent, "Resume page tools here", target);
    await click(popup, "#reloadTabBtn");
    assert.deepEqual(popup.calls.reloads, [7], target);
    const gmaps = popup.document.getElementById("gmapsToggle");
    gmaps.checked = false;
    gmaps.dispatchEvent(new popup.window.Event("change"));
    await settle();
    assert.equal(popup.data.gmaps_enabled, false, target);
  }
});

test("JavaScript toggle reports when the browser has no backend yet", async (t) => {
  const popup = await open(t, "zen");
  await click(popup, '#nav button[data-page="jstoggle"]');
  assert.equal(popup.document.getElementById("jsToggle").disabled, true);
  assert.match(popup.document.getElementById("jsStatus").textContent, /Not available/);
  assert.ok(popup.calls.messages.some((message) => message.type === "jstoggle:get" && message.host === "example.com"));
});

test("imported HTML-looking shortcut labels stay text", async (t) => {
  const popup = await open(t, "zen", {
    vsc_shortcuts: [{ id: "preferred_1", label: "<img src=x onerror=alert(1)>", key: "E", action: "preferred", value: 2, enabled: true, ctrl: false, shift: false, alt: false }],
  });
  await click(popup, '#nav button[data-page="speed"]');
  assert.equal(popup.document.getElementById("vscShortcutList").children.length, 10);
  assert.equal(popup.document.querySelector("#vscShortcutList img"), null);
  assert.match(popup.document.getElementById("vscShortcutList").textContent, /<img/);
});

test("edition-specific wording comes from data-targets", async (t) => {
  const zen = await open(t, "zen");
  const chrome = await open(t, "chrome");
  assert.match(zen.document.getElementById("page-nocookie").textContent, /Unrecognized banners remain visible/);
  assert.doesNotMatch(zen.document.getElementById("page-nocookie").textContent, /closes or hides/);
  assert.match(chrome.document.getElementById("page-nocookie").textContent, /closes or hides/);
  assert.match(zen.document.getElementById("page-speed").textContent, /always ignored while typing/);
  assert.match(zen.document.getElementById("page-tools").textContent, /browser’s built-in Picture-in-Picture/);
  assert.doesNotMatch(chrome.document.getElementById("page-tools").textContent, /Zen/);
});

test("the rail groups pages by the feature table and marks tools that are on", async (t) => {
  const { FEATURES, POPUP_GROUPS } = await features();
  const popup = await open(t, "chrome", { xdim_enabled: true }, { tabs: [{ id: 7, url: "https://x.com/home" }] });
  await settle(); await settle();
  const headings = [...popup.document.querySelectorAll("#nav .nav-group")].map((node) => node.textContent);
  assert.deepEqual(headings, ["This page", ...Object.values(POPUP_GROUPS).filter(Boolean)], "x.com puts its tools under This page");
  const dotted = [...popup.document.querySelectorAll("#nav button")]
    .filter((button) => button.querySelector(".nav-dot")).map((button) => button.dataset.page);
  // Site tools only show on their site; the YouTube one does not show on x.com.
  for (const id of ["xdim", "xunhook", "nocookie", "speed"]) assert.ok(dotted.includes(id), id);
  assert.equal(dotted.includes("unhook"), false);
  assert.equal(dotted.includes("xreply"), false, "X Reply is off by default");
  assert.equal(dotted.includes("jsonformat"), false);
  assert.ok(FEATURES.find((feature) => feature.id === "xdim").popup.group === "sites");

  // Pausing the site removes page-tool dots and warns on Tools.
  popup.chrome.storage.local.set({ sl_paused_hosts: ["x.com"] });
  await settle(); await settle(); await settle();
  const tools = popup.document.querySelector('#nav button[data-page="tools"]');
  assert.ok(tools.querySelector(".nav-dot.warn"));
  assert.equal(popup.document.querySelector('#nav button[data-page="xdim"] .nav-dot'), null);
});

test("the rail reads storage once and keeps its dots current from change events", async (t) => {
  let fullReads = 0;
  let release;
  const popup = await open(t, "chrome", {}, {
    tabs: [{ id: 7, url: "https://x.com/home" }],
    setup(window) {
      const local = window.chrome.storage.local;
      const get = local.get;
      local.get = (keys, callback) => {
        if (keys !== null) return get(keys, callback);
        fullReads++;
        const result = get(null);
        return new Promise((resolve) => { release = () => resolve(result); });
      };
    },
  });
  const dot = (id) => popup.document.querySelector(`#nav button[data-page="${id}"] .nav-dot`);

  // A change that lands before the first read finishes is replayed, not lost.
  popup.chrome.storage.local.set({ xdim_enabled: true });
  release();
  await settle(); await settle();
  assert.ok(dot("xdim"));

  // Later writes and removals update the dots without reading everything again.
  popup.chrome.storage.local.set({ sl_paused_hosts: ["x.com"] });
  await settle(); await settle(); await settle();
  assert.equal(dot("xdim"), null);
  assert.ok(popup.document.querySelector('#nav button[data-page="tools"] .nav-dot.warn'));
  popup.chrome.storage.local.remove("sl_paused_hosts");
  await settle(); await settle(); await settle();
  assert.ok(dot("xdim"));
  assert.equal(popup.document.querySelector('#nav button[data-page="tools"] .nav-dot'), null);
  for (let i = 0; i < 5; i++) popup.chrome.storage.local.set({ __holster_tt4b__LIMIT: [] });
  await settle(); await settle(); await settle();
  assert.equal(fullReads, 1);
  assert.equal(popup.document.querySelectorAll('#nav button[data-page="xdim"] .nav-dot').length, 1);
});

test("pages that only edit settings are read-only in a private Chrome window", async (t) => {
  const popup = await open(t, "chrome", {}, { incognito: true });
  await settle();
  assert.equal(popup.document.querySelector("#page-darkmode .page-body").inert, true);
  assert.equal(popup.document.querySelector("#page-darkmode .page-head .switch").inert, true);
  assert.notEqual(popup.document.querySelector("#page-cookies .page-body").inert, true, "cookies use the private store");
  assert.equal(popup.document.querySelector('#nav button[data-page="focus"] .nav-dot'), null, "Time & Focus is off");
});

test("constrained popups keep labelled navigation and fit the browser viewport", async (t) => {
  for (const target of TARGETS) {
    const { document } = await open(t, target);
    const css = [...document.querySelectorAll("style")].map(style => style.textContent).join("\n");
    assert.doesNotMatch(css, /html[^{]*\{[^}]*max-(width|height): 100v/);
    assert.match(css, /@media \(min-width: 320px\)\s*\{\s*body \{ max-width: 100vw/);
    assert.match(css, /@media \(width < 600px\)\s*\{\s*:root \{ --rail-w: 56px/);
    for (const button of document.querySelectorAll("#nav button")) {
      assert.ok(button.title.includes(button.querySelector(".nav-label").textContent));
    }
  }
});

test("Shrink keeps the current panel and persists until Full restores the layout", async (t) => {
  const popup = await open(t, "chrome", { last_tab: "unhook" });
  await click(popup, "#fitPopup");
  assert.equal(popup.data.popup_fit, true);
  assert.equal(popup.document.querySelector(".page.active").id, "page-unhook");
  const restored = await open(t, "chrome", { ...popup.data });
  assert.ok(restored.document.body.classList.contains("fit-popup"));
  assert.equal(restored.document.querySelector("#fitPopup").textContent, "Full");
  await click(restored, "#fitPopup");
  assert.equal(restored.data.popup_fit, false);
  assert.ok(!restored.document.body.classList.contains("fit-popup"));
  assert.equal(restored.document.querySelector("#fitPopup").textContent, "Shrink");
});

test("Tools sits below the scrolling list in every edition", async (t) => {
  for (const target of TARGETS) {
    const { document } = await open(t, target);
    assert.deepEqual([...document.querySelectorAll("#navFoot button")].map((button) => button.dataset.page), ["tools"], target);
    assert.equal(document.querySelector('#navList button[data-page="tools"]'), null, target);
  }
});

test("each part of YouTube Unhook has its own switch, inactive while the tool is off", async (t) => {
  const popup = await open(t, "chrome", { last_tab: "unhook", unhook_shorts: false });
  await settle();
  const { document } = popup;
  const parts = [...document.querySelectorAll("#unhookParts input")];
  assert.deepEqual(parts.map((input) => [input.dataset.key, input.checked]),
    [["unhook_home", true], ["unhook_sidebar", true], ["unhook_endscreen", true], ["unhook_shorts", false]]);
  document.getElementById("unhookSidebar").click();
  await settle();
  assert.equal(popup.data.unhook_sidebar, false);
  document.getElementById("unhookToggle").click();
  await settle();
  assert.equal(popup.data.unhook_enabled, false);
  assert.ok(parts.every((input) => input.disabled));
});

test("a fully transparent speed controller can be saved", async (t) => {
  const popup = await open(t, "chrome", { last_tab: "speed" });
  await settle();
  const opacity = popup.document.getElementById("vscOpacity");
  opacity.value = "0";
  opacity.dispatchEvent(new popup.window.Event("change"));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual({ ...popup.data.vsc_advanced }, { opacity: 0, buttonSize: 14 });
});

// The rail as a list: "#Heading" for a group heading, the page id for a row.
const rail = (popup) => [...popup.document.querySelectorAll("#navList > *, #navFoot > *")]
  .map((node) => (node.classList.contains("nav-group") ? `#${node.textContent}` : node.dataset.page));

test("tools made for the active site move to a This page group at the top", async (t) => {
  const cases = [
    ["chrome", "https://www.youtube.com/watch?v=1", ["unhook"], ["xdim", "xunhook", "xreply"]],
    ["chrome", "https://x.com/home", ["xdim", "xunhook", "xreply"], ["unhook"]],
    ["chrome", "https://mobile.twitter.com/i", ["xdim", "xunhook", "xreply"], ["unhook"]],
    ["safari", "https://m.youtube.com/", ["unhook"], ["xunhook"]],
    ["zen", "https://x.com/home", ["xunhook"], ["unhook"]],
  ];
  for (const [target, url, here, sites] of cases) {
    const popup = await open(t, target, { last_tab: "speed" }, { tabs: [{ id: 7, url }] });
    await settle(); await settle();
    const items = rail(popup);
    const label = `${target} ${url}`;
    assert.deepEqual(items.slice(0, here.length + 2), ["#This page", ...here, "#Everyday"], label);
    const start = items.indexOf("#Sites");
    assert.deepEqual(items.slice(start + 1, start + 1 + sites.length), sites, label);
    const rows = items.filter((item) => !item.startsWith("#"));
    assert.equal(rows.length, new Set(rows).size, `${label}: every tool appears once`);
    assert.equal(popup.document.querySelector(".page.active").id, "page-speed", `${label}: the last panel stays open`);
    assert.equal(popup.document.querySelector(".nav-here").getAttribute("role"), "presentation", label);
  }
});

test("sites without their own tools and non-web pages keep the rail as built", async (t) => {
  const { POPUP_GROUPS } = await features();
  for (const url of ["https://example.com/", "chrome://extensions/", "https://notyoutube.com/", "https://youtube.com.evil.example/"]) {
    const popup = await open(t, "chrome", {}, { tabs: [{ id: 7, url }] });
    await settle(); await settle();
    const headings = rail(popup).filter((item) => item?.startsWith("#")).map((item) => item.slice(1));
    assert.deepEqual(headings, Object.values(POPUP_GROUPS).filter(Boolean), url);
    assert.equal(popup.document.querySelector(".nav-here"), null, url);
  }
});

test("a group left without rows loses its heading", async (t) => {
  // Put YouTube Unhook under Everyday before the rail is built, so every tool left
  // in Sites is an X tool and x.com empties that group.
  const { JSDOM } = require("jsdom");
  const { chromeMock, readDist, runScripts } = require("./helpers/extension.js");
  const dom = new JSDOM(readDist("chrome", "popup.html"), { runScripts: "outside-only", url: "https://extension.test/popup.html" });
  t.after(() => dom.window.close());
  dom.window.chrome = chromeMock({}, { tabs: [{ id: 7, url: "https://x.com/home" }] }).chrome;
  const scripts = [...dom.window.document.querySelectorAll("script[src]")].map((script) => script.getAttribute("src"));
  runScripts(dom, "chrome", scripts.filter((src) => src !== "popup/boot.js"));
  const unhook = dom.window.document.getElementById("page-unhook");
  unhook.dataset.group = "everyday";
  dom.window.document.getElementById("page-focus").after(unhook);
  runScripts(dom, "chrome", ["popup/boot.js"]);
  await settle(); await settle();
  const items = rail({ document: dom.window.document });
  assert.deepEqual(items.slice(0, 5), ["#This page", "xdim", "xunhook", "xreply", "#Everyday"]);
  assert.equal(items.includes("#Sites"), false);
  for (let index = 0; index < items.length; index++) {
    if (items[index]?.startsWith("#")) assert.ok(items[index + 1] && !items[index + 1].startsWith("#"), `${items[index]} has rows`);
  }
});

test("a new installation opens on the Welcome panel with the edition's default-on tools", async (t) => {
  const expected = {
    chrome: ["welcomeFocus", "welcomeNocookie", "welcomeUnhook", "welcomeXunhook", "welcomeSpeed", "welcomeJsonformat"],
    safari: ["welcomeFocus", "welcomeNocookie", "welcomeUnhook", "welcomeXunhook", "welcomeSpeed", "welcomeJsonformat"],
    zen: ["welcomeFocus", "welcomeNocookie", "welcomeUnhook", "welcomeXunhook", "welcomeSpeed"],
  };
  for (const target of TARGETS) {
    const popup = await open(t, target, { first_run_pending: true, last_tab: "speed" });
    await settle(); await settle();
    const { document } = popup;
    assert.equal(document.querySelector(".page.active").id, "page-welcome", target);
    assert.equal(document.querySelectorAll(".page.active").length, 1, target);
    assert.equal(document.querySelector("#nav button.active"), null, `${target}: no rail row is current`);
    const inputs = [...document.querySelectorAll("#page-welcome input[data-key]")];
    assert.deepEqual(inputs.map((input) => input.id), expected[target], target);
    assert.ok(inputs.every((input) => input.checked), `${target}: every listed tool starts on`);
    assert.ok(document.getElementById("welcomeDone"), target);
    assert.equal(popup.data.first_run_pending, true, `${target}: still pending until Done or a tool`);
  }
});

test("Welcome switches write each tool's own setting and Done opens Time & Focus", async (t) => {
  const popup = await open(t, "chrome", { first_run_pending: true, nocookie_enabled: false });
  await settle(); await settle();
  const { document } = popup;
  assert.equal(document.getElementById("welcomeNocookie").checked, false, "reflects a stored setting");
  for (const [id, key, value] of [["welcomeFocus", "__holster_tt4b_paused", true],
    ["welcomeNocookie", "nocookie_enabled", true], ["welcomeSpeed", "vsc_enabled", false]]) {
    document.getElementById(id).click();
    await settle();
    assert.equal(popup.data[key], value, id);
  }
  await click(popup, "#welcomeDone");
  assert.equal(document.querySelector(".page.active").id, "page-focus");
  assert.equal("first_run_pending" in popup.data, false);
  assert.equal(popup.data.last_tab, "focus");
  assert.equal(document.getElementById("trackerPaused").checked, false, "Time & Focus shows the switch set on Welcome");
});

test("opening a tool ends the Welcome panel; closing the popup does not", async (t) => {
  const closed = await open(t, "zen", { first_run_pending: true });
  await settle();
  assert.equal(closed.document.querySelector(".page.active").id, "page-welcome");
  closed.window.dispatchEvent(new closed.window.Event("pagehide"));
  await settle();
  assert.equal(closed.data.first_run_pending, true);

  const popup = await open(t, "zen", { first_run_pending: true });
  await settle();
  await click(popup, '#nav button[data-page="cookies"]');
  assert.equal(popup.document.querySelector(".page.active").id, "page-cookies");
  assert.equal("first_run_pending" in popup.data, false);
});

test("private windows and existing installations skip the Welcome panel", async (t) => {
  const privateWindow = await open(t, "chrome", { first_run_pending: true, last_tab: "speed" }, { incognito: true });
  await settle(); await settle();
  assert.equal(privateWindow.document.querySelector(".page.active").id, "page-speed");
  assert.equal(privateWindow.data.first_run_pending, true, "left for a normal window");
  const existing = await open(t, "safari", { last_tab: "speed" });
  await settle();
  assert.equal(existing.document.querySelector(".page.active").id, "page-speed");
});
