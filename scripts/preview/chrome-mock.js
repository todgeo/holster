"use strict";

// Preview-only chrome.* stand-in for viewing popup.html in a normal browser tab
// (npm run preview). Never shipped: the build does not copy scripts/.
// Query parameters: ?url=<active tab URL>  &private=1  &empty=1 (fresh install;
//   opens on the Welcome panel unless &page= names another)
//   &ungranted=1 (Chrome's optional cookies/webRequest/contentSettings not granted yet)
(() => {
  const params = new URLSearchParams(location.search);
  const tabUrl = params.get("url") || "https://www.youtube.com/watch?v=jNQXAC9IVRw";
  const empty = params.has("empty");
  const incognito = params.has("private");
  const ungranted = params.has("ungranted");
  const granted = new Set();
  const now = Date.now();
  const minutes = (n) => n * 60000;

  const local = empty ? {} : {
    last_tab: params.get("page") || undefined,
    exclusions: ["mail.google.com", "calendar.google.com", "linear.app"],
    closed_tabs: [
      { url: "https://developer.mozilla.org/en-US/docs/Web/CSS/color-mix", title: "color-mix() - CSS | MDN", time: now - minutes(4) },
      { url: "https://news.ycombinator.com/item?id=41234567", title: "Show HN: A tiny local-first time tracker", time: now - minutes(38) },
      { url: "https://github.com/levelsio/superlevels", title: "levelsio/superlevels: 12+ extensions, one extension", time: now - minutes(190) },
    ],
    timeoutMin: 20,
    "livecss_www.youtube.com": "ytd-rich-grid-renderer {\n  --ytd-rich-grid-items-per-row: 5 !important;\n}\n",
    darkmode_global: false,
    "darkmode_news.ycombinator.com": true,
    enabled: true,
    xdim_enabled: true,
    xdim_theme: "jade",
  };
  if (params.get("page")) local.last_tab = params.get("page");
  else if (empty) local.first_run_pending = true;
  for (const key of Object.keys(local)) if (local[key] === undefined) delete local[key];

  const cookies = [
    { name: "PREF", value: "f6=40000000&tz=Europe.Sofia", domain: ".youtube.com", path: "/", secure: true, httpOnly: false, sameSite: "lax", expirationDate: now / 1000 + 86400 * 390 },
    { name: "VISITOR_INFO1_LIVE", value: "x8Kq2v_Zr3E", domain: ".youtube.com", path: "/", secure: true, httpOnly: true, sameSite: "no_restriction", expirationDate: now / 1000 + 86400 * 180 },
    { name: "YSC", value: "mJ0aTq9pL2w", domain: ".youtube.com", path: "/", secure: true, httpOnly: true, sameSite: "no_restriction", session: true },
    { name: "__Secure-YEC", value: "CgtWZ1lQOEZ0bmRxcyiD", domain: ".youtube.com", path: "/", secure: true, httpOnly: true, sameSite: "lax", expirationDate: now / 1000 + 86400 * 30 },
    { name: "SOCS", value: "CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVp", domain: ".youtube.com", path: "/", secure: true, httpOnly: false, sameSite: "lax", expirationDate: now / 1000 + 86400 * 395 },
  ];

  const listeners = [];
  const event = (list = []) => ({ addListener: (fn) => list.push(fn), removeListener() {}, hasListener: () => false });
  const pick = (keys) => {
    if (keys == null) return { ...local };
    if (typeof keys === "string") keys = [keys];
    if (Array.isArray(keys)) return Object.fromEntries(keys.filter((k) => k in local).map((k) => [k, local[k]]));
    return Object.fromEntries(Object.entries(keys).map(([k, d]) => [k, k in local ? local[k] : d]));
  };
  const reply = (value, callback) => (callback ? void setTimeout(() => callback(value)) : Promise.resolve(value));
  const changed = (changes) => listeners.forEach((fn) => fn(changes, "local"));

  let focusSession = null;
  function trackerReply(message) {
    if (message.code === "stat.sites") {
      return empty ? [] : [
        { siteKey: { host: "www.youtube.com" }, focus: minutes(52), time: 9 },
        { siteKey: { host: "github.com" }, focus: minutes(41), time: 14 },
        { siteKey: { host: "news.ycombinator.com" }, focus: minutes(23), time: 6 },
        { siteKey: { host: "developer.mozilla.org" }, focus: minutes(17), time: 5 },
      ];
    }
    if (message.code === "focus.current") return focusSession;
    if (message.code === "focus.action") {
      focusSession = message.data === "stop" ? null : { state: "running", phase: "focus", duration: 25 * 60 };
      return undefined;
    }
    return undefined;
  }

  let jsEnabled = true;
  globalThis.chrome = {
    runtime: {
      id: "holster-preview",
      lastError: undefined,
      getURL: (file = "") => new URL(file.replace(/^\//, ""), location.href).href,
      getManifest: () => ({ optional_permissions: ["notifications", "tabGroups", "cookies", "webRequest", "contentSettings"] }),
      onMessage: event(),
      sendMessage: async (message) => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (message?.namespace) return { code: "success", data: trackerReply(message) };
        switch (message?.type) {
          case "diagnostics:get": return { entries: [] };
          case "redirects:get": return empty ? { chain: [] } : {
            chain: [
              { url: "http://youtu.be/jNQXAC9IVRw", statusCode: 301, redirectUrl: "https://youtu.be/jNQXAC9IVRw" },
              { url: "https://youtu.be/jNQXAC9IVRw", statusCode: 303, redirectUrl: "https://www.youtube.com/watch?v=jNQXAC9IVRw&feature=youtu.be" },
            ],
            finalUrl: tabUrl, finalStatus: 200,
          };
          case "jstoggle:get": return { supported: true, enabled: jsEnabled };
          case "jstoggle:set": jsEnabled = message.enabled; return { supported: true, enabled: jsEnabled };
          case "pip": return { action: "entered" };
          default: return { ok: true };
        }
      },
    },
    storage: {
      onChanged: event(listeners),
      local: {
        get: (keys, callback) => reply(pick(keys), callback),
        set: (items, callback) => {
          Object.assign(local, items);
          changed(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }])));
          return reply(undefined, callback);
        },
        remove: (keys, callback) => {
          for (const key of [].concat(keys)) delete local[key];
          changed(Object.fromEntries([].concat(keys).map((k) => [k, {}])));
          return reply(undefined, callback);
        },
      },
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    },
    tabs: {
      query: (query, callback) => reply([{ id: 7, url: tabUrl, title: "Preview tab", incognito }], callback),
      reload: async () => {},
      create: async ({ url }) => console.info("[preview] open tab", url),
      sendMessage: async () => {},
    },
    windows: { getCurrent: async () => ({ incognito }) },
    permissions: {
      contains: async ({ permissions = [] } = {}) => !ungranted || permissions.every((name) => granted.has(name)),
      request: async ({ permissions = [] } = {}) => {
        // Preview: the first request is "denied" so the explanation stays visible; the next one grants.
        const answer = permissions.every((name) => granted.has(`asked:${name}`));
        permissions.forEach((name) => granted.add(answer ? name : `asked:${name}`));
        return answer;
      },
    },
    cookies: {
      getAll: async () => (empty ? [] : cookies.map((cookie) => ({ storeId: "0", ...cookie }))),
      getAllCookieStores: async () => [{ id: "0", tabIds: [7] }],
      remove: async ({ name }) => { cookies.splice(cookies.findIndex((c) => c.name === name) >>> 0, 1); return {}; },
      set: async (details) => details,
    },
    downloads: { download: async () => 1 },
  };
})();
