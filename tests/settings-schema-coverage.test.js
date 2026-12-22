"use strict";

// Settings backup schema: every documented storage key, strict rejection of
// everything else, no prototype pollution, and cross-edition round trips.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readRoot, features, TARGETS } = require("./helpers/extension.js");

function loadSchema(globals = {}) {
  const context = vm.createContext({ ...globals });
  context.globalThis = context;
  vm.runInContext(readRoot("src/shared/settings-schema.js"), context, { filename: "settings-schema.js" });
  return context.HolsterSettings;
}
const Settings = loadSchema();
const plain = (value) => JSON.parse(JSON.stringify(value));

let maps;
async function options(target) {
  if (!maps) {
    const { FEATURES } = await features();
    maps = Object.fromEntries(TARGETS.map((name) =>
      [name, Object.fromEntries(FEATURES.map((feature) => [feature.id, feature.targets.includes(name)]))]));
  }
  return { target, features: maps[target] };
}

// Every portable key of the storage contract (PLAN.md), with a valid value and
// the feature that owns it ("jstoggle:dnr" = only with the DNR backend).
const DOCUMENTED = {
  enabled: [true, "tabcleaner"],
  timeoutMin: [15, "tabcleaner"],
  exclusions: [["mail.example"], "tabcleaner"],
  tabcleaner_action: ["discard", "tabcleaner"],
  __holster_tt4b_paused: [true, "focus"],
  darkmode_global: [true, "darkmode"],
  darkmode_brightness: [85, "darkmode"],
  darkmode_skip_dark_sites: [false, "darkmode"],
  "darkmode_news.example": [false, "darkmode"],
  xdim_enabled: [true, "xdim"],
  xdim_theme: ["slate", "xdim"],
  xdim_customHue: [200, "xdim"],
  xunhook_enabled: [false, "xunhook"],
  xreply_enabled: [true, "xreply"],
  nocookie_enabled: [true, "nocookie"],
  nocookie_reject_only: [true, "nocookie"],
  "livecss_news.example": ["h1 { color: teal; }", "livecss"],
  unhook_enabled: [true, "unhook"],
  unhook_home: [false, "unhook"],
  unhook_sidebar: [false, "unhook"],
  unhook_endscreen: [true, "unhook"],
  unhook_shorts: [false, "unhook"],
  jsonformat_enabled: [false, "jsonformat"],
  gmaps_enabled: [true, "gmaps"],
  viewimage_enabled: [false, "viewimage"],
  jstoggle_blocked_hosts: [["ads.example"], "jstoggle:dnr"],
  sl_paused_hosts: [["bank.example"], "tools"],
  last_tab: ["cookies", "cookies"],
  vsc_enabled: [true, "speed"],
  vsc_lastSpeed: [1.25, "speed"],
  vsc_customCss: [".vsc { opacity: 1 }", "speed"],
  vsc_preferences: [{ audioSupport: true, rememberSpeed: false, hideController: false, exclusiveKeys: true }, "speed"],
  vsc_advanced: [{ opacity: 0.5, buttonSize: 16, logLevel: "Info" }, "speed"],
  vsc_shortcuts: [[{ id: "faster", label: "Faster", key: "D", action: "faster", value: 0.1, enabled: true, ctrl: false, shift: false, alt: false }], "speed"],
  vsc_siteRules: [[{ pattern: "video.example", disabled: false, speed: 1.5 }], "speed"],
  "vsc_position_video.example": [{ x: 1, y: 2 }, "speed"],
};
const storage = Object.fromEntries(Object.entries(DOCUMENTED).map(([key, [value]]) => [key, value]));
const NEVER_EXPORTED = {
  closed_tabs: [{ url: "https://private.example/", title: "secret" }],
  ai_key_openai: "sk-secret", acr_secret: "secret", music_history: ["x"],
  "redirects_tab_7": { chain: [] },
  __holster_tt4b__OPTION: { limitPassword: "secret" },
  "20261104private.example": { focus: 1 },
  focus_runtime_v1: {},
};

function expectedFor(target, featureMap) {
  return Object.fromEntries(Object.entries(DOCUMENTED).filter(([, [, owner]]) =>
    owner === "jstoggle:dnr" ? target !== "chrome" && featureMap.jstoggle : featureMap[owner]).map(([key, [value]]) => [key, value]));
}

test("every documented key is accepted on each edition that has its feature", async () => {
  for (const target of TARGETS) {
    const opts = await options(target);
    const report = Settings.decodeWithReport({ format: "holster-settings", version: 1, settings: storage }, opts);
    const expected = expectedFor(target, opts.features);
    assert.deepEqual(plain(report.settings), expected, target);
    assert.deepEqual([...report.dropped].sort(), Object.keys(storage).filter((key) => !(key in expected)).sort(), target);
  }
  // Spot checks of the edition differences.
  const zen = Settings.sanitize(storage, await options("zen"));
  const chrome = Settings.sanitize(storage, await options("chrome"));
  assert.ok("jstoggle_blocked_hosts" in zen && !("jstoggle_blocked_hosts" in chrome));
  assert.ok("viewimage_enabled" in chrome && !("viewimage_enabled" in zen));
  assert.ok("tabcleaner_action" in chrome && !("tabcleaner_action" in zen));
});

test("the JS Toggle backend can be given explicitly or comes from the running build", async () => {
  const chromeAsDnr = Settings.sanitize({ jstoggle_blocked_hosts: ["a.test"] }, { ...(await options("chrome")), flags: { jstoggleBackend: "dnr" } });
  assert.deepEqual(plain(chromeAsDnr), { jstoggle_blocked_hosts: ["a.test"] });
  const running = loadSchema({ HolsterBuild: { target: "safari", features: { jstoggle: true }, flags: { jstoggleBackend: "dnr" } } });
  assert.deepEqual(plain(running.sanitize({ jstoggle_blocked_hosts: ["A.test"] }, { target: "safari" })), { jstoggle_blocked_hosts: ["a.test"] });
});

