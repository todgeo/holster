"use strict";

// Build invariants for every edition (dist/ is produced by `npm test`).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { root, TARGETS, distDir, readDist, readRoot, ensureBuilt, features, loadPopup } = require("./helpers/extension.js");

ensureBuilt();
const manifests = Object.fromEntries(TARGETS.map((target) => [target, JSON.parse(readDist(target, "manifest.json"))]));
const listFiles = (target) => fs.readdirSync(distDir(target), { recursive: true })
  .filter((file) => fs.statSync(path.join(distDir(target), file)).isFile());

test("every edition carries the package version and its own identity", async () => {
  const { version } = JSON.parse(readRoot("package.json"));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(JSON.parse(readRoot("package-lock.json")).version, version);
  assert.ok(manifests.chrome.description.length <= 132);
  for (const target of TARGETS) assert.equal(manifests[target].version, version, target);
  assert.equal(manifests.chrome.name, "Holster for Chrome");
  assert.equal(manifests.safari.name, "Holster for Safari");
  assert.equal(manifests.zen.name, "Holster for Firefox");
  for (const manifest of Object.values(manifests)) assert.equal(manifest.action.default_title, manifest.name);
  assert.equal(manifests.chrome.minimum_chrome_version, "121");
  assert.equal(manifests.chrome.incognito, "spanning");
  assert.equal(manifests.safari.browser_specific_settings.safari.strict_min_version, "26");
  const { zenId } = await import("../scripts/lib/build-identity.mjs");
  const publicId = "{2a509f81-a08b-4823-af4d-48e4ef499f6e}";
  const packedId = (file) => JSON.parse(execFileSync("/usr/bin/unzip",
    ["-p", path.join(root, "dist", file), "manifest.json"], { encoding: "utf8" })).browser_specific_settings.gecko.id;
  assert.equal(manifests.zen.browser_specific_settings.gecko.id, zenId ?? publicId);
  assert.equal(packedId("holster-firefox-unsigned.zip"), publicId);
  if (zenId) assert.equal(packedId("private/holster-firefox-unsigned.zip"), zenId);
  assert.equal(manifests.zen.browser_specific_settings.gecko.strict_min_version, "156.0");
  assert.equal(manifests.zen.browser_specific_settings.gecko.update_url, undefined);
  for (const target of ["safari", "zen"]) assert.equal(manifests[target].incognito, "not_allowed", target);
});

test("permissions are the base set plus the included features' permissions", async () => {
  const { EXTENSION_PAGES_CSP } = await features();
  const base = ["tabs", "storage", "alarms", "scripting", "webNavigation"];
  const dnr = "declarativeNetRequestWithHostAccess";
  // Chrome asks for cookies, webRequest and contentSettings when the feature is first used.
  assert.deepEqual(manifests.chrome.permissions, [...base, "favicon"]);
  assert.deepEqual(manifests.safari.permissions, [...base, dnr]);
  assert.deepEqual(manifests.zen.permissions, [...base, dnr, "cookies", "webRequest"]);
  assert.deepEqual(manifests.chrome.optional_permissions, ["notifications", "tabGroups", "cookies", "webRequest", "contentSettings"]);
  assert.deepEqual(manifests.safari.optional_permissions, ["cookies", "notifications"]);
  assert.deepEqual(manifests.zen.optional_permissions, ["notifications", "tabGroups"]);
  for (const target of TARGETS) {
    const manifest = manifests[target];
    assert.deepEqual(manifest.host_permissions, ["http://*/*", "https://*/*"], target);
    assert.equal(manifest.content_security_policy.extension_pages, EXTENSION_PAGES_CSP, target);
    assert.equal(JSON.stringify(manifest).includes("<all_urls>"), false, target);
    assert.equal(manifest.permissions.includes("tabCapture"), false, target);
    assert.equal(manifest.permissions.includes("activeTab"), false, target);
    assert.equal(manifest.options_ui.page, "time-tracker/static/app.html", target);
  }
});

