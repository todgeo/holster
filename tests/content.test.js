"use strict";

// Built content scripts in jsdom, preceded by engine.js and content/common.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const { fakePageCss, loadContent, runScripts, settle } = require("./helpers/extension.js");

async function page(t, target, file, url, options) {
  const loaded = await loadContent(target, file, url, options);
  t.after(() => loaded.window.close());
  return loaded;
}

test("common.js: once, isPaused and watch with unsubscribe", async (t) => {
  const { window, chrome, dom } = await page(t, "chrome", "content/common.js", "https://Example.com/path");
  const content = window.HolsterContent;
  assert.equal(content.host, "example.com");
  assert.equal(content.once("feature"), false);
  assert.equal(content.once("feature"), true);
  runScripts(dom, "chrome", ["content/common.js"]);
  assert.equal(window.HolsterContent, content, "re-injection keeps one instance");
  assert.equal(content.isPaused({ sl_paused_hosts: ["example.com"] }), true);
  assert.equal(content.isPaused({ sl_paused_hosts: "example.com" }), false);

  const calls = [];
  const stop = content.watch(["demo_enabled"], (data, state) => calls.push([data.demo_enabled, state.paused]));
  await settle();
  await chrome.storage.local.set({ demo_enabled: true });
  await settle();
  await chrome.storage.local.set({ unrelated: 1 });
  await chrome.storage.local.set({ sl_paused_hosts: ["example.com"] });
  await settle();
  stop();
  await chrome.storage.local.set({ demo_enabled: false });
  await settle();
  assert.deepEqual(calls, [[undefined, false], [true, false], [true, true]]);
});

test("common.js: features in one frame share one storage listener and one read per change", async (t) => {
  const { window, chrome } = await page(t, "chrome", "content/common.js", "https://example.com/");
  const content = window.HolsterContent;
  const reads = [];
  const get = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = (keys, ...rest) => { reads.push([...keys].sort()); return get(keys, ...rest); };
  const before = chrome.storage.onChanged.listeners.length;
  const seen = { a: [], b: [] };
  const stopA = content.watch(["a_on"], (data) => seen.a.push(data));
  const stopB = content.watch(["b_on"], (data) => seen.b.push(data));
  assert.equal(chrome.storage.onChanged.listeners.length, before + 1);
  await settle();
  assert.deepEqual(reads, [["a_on", "b_on", "sl_paused_hosts"]], "the first reads are batched");
  reads.length = 0;
  await chrome.storage.local.set({ a_on: true, b_on: false });
  await settle();
  assert.deepEqual(reads, [["a_on", "b_on", "sl_paused_hosts"]], "one read for both features");
  // Each feature only sees its own keys.
  assert.deepEqual(JSON.parse(JSON.stringify(seen.a.at(-1))), { a_on: true });
  assert.deepEqual(JSON.parse(JSON.stringify(seen.b.at(-1))), { b_on: false });
  reads.length = 0;
  await chrome.storage.local.set({ unrelated: 1 });
  await settle();
  assert.deepEqual(reads, [], "unrelated changes read nothing");
  stopA();
  stopB();
  assert.equal(chrome.storage.onChanged.listeners.length, before, "the listener goes with the last watcher");
});

