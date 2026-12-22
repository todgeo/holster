"use strict";

// Marks a new installation so its popup opens on the Welcome panel
// (popup/welcome.js) until the user presses Done or opens a tool. Updates and
// reloads of an existing installation leave it alone.
(() => {
  chrome.runtime.onInstalled.addListener(({ reason } = {}) => {
    if (reason !== "install") return;
    Promise.resolve(chrome.storage.local.set({ first_run_pending: true }))
      .catch((error) => globalThis.HolsterDiagnostics?.record("first-run", error));
  });
})();
