"use strict";

// JavaScript Toggle: allow or block JavaScript for the active site. The
// background (background/js-toggle-content-settings.js on Chrome,
// background/js-toggle-dnr.js on Safari and Zen) owns the browser-specific backend
// (Chrome contentSettings, or declarativeNetRequest on Safari and Zen) and
// answers { supported, enabled } or { supported: false, reason }.
(() => {
  const { privatePopup, activeTab, activeHost } = HolsterPopup;

  const jsToggle = document.getElementById("jsToggle");
  const jsStatus = document.getElementById("jsStatus");
  const jsHostLabel = document.getElementById("jsHostLabel");
  const jsMessage = document.getElementById("jsMessage");

  let jsHost = "";
  let busy = false;
  // Chrome: contentSettings is optional and not granted yet. The switch then
  // asks for it on first use (a user gesture), so the popup cannot read the
  // site's current state until then and assumes the browser default (JavaScript
  // runs, so the "Block JavaScript" switch is off).
  let needsPermission = false;

  function showMessage(text) {
    jsMessage.textContent = text || "";
  }

  function showUnsupported(reason) {
    jsToggle.disabled = true;
    jsStatus.textContent = "Not available in this browser";
    showMessage(reason || "This browser cannot turn JavaScript off for a single site.");
  }

  // The switch reads "Block JavaScript on this site": checked = blocked.
  function updateJsUI(enabled) {
    jsToggle.checked = !enabled;
    jsStatus.textContent = enabled ? `JavaScript runs on ${jsHost}` : `JavaScript is blocked on ${jsHost}`;
    jsStatus.classList.toggle("on", !enabled);
  }

  async function request(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      return { ok: false, error: error?.message || "The background did not answer." };
    }
  }

  async function loadJsToggle() {
    showMessage("");
    if (await privatePopup) {
      jsToggle.disabled = true;
      jsStatus.textContent = "Unavailable in private windows";
      jsHostLabel.textContent = "Private window";
      return;
    }
    jsHost = await activeHost();
    jsHostLabel.textContent = jsHost || "No accessible page";
    jsToggle.disabled = !jsHost;
    if (!jsHost) {
      jsStatus.textContent = "Not available on this page";
      return;
    }

    needsPermission = HolsterPopup.isOptionalPermission("contentSettings") &&
      !(await HolsterPopup.ensurePermission("contentSettings"));
    if (needsPermission) {
      jsToggle.disabled = false;
      jsToggle.checked = false;
      jsStatus.textContent = "Asks for permission on first use";
      jsStatus.classList.remove("on");
      return;
    }

    const result = await request({ type: "jstoggle:get", host: jsHost });
    if (result?.ok === false) {
      showMessage(result.error);
      return;
    }
    if (!result?.supported) {
      showUnsupported(result?.reason);
      return;
    }
    jsToggle.disabled = false;
    updateJsUI(result.enabled === true);
  }

  jsToggle.addEventListener("change", async () => {
    if (busy) return;
    // Ask before the first await so the click still counts as a user gesture.
    const permission = needsPermission ? HolsterPopup.ensurePermission("contentSettings", true) : null;
    if ((await privatePopup) || !jsHost) return;
    busy = true;
    const enabled = !jsToggle.checked;
    updateJsUI(enabled);
    showMessage("");
    try {
      if (permission) {
        if (!(await permission)) {
          jsToggle.checked = !jsToggle.checked; // back to where it was
          jsStatus.textContent = "Asks for permission on first use";
          jsStatus.classList.remove("on");
          showMessage("Permission not granted. Nothing was changed.");
          return;
        }
        needsPermission = false;
      }
      const result = await request({ type: "jstoggle:set", host: jsHost, enabled });
      if (result?.ok === false) {
        updateJsUI(!enabled);
        showMessage(result.error);
        return;
      }
      if (!result?.supported) {
        updateJsUI(!enabled);
        showUnsupported(result?.reason);
        return;
      }
      updateJsUI(result.enabled === true);
      // Reload the tab so the change takes effect.
      const tab = await activeTab();
      if (tab?.id !== undefined) await chrome.tabs.reload(tab.id).catch(() => {});
    } finally {
      busy = false;
    }
  });

  HolsterPopup.register({ id: "jstoggle", label: "JavaScript", icon: "code-xml", load: loadJsToggle });
})();
