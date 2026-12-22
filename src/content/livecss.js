// ═══════════════════════════════════
//  holster: Live CSS Editor
//  Based on live-css-editor. The CSS stored in livecss_<host> is applied by
//  the background (background/livecss.js, scripting.insertCSS), so it never
//  becomes a <style> element that the page can read or its CSP can block.
//  This script asks the background to re-apply it whenever the CSS or the
//  site's pause state changes (the popup writes the key while you type).
//  Where the background cannot insert CSS, a <style> element is the fallback.
// ═══════════════════════════════════
(() => {
  if (HolsterContent.once("livecss")) return;
  const host = HolsterContent.host;
  if (!host) return;

  const STYLE_ID = "sl-livecss";
  const key = "livecss_" + host;
  let style = null;
  let serial = 0;

  // ── Fallback: a <style> element ──
  // At document_start <head> may not exist yet: start under <html>, then move
  // the element to the end of the document's styles once parsing is done so
  // it wins ties against the page's own stylesheets.
  function placeStyle() {
    if (!style) return;
    const parent = document.head || document.documentElement;
    if (style.parentNode !== parent || style.nextElementSibling) parent.appendChild(style);
  }

  function applyFallback(css) {
    if (!css) {
      removeFallback();
      return;
    }
    if (!style || !style.isConnected) {
      style = document.getElementById(STYLE_ID) || document.createElement("style");
      style.id = STYLE_ID;
      placeStyle();
    }
    if (style.textContent !== css) style.textContent = css;
  }

  function removeFallback() {
    (style || document.getElementById(STYLE_ID))?.remove();
    style = null;
  }

  async function apply(css) {
    const ticket = ++serial;
    let result = null;
    try {
      result = await chrome.runtime.sendMessage({ type: "livecss:apply" });
    } catch {
      result = null; // background unavailable (extension reloaded)
    }
    if (ticket !== serial) return; // a newer change is being applied
    if (result?.ok) removeFallback();
    else applyFallback(css);
  }

  HolsterContent.watch([key], (data, { paused }) => {
    const css = typeof data[key] === "string" && !paused ? data[key] : "";
    void apply(css.trim() ? css : "");
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", placeStyle, { once: true });
  }
})();
