"use strict";

// Phase 2 (content): the popup modules for page tools only write storage
// (no tabs.sendMessage toggles), and the edition-specific panel notes.
const test = require("node:test");
const assert = require("node:assert/strict");
const { TARGETS, loadPopup, readRoot, settle } = require("./helpers/extension.js");

const MODULES = ["darkmode", "xdim", "nocookie", "livecss", "unhook", "xunhook", "xreply", "jsonformat", "speed"];

async function open(t, target, data) {
  const popup = await loadPopup(target, data);
  t.after(() => popup.window.close());
  return popup;
}

async function show(popup, page) {
  const button = popup.document.querySelector(`#nav button[data-page="${page}"]`);
  if (!button) return false;
  button.click();
  await settle(); await settle(); await settle();
  return true;
}

async function toggle(popup, id) {
  popup.document.getElementById(id).click();
  await settle(); await settle();
}

test("page-tool popup modules contain no tab messaging", () => {
  for (const id of MODULES) {
    const source = readRoot(`src/popup/features/${id}.js`);
    assert.doesNotMatch(source, /tabs\.sendMessage|runtime\.sendMessage/, id);
  }
});

test("simple page-tool switches write their storage key and send no tab messages", async (t) => {
  const switches = { xunhook: ["xunhookToggle", "xunhook_enabled"], xreply: ["xreplyToggle", "xreply_enabled"],
    unhook: ["unhookToggle", "unhook_enabled"], jsonformat: ["jsonformatToggle", "jsonformat_enabled"],
    nocookie: ["nocookieToggle", "nocookie_enabled"], xdim: ["xdimToggle", "xdim_enabled"] };
  for (const target of TARGETS) {
    const popup = await open(t, target);
    for (const [page, [id, key]] of Object.entries(switches)) {
      if (!(await show(popup, page))) continue;
      const before = popup.document.getElementById(id).checked;
      await toggle(popup, id);
      assert.equal(popup.data[key], !before, `${target}:${page}`);
      await toggle(popup, id);
      assert.equal(popup.data[key], before, `${target}:${page}`);
    }
    if (await show(popup, "xdim")) {
      popup.document.querySelector('.xdim-dot[data-theme="plum"]').click();
      await settle();
      assert.equal(popup.data.xdim_theme, "plum");
    }
    assert.deepEqual(popup.calls.tabMessages, [], target);
  }
});

test("dark mode panel: site and global scope, brightness and skip-dark from storage only", async (t) => {
  for (const target of ["chrome", "zen"]) {
    const popup = await open(t, target, { darkmode_global: true, "darkmode_example.com": false });
    await show(popup, "darkmode");
    const { document } = popup;
    assert.equal(document.getElementById("darkToggle").checked, false, "site override shown for this site");
    assert.equal(document.getElementById("darkSkipDark").checked, true, "skip-dark defaults to on");
    document.getElementById("scopeGlobal").click();
    assert.equal(document.getElementById("darkToggle").checked, true, "global scope shows the global switch");
    await toggle(popup, "darkToggle");
    assert.equal(popup.data.darkmode_global, false);
    document.getElementById("scopeSite").click();
    await toggle(popup, "darkToggle");
    assert.equal(popup.data["darkmode_example.com"], true);
    const range = document.getElementById("darkBrightness");
    range.value = "80";
    range.dispatchEvent(new popup.window.Event("change"));
    await settle();
    assert.equal(popup.data.darkmode_brightness, 80);
    await toggle(popup, "darkSkipDark");
    assert.equal(popup.data.darkmode_skip_dark_sites, false);
    assert.deepEqual(popup.calls.tabMessages, [], target);
  }
});

test("dark mode panel does not write a per-site key on non-web pages", async (t) => {
  const popup = await loadPopup("chrome", {}, { tabs: [{ id: 3, url: "chrome://extensions/" }] });
  t.after(() => popup.window.close());
  await show(popup, "darkmode");
  assert.equal(popup.document.getElementById("scopeSite").disabled, true);
  await toggle(popup, "darkToggle");
  assert.deepEqual(Object.keys(popup.data).filter((key) => key.startsWith("darkmode_")), ["darkmode_global"]);
});

