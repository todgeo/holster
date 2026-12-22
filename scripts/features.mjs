// THE feature table: the single source of truth for what each browser edition
// contains. The build (scripts/build.mjs), the generated engine.js /
// content-table.js and the tests all read this file. Paths are relative to
// src/ and are also the paths inside every dist/<target>-extension folder.

export const TARGETS = Object.freeze(["chrome", "safari", "zen"]);

// false: feature content scripts are emitted as static manifest entries (debug only).
// true: background/content-registry.js registers them at runtime instead.
export const DYNAMIC_CONTENT_SCRIPTS = true;

export const WEB_MATCHES = Object.freeze(["http://*/*", "https://*/*"]);

export const YOUTUBE_MATCHES = Object.freeze(["*://www.youtube.com/*", "*://m.youtube.com/*"]);

export const X_MATCHES = Object.freeze([
  "*://x.com/*", "*://twitter.com/*", "*://mobile.x.com/*", "*://mobile.twitter.com/*",
]);

export const GOOGLE_MATCHES = Object.freeze([
  "www.google.com", "www.google.co.uk", "www.google.co.jp", "www.google.co.in", "www.google.co.kr",
  "www.google.co.id", "www.google.com.br", "www.google.com.au", "www.google.com.mx", "www.google.de",
  "www.google.fr", "www.google.es", "www.google.it", "www.google.nl", "www.google.pt", "www.google.pl",
  "www.google.se", "www.google.ca", "www.google.ru",
].map((host) => `*://${host}/*`));

// Extension-page CSP, identical on every target (no feature talks to the network).
export const EXTENSION_PAGES_CSP = "default-src 'none'; script-src 'self'; object-src 'none'; base-uri 'none'; " +
  "connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
  "frame-src 'none'; form-action 'none'";

// Runtime flags exposed as HolsterBuild.flags in the generated engine.js.
// Behaviour that differs between editions is expressed here, never by
// sniffing the browser at runtime.
//   nocookieRejectOnlyForced  cookie banners: only click recognized reject buttons
//   jstoggleBackend           "contentSettings" (Chrome API) | "dnr" (CSP header rules);
//                             also selects the JS Toggle background file below
//   speedStrictKeys           video speed shortcuts never fire while typing or
//                             composing, and never with Ctrl/Alt
export const TARGET_FLAGS = Object.freeze({
  chrome: Object.freeze({ nocookieRejectOnlyForced: false, jstoggleBackend: "contentSettings", speedStrictKeys: false }),
  safari: Object.freeze({ nocookieRejectOnlyForced: false, jstoggleBackend: "dnr", speedStrictKeys: false }),
  zen: Object.freeze({ nocookieRejectOnlyForced: true, jstoggleBackend: "dnr", speedStrictKeys: true }),
});

// One JS Toggle background module per backend, so an edition never ships
// (or lint-warns about) the other backend's browser API.
const JSTOGGLE_BACKGROUND = Object.freeze({
  contentSettings: "background/js-toggle-content-settings.js",
  dnr: "background/js-toggle-dnr.js",
});

// Background scripts loaded on every target, in order, before feature modules.
export const CORE_BACKGROUND = Object.freeze([
  "engine.js",
  "shared/diagnostics.js",
  "shared/settings-schema.js",
  "time-tracker/background.js",
  "background/content-table.js",
  "background/purge.js",
  "background/first-run.js",
  "background/messages.js",
]);

// Loaded after every feature module.
export const LATE_BACKGROUND = Object.freeze(["background/content-registry.js"]);

// Scripts that precede the feature modules in popup.html / follow them.
export const POPUP_HEAD_SCRIPTS = Object.freeze([
  "engine.js", "shared/diagnostics.js", "shared/settings-schema.js", "popup/core.js",
]);
export const POPUP_TAIL_SCRIPTS = Object.freeze(["popup/welcome.js", "popup/boot.js"]);

// Every feature content script is preceded by these two files.
const CONTENT_PRELUDE = ["engine.js", "content/common.js"];

function content(id, file, options) {
  return Object.freeze({
    id,
    files: Object.freeze([...CONTENT_PRELUDE, `content/${file}`]),
    css: options.css ? Object.freeze(options.css) : undefined,
    matches: options.matches,
    excludeMatches: options.excludeMatches,
    runAt: options.runAt,
    allFrames: options.allFrames === true,
    gate: options.gate === null ? null : Object.freeze(options.gate),
    perHost: options.perHost ? Object.freeze(options.perHost) : undefined,
  });
}