test("background entry matches the engine: service worker on Chrome/Safari, event page on Zen", () => {
  for (const target of ["chrome", "safari"]) {
    assert.equal(manifests[target].background.service_worker, "background.js", target);
    assert.equal(manifests[target].background.scripts, undefined, target);
    assert.match(readDist(target, "background.js"), /^importScripts\(/m, target);
  }
  assert.equal(manifests.zen.background.service_worker, undefined);
  assert.equal(manifests.zen.background.scripts[0], "engine.js");
  assert.equal(fs.existsSync(path.join(distDir("zen"), "background.js")), false);
});

test("engine.js and the content table encode the feature table", async () => {
  const { FEATURES, TARGET_FLAGS, DYNAMIC_CONTENT_SCRIPTS, featuresFor } = await features();
  for (const target of TARGETS) {
    const context = {};
    new Function("globalThis", readDist(target, "engine.js"))(context);
    const build = context.HolsterBuild;
    assert.equal(build.target, target);
    assert.deepEqual(Object.keys(build.features), FEATURES.map((feature) => feature.id));
    for (const feature of FEATURES) assert.equal(build.features[feature.id], feature.targets.includes(target), `${target}:${feature.id}`);
    assert.deepEqual({ ...build.flags }, { ...TARGET_FLAGS[target], dynamicContentScripts: DYNAMIC_CONTENT_SCRIPTS });

    new Function("globalThis", readDist(target, "background/content-table.js"))(context);
    const table = context.HolsterContentTable;
    assert.deepEqual(table.map((entry) => entry.id), featuresFor(target).flatMap((feature) => feature.content.map((entry) => entry.id)));
    for (const entry of table) {
      // The Time Tracker's script is self-contained; Holster's own scripts share the prelude.
      if (entry.id !== "tracker") assert.deepEqual(entry.files.slice(0, 2), ["engine.js", "content/common.js"], entry.id);
      assert.equal(entry.matches.includes("<all_urls>"), false, entry.id);
    }
    if (!DYNAMIC_CONTENT_SCRIPTS) {
      const scripts = manifests[target].content_scripts;
      assert.deepEqual(scripts.map((entry) => entry.js), table.map((entry) => entry.files), target);
    }
  }
  assert.equal(TARGET_FLAGS.zen.nocookieRejectOnlyForced, true);
  assert.equal(TARGET_FLAGS.chrome.jstoggleBackend, "contentSettings");
});

test("each edition ships exactly the files its features need", async () => {
  const { featuresFor } = await features();
  for (const target of TARGETS) {
    const files = listFiles(target);
    const included = featuresFor(target);
    const expectedContent = new Set(["content/common.js", ...included.flatMap((feature) => [
      ...feature.content.flatMap((entry) => [...entry.files, ...(entry.css || [])]),
      ...(feature.assets || []),
    ]).filter((file) => file.startsWith("content/"))]);
    assert.deepEqual(files.filter((file) => file.startsWith("content/")).sort(), [...expectedContent].sort(), target);
    const expectedPopup = included.filter((feature) => feature.popup).map((feature) => feature.popup.module);
    assert.deepEqual(files.filter((file) => file.startsWith("popup/features/")).sort(), expectedPopup.sort(), target);
    for (const reference of [
      manifests[target].action.default_popup,
      ...Object.values(manifests[target].icons),
      ...(manifests[target].background.scripts || [manifests[target].background.service_worker]),
      ...(manifests[target].content_scripts || []).flatMap((entry) => [...entry.js, ...(entry.css || [])]),
      "time-tracker/content_scripts.js", "time-tracker/static/app.html", "time-tracker/static/limit.html", "time-tracker/static/popup.html", "time-tracker/INTEGRATION.json",
      "LICENSE", "THIRD_PARTY_NOTICES.txt", "PRIVACY.md", "time-tracker/LICENSE", "time-tracker/LICENSE_ANTI_996",
    ]) assert.ok(files.includes(reference), `${target}: ${reference}`);
    for (const absent of ["platform-config.js", "zen-target.js", "settings-core.js", "popup.js", "focus-core.js", "blocked.html", ".DS_Store"]) {
      const own = files.filter((file) => !file.startsWith("time-tracker/"));
      assert.equal(own.some((file) => path.basename(file) === absent), false, `${target}: ${absent}`);
    }
  }
  const safari = listFiles("safari");
  for (const absent of ["content/darkmode.js", "content/xdim.js", "content/xreply.js", "content/viewimage.js",
    "background/pip-core.js", "background/tab-cleaner.js", "background/redirect-tracer.js"]) {
    assert.equal(safari.includes(absent), false, absent);
  }
  assert.equal(listFiles("zen").includes("content/jsonformat.js"), false);
});

test("packaged code has no blocking dialogs, browser sniffing, tabCapture or AI hosts", async () => {
  const { FORBIDDEN_SOURCE_PATTERNS } = await import(path.join(root, "scripts/lib/invariants.mjs"));
  for (const target of TARGETS) {
    for (const file of listFiles(target).filter((name) => !name.startsWith("time-tracker/") && /\.(js|html|json)$/.test(name))) {
      const text = readDist(target, file);
      for (const [pattern, label] of FORBIDDEN_SOURCE_PATTERNS) assert.doesNotMatch(text, pattern, `${target}/${file}: ${label}`);
    }
  }
});

test("popup navigation shows exactly the feature table's pages for each edition", async (t) => {
  const { featuresFor } = await features();
  for (const target of TARGETS) {
    const popup = await loadPopup(target);
    t.after(() => popup.window.close());
    const expected = featuresFor(target).filter((feature) => feature.popup).map((feature) => feature.id);
    const nav = [...popup.document.querySelectorAll("#nav button")].map((button) => button.dataset.page);
    assert.deepEqual(nav, expected, target);
    // The Welcome panel of a new installation comes first and is not in the rail.
    assert.deepEqual([...popup.document.querySelectorAll(".page")].map((page) => page.id.slice(5)), ["welcome", ...expected], target);
    assert.equal(popup.document.querySelector("[data-targets]"), null, target);
    assert.equal(!!popup.document.getElementById("permissionStatus"), target === "zen", target);
    assert.equal(!!popup.document.getElementById("viewimageToggle"), target === "chrome", target);
    assert.equal(popup.window.HolsterDiagnostics.snapshot().length, 0, target);
  }
});

test("zips and checksums cover every edition", () => {
  const sums = readRoot("dist/SHA256SUMS").trim().split("\n").map((line) => line.split(/\s+/));
  const names = sums.map(([, name]) => name).sort();
  assert.deepEqual(names, ["holster-chrome-unsigned.zip", "holster-firefox-unsigned.zip",
    "holster-safari-web-extension.zip", "holster-source.zip"]);
  for (const [hash, name] of sums) {
    const actual = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "dist", name))).digest("hex");
    assert.equal(hash, actual, name);
  }
});

