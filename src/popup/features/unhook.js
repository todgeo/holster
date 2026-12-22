"use strict";

// YouTube Unhook: hides YouTube recommendations and Shorts.
(() => {
  // The site this tool is made for (YouTube pages); also places it under "This page".
  const onYouTube = (host) => /(^|\.)youtube\.com$/.test(host);

  const { saveLocal } = HolsterPopup;

  const unhookToggle = document.getElementById("unhookToggle");
  const unhookStatus = document.getElementById("unhookStatus");

  let ctx = { host: "", paused: false };

  async function loadUnhook() {
    ctx = await HolsterPopup.pageContext();
    const data = await chrome.storage.local.get(["unhook_enabled"]);
    const enabled = data.unhook_enabled !== false;
    unhookToggle.checked = enabled;
    updateUnhookUI(enabled);
  }

  function updateUnhookUI(on) {
    HolsterPopup.siteStatus(unhookStatus, {
      on, ctx, appliesHere: onYouTube(ctx.host),
      acting: "Hiding recommendations and Shorts on YouTube", elsewhere: "On. Works on YouTube pages.", off: "Off. YouTube shows everything.",
    });
    document.getElementById("page-unhook").classList.toggle("page-off", !on);
  }

  unhookToggle.addEventListener("change", async () => {
    const enabled = unhookToggle.checked;
    updateUnhookUI(enabled);
    await saveLocal({ unhook_enabled: enabled });
  });

  HolsterPopup.register({
    privateWrites: true,
    id: "unhook", label: "YouTube Unhook", icon: "monitor-play", load: loadUnhook,
    site: onYouTube,
    state: ({ data, host, paused }) => !paused && onYouTube(host) && data.unhook_enabled !== false,
  });
})();