test("exports never contain history, secrets, session or tracker data", async () => {
  for (const target of TARGETS) {
    const settings = plain(Settings.encode({ ...storage, ...NEVER_EXPORTED }, await options(target)).settings);
    for (const key of Object.keys(NEVER_EXPORTED)) assert.equal(key in settings, false, `${target}: ${key}`);
  }
});

test("unknown keys are dropped and reported; prototype keys never pollute", async () => {
  const opts = await options("zen");
  const settings = JSON.parse(`{
    "__proto__": { "polluted": true }, "constructor": { "prototype": { "polluted": true } }, "prototype": 1,
    "unknown_future_key": 1, "darkmode_": true, "livecss_Example.COM": "a{}", "vsc_position___proto__": { "x": 1, "y": 1 },
    "vsc_preferences": { "__proto__": { "polluted": true }, "audioSupport": true },
    "vsc_advanced": { "constructor": 1, "opacity": 0.2 },
    "unhook_enabled": true
  }`);
  const report = Settings.decodeWithReport({ format: "holster-settings", version: 1, settings }, opts);
  assert.deepEqual(plain(report.settings), { vsc_preferences: { audioSupport: true }, vsc_advanced: { opacity: 0.2 }, unhook_enabled: true });
  assert.deepEqual([...report.dropped].sort(), ["__proto__", "constructor", "darkmode_", "livecss_Example.COM", "prototype", "unknown_future_key", "vsc_position___proto__"].sort());
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.getPrototypeOf(report.settings).polluted, undefined);
  assert.equal(Object.getPrototypeOf(report.settings.vsc_preferences).polluted, undefined);
  assert.equal(Object.hasOwn(report.settings, "__proto__"), false);
});

test("invalid values of known keys reject the whole import", async () => {
  const zen = await options("zen");
  const chrome = await options("chrome");
  for (const [settings, opts] of [
    [{ darkmode_skip_dark_sites: "yes" }, zen],
    [{ nocookie_reject_only: 1 }, zen],
    [{ viewimage_enabled: null }, chrome],
    [{ tabcleaner_action: "Close" }, chrome],
    [{ jstoggle_blocked_hosts: ["ok.test", "bad host"] }, zen],
    [{ jstoggle_blocked_hosts: "a.test" }, zen],
    [{ sl_paused_hosts: ["-lead.test"] }, zen],
    [{ sl_paused_hosts: ["trail-.test"] }, zen],
    [{ sl_paused_hosts: ["a.test."] }, zen],
    [{ sl_paused_hosts: ["x".repeat(64) + ".test"] }, zen],
    [{ sl_paused_hosts: [".test"] }, zen],
    [{ last_tab: "gmaps" }, zen],
    [{ last_tab: "__proto__" }, zen],
    [{ last_tab: 3 }, zen],
    [{ "darkmode_news.example": "on" }, zen],
    [{ "livecss_news.example": "a { behavior: url(x.htc) }" }, zen],
    [Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`k${i}`, 1])), zen],
  ]) assert.throws(() => Settings.sanitize(settings, opts), JSON.stringify(settings).slice(0, 80));
});

test("export → import round trips between every pair of editions", async () => {
  for (const from of TARGETS) {
    const source = await options(from);
    const file = plain(Settings.encode({ ...storage, ...NEVER_EXPORTED }, source));
    assert.deepEqual(file.settings, expectedFor(from, source.features), from);
    for (const to of TARGETS) {
      const dest = await options(to);
      const { settings, dropped } = Settings.decodeWithReport(file, dest);
      const expected = Object.fromEntries(Object.entries(expectedFor(to, dest.features)).filter(([key]) => key in file.settings));
      assert.deepEqual(plain(settings), expected, `${from} → ${to}`);
      assert.deepEqual([...dropped].sort(), Object.keys(file.settings).filter((key) => !(key in expected)).sort(), `${from} → ${to}`);
    }
  }
});

test("last_tab of a page another edition lacks is dropped, not rejected", async () => {
  const report = Settings.decodeWithReport({ format: "holster-settings", version: 1, settings: { last_tab: "tabcleaner" } }, await options("zen"));
  assert.deepEqual(plain(report), { settings: {}, dropped: ["last_tab"] });
});

test("last_tab accepts exactly the popup pages of the feature table", async () => {
  const { FEATURES } = await features();
  const all = { target: "chrome", features: Object.fromEntries(FEATURES.map((feature) => [feature.id, true])) };
  for (const feature of FEATURES) {
    if (feature.popup) assert.deepEqual(plain(Settings.sanitize({ last_tab: feature.id }, all)), { last_tab: feature.id }, feature.id);
    else assert.throws(() => Settings.sanitize({ last_tab: feature.id }, all), feature.id);
  }
});

test("isHostname is the one hostname rule: lowercase hostnames and IPv4 only", () => {
  for (const host of ["example.com", "a-b.example", "my_host.local", "127.0.0.1", "localhost", "xn--bcher-kva.example"]) {
    assert.equal(Settings.isHostname(host), true, host);
  }
  for (const host of ["", "Example.com", "a..b", ".a", "a.", "-a.test", "a-.test", "a b", "a/b", "*.example.com", "a:80", 5, null, "x".repeat(254)]) {
    assert.equal(Settings.isHostname(host), false, String(host));
  }
});
