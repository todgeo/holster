"use strict";

// Redirect Tracer: records the redirect chain of each tab's top-level
// navigation in chrome.storage.session under `redirects_tab_<tabId>`:
//   { chain: [{ url, statusCode, statusLine, redirectUrl }], finalUrl, finalStatus }
// The record survives service-worker / event-page restarts, is cleared when a
// new top-level navigation starts and is removed when the tab closes. The popup
// reads the key directly; "redirects:get" serves the same record.
(() => {
  const PREFIX = "redirects_tab_";
  const MAX_HOPS = 50;
  const FILTER = { urls: ["http://*/*", "https://*/*"], types: ["main_frame"] };
  const session = chrome.storage.session;

  const keyFor = (tabId) => `${PREFIX}${tabId}`;
  const empty = () => ({ chain: [], finalUrl: null, finalStatus: null });
  const validTab = (tabId) => Number.isInteger(tabId) && tabId >= 0;

  function normalize(record) {
    if (!record || typeof record !== "object" || !Array.isArray(record.chain)) return empty();
    return {
      chain: record.chain.filter((hop) => hop && typeof hop.url === "string").slice(0, MAX_HOPS),
      finalUrl: typeof record.finalUrl === "string" ? record.finalUrl : null,
      finalStatus: Number.isInteger(record.finalStatus) ? record.finalStatus : null,
      ...(record.requestId !== undefined ? { requestId: String(record.requestId) } : {}),
    };
  }

  // Storage writes for one tab run strictly in event order. Only the queue
  // lives in memory; the data itself is always in session storage.
  const queues = new Map();
  function serialized(tabId, task) {
    const next = (queues.get(tabId) || Promise.resolve())
      .then(task)
      .catch((error) => globalThis.HolsterDiagnostics?.record("redirects", error));
    queues.set(tabId, next);
    void next.then(() => {
      if (queues.get(tabId) === next) queues.delete(tabId);
    });
    return next;
  }

  // Chrome shares its event stream across regular and Incognito windows.
  // Never persist or return a URL if the tab disappeared or cannot be classified.
  async function regularTab(tabId) {
    try {
      return (await chrome.tabs.get(tabId))?.incognito === false;
    } catch {
      return false;
    }
  }

  async function read(tabId) {
    const key = keyFor(tabId);
    const stored = await session.get(key);
    return normalize(stored?.[key]);
  }

  function update(tabId, requestId, mutate) {
    return serialized(tabId, async () => {
      if (!await regularTab(tabId)) return session.remove(keyFor(tabId));
      let record = await read(tabId);
      // webRequest keeps one requestId across a redirect chain; a different id
      // means a new navigation whose onBeforeNavigate did not reach us.
      if (record.requestId !== undefined && record.requestId !== String(requestId)) record = empty();
      record.requestId = String(requestId);
      mutate(record);
      await session.set({ [keyFor(tabId)]: record });
    });
  }

  function clear(tabId) {
    return serialized(tabId, () => session.remove(keyFor(tabId)));
  }

  // webRequest is optional on Chrome (asked for from the Redirects page), so
  // the listeners are added at start-up when it is there, and again when it is
  // granted later. Only top-level page requests are observed.
  let listening = false;
  function listen() {
    if (listening || !chrome.webRequest?.onBeforeRequest) return;
    listening = true;

    // A new top-level request starts a new chain. A redirect keeps its
    // requestId, so the hops already recorded for it are kept.
    chrome.webRequest.onBeforeRequest.addListener((details) => {
      if (details.type !== "main_frame" || !validTab(details.tabId)) return;
      void serialized(details.tabId, async () => {
        if (!await regularTab(details.tabId)) return session.remove(keyFor(details.tabId));
        const record = await read(details.tabId);
        if (record.requestId === String(details.requestId)) return;
        await session.set({ [keyFor(details.tabId)]: { ...empty(), requestId: String(details.requestId) } });
      });
    }, FILTER);

    chrome.webRequest.onBeforeRedirect.addListener((details) => {
      if (details.type !== "main_frame" || !validTab(details.tabId)) return;
      void update(details.tabId, details.requestId, (record) => {
        if (record.chain.length >= MAX_HOPS) return;
        record.chain.push({
          url: details.url,
          statusCode: details.statusCode,
          statusLine: details.statusLine || "",
          redirectUrl: details.redirectUrl,
        });
        record.finalUrl = null;
        record.finalStatus = null;
      });
    }, FILTER);

    chrome.webRequest.onCompleted.addListener((details) => {
      if (details.type !== "main_frame" || !validTab(details.tabId)) return;
      void update(details.tabId, details.requestId, (record) => {
        record.finalUrl = details.url;
        record.finalStatus = details.statusCode;
      });
    }, FILTER);
  }
  listen();
  chrome.permissions?.onAdded?.addListener((permissions) => {
    if (permissions?.permissions?.includes("webRequest")) listen();
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    if (validTab(tabId)) void clear(tabId);
  });
  chrome.tabs.onReplaced?.addListener((_addedTabId, removedTabId) => {
    if (validTab(removedTabId)) void clear(removedTabId);
  });

  HolsterMessages.on("redirects:get", async (message) => {
    if (!validTab(message.tabId)) return empty();
    await queues.get(message.tabId);
    if (!await regularTab(message.tabId)) {
      await clear(message.tabId);
      return empty();
    }
    const { chain, finalUrl, finalStatus } = await read(message.tabId);
    return { chain, finalUrl, finalStatus };
  });

  globalThis.HolsterRedirectTracer = Object.freeze({ keyFor, read, settled: (tabId) => queues.get(tabId) });
})();
