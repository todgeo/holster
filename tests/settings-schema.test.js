"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readRoot, features } = require("./helpers/extension.js");

const context = vm.createContext({});
context.globalThis = context;
vm.runInContext(readRoot("src/shared/settings-schema.js"), context, { filename: "settings-schema.js" });
const Settings = context.HolsterSettings;
const plain = (value) => JSON.parse(JSON.stringify(value));

let featureMaps;
async function options(target) {
  if (!featureMaps) {
    const { FEATURES } = await features();
    featureMaps = Object.fromEntries(["chrome", "safari", "zen"].map((name) =>
      [name, Object.fromEntries(FEATURES.map((feature) => [feature.id, feature.targets.includes(name)]))]));
  }
  return { target, features: featureMaps[target] };
}

const prefs = {
  enabled: true, timeoutMin: 30, exclusions: ["example.org"], tabcleaner_action: "discard",
  __holster_tt4b_paused: false, last_tab: "speed",
  darkmode_global: false, darkmode_brightness: 90, darkmode_skip_dark_sites: true, "darkmode_example.com": true,
  xdim_enabled: true, xdim_theme: "custom", xdim_customHue: 120, xunhook_enabled: true, xreply_enabled: false,
  nocookie_enabled: true, nocookie_reject_only: true, unhook_enabled: false, jsonformat_enabled: true,
  gmaps_enabled: false, viewimage_enabled: true,
  sl_paused_hosts: ["example.com"], "livecss_example.com": "body { color: red; }",
  vsc_enabled: true, vsc_lastSpeed: 1.5, vsc_customCss: ".controller { opacity: .5; }",
  vsc_preferences: { audioSupport: false, rememberSpeed: true },
  vsc_advanced: { opacity: 0.3, buttonSize: 14, logLevel: "Warning" },
  vsc_shortcuts: [{ id: "speed", label: "Speed", key: ".", action: "faster", value: 0.25, enabled: true, ctrl: false, shift: false, alt: false }],
  vsc_siteRules: [{ pattern: "example.com", disabled: true, speed: "" }],
  "vsc_position_example.com": { x: 10, y: 20 },
};

test("every Chrome preference round trips through a backup file", async () => {
  const payload = plain(Settings.encode(prefs, await options("chrome")));
  assert.equal(payload.format, "holster-settings");
  assert.equal(payload.version, 1);
  assert.match(payload.createdAt, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(plain(Settings.decode(payload, await options("chrome"))), prefs);
});

test("backups exclude secrets, history, tracker data and unknown keys", async () => {
  const stored = {
    ...prefs,
    ai_provider: "openai", ai_key_openai: "secret", acr_key: "secret", acr_secret: "secret", music_history: ["private"],
    __holster_tt4b__OPTION: { limitPassword: "secret" }, __holster_tt4b__SITES: { history: "secret" },
    "20260928example.com": { focus: 10 }, closed_tabs: ["private"], focus_runtime_v1: { private: true },
    unknown_future_token: "secret", "darkmode_Example.COM": true,
  };
  assert.deepEqual(plain(Settings.encode(stored, await options("chrome")).settings), prefs);
  assert.deepEqual(plain(Settings.sanitize(JSON.parse('{"__proto__":{"polluted":true},"constructor":{},"enabled":true}'), await options("chrome"))), { enabled: true });
  assert.equal({}.polluted, undefined);
});

test("keys of features an edition lacks are dropped on import", async () => {
  const zen = plain(Settings.decode(plain(Settings.encode(prefs, await options("chrome"))), await options("zen")));
  for (const key of ["enabled", "timeoutMin", "exclusions", "tabcleaner_action", "xdim_enabled", "xreply_enabled", "jsonformat_enabled", "viewimage_enabled"]) {
    assert.equal(key in zen, false, key);
  }
  for (const key of ["darkmode_global", "livecss_example.com", "vsc_shortcuts", "sl_paused_hosts", "nocookie_reject_only"]) {
    assert.ok(key in zen, key);
  }
  const safari = plain(Settings.sanitize({ ...prefs, last_tab: "darkmode" }, await options("safari")));
  assert.equal("darkmode_global" in safari, false);
  assert.equal("last_tab" in safari, false);
});

test("invalid values of known keys are rejected on import", async () => {
  const chrome = await options("chrome");
  for (const settings of [
    null, [], "text",
    { enabled: {} }, { vsc_enabled: "yes" }, { timeoutMin: 0 }, { timeoutMin: 2.5 }, { darkmode_brightness: Infinity },
    { xdim_theme: "neon" }, { tabcleaner_action: "delete" }, { last_tab: "summarize" },
    { exclusions: [1] }, { exclusions: ["https://example.com/path"] }, { sl_paused_hosts: ["a..b"] },
    { sl_paused_hosts: new Array(501).fill("a.example") },
    { vsc_customCss: "body{background:url(https://example.com/)}" }, { vsc_customCss: "@import 'x.css';" },
    { "livecss_example.com": "a { background: image-set('x.png' 1x) }" }, { "livecss_example.com": "a { -moz-binding: none }" },
    { "livecss_example.com": "a { content: '\\61' }" },
    { vsc_siteRules: [{ pattern: "/(a+)+$/", disabled: false, speed: 2 }] },
    { vsc_advanced: { opacity: 3 } }, { vsc_preferences: [] },
    { vsc_shortcuts: [{ id: "__proto__", label: "x", key: "x", action: "faster", value: 1, enabled: true, ctrl: false, shift: false, alt: false }] },
    { vsc_shortcuts: [prefs.vsc_shortcuts[0], prefs.vsc_shortcuts[0]] },
    { "vsc_position_example.com": { x: "1", y: 2 } },
  ]) assert.throws(() => Settings.sanitize(settings, chrome), JSON.stringify(settings));
  assert.throws(() => Settings.decode({ format: "other", version: 1, settings: {} }, chrome));
  assert.throws(() => Settings.decode({ format: "holster-settings", version: 2, settings: {} }, chrome));
});

test("export keeps valid entries when some stored values would be rejected", async () => {
  const settings = plain(Settings.encode({
    vsc_siteRules: [{ pattern: "/\\.edu$/i", disabled: true, speed: "" }, { pattern: "example.com", disabled: false, speed: 2 }],
    exclusions: ["Example.org", "not a host"],
    vsc_customCss: "a{background:url(x)}",
    nocookie_enabled: false,
  }, await options("chrome")).settings);
  assert.deepEqual(settings, {
    vsc_siteRules: [{ pattern: "example.com", disabled: false, speed: 2 }],
    exclusions: ["example.org"],
    nocookie_enabled: false,
  });
});

test("the running edition's feature list is used when no map is given", () => {
  const ctx = vm.createContext({ HolsterBuild: { target: "zen", features: { speed: true } } });
  ctx.globalThis = ctx;
  vm.runInContext(readRoot("src/shared/settings-schema.js"), ctx);
  assert.deepEqual(plain(ctx.HolsterSettings.sanitize({ vsc_enabled: false, xdim_enabled: true }, { target: "zen" })), { vsc_enabled: false });
  assert.throws(() => ctx.HolsterSettings.sanitize({}, { target: "chrome" }), /Unknown settings target/);
});

test("legacy SuperLevels backups import under Holster with the same validation", async () => {
  const opts = await options("zen");
  assert.equal(Settings.decode({ format: "superlevels-settings", version: 1, settings: { gmaps_enabled: false } }, opts).gmaps_enabled, false);
  assert.throws(() => Settings.decode({ format: "superlevels-settings", version: 1, settings: { gmaps_enabled: "invalid" } }, opts));
});