test("Zen video controller starts once, respects typing/composition and tears down on pause", async (t) => {
  const html = '<!doctype html><video></video><input><div contenteditable="true"></div>';
  const { window, dom, chrome } = await page(t, "zen", "content/vsc.js", "https://example.com/", {
    html,
    setup(w) {
      const video = w.document.querySelector("video");
      video.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, width: 640, height: 360, right: 640, bottom: 360 });
      Object.defineProperty(video, "paused", { value: false });
      Object.defineProperty(video, "readyState", { value: 4 });
    },
  });
  const { document } = window;
  const video = document.querySelector("video");
  runScripts(dom, "zen", ["content/vsc.js"]);
  await settle();
  assert.equal(document.querySelectorAll(".sl-vsc-controller").length, 1);
  const key = (target, options = {}) => target.dispatchEvent(new window.KeyboardEvent("keydown", { key: ".", code: "Period", bubbles: true, cancelable: true, ...options }));
  key(document.querySelector("input")); assert.equal(video.playbackRate, 1);
  key(video, { isComposing: true }); assert.equal(video.playbackRate, 1);
  key(video, { ctrlKey: true }); assert.equal(video.playbackRate, 1);
  key(video); assert.equal(video.playbackRate, 1.25);
  await chrome.storage.local.set({ vsc_preferences: { exclusiveKeys: true } }); await settle();
  key(document.querySelector("[contenteditable]")); assert.equal(video.playbackRate, 1);
  await chrome.storage.local.set({ sl_paused_hosts: ["example.com"] }); await settle();
  assert.equal(document.querySelectorAll(".sl-vsc-controller").length, 0);
  key(video); assert.equal(video.playbackRate, 1);
  await chrome.storage.local.set({ sl_paused_hosts: [] }); await settle();
  assert.equal(document.querySelectorAll(".sl-vsc-controller").length, 1);
  await chrome.storage.local.set({ vsc_enabled: false }); await settle();
  assert.equal(document.querySelectorAll(".sl-vsc-controller").length, 0);
});

test("Zen YouTube and X styles follow pause and enable state across tabs", async (t) => {
  for (const [file, key, id, url] of [
    ["content/unhook.js", "unhook_enabled", "sl-unhook", "https://www.youtube.com/watch?v=test"],
    ["content/xunhook.js", "xunhook_enabled", "sl-xunhook", "https://x.com/home"],
  ]) {
    const { document, chrome } = await page(t, "zen", file, url);
    assert.ok(document.getElementById(id), file);
    await chrome.storage.local.set({ sl_paused_hosts: [new URL(url).hostname] }); await settle();
    assert.equal(document.getElementById(id), null, file);
    await chrome.storage.local.set({ sl_paused_hosts: [] }); await settle();
    assert.ok(document.getElementById(id), file);
    await chrome.storage.local.set({ [key]: false }); await settle();
    assert.equal(document.getElementById(id), null, file);
  }
});

test("Chrome now honours site pause for page tools", async (t) => {
  const { document } = await page(t, "chrome", "content/xunhook.js", "https://x.com/home", { data: { sl_paused_hosts: ["x.com"] } });
  assert.equal(document.getElementById("sl-xunhook"), null);
});

test("YouTube Unhook hides Shorts navigation entries and shelves", async (t) => {
  const { document } = await page(t, "safari", "content/unhook.js", "https://www.youtube.com/feed/subscriptions");
  const css = document.getElementById("sl-unhook").textContent;
  assert.match(css, /ytd-mini-guide-entry-renderer:has\(a\[href="\/shorts\/"\]\)/);
  assert.match(css, /ytd-guide-entry-renderer:has\(a\[href="\/shorts\/"\]\)/);
  // The expanded guide's Shorts link has no href, only a title.
  assert.match(css, /ytd-guide-entry-renderer:has\(a\[title="Shorts"\]\)/);
  assert.match(css, /ytd-rich-shelf-renderer\[is-shorts\]/);
});

test("YouTube Unhook hides Home and Explore entries one by one, never the whole menu", async (t) => {
  const entry = (title, href) => `<ytd-guide-entry-renderer><a title="${title}" href="${href}">${title}</a></ytd-guide-entry-renderer>`;
  const hidden = ["Home", "Music", "Gaming", "Sports", "YouTube Music", "YouTube Kids"];
  const kept = ["You", "History", "Playlists", "Subscriptions", "A channel"];
  // YouTube's current layout: every entry in one section.
  const { window, document } = await page(t, "chrome", "content/unhook.js", "https://www.youtube.com/feed/subscriptions", {
    html: `<!doctype html><html><head></head><body><ytd-guide-renderer><div id="sections"><ytd-guide-section-renderer><div id="items">${
      [...kept, ...hidden].map((title) => entry(title, "/x")).join("")}</div></ytd-guide-section-renderer></div></ytd-guide-renderer></body></html>`,
  });
  const display = (el) => window.getComputedStyle(el).display;
  const link = (title) => document.querySelector(`a[title="${title}"]`).parentElement;
  assert.notEqual(display(document.querySelector("ytd-guide-section-renderer")), "none", "the section holding the menu stays");
  for (const title of hidden) assert.equal(display(link(title)), "none", title);
  for (const title of kept) assert.notEqual(display(link(title)), "none", title);
  assert.doesNotMatch(document.getElementById("sl-unhook").textContent, /ytd-guide-section-renderer/);
});

