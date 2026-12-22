"use strict";

// Picture-in-Picture: the popup asks the background to run the page-side
// toggle (background/pip-core.js) in the active tab.
HolsterMessages.on("pip", async (message) => {
  if (!Number.isInteger(message.tabId) || message.tabId < 0) return { error: "Invalid active tab." };
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: message.tabId },
      func: globalThis.HolsterPiP.toggleInPage,
    });
    return results[0]?.result || { error: "No result" };
  } catch (error) {
    globalThis.HolsterDiagnostics?.record("pip-background", error);
    return { error: error.message };
  }
});
