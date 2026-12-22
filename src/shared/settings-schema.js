"use strict";

// The settings backup boundary, shared by every edition. Only known,
// portable preferences cross between browsers: no secrets, no history
// (closed_tabs, tracker data), no runtime or session state.
//
//   HolsterSettings.sanitize(settings, { target })  strict: throws on any
//       invalid value of a known key; drops unknown keys and keys of features
//       the target does not include.
//   HolsterSettings.decode(payload, { target })     validates a backup file
//       ({ format: "holster-settings", version: 1, settings }) and returns
//       the sanitized settings.
//   HolsterSettings.decodeWithReport(payload, { target })  like decode, but
//       returns { settings, dropped } where `dropped` lists the keys of the file
//       that were not imported (unknown, or owned by a feature this edition lacks).
//   HolsterSettings.encode(storage, { target })     builds a backup file
//       from chrome.storage.local contents; values that would not pass
//       `sanitize` are left out instead of failing the export.
//   HolsterSettings.isHostname(value)               true for a lowercase
//       hostname or IPv4 address. The one hostname rule every module uses
//       (host lists, per-site keys, JS Toggle, content-script registration).
//
// The feature list comes from HolsterBuild for the running edition, or
// from `options.features` (an { id: boolean } map) for any other target. The
// JS Toggle backend comes from `options.flags.jstoggleBackend`, HolsterBuild
// (running edition), or the edition default (Chrome: contentSettings, others:
// dnr); `jstoggle_blocked_hosts` exists only with the "dnr" backend.
//
// Strictness: only the exact keys and per-site key shapes below are ever
// returned; everything else (secrets, history such as closed_tabs, tracker
// data, session state, prototype keys) is dropped. Results are fresh objects
// built from own enumerable properties only.
(() => {
  const FORMAT = "holster-settings";
  const VERSION = 1;
  const SHORTCUT_ACTIONS = new Set(["display", "slower", "faster", "rewind", "advance", "reset", "preferred", "mark", "jump"]);
  const LOG_LEVELS = new Set(["None", "Error", "Warning", "Info", "Debug"]);
  const XDIM_THEMES = new Set(["dim", "slate", "jade", "plum", "dusk", "ember", "custom"]);
  const TABCLEANER_ACTIONS = new Set(["close", "discard"]);
  const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const MAX_HOSTS = 500;
  const MAX_KEYS = 5000;
  // Popup pages a backup may name as `last_tab` (content-only features excluded).
  const PAGE_IDS = new Set([
    "tabcleaner", "focus", "cookies", "redirects", "darkmode", "xdim", "xunhook", "xreply", "jstoggle",
    "nocookie", "livecss", "unhook", "speed", "pip", "jsonformat", "tools",
  ]);
  const DEFAULT_JSTOGGLE_BACKEND = { chrome: "contentSettings" };

  class SettingError extends Error {}
  const check = (ok, key) => {
    if (!ok) throw new SettingError(`Invalid setting: ${key}`);
  };
  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const isString = (value, max = 256) => typeof value === "string" && value.length <= max;
  const isNumber = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
  // A hostname or IPv4 address: dot-separated labels of 1-63 letters, digits,
  // inner underscores or inner hyphens.
  const HOST_LABEL = /^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?$/i;
  const isHost = (value) => isString(value, 253) && value.length > 0 && value.split(".").every((label) => HOST_LABEL.test(label));
  // Hostname inside a per-site key (darkmode_<host>, livecss_<host>, ...): stored lowercase.
  const isKeyHost = (value) => isHost(value) && value === value.toLowerCase();
  // CSS that cannot load remote resources or bindings.
  const isSafeCss = (value, max) => isString(value, max) && !/@import|url\s*\(|image-set\s*\(|-moz-binding|\\/i.test(value);

  function booleanRule(feature) {
    return { feature, sanitize: (value, key) => (check(typeof value === "boolean", key), value) };
  }
  function numberRule(feature, min, max, integer = false) {
    return {
      feature,
      sanitize: (value, key) => (check(isNumber(value, min, max) && (!integer || Number.isInteger(value)), key), value),
    };
  }
  function enumRule(feature, values) {
    return { feature, sanitize: (value, key) => (check(values.has(value), key), value) };
  }
  // Lists of hostnames; `lenient` drops invalid entries instead of throwing.
  function hostListRule(feature) {
    return {
      feature,
      sanitize(value, key, lenient) {
        check(Array.isArray(value) && value.length <= MAX_HOSTS, key);
        const hosts = lenient ? value.filter(isHost) : value;
        check(hosts.every(isHost), key);
        return [...new Set(hosts.map((host) => host.toLowerCase()))];
      },
    };
  }
  function fields(value, key, spec) {
    check(isObject(value), key);
    const result = {};
    for (const [field, valid] of Object.entries(spec)) {
      if (value[field] === undefined) continue;
      check(valid(value[field]), key);
      result[field] = value[field];
    }
    return result;
  }

  const sanitizeShortcut = (item, key) => {
    check(isObject(item) && isString(item.id, 80) && !PROTOTYPE_KEYS.has(item.id) && isString(item.label, 80) &&
      isString(item.key, 32) && SHORTCUT_ACTIONS.has(item.action), key);
    check(["enabled", "ctrl", "shift", "alt"].every((field) => typeof item[field] === "boolean"), key);
    check(item.value === "" || isNumber(item.value, 0, 3600), key);
    return Object.fromEntries(["id", "label", "key", "action", "value", "enabled", "ctrl", "shift", "alt"]
      .map((field) => [field, item[field]]));
  };

  // Domain patterns only: imported regular expressions could stall every page.
  const validSiteRule = (rule) => isObject(rule) && (rule.pattern === "" || isHost(rule.pattern)) &&
    typeof rule.disabled === "boolean" &&
    (rule.speed === "" || ((typeof rule.speed === "string" || typeof rule.speed === "number") && isNumber(Number(rule.speed), 0.07, 16)));

  // Exact keys. `feature` is the HolsterBuild.features id that owns the key
  // (or a function of the value returning it).
  const RULES = {
    // Tab Cleaner
    enabled: booleanRule("tabcleaner"),
    timeoutMin: numberRule("tabcleaner", 1, 1440, true),
    exclusions: hostListRule("tabcleaner"),
    tabcleaner_action: enumRule("tabcleaner", TABCLEANER_ACTIONS),
    // Time & Focus
    __holster_tt4b_paused: booleanRule("focus"),
    // Dark mode
    darkmode_global: booleanRule("darkmode"),
    darkmode_brightness: numberRule("darkmode", 60, 120),
    darkmode_skip_dark_sites: booleanRule("darkmode"),
    // X tools
    xdim_enabled: booleanRule("xdim"),
    xdim_theme: enumRule("xdim", XDIM_THEMES),
    xdim_customHue: numberRule("xdim", 0, 360),
    xunhook_enabled: booleanRule("xunhook"),
    xreply_enabled: booleanRule("xreply"),
    // Page tools
    nocookie_enabled: booleanRule("nocookie"),
    nocookie_reject_only: booleanRule("nocookie"),
    unhook_enabled: booleanRule("unhook"),
    unhook_home: booleanRule("unhook"),
    unhook_sidebar: booleanRule("unhook"),
    unhook_endscreen: booleanRule("unhook"),
    unhook_shorts: booleanRule("unhook"),
    jsonformat_enabled: booleanRule("jsonformat"),
    gmaps_enabled: booleanRule("gmaps"),
    viewimage_enabled: booleanRule("viewimage"),
    // Only the declarativeNetRequest backend (Safari, Zen) keeps its own list;
    // Chrome's contentSettings state lives in the browser, not in storage.
    jstoggle_blocked_hosts: {
      feature: (_value, _features, context) => (context.jstoggleBackend === "dnr" ? "jstoggle" : null),
      sanitize: hostListRule("jstoggle").sanitize,
    },
    sl_paused_hosts: hostListRule("tools"),
    // The last open popup page belongs to that page's feature: a page another
    // edition lacks is dropped; an id no edition knows is invalid.
    last_tab: {
      feature: (value) => (typeof value === "string" && PAGE_IDS.has(value) ? value : undefined),
      sanitize: (value, key) => (check(typeof value === "string" && PAGE_IDS.has(value), key), value),
    },
    // Video speed
    vsc_enabled: booleanRule("speed"),
    vsc_lastSpeed: numberRule("speed", 0.07, 16),
    vsc_customCss: { feature: "speed", sanitize: (value, key) => (check(isSafeCss(value, 20000), key), value) },
    vsc_preferences: {
      feature: "speed",
      sanitize: (value, key) => fields(value, key, Object.fromEntries(
        ["audioSupport", "rememberSpeed", "hideController", "exclusiveKeys"].map((field) => [field, (v) => typeof v === "boolean"]))),
    },
    vsc_advanced: {
      feature: "speed",
      sanitize: (value, key) => fields(value, key, {
        opacity: (v) => isNumber(v, 0, 1),
        buttonSize: (v) => isNumber(v, 10, 32),
        logLevel: (v) => LOG_LEVELS.has(v), // unused since 2.5.0; still in older backups
      }),
    },
    vsc_shortcuts: {
      feature: "speed",
      sanitize(value, key) {
        check(Array.isArray(value) && value.length <= 50, key);
        const result = value.map((item) => sanitizeShortcut(item, key));
        check(new Set(result.map((item) => item.id)).size === result.length, key);
        return result;
      },
    },
    vsc_siteRules: {
      feature: "speed",
      sanitize(value, key, lenient) {
        check(Array.isArray(value) && value.length <= MAX_HOSTS, key);
        const rules = lenient ? value.filter(validSiteRule) : value;
        check(rules.every(validSiteRule), key);
        return rules.map((rule) => ({ pattern: rule.pattern, disabled: rule.disabled, speed: rule.speed }));
      },
    },
  };

  // Per-site keys: `<prefix><lowercase hostname>`.
  const HOST_RULES = [
    { prefix: "darkmode_", feature: "darkmode", sanitize: RULES.darkmode_global.sanitize },
    { prefix: "livecss_", feature: "livecss", sanitize: (value, key) => (check(isSafeCss(value, 100000), key), value) },
    {
      prefix: "vsc_position_",
      feature: "speed",
      sanitize: (value, key) => {
        check(isObject(value) && isNumber(value.x, -100000, 100000) && isNumber(value.y, -100000, 100000), key);
        return { x: value.x, y: value.y };
      },
    },
  ];

  function ruleFor(key) {
    if (Object.hasOwn(RULES, key)) return RULES[key];
    for (const rule of HOST_RULES) {
      if (key.startsWith(rule.prefix) && isKeyHost(key.slice(rule.prefix.length))) return rule;
    }
    return null;
  }

  function contextFor(options) {
    const target = options?.target;
    const build = globalThis.HolsterBuild;
    const running = !!build && build.target === target;
    let features;
    if (isObject(options?.features)) features = options.features;
    else if (running) features = build.features;
    else throw new Error(`Unknown settings target: ${target}`);
    const jstoggleBackend = options?.flags?.jstoggleBackend ||
      (running ? build.flags?.jstoggleBackend : undefined) ||
      (Object.hasOwn(DEFAULT_JSTOGGLE_BACKEND, target) ? DEFAULT_JSTOGGLE_BACKEND[target] : "dnr");
    return { features, jstoggleBackend };
  }

  // Returns { settings, dropped }. Owners: a feature id (dropped when this
  // edition lacks it), `null` (not portable for this edition: dropped) or
  // `undefined` (the value names no feature at all: left to `sanitize`, which
  // rejects it).
  function collect(settings, options, lenient) {
    check(isObject(settings), "settings");
    const context = contextFor(options);
    const { features } = context;
    const keys = Object.keys(settings);
    check(lenient || keys.length <= MAX_KEYS, "settings");
    const result = {};
    const dropped = [];
    for (const key of keys) {
      const rule = PROTOTYPE_KEYS.has(key) ? null : ruleFor(key);
      const value = settings[key];
      const owner = !rule ? null : typeof rule.feature === "function" ? rule.feature(value, features, context) : rule.feature;
      if (!rule || owner === null || (owner !== undefined && features[owner] !== true)) {
        dropped.push(key);
        continue;
      }
      try {
        result[key] = rule.sanitize(value, key, lenient, features);
      } catch (error) {
        if (!lenient || !(error instanceof SettingError)) throw error;
        dropped.push(key);
      }
    }
    return { settings: result, dropped };
  }

  function sanitize(settings, options) {
    return collect(settings, options, false).settings;
  }

  function decodeWithReport(payload, options) {
    check(isObject(payload) && (payload.format === FORMAT || payload.format === "superlevels-settings") && payload.version === VERSION, "backup format");
    return collect(payload.settings, options, false);
  }

  function decode(payload, options) {
    return decodeWithReport(payload, options).settings;
  }

  function encode(storage, options) {
    return {
      format: FORMAT,
      version: VERSION,
      createdAt: new Date().toISOString(),
      settings: collect(storage, options, true).settings,
    };
  }

  globalThis.HolsterSettings = Object.freeze({ sanitize, decode, decodeWithReport, encode, isHostname: isKeyHost });
})();
