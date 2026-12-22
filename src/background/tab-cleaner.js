"use strict";

// Tab Cleaner: closes (or discards) tabs that have not been used for
// `timeoutMin` minutes. Loaded only in editions that include the tabcleaner
// feature (Chrome).
//
// Inactivity comes from the browser's own `tab.lastAccessed`, so nothing has
// to survive a service-worker restart in memory. Tabs without lastAccessed are
// left alone. Never touched: the active tab, pinned and audible tabs, private
// tabs, tabs on excluded hosts and the last tab of a window. Discard mode keeps
// the tab, does not log it in `closed_tabs` and skips tabs that are already
// discarded or marked not auto-discardable.
(() => {
  const ALARM = "tabCleanup";
  const CHECK_INTERVAL_MIN = 1;
  const DEFAULT_TIMEOUT_MIN = 5;
  const MAX_CLOSED = 50;

  function settingsFrom(data) {
    const timeout = Number(data.timeoutMin);
    return {
      enabled: data.enabled !== false,
      timeoutMin: Number.isFinite(timeout) && timeout >= 1 ? Math.min(timeout, 1440) : DEFAULT_TIMEOUT_MIN,
      exclusions: Array.isArray(data.exclusions)
        ? data.exclusions.filter((host) => typeof host === "string" && host).map((host) => host.toLowerCase())
        : [],
      // Discard (unload, keep the tab) unless closing was chosen: it frees the
      // memory and CPU without losing the tab, its place or its history.
      action: data.tabcleaner_action === "close" ? "close" : "discard",
    };
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return "";
    }
  }

  function excluded(url, exclusions) {
    const host = hostOf(url);
    return !!host && exclusions.some((ex) => host === ex || host.endsWith(`.${ex}`));
  }

  /**
   * Pure decision: which tabs the cleaner acts on now.
   * Returns the tabs to close or discard (per settings.action), in input order.
   */
  function selectTabs(tabs, settings, now) {
    const timeoutMs = settings.timeoutMin * 60 * 1000;
    const remaining = new Map();
    for (const tab of tabs) remaining.set(tab.windowId, (remaining.get(tab.windowId) || 0) + 1);

    const selected = [];
    for (const tab of tabs) {
      if (tab.incognito || tab.active || tab.pinned || tab.audible) continue;
      if (typeof tab.lastAccessed !== "number" || !Number.isFinite(tab.lastAccessed)) continue;
      if (now - tab.lastAccessed < timeoutMs) continue;
      if (excluded(tab.url || tab.pendingUrl || "", settings.exclusions)) continue;
      if (remaining.get(tab.windowId) <= 1) continue;
      if (settings.action === "discard") {
        if (tab.discarded || tab.autoDiscardable === false) continue;
      } else {
        remaining.set(tab.windowId, remaining.get(tab.windowId) - 1);
      }
      selected.push(tab);
    }
    return selected;
  }

  function closedEntry(tab, time) {
    if (!/^https?:\/\//i.test(tab.url || "")) return null;
    return { url: tab.url, title: tab.title || tab.url, time };
  }

  async function logClosed(tabs, now) {
    const entries = tabs.map((tab) => closedEntry(tab, now)).filter(Boolean);
    if (!entries.length) return;
    const { closed_tabs: stored } = await chrome.storage.local.get(["closed_tabs"]);
    const closed = [...entries, ...(Array.isArray(stored) ? stored : [])].slice(0, MAX_CLOSED);
    await chrome.storage.local.set({ closed_tabs: closed });
  }

  async function clean(now = Date.now()) {
    const settings = settingsFrom(await chrome.storage.local.get(["enabled", "timeoutMin", "exclusions", "tabcleaner_action"]));
    if (!settings.enabled) return [];
    const tabs = selectTabs(await chrome.tabs.query({}), settings, now);
    if (!tabs.length) return [];

    if (settings.action === "discard") {
      await Promise.allSettled(tabs.map((tab) => chrome.tabs.discard(tab.id)));
      return tabs;
    }
    await logClosed(tabs, now).catch((error) => globalThis.HolsterDiagnostics?.record("tabcleaner:log", error));
    await Promise.allSettled(tabs.map((tab) => chrome.tabs.remove(tab.id)));
    return tabs;
  }

  // The alarm only exists while the cleaner is on, so a disabled cleaner does
  // not wake the background every minute. Re-creating an existing alarm would
  // push its next run back on every worker start, so it is only created when
  // missing.
  async function syncAlarm() {
    const { enabled } = await chrome.storage.local.get(["enabled"]);
    if (enabled === false) {
      await Promise.resolve(chrome.alarms.clear?.(ALARM)).catch(() => {});
      return;
    }
    const existing = await Promise.resolve(chrome.alarms.get?.(ALARM)).catch(() => null);
    if (!existing) chrome.alarms.create(ALARM, { periodInMinutes: CHECK_INTERVAL_MIN });
  }

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name !== ALARM) return undefined;
    return clean().catch((error) => globalThis.HolsterDiagnostics?.record("tabcleaner", error));
  });
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === "local" && Object.hasOwn(changes, "enabled")) void syncAlarm().catch(() => {});
  });
  void syncAlarm().catch(() => {});

  globalThis.HolsterTabCleaner = Object.freeze({ settingsFrom, selectTabs, clean });
})();
