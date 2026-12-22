"use strict";

// JavaScript Toggle, Chrome backend: chrome.contentSettings.javascript for the
// https:// and http:// patterns of one host. The browser stores the state.
//   jstoggle:get { host }           → { supported: true, enabled } | { supported: false, reason }
//   jstoggle:set { host, enabled }  → same shape
// The declarativeNetRequest backend for Safari and Zen is js-toggle-dnr.js;
// scripts/features.mjs ships exactly one of the two per edition.
(() => {
  function hostOf(message) {
    const host = typeof message?.host === "string" ? message.host.toLowerCase() : "";
    if (!HolsterSettings.isHostname(host)) throw new Error("Invalid site.");
    return host;
  }

  // contentSettings is an optional permission: the API appears once it is
  // granted (the popup asks from the switch), so look it up on every call.
  const javascriptSettings = () => chrome.contentSettings?.javascript;
  const NOT_GRANTED = "Holster has no permission to change site settings yet. Use the switch to allow it.";

  // Callback form: works on every Chrome version the manifest allows.
  function call(method, details) {
    return new Promise((resolve, reject) => {
      javascriptSettings()[method](details, (result) => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
    });
  }

  HolsterMessages.on("jstoggle:get", async (message) => {
    const host = hostOf(message);
    if (!javascriptSettings()) return { supported: false, reason: NOT_GRANTED };
    const details = await call("get", { primaryUrl: `https://${host}/*` });
    return { supported: true, enabled: details.setting === "allow" };
  });

  HolsterMessages.on("jstoggle:set", async (message) => {
    const host = hostOf(message);
    if (!javascriptSettings()) return { supported: false, reason: NOT_GRANTED };
    const setting = message.enabled === true ? "allow" : "block";
    await Promise.all([
      call("set", { primaryPattern: `https://${host}/*`, setting }),
      call("set", { primaryPattern: `http://${host}/*`, setting }),
    ]);
    return { supported: true, enabled: setting === "allow" };
  });
})();
