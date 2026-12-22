"use strict";

// Redirect Tracer: per-tab chains in storage.session (survive restarts),
// reset by a new top-level request and removed with the tab; listeners only
// with webRequest (optional on Chrome); Zen event-page wiring; the popup asks
// the background for the record.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readRoot, readDist, ensureBuilt, event, loadPopup, settle } = require("./helpers/extension.js");

const plain = (value) => JSON.parse(JSON.stringify(value));

function sessionStore(store = {}) {
  return {
    store,
    get: async (key) => (key in store ? { [key]: structuredClone(store[key]) } : {}),
    set: async (items) => { Object.assign(store, structuredClone(items)); },
    remove: async (key) => { for (const k of [].concat(key)) delete store[k]; },
  };
}

// Loads redirect-tracer.js the way a (re)started background would.
function loadTracer(session = sessionStore(), { webRequest = true } = {}) {
  const handlers = new Map();
  const chrome = {
    storage: { session },
    tabs: { get: async id => ({ id, incognito: false }), onRemoved: event(), onReplaced: event() },
    permissions: { onAdded: event() },
  };
  const api = { onBeforeRequest: event(), onBeforeRedirect: event(), onCompleted: event() };
  if (webRequest) chrome.webRequest = api;
  const context = vm.createContext({
    chrome,
    HolsterMessages: { on: (type, handler) => handlers.set(type, handler) },
  });
  context.globalThis = context;
  vm.runInContext(readRoot("src/background/redirect-tracer.js"), context);
  const tracer = context.HolsterRedirectTracer;
  return { chrome, api, session, handlers, flush: async (tabId) => { await tracer.settled(tabId); await settle(); } };
}

const navigate = (chrome, tabId, requestId = "r1", type = "main_frame") =>
  chrome.webRequest.onBeforeRequest.fire({ tabId, requestId, type, url: "https://start.example/" });
const redirect = (chrome, tabId, url, redirectUrl, statusCode = 301, requestId = "r1", type = "main_frame") =>
  chrome.webRequest.onBeforeRedirect.fire({ tabId, url, redirectUrl, statusCode, statusLine: `HTTP/1.1 ${statusCode}`, requestId, type });
const complete = (chrome, tabId, url, statusCode = 200, requestId = "r1", type = "main_frame") =>
  chrome.webRequest.onCompleted.fire({ tabId, url, statusCode, requestId, type });

test("redirect chains are stored per tab in session storage and survive a background restart", async () => {
  const first = loadTracer();
  navigate(first.chrome, 5);
  redirect(first.chrome, 5, "http://a.example/", "https://a.example/", 301);
  redirect(first.chrome, 5, "https://a.example/", "https://b.example/", 302);
  redirect(first.chrome, 5, "https://ad.example/frame", "https://x.example/", 302, "r9", "sub_frame");
  complete(first.chrome, 5, "https://b.example/", 200);
  await first.flush(5);

  const stored = first.session.store.redirects_tab_5;
  assert.deepEqual(stored.chain.map((hop) => [hop.url, hop.statusCode, hop.redirectUrl]), [
    ["http://a.example/", 301, "https://a.example/"],
    ["https://a.example/", 302, "https://b.example/"],
  ]);
  assert.equal(stored.chain[0].statusLine, "HTTP/1.1 301");
  assert.equal(stored.finalUrl, "https://b.example/");
  assert.equal(stored.finalStatus, 200);

  // Worker / event page restart: nothing in memory, same session storage.
  const second = loadTracer(first.session);
  const answer = plain(await second.handlers.get("redirects:get")({ tabId: 5 }));
  assert.deepEqual(answer, { chain: plain(stored.chain), finalUrl: "https://b.example/", finalStatus: 200 });
  assert.deepEqual(plain(await second.handlers.get("redirects:get")({ tabId: 99 })), { chain: [], finalUrl: null, finalStatus: null });
  assert.deepEqual(plain(await second.handlers.get("redirects:get")({ tabId: "x" })), { chain: [], finalUrl: null, finalStatus: null });
});

test("a new top-level request clears the chain; redirects and subframe requests do not", async () => {
  const { chrome, session, flush } = loadTracer();
  navigate(chrome, 3, "r1");
  redirect(chrome, 3, "https://old.example/", "https://old2.example/");
  navigate(chrome, 3, "r1"); // the redirected request keeps its id
  complete(chrome, 3, "https://old2.example/");
  navigate(chrome, 3, "r7", "sub_frame");
  await flush(3);
  assert.equal(session.store.redirects_tab_3.chain.length, 1);

  navigate(chrome, 3, "r2");
  await flush(3);
  assert.deepEqual(plain(session.store.redirects_tab_3.chain), []);
  complete(chrome, 3, "https://new.example/", 200, "r2");
  await flush(3);
  assert.deepEqual(plain(session.store.redirects_tab_3.chain), []);
  assert.equal(session.store.redirects_tab_3.finalUrl, "https://new.example/");
});

test("a different webRequest id starts a fresh chain even without onBeforeRequest", async () => {
  const { chrome, session, flush } = loadTracer();
  redirect(chrome, 8, "https://one.example/", "https://two.example/", 301, "r1");
  complete(chrome, 8, "https://two.example/", 200, "r1");
  redirect(chrome, 8, "https://three.example/", "https://four.example/", 307, "r2");
  await flush(8);
  const record = session.store.redirects_tab_8;
  assert.deepEqual(record.chain.map((hop) => hop.url), ["https://three.example/"]);
  assert.equal(record.finalUrl, null);
});

