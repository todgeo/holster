"use strict";

// JavaScript Toggle, declarativeNetRequest backend (Safari, Zen).
//   jstoggle:get { host }           → { supported: true, enabled } | { supported: false, reason }
//   jstoggle:set { host, enabled }  → same shape
// The blocked hosts live in chrome.storage.local `jstoggle_blocked_hosts`;
// each host gets one dynamic rule (ids 910000–919999) that appends the
// response header `Content-Security-Policy: script-src 'none'` to that host's
// documents and frames. Rules are rebuilt from storage whenever the background
// starts and whenever the list changes (idempotent). If the browser rejects
// such rules, the routes answer { supported: false, reason }.
// Chrome uses js-toggle-content-settings.js instead; scripts/features.mjs ships
// exactly one of the two per edition.
(() => {
  const STORAGE_KEY = "jstoggle_blocked_hosts";
  const SUPPORT_KEY = "jstoggle_dnr_support";
  const RULE_ID_MIN = 910000;
  const RULE_ID_MAX = 919999;
  const PROBE_RULE_ID = RULE_ID_MAX;
  const MAX_HOSTS = 500; // same cap as the settings backup (shared/settings-schema.js)
  const validHost = (value) => HolsterSettings.isHostname(value);

  function hostOf(message) {
    const host = typeof message?.host === "string" ? message.host.toLowerCase() : "";
    if (!validHost(host)) throw new Error("Invalid site.");
    return host;
  }

  const record = (error) => globalThis.HolsterDiagnostics?.record("jstoggle", error);
  const unsupported = (reason) => ({ supported: false, reason });

  const dnr = chrome.declarativeNetRequest;
  if (typeof dnr?.updateDynamicRules !== "function" || typeof dnr?.getDynamicRules !== "function") {
    const reason = "This browser does not support dynamic declarativeNetRequest rules.";
    HolsterMessages.on("jstoggle:get", () => unsupported(reason));
    HolsterMessages.on("jstoggle:set", () => unsupported(reason));
    return;
  }

  const CSP_VALUE = "script-src 'none'";
  const RESOURCE_TYPES = ["main_frame", "sub_frame"];

  // One rule per host. requestDomains narrows matching to the host and its
  // subdomains; the anchored regexFilter limits it to exactly this host (any
  // port), like the Chrome edition's per-host JavaScript setting.
  function ruleFor(host, index) {
    return {
      id: RULE_ID_MIN + index,
      priority: 1,
      action: {
        type: "modifyHeaders",
        responseHeaders: [{ header: "Content-Security-Policy", operation: "append", value: CSP_VALUE }],
      },
      condition: {
        requestDomains: [host],
        regexFilter: `^https?://${host.replace(/\./g, "\\.")}(:[0-9]+)?/`,
        resourceTypes: [...RESOURCE_TYPES],
      },
    };
  }

  // Comparable description of a rule (browsers may add default fields).
  const signature = (rule) => JSON.stringify([
    rule.id,
    rule.action?.type,
    (rule.action?.responseHeaders || []).map((header) => [String(header.header).toLowerCase(), header.operation, header.value]),
    rule.condition?.requestDomains || [],
    rule.condition?.regexFilter || "",
    [...(rule.condition?.resourceTypes || [])].sort(),
  ]);

  const inRange = (rule) => rule.id >= RULE_ID_MIN && rule.id <= RULE_ID_MAX;

  // Normalized host list from storage (invalid entries ignored).
  async function readHosts() {
    const stored = (await chrome.storage.local.get([STORAGE_KEY]))[STORAGE_KEY];
    const hosts = Array.isArray(stored) ? stored.filter((host) => typeof host === "string").map((host) => host.toLowerCase()) : [];
    return [...new Set(hosts.filter(validHost))].sort().slice(0, MAX_HOSTS);
  }

  // Makes the dynamic rules in our id range exactly `hosts`; no-op when they
  // already are. Returns whether real rules established support and throws
  // when the browser rejects an update.
  async function applyRules(hosts) {
    const desired = hosts.map(ruleFor);
    const existing = (await dnr.getDynamicRules()).filter(inRange);
    const have = existing.map(signature).sort().join("\n");
    const want = desired.map(signature).sort().join("\n");
    if (have !== want) {
      await dnr.updateDynamicRules({ removeRuleIds: existing.map((rule) => rule.id), addRules: desired });
    }
    return desired.length > 0 || existing.length > 0;
  }

  // Single-flight: every rule change and read runs one at a time.
  let queue = Promise.resolve();
  function serial(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  // Only proven support is kept in session storage, so it survives worker
  // wake-ups without another probe. A failure is kept in memory only: the next
  // worker start tries again instead of the switch staying unavailable until
  // the browser restarts.
  const session = chrome.storage.session;
  let support;
  const failure = (error) => unsupported(
    `This browser cannot block JavaScript with declarativeNetRequest header rules (${error?.message || error}).`);

  async function readSupport() {
    if (support === undefined) {
      support = null;
      try {
        const stored = (await session?.get?.(SUPPORT_KEY))?.[SUPPORT_KEY];
        if (stored?.supported === true) support = { supported: true };
      } catch (error) {
        record(error);
      }
    }
    return support;
  }

  async function rememberSupport(state) {
    const previous = await readSupport();
    if (previous?.supported === state.supported && previous.reason === state.reason) return previous;
    support = state;
    try {
      if (state.supported) await session?.set?.({ [SUPPORT_KEY]: { supported: true } });
      else await session?.remove?.(SUPPORT_KEY);
    } catch (error) {
      record(error);
    }
    return state;
  }

  async function detectSupport() {
    const cached = await readSupport();
    if (cached) return cached;
    let probeAdded = false;
    try {
      if (!(await dnr.getDynamicRules()).some(inRange)) {
        const probe = ruleFor("holster-probe.invalid", PROBE_RULE_ID - RULE_ID_MIN);
        await dnr.updateDynamicRules({ addRules: [probe] });
        probeAdded = true;
      }
      return await rememberSupport({ supported: true });
    } catch (error) {
      record(error);
      return await rememberSupport(failure(error));
    } finally {
      if (probeAdded) await dnr.updateDynamicRules({ removeRuleIds: [PROBE_RULE_ID] }).catch(record);
    }
  }

  function reconcileFromStorage() {
    return serial(async () => {
      let hosts;
      try {
        hosts = await readHosts();
      } catch (error) {
        record(error);
        return;
      }
      try {
        if (await applyRules(hosts)) await rememberSupport({ supported: true });
      } catch (error) {
        record(error);
        await rememberSupport(failure(error));
      }
    });
  }

  HolsterMessages.on("jstoggle:get", (message) => {
    const host = hostOf(message);
    return serial(async () => {
      const state = await detectSupport();
      if (!state.supported) return { ...state };
      return { supported: true, enabled: !(await readHosts()).includes(host) };
    });
  });

  HolsterMessages.on("jstoggle:set", (message) => {
    const host = hostOf(message);
    const enabled = message.enabled === true;
    return serial(async () => {
      const previous = await readHosts();
      const next = new Set(previous);
      if (enabled) next.delete(host);
      else next.add(host);
      if (next.size > MAX_HOSTS) throw new Error(`JavaScript can be blocked on at most ${MAX_HOSTS} sites.`);
      const hosts = [...next].sort();
      let proven;
      try {
        proven = await applyRules(hosts);
      } catch (error) {
        record(error);
        const state = await rememberSupport(failure(error));
        await applyRules(previous).catch(() => {});
        return { ...state };
      }
      const state = proven ? await rememberSupport({ supported: true }) : await detectSupport();
      if (!state.supported) return { ...state };
      await chrome.storage.local.set({ [STORAGE_KEY]: hosts });
      return { supported: true, enabled: !hosts.includes(host) };
    });
  });

  // Imports, other windows and restored backups change the list in storage.
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes && Object.hasOwn(changes, STORAGE_KEY)) reconcileFromStorage();
  });

  // Every background start (install, update, browser start, worker wake-up).
  reconcileFromStorage();
})();
