"use strict";

// X Reply: auto-selects a tighter reply audience on new posts.
(() => {
  // The site this tool is made for (X / Twitter); also places it under "This page".
  const onX = (host) => /(^|\.)(x|twitter)\.com$/.test(host);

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
      on, ctx, appliesHere: onX(ctx.host),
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
    site: onX,
    state: ({ data, host, paused }) => !paused && onX(host) && data.xreply_enabled === true,
  });
})();