test("closing or replacing a tab deletes its record; background requests are ignored", async () => {
  const { chrome, session, flush } = loadTracer();
  redirect(chrome, 1, "https://a.example/", "https://b.example/");
  redirect(chrome, 2, "https://c.example/", "https://d.example/");
  redirect(chrome, -1, "https://bg.example/", "https://bg2.example/");
  await flush(1);
  await flush(2);
  assert.deepEqual(Object.keys(session.store).sort(), ["redirects_tab_1", "redirects_tab_2"]);
  chrome.tabs.onRemoved.fire(1, {});
  chrome.tabs.onReplaced.fire(10, 2);
  await flush(1);
  await flush(2);
  assert.deepEqual(Object.keys(session.store), []);
});

test("listeners are registered synchronously with a main-frame http(s) filter", () => {
  const { chrome } = loadTracer();
  for (const name of ["onBeforeRequest", "onBeforeRedirect", "onCompleted"]) assert.equal(chrome.webRequest[name].listeners.length, 1, name);
  assert.equal(chrome.tabs.onRemoved.listeners.length, 1);
  const source = readRoot("src/background/redirect-tracer.js");
  assert.match(source, /urls: \["http:\/\/\*\/\*", "https:\/\/\*\/\*"\], types: \["main_frame"\]/);
  // No webNavigation listener: it fired for every frame of every page.
  assert.doesNotMatch(source, /webNavigation/);
});

test("without webRequest nothing listens until the permission is granted", async () => {
  const { chrome, api, session, flush } = loadTracer(sessionStore(), { webRequest: false });
  assert.equal(api.onBeforeRedirect.listeners.length, 0);
  chrome.permissions.onAdded.fire({ permissions: ["cookies"] });
  assert.equal(api.onBeforeRedirect.listeners.length, 0);
  chrome.webRequest = api;
  chrome.permissions.onAdded.fire({ permissions: ["webRequest"] });
  chrome.permissions.onAdded.fire({ permissions: ["webRequest"] });
  for (const name of ["onBeforeRequest", "onBeforeRedirect", "onCompleted"]) assert.equal(api[name].listeners.length, 1, name);
  redirect(chrome, 4, "http://a.example/", "https://a.example/");
  await flush(4);
  assert.equal(session.store.redirects_tab_4.chain.length, 1);
});

test("Zen ships the redirect tracer in its event page with the permissions it needs", () => {
  ensureBuilt();
  const manifest = JSON.parse(readDist("zen", "manifest.json"));
  assert.equal(manifest.background.service_worker, undefined);
  assert.ok(manifest.background.scripts.includes("background/redirect-tracer.js"));
  assert.ok(manifest.background.scripts.indexOf("background/messages.js") < manifest.background.scripts.indexOf("background/redirect-tracer.js"));
  for (const permission of ["webRequest", "storage"]) assert.ok(manifest.permissions.includes(permission), permission);
  assert.deepEqual(manifest.host_permissions, ["http://*/*", "https://*/*"]);
  assert.equal(Number.parseInt(manifest.browser_specific_settings.gecko.strict_min_version, 10) >= 115, true, "storage.session needs Firefox 115+");
});

for (const target of ["chrome", "zen"]) {
  test(`${target} popup renders the chain the background recorded`, async (t) => {
    // A background that restarted after recording the chain: the record is only in session storage.
    const session = sessionStore({
      redirects_tab_42: {
        chain: [{ url: "http://a.example/", statusCode: 301, statusLine: "", redirectUrl: "https://b.example/" }],
        finalUrl: "https://b.example/", finalStatus: 200, requestId: "r1",
      },
    });
    const { handlers } = loadTracer(session);
    const popup = await loadPopup(target, {}, {
      tabs: [{ id: 42, url: "https://b.example/", active: true }],
      respond: (message) => handlers.get(message.type)?.(message),
    });
    t.after(() => popup.window.close());
    popup.document.querySelector('#nav button[data-page="redirects"]').click();
    await settle();
    await settle();
    assert.deepEqual(popup.calls.messages.filter((message) => message.type === "redirects:get").map(plain), [{ type: "redirects:get", tabId: 42 }]);
    const urls = [...popup.document.querySelectorAll("#redirectChain .step-url")].map((node) => node.textContent);
    assert.deepEqual(urls, ["http://a.example/", "https://b.example/"]);
    assert.match(popup.document.getElementById("redirectChain").textContent, /Permanent redirect/);
  });
}

test("private, missing and unclassified tabs never write or expose redirect chains", async () => {
  for (const get of [async () => ({ incognito: true }), async () => ({}), async () => { throw Error("closed"); }]) {
    const { chrome, session, handlers, flush } = loadTracer();
    chrome.tabs.get = get;
    const writes = [];
    session.set = async data => writes.push(data);
    navigate(chrome, 4);
    redirect(chrome, 4, "https://private.example", "https://other.example");
    complete(chrome, 4, "https://other.example");
    await flush(4);
    assert.deepEqual(writes, []);
    session.store.redirects_tab_4 = { finalUrl: "https://previous.example" };
    const result = await handlers.get("redirects:get")({ tabId: 4 });
    assert.equal(result.finalUrl, null);
    assert.deepEqual(session.store, {});
  }
});
