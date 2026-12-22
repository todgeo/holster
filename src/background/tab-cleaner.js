"use strict";

// Tab Cleaner: closes (or discards) tabs that have not been used for
// `timeoutMin` minutes. Loaded only in editions that include the tabcleaner
// feature (Chrome).
//
// Inactivity comes from the browser's own `tab.lastAccessed`, so nothing has
// to survive a service-worker restart in memory. Tabs without lastAccessed are
// left alone. Never touched: the active tab, pinned and audible tabs, private
// tabs, tabs on excluded hosts, the last tab of a window and pages with text
// the user typed but may not have sent. Off until switched on. Discard mode keeps
// the tab, does not log it in `closed_tabs` and skips tabs that are already
// discarded or marked not auto-discardable.
(() => {
  const ALARM = "tabCleanup";
  const CHECK_INTERVAL_MIN = 1;
  const DEFAULT_TIMEOUT_MIN = 30;
  const DRAFT_CHECK_MS = 3000;
  const MAX_CLOSED = 50;

  function settingsFrom(data) {
    const timeout = Number(data.timeoutMin);
    return {
      enabled: data.enabled === true,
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

  /**
   * Runs in the page: true when it holds text that unloading would lose. An
   * editor with any text counts, because a page cannot tell a draft from
   * saved text. Self-contained: scripting.executeScript serializes it.
   */
  function pageHasDraft() {
    const NOT_TYPED = new Set(["hidden", "submit", "button", "reset", "image", "checkbox", "radio", "range", "color", "search"]);
    const shown = (el) => typeof el.checkVisibility !== "function" || el.checkVisibility();
    // Frameworks such as React copy the typed value into defaultValue. The browser
    // still knows which fields the user edited, once they have left the field, so
    // the focused one counts too.
    const editedByUser = (el) => {
      if (el.getRootNode().activeElement === el) return true;
      try {
        return el.matches(":user-valid, :user-invalid");
      } catch {
        return false;
      }
    };
    const isDraft = (el) => {
      if (el.localName === "textarea" || (el.localName === "input" && !NOT_TYPED.has(el.type))) {
        return !!el.value && (el.value !== el.defaultValue || editedByUser(el)) && shown(el);
      }
      return el.matches('[contenteditable]:not([contenteditable="false" i])') && !!el.textContent.trim() && shown(el);
    };
    const search = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (isDraft(el) || (el.shadowRoot && search(el.shadowRoot))) return true;
      }
      return false;
    };
    return (document.designMode === "on" && !!document.body?.textContent.trim()) || search(document);
  }

  // A web page that cannot be asked (frozen, no site access, no answer in time)
  // counts as having a draft: keeping a tab costs less than losing text.
  async function hasDraft(tab) {
    if (tab.discarded || !/^https?:/i.test(tab.url || "")) return false;
    if (tab.frozen) return true;
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(resolve, DRAFT_CHECK_MS); });
    try {
      const answers = await Promise.race([
        chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: pageHasDraft }),
        timeout,
      ]);
      return !answers?.length || answers.some((answer) => answer.result !== false);
    } catch {
      return true;
    } finally {
      clearTimeout(timer);
    }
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
    const idle = selectTabs(await chrome.tabs.query({}), settings, now);
    if (!idle.length) return [];
    const drafts = await Promise.all(idle.map(hasDraft));
    const clear = new Set(idle.filter((_tab, index) => !drafts[index]).map((tab) => tab.id));
    if (!clear.size) return [];
    // Asking the pages took a moment: decide again from the tabs as they are now.
    const tabs = selectTabs(await chrome.tabs.query({}), settings, now).filter((tab) => clear.has(tab.id));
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
    if (enabled !== true) {
      await Promise.resolve(chrome.alarms.clear?.(ALARM)).catch(() => {});
      return;
    }
    const existing = await Promise.resolve(chrome.alarms.get?.(ALARM)).catch(() => null);
    if (!existing) chrome.alarms.create(ALARM, { periodInMinutes: CHECK_INTERVAL_MIN });
  }

  // Before 2.5.0 the cleaner was on, at 5 minutes, unless switched off. Keep
  // that for installations that relied on it; only new ones start off.
  const isBefore250 = (version) => {
    const [major, minor] = String(version || "").split(".").map(Number);
    return major < 2 || (major === 2 && minor < 5);
  };
  chrome.runtime.onInstalled.addListener(({ reason, previousVersion } = {}) => {
    if (reason !== "update" || !isBefore250(previousVersion)) return undefined;
    return (async () => {
      const data = await chrome.storage.local.get(["enabled", "timeoutMin"]);
      if (data.enabled === false) return;
      await chrome.storage.local.set({ enabled: true, timeoutMin: data.timeoutMin ?? 5 });
    })().catch((error) => globalThis.HolsterDiagnostics?.record("tabcleaner:update", error));
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name !== ALARM) return undefined;
    return clean().catch((error) => globalThis.HolsterDiagnostics?.record("tabcleaner", error));
  });
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === "local" && Object.hasOwn(changes, "enabled")) void syncAlarm().catch(() => {});
  });
  void syncAlarm().catch(() => {});

  globalThis.HolsterTabCleaner = Object.freeze({ settingsFrom, selectTabs, pageHasDraft, clean });
})();