// A watch page with one chat frame; the toggle button flips [collapsed] like YouTube's.
// `player`: null (no player yet), "loading", "recorded" or "live" (time display marked .ytp-live).
async function chatPage(t, { src, player = null, collapsed = false, data = {} }) {
  const iframe = src === undefined ? '<iframe id="chatframe"></iframe>' : `<iframe id="chatframe" src="${src}"></iframe>`;
  const playerHtml = player ? `<div id="movie_player"><video></video>
      <div class="ytp-time-display${player === "live" ? " ytp-live" : ""}"></div></div>` : "";
  const loaded = await page(t, "chrome", "content/unhook.js", "https://www.youtube.com/watch?v=abc", {
    html: `<!doctype html><html><head></head><body>${playerHtml}<ytd-live-chat-frame id="chat"${collapsed ? " collapsed" : ""}>
      <div id="show-hide-button"><button>Hide chat</button></div>${iframe}
      </ytd-live-chat-frame></body></html>`,
    data,
    setup(w) {
      // jsdom cannot make trusted events, so keep the capture click listener to call it directly.
      const add = w.document.addEventListener.bind(w.document);
      w.document.addEventListener = (type, fn, capture) => {
        if (type === "click" && capture === true) w.__userClick = fn;
        return add(type, fn, capture);
      };
      const video = w.document.querySelector("video");
      if (video) Object.defineProperty(video, "readyState", { configurable: true, value: player === "loading" ? 0 : 4 });
      w.__chatClicks = 0;
      const frame = w.document.querySelector("ytd-live-chat-frame");
      frame.querySelector("button").addEventListener("click", () => { w.__chatClicks++; frame.toggleAttribute("collapsed"); });
    },
  });
  await settle();
  const frame = loaded.document.querySelector("ytd-live-chat-frame");
  return { ...loaded, frame, button: frame.querySelector("button"), get clicks() { return loaded.window.__chatClicks; } };
}

test("YouTube Unhook closes chat replay on recorded streams", async (t) => {
  const replay = await chatPage(t, { src: "https://www.youtube.com/live_chat_replay?continuation=x" });
  assert.equal(replay.frame.hasAttribute("collapsed"), true);
  assert.equal(replay.clicks, 1);

  // YouTube reopening it (e.g. on fullscreen) is closed again.
  replay.frame.removeAttribute("collapsed");
  await settle();
  assert.equal(replay.frame.hasAttribute("collapsed"), true);
});

test("YouTube Unhook tells a replay from live chat by the player when the iframe has no src", async (t) => {
  // YouTube's real chat iframe usually has no src attribute.
  const recorded = await chatPage(t, { player: "recorded" });
  assert.equal(recorded.clicks, 1);
  assert.equal(recorded.frame.hasAttribute("collapsed"), true);

  const live = await chatPage(t, { player: "live" });
  assert.equal(live.clicks, 0);

  // Before the video has metadata it could still be live: wait for it.
  const loading = await chatPage(t, { player: "loading" });
  assert.equal(loading.clicks, 0);
  const video = loading.document.querySelector("video");
  Object.defineProperty(video, "readyState", { configurable: true, value: 1 });
  video.dispatchEvent(new loading.window.Event("loadedmetadata"));
  assert.equal(loading.clicks, 1);
});

