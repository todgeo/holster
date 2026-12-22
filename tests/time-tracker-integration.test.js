"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { root, readRoot: read, readDist, ensureBuilt, loadPopup, settle } = require("./helpers/extension.js");

test("all browser manifests expose one full-page tracker dashboard", () => {
  ensureBuilt();
  for (const target of ["chrome", "safari", "zen"]) {
    const file = `dist/${target}-extension/manifest.json`;
    const data = JSON.parse(readDist(target, "manifest.json"));
    assert.equal(data.manifest_version, 3, file);
    assert.equal(data.incognito, target === "chrome" ? "spanning" : "not_allowed", file);
    assert.equal(data.options_ui.page, "time-tracker/static/app.html", file);
    const table = {};
    new Function("globalThis", readDist(target, "background/content-table.js"))(table);
    assert.ok(table.HolsterContentTable.some((row) => row.files.includes("time-tracker/content_scripts.js")), file);
    assert.equal(JSON.stringify(data).includes("blocked.html"), false, file);
    assert.equal(JSON.stringify(data).includes("focus-core.js"), false, file);
  }
});

test("Time & Focus popup shows tracker totals and drives sessions, pause and the dashboard", async (t) => {
  for (const target of ["chrome", "safari", "zen"]) {
    const requests = [];
    let session = null;
    const popup = await loadPopup(target, {}, {
      respond(message) {
        if (message.namespace !== "holster-time-tracker") return { ok: true };
        requests.push([message.code, message.data]);
        if (message.code === "stat.sites") {
          return { code: "success", data: [
            { siteKey: { host: "a.example" }, focus: 90 * 60000, time: 3 },
            { siteKey: { host: "b.example" }, focus: 5 * 60000, time: 2 },
          ] };
        }
        if (message.code === "focus.current") return { code: "success", data: session };
        if (message.code === "focus.action") {
          session = message.data === "stop" ? null : { state: "running", phase: "focus", duration: 1500 };
          return { code: "success" };
        }
        return { code: "error", msg: "unknown" };
      },
    });
    t.after(() => popup.window.close());
    const created = [];
    popup.chrome.tabs.create = async (details) => { created.push(details.url); };
    const $ = (id) => popup.document.getElementById(id);
    await settle();
    assert.equal(popup.document.querySelector(".page.active").id, "page-focus", target);
    assert.equal($("trackerToday").textContent, "1h 35m", target);
    assert.equal($("trackerState").textContent, "Tracking active", target);
    assert.equal($("trackerTodayDetail").textContent, "2 sites, 5 visits", target);
    assert.ok(requests.some(([code, data]) => code === "stat.sites" && data.mergeDate === true && /^\d{8}$/.test(data.date)), target);

    $("trackerStartSession").click();
    await settle(); await settle();
    const start = requests.find(([code]) => code === "focus.action")[1];
    assert.equal(start.action, "start", target);
    assert.equal(start.config.duration, 25 * 60, target);
    assert.equal($("trackerSession").textContent, "Running: 25-minute focus", target);
    assert.equal($("trackerStartSession").hidden, true, target);
    $("trackerStopSession").click();
    await settle(); await settle();
    assert.equal($("trackerSession").textContent, "No session is running.", target);

    $("trackerPaused").checked = false;
    $("trackerPaused").dispatchEvent(new popup.window.Event("change"));
    await settle(); await settle();
    assert.equal(popup.data.__holster_tt4b_paused, true, target);
    assert.equal($("trackerState").textContent, "Tracking paused", target);

    $("trackerOpenDashboard").click();
    $("trackerOpenFocus").click();
    await settle();
    assert.deepEqual(created, [
      "chrome-extension://holster-test/time-tracker/static/app.html#/tracking/dashboard",
      "chrome-extension://holster-test/time-tracker/static/popup.html#/focus",
    ], target);
  }
});

test("Time & Focus is off in a private Chrome window", async (t) => {
  const popup = await loadPopup("chrome", {}, { incognito: true });
  t.after(() => popup.window.close());
  await settle();
  assert.equal(popup.document.getElementById("trackerToday").textContent, "Not tracked");
  assert.equal(popup.document.getElementById("trackerStartSession").disabled, true);
  assert.equal(popup.calls.messages.some((message) => message.namespace), false);
});

