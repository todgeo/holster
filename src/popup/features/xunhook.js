"use strict";

// X Unhook: hides X / Twitter distractions.
(() => {
  const { saveLocal } = HolsterPopup;

  const xunhookToggle = document.getElementById("xunhookToggle");
  const xunhookStatus = document.getElementById("xunhookStatus");

  let ctx = { host: "", paused: false };

  async function loadXUnhook() {
    ctx = await HolsterPopup.pageContext();
    const data = await chrome.storage.local.get(["xunhook_enabled"]);
    const enabled = data.xunhook_enabled !== false;
    xunhookToggle.checked = enabled;
    updateXUnhookUI(enabled);
  }

  function updateXUnhookUI(on) {
    HolsterPopup.siteStatus(xunhookStatus, {
      on, ctx, appliesHere: /(^|\.)(x|twitter)\.com$/.test(ctx.host),
      acting: "Hiding Explore and the sidebar panels", elsewhere: "On. Works on x.com.", off: "Off. X shows everything.",
    });
    document.getElementById("page-xunhook").classList.toggle("page-off", !on);
  }

  xunhookToggle.addEventListener("change", async () => {
    const enabled = xunhookToggle.checked;
    updateXUnhookUI(enabled);
    await saveLocal({ xunhook_enabled: enabled });
  });

  HolsterPopup.register({
    privateWrites: true,
    id: "xunhook", label: "X Unhook", icon: "eye-off", load: loadXUnhook,
    state: ({ data, host, paused }) => !paused && /(^|\.)(x|twitter)\.com$/.test(host) && data.xunhook_enabled !== false,
  });
})();