test("YouTube Unhook leaves live chat, closed replays and user-reopened replays alone", async (t) => {
  const live = await chatPage(t, { src: "https://www.youtube.com/live_chat?continuation=x" });
  assert.equal(live.clicks, 0);
  assert.equal(live.frame.hasAttribute("collapsed"), false);

  const closed = await chatPage(t, { src: "", collapsed: true });
  assert.equal(closed.clicks, 0);

  const off = await chatPage(t, { src: "https://www.youtube.com/live_chat_replay?x", data: { unhook_enabled: false } });
  assert.equal(off.clicks, 0);

  const reopened = await chatPage(t, { src: "https://www.youtube.com/live_chat_replay?x" });
  assert.equal(reopened.frame.hasAttribute("collapsed"), true);
  reopened.window.__userClick({ isTrusted: true, target: reopened.button });
  reopened.frame.removeAttribute("collapsed");
  await settle();
  assert.equal(reopened.frame.hasAttribute("collapsed"), false);
  assert.equal(reopened.clicks, 1);
});

test("YouTube Unhook scrolls the page in fullscreen instead of opening the suggestions grid", async (t) => {
  const scrolls = [];
  const { window, document } = await page(t, "chrome", "content/unhook.js", "https://www.youtube.com/watch?v=abc", {
    html: '<!doctype html><html><head></head><body><ytd-watch-flexy><div id="movie_player"></div></ytd-watch-flexy></body></html>',
    setup(w) {
      w.Element.prototype.scrollBy = function (x, y) { scrolls.push(y); };
      // Stands in for YouTube's own wheel handler, registered after Unhook.
      w.__youtubeWheel = 0;
      w.document.addEventListener("wheel", () => { w.__youtubeWheel++; });
    },
  });
  await settle();
  const css = document.getElementById("sl-unhook").textContent;
  assert.match(css, /\.ytp-fullscreen-grid \{\s*display: none !important;/);
  assert.match(css, /ytd-watch-flexy\[fullscreen\] #columns\.ytd-watch-flexy/);

  const player = document.getElementById("movie_player");
  const wheel = (init) => {
    const event = new window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100, ...init });
    player.dispatchEvent(event);
    return event;
  };

  // Not fullscreen: YouTube handles the wheel as usual.
  assert.equal(wheel().defaultPrevented, false);
  assert.equal(window.__youtubeWheel, 1);

  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => document.documentElement });
  document.querySelector("ytd-watch-flexy").setAttribute("fullscreen", "");
  assert.equal(wheel().defaultPrevented, true);
  assert.equal(wheel({ deltaY: -3, deltaMode: 1 }).defaultPrevented, true);
  assert.deepEqual(scrolls, [100, -120]);
  assert.equal(window.__youtubeWheel, 1, "YouTube's grid handler never sees the wheel");

  // Ctrl+wheel (zoom) is left alone.
  assert.equal(wheel({ ctrlKey: true }).defaultPrevented, false);

  await window.chrome.storage.local.set({ unhook_enabled: false });
  await settle();
  assert.equal(wheel().defaultPrevented, false);
  assert.deepEqual(scrolls, [100, -120]);
});

// Runs nocookie.js with captured timers and reports what it did to a banner.
async function consent(t, target, { recognized, closable = true, data = {} }) {
  const timers = [];
  const { window, document } = await page(t, target, "content/nocookie.js", "https://example.com/", {
    html: '<!doctype html><html><head></head><body><div id="cookie-banner"><button id="accept">Accept</button><button class="cc-btn cc-dismiss" id="close">Close</button><button id="onetrust-reject-all-handler">Reject</button></div></body></html>',
    data,
    setup(w) {
      w.setTimeout = (fn) => (timers.push(fn), timers.length);
      w.clearTimeout = () => {};
      let accepted = 0, rejected = 0, closed = 0;
      w.document.getElementById("accept").onclick = () => accepted++;
      w.document.getElementById("close").onclick = () => closed++;
      const reject = w.document.getElementById("onetrust-reject-all-handler");
      reject.onclick = () => rejected++;
      const close = w.document.getElementById("close");
      Object.defineProperty(close, "offsetParent", { value: w.document.body });
      if (recognized) Object.defineProperty(reject, "offsetParent", { value: w.document.body });
      else reject.remove();
      if (!closable) close.remove();
      w.counts = () => ({ accepted, rejected, closed });
      fakePageCss(w);
    },
  });
  timers.splice(0).forEach((fn) => fn());
  await settle();
  // clearTimeout is stubbed, so every scheduled attempt runs: count "clicked at all".
  const { accepted, rejected, closed } = window.counts();
  assert.equal(document.querySelectorAll("style").length, 0, "the hiding CSS never lands in the page's DOM");
  return { accepted, rejected: rejected > 0, closed: closed > 0, hidden: window.__pageCss.nocookie };
}

