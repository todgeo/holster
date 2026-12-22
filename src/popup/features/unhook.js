"use strict";

// YouTube Unhook: hides YouTube recommendations and Shorts.
(() => {
  // The site this tool is made for (YouTube pages); also places it under "This page".
  const onYouTube = (host) => /(^|\.)youtube\.com$/.test(host);

  const { saveLocal } = HolsterPopup;

  const unhookToggle = document.getElementById("unhookToggle");
  const unhookStatus = document.getElementById("unhookStatus");

  // One switch per part (content/unhook.js); each is on when its key is absent.
  const parts = [...document.querySelectorAll("#unhookParts input[data-key]")];

  let ctx = { host: "", paused: false };

  async function loadUnhook() {
    ctx = await HolsterPopup.pageContext();
    const data = await chrome.storage.local.get(["unhook_enabled", ...parts.map((input) => input.dataset.key)]);
    const enabled = data.unhook_enabled !== false;
    unhookToggle.checked = enabled;
    for (const input of parts) input.checked = data[input.dataset.key] !== false;
    updateUnhookUI(enabled);
  }

  function updateUnhookUI(on) {
    HolsterPopup.siteStatus(unhookStatus, {
      on, ctx, appliesHere: onYouTube(ctx.host),
      acting: "Hiding the parts below on YouTube", elsewhere: "On. Works on YouTube pages.", off: "Off. YouTube shows everything.",
    });
    for (const input of parts) input.disabled = !on;
  }

  for (const input of parts) {
    input.addEventListener("change", () => saveLocal({ [input.dataset.key]: input.checked }));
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