test("vendored tracker is pinned, local-only at runtime, and keeps file data tools", () => {
  const pin = read("vendor/time-tracker-4-browser/HOLSTER_PIN.md");
  const dispatcher = read("vendor/time-tracker-4-browser/src/background/message-dispatcher.ts");
  const categories = read("vendor/time-tracker-4-browser/src/pages/app/components/Option/categories/index.ts");
  const background = read("vendor/time-tracker-4-browser/src/background/index.ts");
  const router = read("vendor/time-tracker-4-browser/src/pages/app/router/index.ts");
  assert.match(pin, /2f400690b0eca1f3c60b3c6b3d4fad9e30929c4d/);
  assert.match(pin, /b74d731cd4dd7619aad649c27b7db554c9314ce424fbe03fac9e29f94bcf70ac/);
  assert.doesNotMatch(dispatcher, /backup\.|notification\./);
  assert.match(dispatcher, /sender\.tab\?\.incognito/);
  assert.doesNotMatch(categories, /Backup|Notification/);
  assert.doesNotMatch(background, /scheduler|setUninstallURL|sidePanel|from ['"]\.\/action/);
  assert.match(dispatcher, /immigration\.import/);
  assert.match(dispatcher, /immigration\.export/);
  assert.match(dispatcher, /stat\.batchDelete/);
  assert.match(router, /component: \(\) => import\('\.\.\/components\/Dashboard'\)/);
  assert.match(router, /component: \(\) => import\('\.\.\/components\/Migration'\)/);
});

test("generated tracker contains notices and omits an upstream manifest", () => {
  for (const file of [
    "time-tracker/background.js",
    "time-tracker/content_scripts.js",
    "time-tracker/static/app.html",
    "time-tracker/static/limit.html",
    "time-tracker/static/popup.html",
    "time-tracker/LICENSE",
    "time-tracker/LICENSE_ANTI_996",
    "time-tracker/HOLSTER_PIN.md",
    "time-tracker/INTEGRATION.json",
  ]) assert.equal(fs.statSync(path.join(root, file)).isFile(), true, file);
  assert.equal(fs.existsSync(path.join(root, "time-tracker/manifest.json")), false);
  // Rspack chunk IDs change when modules change; check every emitted script.
  for (const file of fs.readdirSync(path.join(root, "time-tracker"), { recursive: true }).filter(file => file.endsWith(".js"))) {
    assert.doesNotMatch(read(`time-tracker/${file}`), /Function\(["']return this["']\)\(\)/, file);
  }
  const metadata = JSON.parse(read("time-tracker/INTEGRATION.json"));
  assert.equal(metadata.localOnly, true);
});

test("websites can load only the tracker's limit overlay and its icon", () => {
  ensureBuilt();
  for (const target of ["chrome", "safari", "zen"]) {
    const data = JSON.parse(readDist(target, "manifest.json"));
    const resources = data.web_accessible_resources.flatMap((entry) => entry.resources);
    assert.deepEqual(resources, ["time-tracker/static/limit.html", "time-tracker/static/images/icon.png"], target);
    // Chromium: only reachable through a per-session ID, so sites cannot probe a fixed URL.
    assert.equal(data.web_accessible_resources.every((entry) => entry.use_dynamic_url === true), target === "chrome", target);
  }
});

test("generated tracker is hardened for Holster's package", () => {
  const content = read("time-tracker/content_scripts.js");
  const background = read("time-tracker/background.js");
  // No DOM marker carrying the extension ID on every page.
  assert.doesNotMatch(content, /__TIMER_INJECTION_FLAG__/);
  assert.match(content, /__holsterTrackerInjected/);
  // Resource URLs point into the packaged time-tracker/ folder.
  assert.match(content, /"time-tracker\/"/);
  // Requests from content scripts are limited to an allowlist.
  assert.match(background, /Request not allowed from this sender/);
  // URL changes come from the Navigation API where it exists.
  assert.match(content, /currententrychange/);
  // The limit overlay's message bridge trusts the extension's real origin, which
  // differs from the dynamic-ID URL the overlay is loaded from.
  const manager = read("vendor/time-tracker-4-browser/src/content-script/limit/manager/index.ts");
  assert.match(manager, /new ModalBridge\(getExtensionOrigin\(\)/);
  const policy = read("vendor/time-tracker-4-browser/src/background/sender-policy.ts");
  for (const code of ["immigration.import", "stat.batchDelete", "option.set"]) {
    assert.equal(policy.includes(`'${code}'`), false, code);
  }
});
