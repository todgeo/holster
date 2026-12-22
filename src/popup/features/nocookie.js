"use strict";

// Cookie Consent (GDPR): rejects optional cookies on recognized consent banners.
(() => {
  const { saveLocal } = HolsterPopup;

  const nocookieToggle = document.getElementById("nocookieToggle");
  const nocookieStatus = document.getElementById("nocookieStatus");
  // Absent on Zen, which always runs in reject-only mode.
  const nocookieRejectOnly = document.getElementById("nocookieRejectOnly");

  let ctx = { host: "", paused: false };

  async function loadNoCookie() {
    ctx = await HolsterPopup.pageContext();
    const data = await chrome.storage.local.get(["nocookie_enabled", "nocookie_reject_only"]);
    const enabled = data.nocookie_enabled !== false;
    if (nocookieRejectOnly) nocookieRejectOnly.checked = data.nocookie_reject_only === true;
    nocookieToggle.checked = enabled;
    updateNoCookieUI(enabled);
  }

  function updateNoCookieUI(on) {
    HolsterPopup.siteStatus(nocookieStatus, {
      on, ctx, appliesHere: !!ctx.host,
      acting: `Rejecting optional cookies on ${ctx.host}`, elsewhere: "On. Not available on this page.", off: "Off. Cookie banners are left alone.",
    });
  }

  nocookieToggle.addEventListener("change", async () => {
    const enabled = nocookieToggle.checked;
    updateNoCookieUI(enabled);
    await saveLocal({ nocookie_enabled: enabled });
  });

  nocookieRejectOnly?.addEventListener("change", () => {
    saveLocal({ nocookie_reject_only: nocookieRejectOnly.checked });
  });

  HolsterPopup.register({
    privateWrites: true,
    id: "nocookie", label: "Cookie Consent", icon: "shield-x", load: loadNoCookie,
    state: ({ data, host, paused }) => !paused && !!host && data.nocookie_enabled !== false,
  });
})();