test("cookie banners: rejectOnly clicks only recognized reject controls", async (t) => {
  // Zen always runs in rejectOnly mode; elsewhere nocookie_reject_only enables it.
  for (const [target, data] of [["zen", {}], ["chrome", { nocookie_reject_only: true }], ["safari", { nocookie_reject_only: true }]]) {
    for (const recognized of [false, true]) {
      const result = await consent(t, target, { recognized, data });
      assert.deepEqual(result, { accepted: 0, rejected: recognized, closed: false, hidden: false }, `${target} ${recognized}`);
    }
  }
});

test("cookie banners: default mode rejects, then closes, never accepts", async (t) => {
  assert.deepEqual(await consent(t, "chrome", { recognized: true }), { accepted: 0, rejected: true, closed: false, hidden: false });
  assert.deepEqual(await consent(t, "chrome", { recognized: false }), { accepted: 0, rejected: false, closed: true, hidden: false });
  assert.deepEqual(await consent(t, "chrome", { recognized: false, closable: false }), { accepted: 0, rejected: false, closed: false, hidden: true });
  // rejectOnly never falls back to hiding.
  assert.deepEqual(await consent(t, "zen", { recognized: false, closable: false }), { accepted: 0, rejected: false, closed: false, hidden: false });
});

test("Maps links are local DOM changes and are removed on pause without reload", async (t) => {
  for (const target of ["chrome", "safari", "zen"]) {
    const { document, chrome } = await page(t, target, "content/gmaps.js", "https://www.google.com/search?q=Plovdiv", {
      html: '<!doctype html><html><head></head><body><div class="beZ0tf"><a href="/a">All</a><a href="/b">Images</a></div><div><div class="lu-fs"></div></div><div class="lu_map_section"></div></body></html>',
    });
    assert.equal(document.querySelectorAll(".sl-maps-tab").length, 1, target);
    assert.match(document.querySelector(".sl-maps-tab").href, /maps\.google\.com\/maps\?q=Plovdiv/, target);
    assert.equal(document.querySelector(".lu-fs").parentElement.tagName, "A", target);
    assert.equal(document.querySelectorAll(".sl-maps-btn").length, 1, target);
    await chrome.storage.local.set({ sl_paused_hosts: ["www.google.com"] }); await settle();
    assert.equal(document.querySelectorAll(".sl-maps-tab,.sl-maps-btn,.sl-maps-thumb").length, 0, target);
    assert.equal(document.querySelector(".lu-fs").parentElement.tagName, "DIV", target);
    await chrome.storage.local.set({ sl_paused_hosts: [] }); await settle();
    assert.equal(document.querySelectorAll(".sl-maps-tab").length, 1, target);
    await chrome.storage.local.set({ gmaps_enabled: false }); await settle();
    assert.equal(document.querySelectorAll(".sl-maps-tab").length, 0, target);
  }
});

test("View Image follows its Tools toggle", async (t) => {
  const off = await page(t, "chrome", "content/viewimage.js", "https://www.google.com/search?tbm=isch&q=x", { data: { viewimage_enabled: false } });
  assert.equal(off.document.querySelector("style"), null);
  const on = await page(t, "chrome", "content/viewimage.js", "https://www.google.com/search?tbm=isch&q=x");
  assert.ok(on.document.querySelector("style"));
});

