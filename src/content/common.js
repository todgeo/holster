"use strict";

// Shared helper for Holster content scripts. Every feature content script
// is injected after engine.js and this file; the `??=` keeps one instance per
// frame even when the file is injected more than once.
globalThis.HolsterContent ??= (() => {
  const host = String(location.hostname || "").toLowerCase();
  const started = new Set();

  // True when the user paused Holster's page tools on this site (Tools panel).
  function isPaused(data) {
    return Array.isArray(data?.sl_paused_hosts) && data.sl_paused_hosts.includes(host);
  }

  // One storage listener and one batched read per frame, shared by every
  // feature script injected into it: each storage change is delivered to
  // this frame once, and features whose keys changed in the same task are
  // refreshed with a single storage.local.get.
  const watchers = new Set();
  const due = new Set();
  let flushQueued = false;

  function flush() {
    flushQueued = false;
    const batch = [...due].filter((watcher) => watcher.active);
    due.clear();
    if (!batch.length) return;
    const keys = [...new Set(batch.flatMap((watcher) => watcher.keys))];
    const tickets = batch.map((watcher) => [watcher, ++watcher.latest]);
    let pending;
    try {
      pending = chrome.storage.local.get(keys);
    } catch {
      return; // extension context invalidated (extension reloaded/updated)
    }
    Promise.resolve(pending).then((data) => {
      const all = data || {};
      for (const [watcher, ticket] of tickets) {
        // Reads are applied in order: a slow earlier read never overwrites a newer one.
        if (!watcher.active || ticket !== watcher.latest) continue;
        const own = {};
        for (const key of watcher.keys) if (Object.hasOwn(all, key)) own[key] = all[key];
        watcher.callback(own, { paused: isPaused(own) });
      }
    }, () => {});
  }

  function schedule(watcher) {
    due.add(watcher);
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(flush);
  }

  function onChanged(changes, area) {
    if (area !== "local") return;
    for (const watcher of watchers) {
      if (watcher.keys.some((key) => Object.hasOwn(changes, key))) schedule(watcher);
    }
  }

  // Reads `keys` plus sl_paused_hosts, calls callback(data, { paused }) now and
  // again after every local-storage change that touches one of those keys.
  // Returns a function that stops watching.
  function watch(keys, callback) {
    const watcher = { keys: [...new Set([...keys, "sl_paused_hosts"])], callback, active: true, latest: 0 };
    if (!watchers.size) {
      try {
        chrome.storage.onChanged.addListener(onChanged);
      } catch {
        return () => {}; // extension context invalidated
      }
    }
    watchers.add(watcher);
    schedule(watcher);
    return () => {
      watcher.active = false;
      watchers.delete(watcher);
      if (!watchers.size) chrome.storage.onChanged.removeListener(onChanged);
    };
  }

  // Guard against double injection: false the first time `name` is seen in
  // this frame, true afterwards.
  function once(name) {
    if (started.has(name)) return true;
    started.add(name);
    return false;
  }

  return Object.freeze({ host, isPaused, watch, once });
})();
