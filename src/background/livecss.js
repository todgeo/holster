"use strict";

// Live CSS, background half: applies the stored `livecss_<host>` CSS to the
// frame that asks for it with scripting.insertCSS, so the CSS never becomes a
// <style> element that the page's scripts can read or its Content Security
// Policy can block. content/livecss.js asks again whenever the CSS or the
// site's pause state changes; each request swaps the frame's previous sheet
// for the current one. The CSS always comes from storage, never from the
// message.
//   livecss:apply  → { ok: true, applied: boolean } | { ok: false }
(() => {
  const PREFIX = "livecss_";
  const PAUSED_KEY = "sl_paused_hosts";
  // What was inserted into each frame, kept in session storage so a restarted
  // worker can still remove it: { "<tabId>:<frameId>": css }.
  const APPLIED_KEY = "applied_livecss_sheets";
  const scripting = chrome.scripting;
  const session = chrome.storage.session;
  const supported = typeof scripting?.insertCSS === "function" && typeof scripting?.removeCSS === "function";

  async function appliedMap() {
    if (!session?.get) return {};
    const stored = (await session.get(APPLIED_KEY))?.[APPLIED_KEY];
    return stored && typeof stored === "object" ? stored : {};
  }

  async function saveApplied(map) {
    if (session?.set) await session.set({ [APPLIED_KEY]: map });
  }

  // One request at a time, in arrival order (they share the record map).
  let queue = Promise.resolve();
  function serialized(task) {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  }

  HolsterMessages.onContent("livecss:apply", async (_message, frame) => {
    if (!supported) return { ok: false };
    return serialized(async () => {
      const id = `${frame.tabId}:${frame.frameId}`;
      const key = PREFIX + frame.host;
      const data = await chrome.storage.local.get([key, PAUSED_KEY]);
      const paused = Array.isArray(data[PAUSED_KEY]) && data[PAUSED_KEY].includes(frame.host);
      const css = !paused && typeof data[key] === "string" && data[key].trim() ? data[key] : "";
      const target = { tabId: frame.tabId, frameIds: [frame.frameId] };
      const map = await appliedMap();
      // Remove what this frame got before (a no-op after a navigation, which
      // drops inserted sheets), then insert the current CSS: one copy at most.
      if (typeof map[id] === "string" && map[id]) await scripting.removeCSS({ target, css: map[id] }).catch(() => {});
      if (css) {
        await scripting.insertCSS({ target, css });
        map[id] = css;
      } else {
        delete map[id];
      }
      await saveApplied(map);
      return { ok: true, applied: !!css };
    });
  });

  // Forget the records of closed tabs.
  chrome.tabs.onRemoved?.addListener((tabId) => {
    void serialized(async () => {
      const map = await appliedMap();
      const keys = Object.keys(map).filter((key) => key.startsWith(`${tabId}:`));
      if (!keys.length) return;
      keys.forEach((key) => delete map[key]);
      await saveApplied(map);
    }).catch((error) => globalThis.HolsterDiagnostics?.record("livecss", error));
  });
})();
