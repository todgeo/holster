"use strict";

// Runtime registration of feature content scripts from
// globalThis.HolsterContentTable (background/content-table.js), so a page
// only receives the scripts of features that are enabled for it, the Time
// Tracker's included.
//
// Rules (one registration per table row, id "holster-<row id>"):
// - gate { key, default }: the row is registered only while the stored
//   boolean (or the default) is true.
// - perHost { prefix } with a gate (dark mode): gate on -> every match except
//   hosts whose `<prefix><host>` is false; gate off -> only hosts whose
//   `<prefix><host>` is true.
// - perHost without a gate (Live CSS): only hosts whose `<prefix><host>` is a
//   non-empty string.
// - gate { tracker: true } (the Time Tracker): registered while tracking is
//   on, an enabled limit rule exists or a focus session is running or paused.
// - Hosts in `sl_paused_hosts` are added to excludeMatches, except for rows
//   with ignorePause (the tracker keeps tracking on paused hosts).
// Reconciled at every background start, at browser startup and whenever one of
// those keys changes. Rows that become active for an already-open tab are
// injected into it (CSS + JS, honouring allFrames; private tabs and injection
// errors on restricted pages are skipped). The scripts themselves are
// idempotent (HolsterContent.once) and still read their settings live.
// Without scripting.registerContentScripts the registrations are kept in
// storage.session and applied from webNavigation.onCommitted instead.
(() => {
  if (!globalThis.HolsterBuild.flags.dynamicContentScripts) return;

  const ID_PREFIX = "holster-";
  const PAUSED_KEY = "sl_paused_hosts";
  const FALLBACK_KEY = "content_registry_fallback";
  // Set in storage.session after a successful reconcile. Registrations persist
  // in the browser, so a service worker that wakes up later in the same
  // browser session (for any event) need not rebuild them. Session storage
  // is emptied when the browser restarts and when the extension is reloaded
  // or updated, which then reconcile again.
  const SYNCED_KEY = "content_registry_synced";
  const SYNCED_MARK = `${globalThis.HolsterBuild.target}@${globalThis.HolsterBuild.version}`;
  const table = globalThis.HolsterContentTable || [];
  const scripting = chrome.scripting;
  const record = (scope, error) => globalThis.HolsterDiagnostics?.record(scope, error);

  const isHost = (value) => HolsterSettings.isHostname(value);
  const hostPattern = (host) => `*://${host}/*`;
  const unique = (values) => [...new Set(values)];

  // ── Match patterns (the subset the feature table uses) ──
  function patternMatches(pattern, url) {
    const parts = /^(\*|https?):\/\/([^/]+)(\/.*)$/.exec(pattern);
    if (!parts) return false;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    const scheme = parsed.protocol.slice(0, -1);
    if (scheme !== "http" && scheme !== "https") return false;
    if (parts[1] !== "*" && parts[1] !== scheme) return false;
    const host = parsed.hostname.toLowerCase();
    const patternHost = parts[2].toLowerCase();
    if (patternHost !== "*") {
      if (patternHost.startsWith("*.")) {
        const base = patternHost.slice(2);
        if (host !== base && !host.endsWith(`.${base}`)) return false;
      } else if (host !== patternHost) {
        return false;
      }
    }
    const escaped = parts[3].split("*").map((piece) => piece.replace(/[.+?^$()|[\]\\{}]/g, "\\$&")).join(".*");
    return new RegExp(`^${escaped}$`).test(parsed.pathname + parsed.search);
  }

  function covers(registration, url) {
    if (!registration) return false;
    return registration.matches.some((pattern) => patternMatches(pattern, url)) &&
      !(registration.excludeMatches || []).some((pattern) => patternMatches(pattern, url));
  }

  // ── Desired state ──
  // The Time Tracker writes these: the tracking pause (popup switch), whether
  // a focus session is alive, and its limit rules ({ [id]: { e: enabled, … } }).
  const TRACKER_PAUSED_KEY = "__holster_tt4b_paused";
  const TRACKER_FOCUS_KEY = "__holster_tt4b_focus_active";
  const TRACKER_LIMIT_KEY = "__holster_tt4b__LIMIT";
  const TRACKER_KEYS = [TRACKER_PAUSED_KEY, TRACKER_FOCUS_KEY, TRACKER_LIMIT_KEY];
  const usesTrackerGate = table.some((row) => row.gate?.tracker === true);

  function hasEnabledLimit(rules) {
    return !!rules && typeof rules === "object" &&
      Object.values(rules).some((rule) => !!rule && typeof rule === "object" && rule.e !== false);
  }

  function trackerNeeded(data) {
    return data[TRACKER_PAUSED_KEY] !== true || data[TRACKER_FOCUS_KEY] === true || hasEnabledLimit(data[TRACKER_LIMIT_KEY]);
  }

  function gateOn(row, data) {
    if (!row.gate) return true;
    if (row.gate.tracker === true) return trackerNeeded(data);
    const value = data[row.gate.key];
    return typeof value === "boolean" ? value : row.gate.default === true;
  }

  function perHostValues(row, data) {
    const on = [];
    const off = [];
    const prefix = row.perHost.prefix;
    for (const [key, value] of Object.entries(data)) {
      if (!key.startsWith(prefix) || key === row.gate?.key) continue;
      const host = key.slice(prefix.length);
      if (!isHost(host)) continue;
      if (row.gate) {
        if (value === true) on.push(host);
        else if (value === false) off.push(host);
      } else if (typeof value === "string" && value.trim()) {
        on.push(host);
      }
    }
    return { on: on.sort(), off: off.sort() };
  }

  // A host pattern is only worth excluding if the row could match that host.
  const rowCoversHost = (matches, host) =>
    matches.some((pattern) => patternMatches(pattern, `https://${host}/`) || patternMatches(pattern, `http://${host}/`));

  function desiredFor(row, data, paused) {
    let matches;
    const exclude = [...(row.excludeMatches || [])];
    if (row.perHost) {
      const { on, off } = perHostValues(row, data);
      if (row.gate && gateOn(row, data)) {
        matches = [...row.matches];
        exclude.push(...off.map(hostPattern));
      } else {
        matches = on.filter((host) => !paused.includes(host) && rowCoversHost(row.matches, host)).map(hostPattern);
      }
    } else {
      matches = gateOn(row, data) ? [...row.matches] : [];
    }
    if (!matches.length) return null;
    if (!row.ignorePause) exclude.push(...paused.filter((host) => rowCoversHost(matches, host)).map(hostPattern));
    return {
      id: `${ID_PREFIX}${row.id}`,
      matches,
      excludeMatches: unique(exclude),
      js: [...row.files],
      css: [...(row.css || [])],
      runAt: row.runAt || "document_idle",
      allFrames: row.allFrames === true,
    };
  }

  function pausedHosts(data) {
    const list = data[PAUSED_KEY];
    return Array.isArray(list) ? unique(list.filter(isHost)).sort() : [];
  }

  /** Map of script id -> registration for the given table and storage snapshot. */
  function desiredRegistrations(rows, data) {
    const paused = pausedHosts(data);
    const desired = new Map();
    for (const row of rows) {
      const registration = desiredFor(row, data, paused);
      if (registration) desired.set(registration.id, registration);
    }
    return desired;
  }

  function normalize(script) {
    return {
      id: script.id,
      matches: [...(script.matches || [])],
      excludeMatches: [...(script.excludeMatches || [])],
      js: [...(script.js || [])],
      css: [...(script.css || [])],
      runAt: script.runAt || "document_idle",
      allFrames: script.allFrames === true,
    };
  }

  function sameRegistration(a, b) {
    const sorted = (list) => [...list].sort();
    return JSON.stringify([sorted(a.matches), sorted(a.excludeMatches), a.js, a.css, a.runAt, a.allFrames]) ===
      JSON.stringify([sorted(b.matches), sorted(b.excludeMatches), b.js, b.css, b.runAt, b.allFrames]);
  }

  // Shape accepted by scripting.registerContentScripts (no empty optional arrays).
  function toApi(registration) {
    const script = {
      id: registration.id,
      matches: registration.matches,
      js: registration.js,
      runAt: registration.runAt,
      allFrames: registration.allFrames,
    };
    if (registration.excludeMatches.length) script.excludeMatches = registration.excludeMatches;
    if (registration.css.length) script.css = registration.css;
    return script;
  }

  // ── Backends ──
  const nativeBackend = {
    async current() {
      const scripts = await scripting.getRegisteredContentScripts();
      return new Map((scripts || []).filter((script) => script.id?.startsWith(ID_PREFIX))
        .map((script) => [script.id, normalize(script)]));
    },
    async unregister(ids) {
      if (ids.length) await scripting.unregisterContentScripts({ ids });
    },
    async register(registrations) {
      if (!registrations.length) return;
      try {
        await scripting.registerContentScripts(registrations.map(toApi));
      } catch (error) {
        // One bad entry fails the whole batch; register the rest one by one.
        record("content-registry:register", error);
        for (const registration of registrations) {
          await scripting.registerContentScripts([toApi(registration)])
            .catch((single) => record(`content-registry:${registration.id}`, single));
        }
      }
    },
  };

  let fallbackMemory = new Map();
  const fallbackBackend = {
    async current() {
      if (!chrome.storage.session?.get) return new Map(fallbackMemory);
      const stored = (await chrome.storage.session.get(FALLBACK_KEY))?.[FALLBACK_KEY];
      return new Map((Array.isArray(stored) ? stored : []).map((script) => [script.id, normalize(script)]));
    },
    async unregister(ids) {
      const map = await this.current();
      ids.forEach((id) => map.delete(id));
      await this.save(map);
    },
    async register(registrations) {
      const map = await this.current();
      registrations.forEach((registration) => map.set(registration.id, registration));
      await this.save(map);
    },
    async save(map) {
      fallbackMemory = new Map(map);
      if (chrome.storage.session?.set) await chrome.storage.session.set({ [FALLBACK_KEY]: [...map.values()] });
    },
  };

  const useNative = typeof scripting?.registerContentScripts === "function" &&
    typeof scripting?.getRegisteredContentScripts === "function";
  const backend = useNative ? nativeBackend : fallbackBackend;

  // ── Injection ──
  async function inject(target, registration) {
    if (registration.css.length && scripting?.insertCSS) {
      await scripting.insertCSS({ target, files: registration.css }).catch(() => {});
    }
    if (scripting?.executeScript) {
      await scripting.executeScript({ target, files: registration.js }).catch(() => {});
    }
  }

  // Already-open tabs that `registration` covers now but `previous` did not.
  async function injectIntoOpenTabs(changed, previous) {
    if (!changed.length || !scripting?.executeScript) return;
    const tabs = await chrome.tabs.query({});
    const jobs = [];
    for (const tab of tabs) {
      if (tab.incognito || tab.discarded || !Number.isInteger(tab.id) || !tab.url) continue;
      for (const registration of changed) {
        if (!covers(registration, tab.url) || covers(previous.get(registration.id), tab.url)) continue;
        jobs.push(inject({ tabId: tab.id, allFrames: registration.allFrames }, registration));
      }
    }
    await Promise.allSettled(jobs);
  }

  // Only the keys the table depends on: the gate keys, per-host keys and the
  // paused hosts (not the whole store, which includes the tracker's data).
  async function readSettings() {
    const local = chrome.storage.local;
    if (typeof local.getKeys === "function") {
      const keys = (await local.getKeys()).filter(relevantKey);
      return keys.length ? local.get(keys) : {};
    }
    return local.get(null);
  }

  async function reconcileOnce() {
    const data = await readSettings();
    const desired = desiredRegistrations(table, data || {});
    const current = await backend.current();

    const stale = [...current.keys()].filter((id) => !desired.has(id) || !sameRegistration(current.get(id), desired.get(id)));
    const changed = [...desired.values()].filter((registration) =>
      !current.has(registration.id) || !sameRegistration(current.get(registration.id), registration));

    await backend.unregister(stale);
    await backend.register(changed);
    await injectIntoOpenTabs(changed, current);
    await chrome.storage.session?.set?.({ [SYNCED_KEY]: SYNCED_MARK });
    return { registered: [...desired.keys()], changed: changed.map((registration) => registration.id), removed: stale };
  }

  // Single flight: one reconcile at a time; requests that arrive meanwhile
  // cause exactly one more pass after the running one.
  let running = null;
  let again = false;
  function reconcile() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      let result;
      try {
        do {
          again = false;
          result = await reconcileOnce().catch((error) => {
            record("content-registry", error);
            return null;
          });
        } while (again);
      } finally {
        running = null;
      }
      return result;
    })();
    return running;
  }

  function relevantKey(key) {
    return key === PAUSED_KEY || (usesTrackerGate && TRACKER_KEYS.includes(key)) ||
      table.some((row) => key === row.gate?.key || (row.perHost && key.startsWith(row.perHost.prefix)));
  }

  // Live CSS is registered for a host while its CSS is non-empty; editing the
  // CSS (the popup saves while you type) changes no registration.
  const hasCss = (value) => typeof value === "string" && value.trim() !== "";
  // The limit rules also hold each rule's daily usage, which the tracker
  // updates while you browse; only a change in "any rule enabled" matters.
  function relevantChange(key, change) {
    if (!relevantKey(key)) return false;
    if (key === TRACKER_LIMIT_KEY) return hasEnabledLimit(change?.oldValue) !== hasEnabledLimit(change?.newValue);
    const cssRow = table.find((row) => row.perHost && !row.gate && key.startsWith(row.perHost.prefix));
    return !cssRow || hasCss(change?.oldValue) !== hasCss(change?.newValue);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && Object.entries(changes).some(([key, change]) => relevantChange(key, change))) void reconcile();
  });
  chrome.runtime.onStartup?.addListener(() => void reconcile());

  // A worker restarted within the same browser session finds its
  // registrations in place; only the first start of a session reconciles.
  async function reconcileAtStart() {
    const marker = await Promise.resolve(chrome.storage.session?.get?.(SYNCED_KEY))
      .then((stored) => stored?.[SYNCED_KEY], () => undefined);
    if (marker === SYNCED_MARK) return null;
    return reconcile();
  }

  // Once registerContentScripts is verified on Safari 26 and 27, webNavigation
  // can move from manifest/base.json to the Chrome and Zen overlays.
  if (!useNative) {
    chrome.webNavigation.onCommitted.addListener((details) => {
      if (!Number.isInteger(details.tabId) || details.tabId < 0) return;
      void (async () => {
        await running;
        const applied = [...(await backend.current()).values()]
          .filter((registration) => (details.frameId === 0 || registration.allFrames) && covers(registration, details.url));
        if (!applied.length) return;
        const tab = await chrome.tabs.get(details.tabId).catch(() => null);
        if (!tab || tab.incognito) return;
        await Promise.allSettled(applied.map((registration) =>
          inject({ tabId: details.tabId, frameIds: [details.frameId] }, registration)));
      })().catch((error) => record("content-registry:inject", error));
    });
  }

  void reconcileAtStart();

  globalThis.HolsterContentRegistry = Object.freeze({
    reconcile, desiredRegistrations, covers, patternMatches, native: useNative,
  });
})();