test("rebuilding gives byte-identical packages", () => {
  const hash = (name) => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "dist", name))).digest("hex");
  const before = hash("holster-chrome-unsigned.zip");
  execFileSync(process.execPath, ["scripts/build.mjs", "--target", "chrome"], { cwd: root, stdio: "ignore" });
  assert.equal(hash("holster-chrome-unsigned.zip"), before);
  // Archives carry fixed timestamps and sorted entries.
  const listing = execFileSync("/usr/bin/zipinfo", ["-T", path.join(root, "dist/holster-chrome-unsigned.zip")], { encoding: "utf8" });
  const entries = listing.split("\n").filter((line) => /^[-d]r/.test(line));
  assert.ok(entries.length > 50);
  assert.ok(entries.every((line) => line.includes("20260101.")), "fixed timestamps");
  assert.doesNotMatch(listing, /\.DS_Store|node_modules/);
});

test("Zen review source can reproduce the build and the pinned tracker", () => {
  const entries = execFileSync("/usr/bin/unzip", ["-Z1", path.join(root, "dist/holster-source.zip")], { encoding: "utf8" });
  for (const file of [
    "scripts/build.mjs", "THIRD_PARTY_NOTICES.txt", "PRIVACY.md", "docs/screenshots/chrome.png",
    "scripts/features.mjs",
    "manifest/zen.json",
    "src/popup/shell.html",
    "assets/icon128.png",
    "vendor/time-tracker-4-browser/package.json",
    "vendor/time-tracker-4-browser/package-lock.json",
    "vendor/time-tracker-4-browser/HOLSTER_PIN.md",
    "vendor/time-tracker-4-browser/src/background/index.ts",
    "vendor/time-tracker-4-browser/rspack/rspack.prod.ts",
    "vendor/time-tracker-4-browser/types/tt4b.d.ts",
  ]) assert.match(entries, new RegExp(`^${file.replaceAll(".", "\\.")}$`, "m"), file);
  assert.doesNotMatch(entries, /node_modules|dist_prod|market_packages|^dist\//m);
});
