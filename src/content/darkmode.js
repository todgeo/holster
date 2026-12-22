"use strict";

// ═══════════════════════════════════
//  holster: Dark Mode
//  content/darkmode.css inverts the page from document_start; this script
//  keeps it in sync with storage (per-site / global switch, brightness, site
//  pause) and leaves pages that are already dark untouched.
// ═══════════════════════════════════
(() => {
  if (HolsterContent.once("darkmode")) return;

  const OFF_CLASS = "sl-dark-off";
  const BRIGHTNESS_VAR = "--sl-dark-brightness";
  const DARK_LUMINANCE = 0.2;
  const root = document.documentElement;
  const siteKey = "darkmode_" + HolsterContent.host;

  let settings = null;     // { enabled, paused, skipDark, brightness }
  let pageDark = null;     // null until measured (after DOMContentLoaded)
  let classObserver = null;

  // ── Already-dark detection ────────────────────────────────────────

  function parseColor(value) {
    const text = String(value || "").trim().toLowerCase();
    if (!text || text === "transparent") return null;
    const rgb = text.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
    if (rgb) {
      let alpha = rgb[4] === undefined ? 1 : parseFloat(rgb[4]);
      if (rgb[4]?.endsWith("%")) alpha /= 100;
      return { luminance: srgbLuminance(+rgb[1], +rgb[2], +rgb[3]), alpha };
    }
    // Modern colour spaces keep their own serialization: use their lightness.
    const lightness = text.match(/^(oklch|oklab|lch|lab)\(\s*([\d.]+)(%?)/);
    if (lightness) {
      const scale = lightness[3] ? 100 : (lightness[1].startsWith("ok") ? 1 : 100);
      const l = Math.min(1, parseFloat(lightness[2]) / scale);
      const alpha = text.match(/\/\s*([\d.]+)(%?)\s*\)$/);
      return { luminance: l * l * l, alpha: alpha ? parseFloat(alpha[1]) / (alpha[2] ? 100 : 1) : 1 };
    }
    return null;
  }

  function srgbLuminance(r, g, b) {
    const lin = (c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }

  // Measures the page's own colours with our CSS switched off for the
  // duration of the (synchronous) measurement, so nothing is painted.
  function measurePageDark() {
    const hadOff = root.classList.contains(OFF_CLASS);
    if (!hadOff) root.classList.add(OFF_CLASS);
    try {
      const body = document.body;
      const meta = document.querySelector('meta[name="color-scheme" i]')?.getAttribute("content") || "";
      const scheme = `${meta} ${getComputedStyle(root).colorScheme || ""}`.toLowerCase();
      const declaresDark = /\bdark\b/.test(scheme);
      const darkOnly = declaresDark && !/\blight\b/.test(scheme);

      for (const el of [body, root]) {
        if (!el) continue;
        const color = parseColor(getComputedStyle(el).backgroundColor);
        if (color && color.alpha >= 0.5) return color.luminance < DARK_LUMINANCE;
      }
      // Transparent html/body: the canvas follows the used colour scheme.
      if (darkOnly) return true;
      if (declaresDark && window.matchMedia?.("(prefers-color-scheme: dark)").matches) return true;
      // Light text on a default canvas: the page paints its dark background elsewhere.
      const text = parseColor(getComputedStyle(body || root).color);
      return !!(text && text.alpha >= 0.5 && text.luminance > 0.7);
    } catch {
      return false;
    } finally {
      if (!hadOff) root.classList.remove(OFF_CLASS);
    }
  }

  function remeasure() {
    if (!settings?.skipDark) return;
    pageDark = measurePageDark();
    render();
  }

  // ── Rendering ─────────────────────────────────────────────────────

  function shouldInvert() {
    if (!settings) return true; // unknown yet: keep what the registered CSS does
    if (!settings.enabled || settings.paused) return false;
    // Fullscreen (almost always video): the page-wide filter plus the media
    // re-inversion keeps the GPU compositing every frame and stops the
    // browser from handing video to the display's power-efficient overlay
    // path, while there is nothing around the video to darken.
    if (document.fullscreenElement) return false;
    if (settings.skipDark) {
      if (pageDark === null && document.readyState !== "loading") pageDark = measurePageDark();
      if (pageDark) return false;
    }
    return true;
  }

  function setOff(off) {
    if (off) {
      root.classList.add(OFF_CLASS);
      watchClass();
    } else {
      unwatchClass();
      root.classList.remove(OFF_CLASS);
    }
  }

  // Some pages rewrite <html class>; keep our "off" marker while it is wanted.
  function watchClass() {
    if (classObserver || typeof MutationObserver !== "function") return;
    let repairs = 0;
    classObserver = new MutationObserver(() => {
      if (!root.classList.contains(OFF_CLASS) && repairs++ < 100) root.classList.add(OFF_CLASS);
    });
    classObserver.observe(root, { attributes: true, attributeFilter: ["class"] });
  }

  function unwatchClass() {
    classObserver?.disconnect();
    classObserver = null;
  }

  function render() {
    const invert = shouldInvert();
    setOff(!invert);
    const brightness = settings?.brightness ?? 1;
    if (invert && brightness !== 1) root.style.setProperty(BRIGHTNESS_VAR, String(brightness));
    else root.style.removeProperty(BRIGHTNESS_VAR);
  }

  function brightnessFrom(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return 1;
    return Math.round(Math.max(60, Math.min(120, number))) / 100;
  }

  HolsterContent.watch(
    ["darkmode_global", siteKey, "darkmode_brightness", "darkmode_skip_dark_sites"],
    (data, { paused }) => {
      const site = data[siteKey];
      settings = {
        enabled: typeof site === "boolean" ? site : data.darkmode_global === true,
        paused,
        skipDark: data.darkmode_skip_dark_sites !== false,
        brightness: brightnessFrom(data.darkmode_brightness),
      };
      render();
    },
  );

  document.addEventListener("fullscreenchange", () => render());

  // Measure once the page's own styles are in place, and again after load
  // (stylesheets may still be loading at DOMContentLoaded).
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", remeasure, { once: true });
  }
  if (document.readyState !== "complete") {
    window.addEventListener("load", remeasure, { once: true });
  }
})();
