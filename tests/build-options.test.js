"use strict";

// Build: optional Zen self-hosted update URL (HOLSTER_ZEN_UPDATE_URL) and
// the dynamic content-script invariant.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { root, readRoot, readDist, ensureBuilt, features } = require("./helpers/extension.js");

ensureBuilt();

async function zenManifest(updateUrl, target = "zen") {
  const { buildManifest } = await import(path.join(root, "scripts/lib/manifest.mjs"));
  const { featuresFor } = await features();
  return buildManifest({
    root, target, features: featuresFor(target), version: JSON.parse(readRoot("package.json")).version, backgroundScripts: ["engine.js"], updateUrl,
  });
}

test("Zen update_url is absent by default and in the built manifest", async () => {
  assert.equal((await zenManifest(undefined)).browser_specific_settings.gecko.update_url, undefined);
  assert.equal((await zenManifest("")).browser_specific_settings.gecko.update_url, undefined);
  assert.equal(JSON.parse(readDist("zen", "manifest.json")).browser_specific_settings.gecko.update_url, undefined);
});

test("Zen update_url accepts only https URLs", async () => {
  const manifest = await zenManifest("https://updates.example.org/holster/updates.json");
  assert.equal(manifest.browser_specific_settings.gecko.update_url, "https://updates.example.org/holster/updates.json");
  assert.equal(manifest.browser_specific_settings.gecko.id, "{2a509f81-a08b-4823-af4d-48e4ef499f6e}");
  await assert.rejects(zenManifest("http://updates.example.org/updates.json"), /must use https/);
  await assert.rejects(zenManifest("ftp://updates.example.org/updates.json"), /must use https/);
  await assert.rejects(zenManifest("not a url"), /not a valid URL/);
  await assert.rejects(zenManifest("https://updates.example.org/u.json", "chrome"), /only supported for the Zen edition/);
});

test("the build reads HOLSTER_ZEN_UPDATE_URL for the Zen target only", () => {
  const source = readRoot("scripts/build.mjs");
  assert.match(source, /updateUrl: target === "zen" \? process\.env\.HOLSTER_ZEN_UPDATE_URL : undefined/);
});

test("the invariant check rejects static content scripts when registration is dynamic", async () => {
  const { checkInvariants } = await import(path.join(root, "scripts/lib/invariants.mjs"));
  const out = path.join(root, "dist", "zen-extension");
  const manifest = JSON.parse(readDist("zen", "manifest.json"));
  await checkInvariants(out, "zen", manifest);
  const withStatic = structuredClone(manifest);
  withStatic.content_scripts = [{ matches: ["https://*/*"], js: ["engine.js", "content/common.js", "content/nocookie.js"] }];
  await assert.rejects(checkInvariants(out, "zen", withStatic), /static content scripts with dynamic registration/);
  const staticTracker = structuredClone(manifest);
  staticTracker.content_scripts = [{ matches: ["https://*/*"], js: ["time-tracker/content_scripts.js"], run_at: "document_start" }];
  await assert.rejects(checkInvariants(out, "zen", staticTracker), /time-tracker\/content_scripts\.js/);
});