// Popup groups, in rail order. A feature's group decides its section in the
// popup's navigation rail; "tools" has no heading and sits at the bottom.
export const POPUP_GROUPS = Object.freeze({
  everyday: "Everyday", sites: "Sites", developer: "Developer", video: "Video", tools: "",
});

function popup(id, group) {
  if (!(group in POPUP_GROUPS)) throw new Error(`Unknown popup group for ${id}: ${group}`);
  return Object.freeze({ module: `popup/features/${id}.js`, panel: `popup/panels/${id}.html`, group });
}

const ALL = ["chrome", "safari", "zen"];

/**
 * Feature shape:
 * {
 *   id,                       // popup page id / HolsterBuild.features key
 *   targets: [...],           // editions that include the feature
 *   permissions: { default?: [...], <target>?: [...] },  // per-target override wins
 *   popup: { module, panel, group } | null,  // group: a POPUP_GROUPS key
 *   background: [...] | { default?: [...], <target>?: [...] },  // background modules
 *                             // (src-relative); the per-target form works like permissions
 *   content: [ { id, files, css?, matches, excludeMatches?, runAt, allFrames,
 *                gate: { key, default } | { tracker: true } | null, perHost?: { prefix },
 *                ignorePause? } ],   // ignorePause: not excluded on paused hosts
 *   assets?: [...],           // other packaged files the background injects on demand
 *                             // (scripting.insertCSS({ files })), e.g. content/nocookie.css
 * }
 * The array order is the panel order in popup.html and the module load order; features
 * of one popup group stay together, in POPUP_GROUPS order.
 */
