"use strict";

// X Reply: auto-selects a tighter reply audience on new posts.
(() => {
  const { saveLocal } = HolsterPopup;

  const xreplyToggle = document.getElementById("xreplyToggle");
  const xreplyStatus = document.getElementById("xreplyStatus");

  let ctx = { host: "", paused: false };

  async function loadXReply() {
    ctx = await HolsterPopup.pageContext();
    const data = await chrome.storage.local.get(["xreply_enabled"]);
    const enabled = data.xreply_enabled === true;
    xreplyToggle.checked = enabled;
    updateXReplyUI(enabled);
  }

  function updateXReplyUI(on) {
    HolsterPopup.siteStatus(xreplyStatus, {
      on, ctx, appliesHere: /(^|\.)(x|twitter)\.com$/.test(ctx.host),
      acting: "Choosing a tighter audience for new posts", elsewhere: "On. Works on x.com.", off: "Off. The audience picker is left alone.",
    });
    document.getElementById("page-xreply").classList.toggle("page-off", !on);
  }

  xreplyToggle.addEventListener("change", async () => {
    const enabled = xreplyToggle.checked;
    updateXReplyUI(enabled);
    await saveLocal({ xreply_enabled: enabled });
  });

  HolsterPopup.register({
    privateWrites: true,
    id: "xreply", label: "X Reply", icon: "reply", load: loadXReply,
    state: ({ data, host, paused }) => !paused && /(^|\.)(x|twitter)\.com$/.test(host) && data.xreply_enabled === true,
  });
})();
