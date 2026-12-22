"use strict";

// Dark Mode: per-site or global page inversion with brightness. The popup only
// writes storage; content/darkmode.js applies every change live, and the
// background registers the content script for the hosts where it is on.
(() => {
  const { saveLocal, activeHost } = HolsterPopup;

  const darkToggle = document.getElementById("darkToggle");
  const darkStatus = document.getElementById("darkStatus");
  const darkHostEl = document.getElementById("darkHost");
  const darkBrightness = document.getElementById("darkBrightness");
  const darkBrightnessVal = document.getElementById("darkBrightnessVal");
  const darkSkipDark = document.getElementById("darkSkipDark");
  const scopeSite = document.getElementById("scopeSite");
  const scopeGlobal = document.getElementById("scopeGlobal");

  let darkHost = "";
  let darkScope = "site"; // "site" or "global"
  let state = { site: undefined, global: false };
  let paused = false;

  // Effective state for the current page, derived from storage only.
  function siteEnabled() {
    return typeof state.site === "boolean" ? state.site : state.global;
  }

  function shownEnabled() {
    return darkScope === "global" ? state.global : siteEnabled();
  }

  async function loadDarkMode() {
    ({ host: darkHost, paused } = await HolsterPopup.pageContext());
    darkHostEl.hidden = !!darkHost;
    if (!darkHost && darkScope === "site") setScope("global");
    scopeSite.disabled = !darkHost;

    const keys = ["darkmode_global", "darkmode_brightness", "darkmode_skip_dark_sites"];
    if (darkHost) keys.push("darkmode_" + darkHost);
    const data = await chrome.storage.local.get(keys);

    const brightness = Number(data.darkmode_brightness) || 100;
    darkBrightness.value = brightness;
    darkBrightnessVal.textContent = brightness + "%";
    darkSkipDark.checked = data.darkmode_skip_dark_sites !== false;

    state = {
      site: darkHost ? data["darkmode_" + darkHost] : undefined,
      global: data.darkmode_global === true,
    };
    render();
  }

  function render() {
    const on = shownEnabled();
    darkToggle.checked = on;
    const where = darkScope === "global" ? "all sites" : darkHost || "this page";
    const actingHere = !!darkHost && !paused && siteEnabled();
    darkStatus.textContent = on && paused ? `Paused on ${darkHost}. Resume it in Tools.` : on ? `On for ${where}` : `Off for ${where}`;
    darkStatus.classList.toggle("on", on && actingHere);
  }

  async function saveToggle() {
    const enabled = darkToggle.checked;
    if (darkScope === "global") {
      state.global = enabled;
      render();
      await saveLocal({ darkmode_global: enabled });
    } else if (darkHost) {
      state.site = enabled;
      render();
      await saveLocal({ ["darkmode_" + darkHost]: enabled });
    }
  }

  function setScope(scope) {
    darkScope = scope;
    scopeSite.classList.toggle("active", scope === "site");
    scopeGlobal.classList.toggle("active", scope === "global");
    scopeSite.setAttribute("aria-pressed", String(scope === "site"));
    scopeGlobal.setAttribute("aria-pressed", String(scope === "global"));
    render();
  }

  darkToggle.addEventListener("change", saveToggle);

  darkBrightness.addEventListener("input", () => {
    darkBrightnessVal.textContent = darkBrightness.value + "%";
  });
  darkBrightness.addEventListener("change", () => {
    saveLocal({ darkmode_brightness: parseInt(darkBrightness.value, 10) });
  });

  darkSkipDark.addEventListener("change", () => {
    saveLocal({ darkmode_skip_dark_sites: darkSkipDark.checked });
  });

  scopeSite.addEventListener("click", () => { if (darkHost) setScope("site"); });
  scopeGlobal.addEventListener("click", () => setScope("global"));

  HolsterPopup.register({
    privateWrites: true,
    id: "darkmode", label: "Dark Mode", icon: "moon", load: loadDarkMode,
    state: ({ data, host, paused }) => !paused && !!host &&
      (typeof data["darkmode_" + host] === "boolean" ? data["darkmode_" + host] : data.darkmode_global === true),
  });
})();
