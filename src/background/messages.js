"use strict";

// Trusted-sender message router for requests from Holster's own extension
// pages (popup, options). Modules register handlers with
// HolsterMessages.on(type, async (message, sender) => response).
// Content scripts have their own, separate routes
// (HolsterMessages.onContent(type, async (message, frame) => response)): a
// handler only ever acts on the frame that sent the message, described by
// `frame` = { tabId, frameId, url, host } taken from the browser's sender
// record (never from the message), and must treat the message as untrusted.
// Messages without a registered `type` (for example the Time Tracker's
// namespaced requests) are left to other listeners.
(() => {
  const handlers = new Map();
  const contentHandlers = new Map();

  function on(type, handler) {
    if (typeof type !== "string" || typeof handler !== "function") throw new TypeError("Invalid message handler.");
    if (handlers.has(type)) throw new Error(`Duplicate message handler: ${type}`);
    handlers.set(type, handler);
  }

  function onContent(type, handler) {
    if (typeof type !== "string" || typeof handler !== "function") throw new TypeError("Invalid message handler.");
    if (contentHandlers.has(type)) throw new Error(`Duplicate content message handler: ${type}`);
    contentHandlers.set(type, handler);
  }

  // A content script of this extension in an http(s) frame of a tab.
  function contentFrame(sender) {
    if (!sender || sender.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id) || !Number.isInteger(sender.frameId)) return null;
    let url;
    try {
      url = new URL(sender.url);
    } catch {
      return null;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return { tabId: sender.tab.id, frameId: sender.frameId, url: url.href, host: url.hostname.toLowerCase() };
  }

  function trustedExtensionPage(sender) {
    return !!(
      sender &&
      sender.id === chrome.runtime.id &&
      typeof sender.url === "string" &&
      sender.url.startsWith(chrome.runtime.getURL(""))
    );
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return false;
    let run;
    if (handlers.has(message.type) && trustedExtensionPage(sender)) {
      run = () => handlers.get(message.type)(message, sender);
    } else if (contentHandlers.has(message.type)) {
      const frame = contentFrame(sender);
      if (!frame) return false;
      run = () => contentHandlers.get(message.type)(message, frame);
    } else {
      return false;
    }
    Promise.resolve()
      .then(run)
      .then(sendResponse, (error) => {
        globalThis.HolsterDiagnostics?.record(`message:${message.type}`, error);
        sendResponse({ ok: false, error: error?.message || "Request failed." });
      });
    return true; // async sendResponse
  });

  on("diagnostics:get", () => ({ entries: globalThis.HolsterDiagnostics?.snapshot() || [] }));
  on("diagnostics:clear", () => {
    globalThis.HolsterDiagnostics?.clear();
    return { ok: true };
  });

  globalThis.HolsterMessages = Object.freeze({ on, onContent });
})();
