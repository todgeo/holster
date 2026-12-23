// ═══════════════════════════════════
//  holster: X Dim Mode
//  Based on https://github.com/juanbuis/x-dim-mode
// ═══════════════════════════════════
(() => {
if (HolsterContent.once("xdim")) return;

const DIM_BASE_ID = "x-dim-base-ext";
const DIM_CLASS = "x-dim-active";

// ── Theme Definitions ──────────────────────────────────────────────

const THEMES = {
  dim:   { hue: 210, sat: 34 },
  slate: { hue: 210, sat: 8  },
  jade:  { hue: 150, sat: 34 },
  plum:  { hue: 270, sat: 34 },
  dusk:  { hue: 330, sat: 34 },
  ember: { hue: 25,  sat: 34 },
};

let _theme = "dim";
let _customHue = 210;

function paletteFromHue(h, s) {
  const bSat = Math.round(s * 0.47);
  return {
    bg:         `hsl(${h}, ${s}%, 13%)`,
    bgHover:    `hsl(${h}, ${Math.round(s * 0.74)}%, 16%)`,
    bgElevated: `hsl(${h}, ${Math.round(s * 0.71)}%, 20%)`,
    backdrop:   `hsla(${h}, ${s}%, 13%, 0.85)`,
    text:       `hsl(${h}, ${Math.round(s * 0.32)}%, 60%)`,
    border:     `hsl(${h}, ${bSat}%, 26%)`,
    bgRaw:      `${h} ${s}% 13%`,
    borderRaw:  `${h} ${bSat}% 26%`,
    mutedRaw:   `${h} ${bSat}% 55%`,
    grayRaw60:  `${h} ${bSat}% 60%`,
    grayRaw50:  `${h} ${bSat}% 50%`,
  };
}

function getActiveHueSat() {
  if (_theme === "custom") return { hue: _customHue, sat: 34 };
  return THEMES[_theme] || THEMES.dim;
}

// ── Theme CSS ──────────────────────────────────────────────────────

function buildThemeCSS() {
  const { hue: h, sat: s } = getActiveHueSat();
  const p = paletteFromHue(h, s);
  return `
  html.${DIM_CLASS} {
    --xdm-bg: ${p.bg};
    --xdm-bg-hover: ${p.bgHover};
    --xdm-bg-elevated: ${p.bgElevated};
    --xdm-backdrop: ${p.backdrop};
    --xdm-text: ${p.text};
    --xdm-border: ${p.border};
  }
  html.${DIM_CLASS} body {
    --color: var(--xdm-text);
    --border: ${p.borderRaw};
    --input: ${p.borderRaw};
    --border-color: var(--xdm-border);
  }
  html.${DIM_CLASS}[data-theme="dark"],
  html.${DIM_CLASS} [data-theme="dark"] {
    --background: ${p.bgRaw};
    --border: ${p.borderRaw};
    --input: ${p.borderRaw};
    --muted-foreground: ${p.mutedRaw};
    --color-background: ${p.bgRaw};
    --color-gray-0: ${p.bgRaw};
    --color-gray-50: ${p.borderRaw};
    --color-gray-100: ${p.borderRaw};
    --color-gray-700: ${p.grayRaw60};
    --color-gray-800: ${p.grayRaw50};
  }`;
}

// Elements X paints with an inline black / near-black background.
const INLINE_SURFACES = "div, main, aside, header, nav, section, article, footer, button";
const INLINE_BLACK = '[style*="background-color: rgb(0, 0, 0)"], [style*="background-color: rgba(0, 0, 0, 1)"]';
const INLINE_ELEVATED = '[style*="background-color: rgb(24, 24, 27)"]';

const STATIC_CSS = `
  html.${DIM_CLASS},
  html.${DIM_CLASS} body {
    background-color: var(--xdm-bg) !important;
  }
  html.${DIM_CLASS} [style*="background-color: rgb(0, 0, 0)"],
  html.${DIM_CLASS} [style*="background-color: rgba(0, 0, 0, 1)"] {
    background-color: var(--xdm-bg) !important;
  }
  html.${DIM_CLASS} [style*="background-color: rgb(24, 24, 27)"] {
    background-color: var(--xdm-bg-hover) !important;
  }
  html.${DIM_CLASS} [role="link"] > div > div:first-child div:has(> svg:only-child) {
    background-color: var(--xdm-bg-elevated) !important;
  }
  html.${DIM_CLASS} .r-kemksi,
  html.${DIM_CLASS} .r-1niwhzg,
  html.${DIM_CLASS} .r-yfoy6g,
  html.${DIM_CLASS} .r-14lw9ot {
    background-color: var(--xdm-bg) !important;
  }
  html.${DIM_CLASS} form[role="search"] input {
    background-color: transparent !important;
  }
  html.${DIM_CLASS} .r-1niwhzg.r-sdzlij {
    background-color: transparent !important;
  }
  html.${DIM_CLASS} .r-5zmot {
    background-color: var(--xdm-backdrop) !important;
  }
  html.${DIM_CLASS} .r-1shrkeu {
    background-color: var(--xdm-border) !important;
  }
  html.${DIM_CLASS} .r-1hdo0pc {
    background-color: var(--xdm-bg-hover) !important;
  }
  html.${DIM_CLASS} .r-g2wdr4 {
    background-color: var(--xdm-bg-hover) !important;
  }
  html.${DIM_CLASS} .r-g2wdr4 [role="link"]:hover {
    background-color: var(--xdm-bg-elevated) !important;
  }
  html.${DIM_CLASS} .r-1kqtdi0,
  html.${DIM_CLASS} .r-1roi411 {
    border-color: var(--xdm-border) !important;
  }
  html.${DIM_CLASS} .r-2sztyj {
    border-top-color: var(--xdm-border) !important;
  }
  html.${DIM_CLASS} .r-1igl3o0,
  html.${DIM_CLASS} .r-rull8r {
    border-bottom-color: var(--xdm-border) !important;
  }
  html.${DIM_CLASS} .r-gu4em3,
  html.${DIM_CLASS} .r-1bnu78o {
    background-color: var(--xdm-border) !important;
  }
  html.${DIM_CLASS} .r-1bwzh9t {
    color: var(--xdm-text) !important;
  }
  html.${DIM_CLASS} .draftjs-styles_0 .public-DraftEditorPlaceholder-root,
  html.${DIM_CLASS} .public-DraftEditorPlaceholder-inner {
    color: var(--xdm-text) !important;
  }
  html.${DIM_CLASS} [style*="color: rgb(113, 118, 123)"],
  html.${DIM_CLASS} [style*="-webkit-line-clamp: 3; color: rgb(113, 118, 123)"],
  html.${DIM_CLASS} [style*="-webkit-line-clamp: 2; color: rgb(113, 118, 123)"] {
    color: var(--xdm-text) !important;
  }
  html.${DIM_CLASS} ::placeholder {
    color: var(--xdm-text) !important;
  }
  html.${DIM_CLASS} .bg-gray-0 {
    background-color: var(--xdm-bg) !important;
  }
  html.${DIM_CLASS} .border-gray-50,
  html.${DIM_CLASS} .border-gray-100 {
    border-color: var(--xdm-border) !important;
  }
  html.${DIM_CLASS} [style*="border-color: rgb(47, 51, 54)"].r-1che71a {
    background-color: var(--xdm-bg-hover) !important;
  }
  /* X's black and near-black surfaces are inline styles: matched here
     directly instead of being searched for in every DOM change. */
  html.${DIM_CLASS} :is(${INLINE_SURFACES}):is(${INLINE_BLACK}),
  html.${DIM_CLASS} .xdm-dimmed {
    background-color: var(--xdm-bg) !important;
  }
  html.${DIM_CLASS} :is(${INLINE_SURFACES}):is(${INLINE_ELEVATED}),
  html.${DIM_CLASS} .xdm-dimmed-elevated {
    background-color: var(--xdm-bg-hover) !important;
  }
  html.${DIM_CLASS} .jf-element:has(> span:only-child > svg:only-child) {
    background-color: var(--xdm-bg-elevated) !important;
  }
  html.${DIM_CLASS} :is(${INLINE_SURFACES}):is(${INLINE_ELEVATED}) .jf-element:empty,
  html.${DIM_CLASS} .xdm-dimmed-elevated .jf-element:empty {
    background-color: var(--xdm-border) !important;
    border-color: var(--xdm-border) !important;
  }
`;

function buildFullCSS() { return buildThemeCSS() + STATIC_CSS; }

function ensureBaseCSS() {
  const css = buildFullCSS();
  let style = document.getElementById(DIM_BASE_ID);
  if (!style) {
    style = document.createElement("style");
    style.id = DIM_BASE_ID;
    (document.head || document.documentElement).appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
}

function removeBaseCSS() {
  document.getElementById(DIM_BASE_ID)?.remove();
}

// ── PWA theme-color sync ──────────────────────────────────────────

let _originalThemeColor = null;
let _createdThemeMeta = null;
let _themeColorObserver = null;

function syncThemeColor() {
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    if (!document.head) return;
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
    _createdThemeMeta = meta;
  }
  if (_originalThemeColor === null) _originalThemeColor = meta.getAttribute("content");
  const { hue, sat } = getActiveHueSat();
  const desired = `hsl(${hue}, ${sat}%, 13%)`;
  if (meta.getAttribute("content") !== desired) meta.setAttribute("content", desired);
}

function startThemeColorObserver() {
  if (_themeColorObserver || !document.head) return;
  _themeColorObserver = new MutationObserver(() => {
    if (_enabled && document.documentElement.classList.contains(DIM_CLASS)) syncThemeColor();
  });
  _themeColorObserver.observe(document.head, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["content"],
  });
}

function stopThemeColorObserver() {
  if (_themeColorObserver) { _themeColorObserver.disconnect(); _themeColorObserver = null; }
}

function restoreThemeColor() {
  if (_createdThemeMeta) { _createdThemeMeta.remove(); _createdThemeMeta = null; }
  if (_originalThemeColor === null) return;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", _originalThemeColor);
  _originalThemeColor = null;
}

// ── Apply / Remove ────────────────────────────────────────────────

function applyDim() {
  ensureBaseCSS();
  document.documentElement.classList.add(DIM_CLASS);
  syncThemeColor();
  startThemeColorObserver();
  if (document.body) queueScan([document.body]);
}

function removeDim() {
  document.documentElement.classList.remove(DIM_CLASS);
  stopThemeColorObserver();
  restoreThemeColor();
  if (_scanFrame) { cancelAnimationFrame(_scanFrame); _scanFrame = 0; _pending.clear(); }
  for (const el of document.querySelectorAll(".xdm-dimmed, .xdm-dimmed-elevated")) {
    el.classList.remove("xdm-dimmed", "xdm-dimmed-elevated");
  }
}

// ── X Theme Sync ──────────────────────────────────────────────────

let _themeObserver;
let _bodyObserved = false;
let _suspendedForLight = false;
let _seenDark = false;

// X writes its theme to <html data-theme> once its script runs; older versions
// marked the dark theme with body.LightsOut. "" until either one shows up.
function xTheme() {
  const theme = document.documentElement.getAttribute("data-theme");
  if (theme) return theme === "light" ? "light" : "dark";
  if (document.body?.classList.contains("LightsOut")) return "dark";
  return _seenDark ? "light" : "";
}

function syncDimWithTheme() {
  if (!_enabled) return;
  const theme = xTheme();
  const dimActive = document.documentElement.classList.contains(DIM_CLASS);
  if (theme === "dark") {
    _seenDark = true;
    _suspendedForLight = false;
    applyDim();
    if (!dimActive) scheduleRescans();
  } else if (theme === "light") {
    _suspendedForLight = true;
    clearRescans();
    if (dimActive) removeDim();
  }
}

// Called again once <body> exists.
function startThemeObserver() {
  if (!_themeObserver) {
    _themeObserver = new MutationObserver(syncDimWithTheme);
    _themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  if (!_bodyObserved && document.body) {
    _bodyObserved = true;
    _themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }
}

function stopThemeObserver() {
  if (_themeObserver) { _themeObserver.disconnect(); _themeObserver = null; }
  _bodyObserved = false;
}

// ── Black Background Scanner ─────────────────────────────────────

let _scanFrame = 0;
const _pending = new Set();

function queueScan(nodes) {
  for (const n of nodes) { if (n && n.nodeType === 1) _pending.add(n); }
  if (_pending.size && !_scanFrame) _scanFrame = requestAnimationFrame(flushScan);
}

function flushScan() {
  _scanFrame = 0;
  if (!document.documentElement.classList.contains(DIM_CLASS)) { _pending.clear(); return; }
  const batch = [..._pending];
  _pending.clear();
  for (const node of batch) dimSubtree(node);
}

// Inline black backgrounds are handled by CSS (INLINE_BLACK); only
// .jf-element, whose colour comes from X's stylesheets, needs a look at the
// computed style, so only those are visited.
function dimSubtree(root) {
  dimElement(root);
  for (const el of root.getElementsByClassName("jf-element")) dimElement(el);
}

function dimElement(el) {
  if (!el || el.nodeType !== 1 || !el.classList.contains("jf-element") ||
      el.classList.contains("xdm-dimmed") || el.classList.contains("xdm-dimmed-elevated")) return;
  let bg = "";
  try { bg = getComputedStyle(el).backgroundColor; } catch {}
  if (bg === "rgb(0, 0, 0)" || bg === "rgba(0, 0, 0, 1)") {
    el.classList.add("xdm-dimmed");
  } else if (bg === "rgb(24, 24, 27)") {
    el.classList.add("xdm-dimmed-elevated");
  }
}

// ── Observer & Init ────────────────────────────────────────────────

let _enabled = false;
let _observer;

function startObserver() {
  if (_observer) return;
  _observer = new MutationObserver((mutations) => {
    try {
      if (_enabled && !_suspendedForLight && !document.documentElement.classList.contains(DIM_CLASS)) {
        applyDim();
      }
      if (_enabled && document.documentElement.classList.contains(DIM_CLASS)) {
        for (const m of mutations) { if (m.addedNodes.length) queueScan(m.addedNodes); }
      }
      if (_enabled && document.body && !_bodyObserved) {
        startThemeObserver();
        syncDimWithTheme();
      }
    } catch {
      _observer.disconnect();
    }
  });
  _observer.observe(document.documentElement, { childList: true, subtree: true });
}

function stopObserver() {
  if (_observer) { _observer.disconnect(); _observer = null; }
}

function fullRescan() {
  if (_enabled && document.body) queueScan([document.body]);
}

let _rescanTimers = [];

function scheduleRescans() {
  clearRescans();
  _rescanTimers = [500, 1500, 3000, 5000].map((ms) => setTimeout(fullRescan, ms));
}

function clearRescans() {
  _rescanTimers.forEach(clearTimeout);
  _rescanTimers = [];
}

function enable(initial) {
  _enabled = true;
  ensureBaseCSS();
  // Follow X's own theme. While it is unknown, a page load follows the system
  // theme and a live switch from the popup applies straight away.
  const systemDark = !window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches;
  _suspendedForLight = initial && !systemDark;
  if (xTheme()) {
    syncDimWithTheme();
  } else if (!_suspendedForLight) {
    applyDim();
    scheduleRescans();
  }
  startObserver();
  startThemeObserver();
}

function disable() {
  _enabled = false;
  clearRescans();
  stopObserver();
  stopThemeObserver();
  removeDim();
  removeBaseCSS();
  _suspendedForLight = false;
}

// Settings are read through HolsterContent.watch and applied live:
// enable/disable, site pause, theme and custom hue. Nothing is written to the
// website's own storage.
let _initial = true;
HolsterContent.watch(["xdim_enabled", "xdim_theme", "xdim_customHue"], (data, { paused }) => {
  _theme = typeof data.xdim_theme === "string" ? data.xdim_theme : "dim";
  _customHue = Number.isFinite(data.xdim_customHue) ? data.xdim_customHue : 210;
  const next = data.xdim_enabled === true && !paused;
  if (next && !_enabled) enable(_initial);
  else if (!next && _enabled) disable();
  else if (next) {
    ensureBaseCSS();
    if (document.documentElement.classList.contains(DIM_CLASS)) syncThemeColor();
  }
  _initial = false;
});
})();