test("View Image adds its button once and leaves it alone while the preview is unchanged", async (t) => {
  const html = '<!doctype html><html><head></head><body><div id="panel" style="position: relative">' +
    '<img id="preview" jsaction="x" src="https://example.com/full.jpg"></div></body></html>';
  const { window, document } = await page(t, "chrome", "content/viewimage.js", "https://www.google.com/search?tbm=isch&q=x", {
    html, setup: (w) => { w.HTMLImageElement.prototype.getBoundingClientRect = () => ({ width: 400, height: 300 }); },
  });
  const button = () => document.querySelector(".sl-view-image");
  assert.equal(button()?.parentElement.id, "panel");
  assert.equal(button().getAttribute("href"), "https://example.com/full.jpg");
  const first = button();
  let insertions = 0;
  new window.MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) if (node.classList?.contains("sl-view-image")) insertions++;
  }).observe(document.body, { childList: true, subtree: true });
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(insertions, 0, "an unchanged preview causes no re-insertions");
  assert.equal(button(), first);
  document.getElementById("preview").src = "https://example.com/other.jpg";
  document.getElementById("panel").className = "changed";
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(document.querySelectorAll(".sl-view-image").length, 1);
  assert.equal(button().getAttribute("href"), "https://example.com/other.jpg", "the link follows the preview");
});

test("each part of YouTube Unhook can be switched off on its own", async (t) => {
  const marks = { home: /page-subtype="home"/, sidebar: /#related/, endscreen: /\.ytp-ce-element/, shorts: /ytd-reel-shelf-renderer/ };
  const { document, chrome } = await page(t, "chrome", "content/unhook.js", "https://www.youtube.com/watch?v=abc", { data: { unhook_sidebar: false } });
  const css = () => document.getElementById("sl-unhook").textContent;
  const hidden = () => Object.keys(marks).filter((part) => marks[part].test(css()));
  assert.deepEqual(hidden(), ["home", "endscreen", "shorts"]);
  await chrome.storage.local.set({ unhook_sidebar: true, unhook_shorts: false }); await settle();
  assert.deepEqual(hidden(), ["home", "sidebar", "endscreen"]);
  await chrome.storage.local.set({ unhook_home: false, unhook_endscreen: false }); await settle();
  assert.deepEqual(hidden(), ["sidebar"]);
});

test("YouTube keeps the side column for a live stream's chat only", async (t) => {
  const { window, document } = await page(t, "chrome", "content/unhook.js", "https://www.youtube.com/watch?v=abc", {
    html: `<!doctype html><body><ytd-watch-flexy><div class="ytp-time-display"></div>
      <div id="secondary" class="ytd-watch-flexy"><ytd-live-chat-frame></ytd-live-chat-frame><div id="related"></div></div></ytd-watch-flexy></body>`,
  });
  const shown = (selector) => window.getComputedStyle(document.querySelector(selector)).display !== "none";
  assert.equal(shown("#secondary"), false, "a recording's chat replay");
  document.querySelector(".ytp-time-display").classList.add("ytp-live");
  assert.equal(shown("#secondary"), true, "a live chat");
  assert.equal(shown("#related"), false, "without the suggestions");
  document.querySelector("ytd-live-chat-frame").remove();
  assert.equal(shown("#secondary"), false, "a live stream without chat");
});

test("View Image stays out of ordinary Google searches", async (t) => {
  for (const [url, runs] of [
    ["https://www.google.com/search?q=x", false],
    ["https://www.google.com/search?q=x&udm=14", false],
    ["https://www.google.com/search?q=x&udm=2", true],
    ["https://www.google.com/imgres?imgurl=x", true],
  ]) {
    let observers = 0;
    await page(t, "chrome", "content/viewimage.js", url, {
      setup(window) {
        const Base = window.MutationObserver;
        window.MutationObserver = class extends Base { observe(...args) { observers += 1; super.observe(...args); } };
      },
    });
    assert.equal(observers > 0, runs, url);
  }
});