export const FEATURES = Object.freeze([
  {
    id: "focus",
    targets: ALL,
    permissions: {},
    popup: popup("focus", "everyday"),
    background: [],
    // The Time Tracker's script tracks time, enforces site limits and blocks
    // sites during focus sessions, so it is registered while any of those can
    // act (see TRACKER_GATE in background/content-registry.js). It keeps
    // running on hosts where page tools are paused.
    content: [Object.freeze({
      id: "tracker",
      files: Object.freeze(["time-tracker/content_scripts.js"]),
      matches: WEB_MATCHES,
      runAt: "document_start",
      allFrames: false,
      gate: Object.freeze({ tracker: true }),
      ignorePause: true,
    })],
  },
  {
    id: "tabcleaner",
    targets: ["chrome"],
    permissions: { chrome: ["favicon"] },
    popup: popup("tabcleaner", "everyday"),
    background: ["background/tab-cleaner.js"],
    content: [],
  },
  {
    id: "darkmode",
    targets: ["chrome", "zen"],
    permissions: {},
    popup: popup("darkmode", "everyday"),
    background: [],
    content: [content("darkmode", "darkmode.js", {
      css: ["content/darkmode.css"],
      matches: WEB_MATCHES, runAt: "document_start",
      gate: { key: "darkmode_global", default: false }, perHost: { prefix: "darkmode_" },
    })],
  },
  {
    id: "nocookie",
    targets: ALL,
    permissions: {},
    popup: popup("nocookie", "everyday"),
    background: ["background/nocookie.js"],
    // The build also gives the content script this sheet's banner selectors.
    assets: ["content/nocookie.css"],
    content: [content("nocookie", "nocookie.js", {
      matches: WEB_MATCHES, runAt: "document_start", gate: { key: "nocookie_enabled", default: true },
    })],
  },
  {
    id: "jstoggle",
    targets: ALL,
    // Chrome asks for contentSettings when the switch is first used.
    permissions: { default: ["declarativeNetRequestWithHostAccess"], chrome: [] },
    popup: popup("jstoggle", "everyday"),
    background: Object.fromEntries(TARGETS.map((target) =>
      [target, [JSTOGGLE_BACKGROUND[TARGET_FLAGS[target].jstoggleBackend]]])),
    content: [],
  },
  {
    id: "unhook",
    targets: ALL,
    permissions: {},
    popup: popup("unhook", "sites"),
    background: [],
    content: [content("unhook", "unhook.js", {
      matches: YOUTUBE_MATCHES, runAt: "document_start", gate: { key: "unhook_enabled", default: true },
    })],
  },
  {
    id: "xdim",
    targets: ["chrome"],
    permissions: {},
    popup: popup("xdim", "sites"),
    background: [],
    content: [content("xdim", "xdim.js", {
      matches: X_MATCHES, runAt: "document_start", gate: { key: "xdim_enabled", default: false },
    })],
  },
  {
    id: "xunhook",
    targets: ALL,
    permissions: {},
    popup: popup("xunhook", "sites"),
    background: [],
    content: [content("xunhook", "xunhook.js", {
      matches: X_MATCHES, runAt: "document_start", gate: { key: "xunhook_enabled", default: true },
    })],
  },
  {
    id: "xreply",
    targets: ["chrome"],
    permissions: {},
    popup: popup("xreply", "sites"),
    background: [],
    content: [content("xreply", "xreply.js", {
      matches: X_MATCHES, runAt: "document_start", gate: { key: "xreply_enabled", default: false },
    })],
  },
  {
    id: "cookies",
    targets: ALL,
    // Chrome and Safari request cookie access on demand (optional permission in
    // manifest/chrome.json and manifest/safari.json); Zen cannot request it.
    permissions: { default: ["cookies"], chrome: [], safari: [] },
    popup: popup("cookies", "developer"),
    background: [],
    content: [],
  },
  {
    id: "redirects",
    targets: ["chrome", "zen"],
    // Chrome asks for webRequest from the Redirects page (optional in manifest/chrome.json).
    permissions: { default: ["webRequest"], chrome: [] },
    popup: popup("redirects", "developer"),
    background: ["background/redirect-tracer.js"],
    content: [],
  },
  {
    id: "livecss",
    targets: ALL,
    permissions: {},
    popup: popup("livecss", "developer"),
    background: ["background/livecss.js"],
    content: [content("livecss", "livecss.js", {
      matches: WEB_MATCHES, runAt: "document_start", gate: null, perHost: { prefix: "livecss_" },
    })],
  },
  {
    id: "jsonformat",
    targets: ["chrome", "safari"],
    permissions: {},
    popup: popup("jsonformat", "developer"),
    background: [],
    content: [content("jsonformat", "jsonformat.js", {
      matches: WEB_MATCHES, runAt: "document_end", gate: { key: "jsonformat_enabled", default: true },
    })],
  },
  {
    id: "speed",
    targets: ALL,
    permissions: {},
    popup: popup("speed", "video"),
    background: [],
    content: [content("speed", "vsc.js", {
      matches: WEB_MATCHES, runAt: "document_start", allFrames: true,
      gate: { key: "vsc_enabled", default: true },
    })],
  },
  {
    id: "pip",
    targets: ["chrome"],
    permissions: {},
    popup: popup("pip", "video"),
    background: ["background/pip-core.js", "background/pip.js"],
    content: [],
  },
  {
    id: "tools",
    targets: ALL,
    permissions: {},
    popup: popup("tools", "tools"),
    background: [],
    content: [],
  },
  {
    // Content only; the toggle lives in the Tools panel.
    id: "gmaps",
    targets: ALL,
    permissions: {},
    popup: null,
    background: [],
    content: [content("gmaps", "gmaps.js", {
      matches: GOOGLE_MATCHES, runAt: "document_end", gate: { key: "gmaps_enabled", default: true },
    })],
  },
  {
    // Content only; the toggle lives in the Tools panel.
    id: "viewimage",
    targets: ["chrome"],
    permissions: {},
    popup: null,
    background: [],
    content: [content("viewimage", "viewimage.js", {
      matches: GOOGLE_MATCHES, runAt: "document_end", gate: { key: "viewimage_enabled", default: true },
    })],
  },
].map((feature) => Object.freeze({ ...feature, targets: Object.freeze([...feature.targets]) })));

export function featuresFor(target) {
  if (!TARGETS.includes(target)) throw new Error(`Unknown target: ${target}`);
  return FEATURES.filter((feature) => feature.targets.includes(target));
}

export function featurePermissions(feature, target) {
  return feature.permissions[target] ?? feature.permissions.default ?? [];
}

export function featureBackground(feature, target) {
  const background = feature.background;
  if (Array.isArray(background)) return background;
  return background[target] ?? background.default ?? [];
}
