"use strict";

// Cookie consent, background half: inserts or removes the banner-hiding
// stylesheet (content/nocookie.css) in the frame that asks. content/nocookie.js
// only asks to hide a matching banner when no reject or close control was clicked.
//   nocookie:css { hide: boolean } → { ok: true } | { ok: false }
(() => {
  const FILES = ["content/nocookie.css"];
  const scripting = chrome.scripting;

  HolsterMessages.onContent("nocookie:css", async (message, frame) => {
    if (typeof scripting?.insertCSS !== "function") return { ok: false };
    const target = { tabId: frame.tabId, frameIds: [frame.frameId] };
    if (message?.hide === true) {
      await scripting.insertCSS({ target, files: FILES });
    } else if (typeof scripting.removeCSS === "function") {
      await scripting.removeCSS({ target, files: FILES }).catch(() => {});
    }
    return { ok: true };
  });
})();