test("cookie consent panel: reject-only switch on Chrome and Safari, absent on Zen", async (t) => {
  for (const target of ["chrome", "safari"]) {
    const popup = await open(t, target, { nocookie_reject_only: true });
    await show(popup, "nocookie");
    const box = popup.document.getElementById("nocookieRejectOnly");
    assert.equal(box.checked, true, target);
    await toggle(popup, "nocookieRejectOnly");
    assert.equal(popup.data.nocookie_reject_only, false, target);
  }
  const zen = await open(t, "zen");
  await show(zen, "nocookie");
  assert.equal(zen.document.getElementById("nocookieRejectOnly"), null);
});

test("Live CSS edits are saved per host while typing; Clear asks, then removes the key", async (t) => {
  for (const target of TARGETS) {
    const popup = await open(t, target, { "livecss_example.com": "p {}" });
    await show(popup, "livecss");
    const editor = popup.document.getElementById("livecssEditor");
    assert.equal(editor.value, "p {}");
    editor.value = "body { color: red; }";
    editor.dispatchEvent(new popup.window.Event("input"));
    await new Promise((resolve) => setTimeout(resolve, 320));
    assert.equal(popup.data["livecss_example.com"], "body { color: red; }", target);
    popup.document.getElementById("livecssClear").click();
    await settle();
    popup.document.querySelector(".confirm-dialog .btn-cancel").click();
    await settle(); await settle();
    assert.equal(popup.data["livecss_example.com"], "body { color: red; }", `${target}: cancel keeps the CSS`);
    popup.document.getElementById("livecssClear").click();
    await settle();
    popup.document.querySelector(".confirm-dialog .confirm-danger").click();
    await settle(); await settle();
    assert.equal("livecss_example.com" in popup.data, false, target);
    assert.deepEqual(popup.calls.tabMessages, [], target);
  }
});

test("Safari overlap notes appear only in the Safari edition", async (t) => {
  for (const target of TARGETS) {
    const popup = await open(t, target);
    const unhook = popup.document.getElementById("page-unhook").textContent;
    const speed = popup.document.getElementById("page-speed").textContent;
    const safari = target === "safari";
    assert.equal(/Hide Distracting Items/.test(unhook), safari, target);
    assert.equal(/Video Viewer and Picture in Picture are in the Page menu/.test(speed), safari, target);
  }
});

test("speed panel builds its rows from DOM nodes and saves edits to storage", async (t) => {
  const popup = await open(t, "zen", {
    vsc_siteRules: [{ pattern: '"><img src=x onerror=alert(1)>', disabled: true, speed: "" }],
  });
  await show(popup, "speed");
  const { document, window } = popup;
  const rules = document.querySelectorAll("#vscSiteRules .vsc-rule-row");
  assert.equal(rules.length, 1);
  assert.equal(document.querySelector("#vscSiteRules img"), null);
  assert.equal(rules[0].querySelector('[data-vsc-rule-field="pattern"]').value, '"><img src=x onerror=alert(1)>');
  assert.equal(rules[0].querySelector('[data-vsc-rule-field="disabled"]').checked, true);
  const shortcuts = document.querySelectorAll("#vscShortcutList .vsc-row");
  assert.equal(shortcuts.length, 10);
  assert.equal(shortcuts[0].querySelector('[data-vsc-field="value"]').disabled, true, "display has no value");
  const key = shortcuts[1].querySelector('[data-vsc-field="key"]');
  key.value = "q";
  key.dispatchEvent(new window.Event("change"));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(popup.data.vsc_shortcuts[1].key, "Q");
  document.querySelector("#vscSiteRules [data-vsc-rule-remove]").click();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(popup.data.vsc_siteRules, []);
  assert.deepEqual(popup.calls.tabMessages, []);
});
