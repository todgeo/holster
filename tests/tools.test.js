"use strict";

// Tools page: live per-site pause, settings import/export with counts, Google
// toggles per edition and the private-window guard.
const test = require("node:test");
const assert = require("node:assert/strict");
const { TARGETS, loadPopup, settle } = require("./helpers/extension.js");

async function flush() {
  for (let i = 0; i < 8; i += 1) await settle();
}

async function openTools(t, target, data = {}, options = {}) {
  const popup = await loadPopup(target, data, options);
  t.after(() => popup.window.close());
  popup.document.querySelector('#nav button[data-page="tools"]').click();
  await flush();
  return popup;
}

async function click(popup, selector) {
  popup.document.querySelector(selector).click();
  await flush();
}

// Feeds `text` to the hidden file input as if the user picked a file.
async function importFile(popup, text) {
  const input = popup.document.getElementById("settingsImport");
  Object.defineProperty(input, "files", { configurable: true, value: [{ size: text.length, text: async () => text }] });
  input.dispatchEvent(new popup.window.Event("change"));
  await flush();
}

test("pause and resume toggle the host in sl_paused_hosts without reloading", async (t) => {
  for (const target of TARGETS) {
    const popup = await openTools(t, target, { sl_paused_hosts: ["other.test"] });
    const changes = [];
    popup.chrome.storage.onChanged.addListener((change) => changes.push(Object.keys(change)));
    await click(popup, "#pauseSiteBtn");
    assert.deepEqual([...popup.data.sl_paused_hosts], ["example.com", "other.test"], target);
    assert.equal(popup.document.getElementById("pauseSiteBtn").getAttribute("aria-pressed"), "true", target);
    assert.match(popup.document.getElementById("pauseStatus").textContent, /paused on example\.com/, target);
    await click(popup, "#pauseSiteBtn");
    assert.deepEqual([...popup.data.sl_paused_hosts], ["other.test"], target);
    assert.equal(popup.document.getElementById("pauseSiteBtn").textContent, "Pause page tools here", target);
    assert.deepEqual(changes, [["sl_paused_hosts"], ["sl_paused_hosts"]], target);
    assert.deepEqual(popup.calls.reloads, [], target);
  }
});

test("pause is unavailable on pages without a web host", async (t) => {
  const popup = await openTools(t, "zen", {}, { tabs: [{ id: 3, url: "about:blank" }] });
  assert.equal(popup.document.getElementById("pauseSiteBtn").disabled, true);
  await click(popup, "#pauseSiteBtn");
  assert.equal("sl_paused_hosts" in popup.data, false);
});

test("private Chrome windows cannot pause sites, toggle Google tools or import", async (t) => {
  const popup = await openTools(t, "chrome", {}, { incognito: true });
  for (const id of ["pauseSiteBtn", "gmapsToggle", "viewimageToggle", "settingsImportBtn"]) {
    assert.equal(popup.document.getElementById(id).disabled, true, id);
  }
  await importFile(popup, JSON.stringify({ format: "holster-settings", version: 1, settings: { gmaps_enabled: false } }));
  assert.equal("gmaps_enabled" in popup.data, false);
});

test("View Image toggle exists only on Chrome; Google Maps on every edition", async (t) => {
  for (const target of TARGETS) {
    const popup = await openTools(t, target);
    assert.ok(popup.document.getElementById("gmapsToggle"), target);
    assert.equal(!!popup.document.getElementById("viewimageToggle"), target === "chrome", target);
  }
  const chrome = await openTools(t, "chrome");
  const toggle = chrome.document.getElementById("viewimageToggle");
  assert.equal(toggle.checked, true);
  toggle.checked = false;
  toggle.dispatchEvent(new chrome.window.Event("change"));
  await flush();
  assert.equal(chrome.data.viewimage_enabled, false);
});

test("import asks first, writes only supported settings and reports the counts", async (t) => {
  const popup = await openTools(t, "zen", { unhook_enabled: true });
  const file = JSON.stringify({
    format: "holster-settings",
    version: 1,
    settings: {
      unhook_enabled: false, sl_paused_hosts: ["a.test"], jstoggle_blocked_hosts: ["b.test"],
      enabled: true, xdim_enabled: true, closed_tabs: ["x"],
    },
  });
  await importFile(popup, file);
  const dialog = popup.document.querySelector(".confirm-dialog");
  assert.match(dialog.textContent, /Import 3 settings\?/);
  assert.match(dialog.textContent, /3 entries are not supported/);
  await click(popup, ".confirm-dialog .btn-cancel");
  assert.equal(popup.data.unhook_enabled, true);
  assert.match(popup.document.getElementById("settingsBackupStatus").textContent, /cancelled/);

  await importFile(popup, file);
  await click(popup, ".confirm-dialog .btn-save");
  assert.equal(popup.data.unhook_enabled, false);
  assert.deepEqual([...popup.data.sl_paused_hosts], ["a.test"]);
  assert.deepEqual([...popup.data.jstoggle_blocked_hosts], ["b.test"]);
  for (const key of ["enabled", "xdim_enabled", "closed_tabs"]) assert.equal(key in popup.data, false, key);
  assert.equal(popup.document.getElementById("settingsBackupStatus").textContent, "Imported 3 settings; skipped 3.");
});

test("an invalid backup imports nothing and says why", async (t) => {
  const popup = await openTools(t, "safari", { unhook_enabled: true });
  await importFile(popup, "{not json");
  assert.match(popup.document.getElementById("settingsBackupStatus").textContent, /not a valid Holster settings backup/);
  await importFile(popup, JSON.stringify({ format: "holster-settings", version: 1, settings: { unhook_enabled: false, sl_paused_hosts: ["bad host"] } }));
  assert.match(popup.document.getElementById("settingsBackupStatus").textContent, /Invalid setting: sl_paused_hosts\. Nothing was imported/);
  assert.equal(popup.data.unhook_enabled, true);
  assert.equal(popup.document.querySelector(".confirm-dialog"), null);
});

test("export writes a schema file with the count of exported settings", async (t) => {
  const popup = await openTools(t, "chrome", { unhook_enabled: false, closed_tabs: ["secret"], enabled: true });
  let blobText = null;
  popup.window.URL.createObjectURL = (blob) => {
    blobText = blob.text();
    return "blob:test";
  };
  popup.window.URL.revokeObjectURL = () => {};
  popup.window.HTMLAnchorElement.prototype.click = function () {};
  await click(popup, "#settingsExport");
  const payload = JSON.parse(await blobText);
  assert.equal(payload.format, "holster-settings");
  assert.deepEqual(payload.settings, { unhook_enabled: false, enabled: true, last_tab: "tools" });
  assert.match(popup.document.getElementById("settingsBackupStatus").textContent, /Exported 3 settings/);
});
