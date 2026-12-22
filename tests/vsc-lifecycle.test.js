"use strict";

// Video speed controller (content/vsc.js) behaviour in jsdom: one instance per
// frame, one controller per YouTube player, no rate feedback loop, full
// teardown when disabled, and no writes from private windows.
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadContent, runScripts, settle } = require("./helpers/extension.js");

// Makes every <video> on the page look like a visible, playing player.
function playableVideos(window, sizes = {}) {
  for (const video of window.document.querySelectorAll("video")) {
    const [width, height] = sizes[video.id] || [640, 360];
    video.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, width, height, right: width, bottom: height });
    Object.defineProperty(video, "paused", { value: false });
    Object.defineProperty(video, "readyState", { value: 4 });
  }
}

async function page(t, url, html, { data, sizes, setup } = {}) {
  const loaded = await loadContent("chrome", "content/vsc.js", url, {
    html,
    data,
    setup(window) {
      playableVideos(window, sizes);
      setup?.(window);
    },
  });
  t.after(() => loaded.window.close());
  await settle();
  return loaded;
}

const controllers = (document) => document.querySelectorAll(".sl-vsc-controller").length;
const press = (window, target, key = ".") =>
  target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

test("video speed controller starts once per frame and removes controllers of an old instance", async (t) => {
  const { window, document, dom, chrome } = await page(t, "https://example.com/", "<!doctype html><body><video id=v></video></body>");
  assert.equal(controllers(document), 1);
  const listeners = chrome.storage.onChanged.listeners.length;
  runScripts(dom, "chrome", ["content/vsc.js"]);
  await settle();
  assert.equal(controllers(document), 1);
  assert.equal(chrome.storage.onChanged.listeners.length, listeners, "re-injection adds no storage listener");
  press(window, document.getElementById("v"));
  assert.equal(document.getElementById("v").playbackRate, 1.25, "one keydown handler, one step");
});

test("YouTube keeps one controller, on the main player", async (t) => {
  const html = '<!doctype html><body><video id="ad"></video><video id="main" class="html5-main-video"></video><video id="preview"></video></body>';
  const { document } = await page(t, "https://www.youtube.com/watch?v=x", html, { sizes: { ad: [800, 450], main: [640, 360] } });
  assert.equal(controllers(document), 1);
  // The badge belongs to the main player even though the ad video is larger.
  document.getElementById("main").playbackRate = 2;
  document.getElementById("main").dispatchEvent(new document.defaultView.Event("ratechange"));
  assert.equal(document.querySelector(".sl-vsc-controller .sl-vsc-rate").textContent, "2.00x");
});

test("a rate chosen by the page is respected, not fought", async (t) => {
  const { window, document } = await page(t, "https://example.com/", "<!doctype html><body><video id=v></video></body>");
  const video = document.getElementById("v");
  let writes = 0;
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLMediaElement.prototype, "playbackRate");
  Object.defineProperty(video, "playbackRate", {
    get: () => descriptor.get.call(video),
    set: (value) => { writes += 1; descriptor.set.call(video, value); },
  });
  video.playbackRate = 1.5; // the site's own player
  video.dispatchEvent(new window.Event("ratechange"));
  await settle();
  assert.equal(writes, 1, "the controller does not write the rate back");
  assert.equal(video.playbackRate, 1.5);
  press(window, video);
  assert.equal(video.playbackRate, 1.75, "shortcuts continue from the page's rate");
});

test("disabling tears down listeners, observer, styles and controllers", async (t) => {
  const removed = [];
  const { window, document, chrome } = await page(t, "https://example.com/", "<!doctype html><body><video id=v></video></body>", {
    setup(w) {
      const original = w.removeEventListener.bind(w);
      w.removeEventListener = (type, ...rest) => { removed.push(type); return original(type, ...rest); };
    },
  });
  assert.ok(document.getElementById("sl-vsc-style"));
  await chrome.storage.local.set({ vsc_enabled: false });
  await settle();
  assert.equal(controllers(document), 0);
  assert.equal(document.getElementById("sl-vsc-style"), null);
  assert.ok(removed.includes("keydown") && removed.includes("scroll") && removed.includes("resize"));
  // New media is not picked up while disabled (the MutationObserver is gone).
  document.body.append(document.createElement("video"));
  playableVideos(window);
  await settle();
  assert.equal(controllers(document), 0);
  press(window, document.getElementById("v"));
  assert.equal(document.getElementById("v").playbackRate, 1);
});

test("private windows never write the last speed or the controller position", async (t) => {
  for (const incognito of [false, true]) {
    const { window, document, data } = await page(t, "https://example.com/", "<!doctype html><body><video id=v></video></body>", {
      data: { vsc_preferences: { rememberSpeed: true } },
      setup(w) { w.chrome.extension = { inIncognitoContext: incognito }; },
    });
    press(window, document.getElementById("v"));
    await settle();
    assert.equal(document.getElementById("v").playbackRate, 1.25, String(incognito));
    assert.equal("vsc_lastSpeed" in data, !incognito, String(incognito));
  }
});

test("the speed badge scrolls with the page instead of being repositioned from scroll events", async (t) => {
  const html = '<!doctype html><body><video id=v></video><div style="position:fixed"><video id=mini></video></div></body>';
  const { window, document } = await page(t, "https://example.com/", html, {
    setup(window) {
      Object.defineProperty(window, "scrollY", { value: 500, configurable: true });
      const video = window.document.getElementById("v");
      video.getBoundingClientRect = () => ({ x: 20, y: 100, top: 100, left: 20, width: 640, height: 360, right: 660, bottom: 460 });
    },
  });
  assert.equal(controllers(document), 1);
  const page_ = document.querySelector(".sl-vsc-controller");
  // In-flow video: document coordinates (viewport top 100 + scrollY 500 + 8).
  assert.equal(page_.dataset.vscPosition, "absolute");
  assert.equal(page_.style.left, "28px");
  assert.equal(page_.style.top, "608px");
  assert.match(document.getElementById("sl-vsc-style").textContent, /\[data-vsc-position="absolute"\] \{ position: absolute !important; \}/);

  // Scrolling does not move the in-flow badge: it already scrolls with the page.
  window.dispatchEvent(new window.Event("scroll"));
  await settle();
  assert.equal(page_.style.top, "608px");
  document.getElementById("mini").dispatchEvent(new window.Event("play"));
  assert.equal(controllers(document), 1);
  assert.equal(document.querySelector(".sl-vsc-controller").dataset.vscPosition, "fixed");
});

// Counts listeners and observers a page pays for.
function instrument(window) {
  const added = [];
  for (const target of [window, window.document]) {
    const original = target.addEventListener.bind(target);
    target.addEventListener = (type, ...rest) => { added.push(type); return original(type, ...rest); };
  }
  let observers = 0;
  const Native = window.MutationObserver;
  window.MutationObserver = class extends Native {
    constructor(callback) { super(callback); observers += 1; }
  };
  return { added, observers: () => observers };
}

test("a page without video pays only for a key listener and media-event listeners", async (t) => {
  let probe;
  const { document } = await page(t, "https://example.com/", "<!doctype html><body><p>No video here</p></body>", {
    setup(w) { probe = instrument(w); },
  });
  assert.equal(document.getElementById("sl-vsc-style"), null, "no stylesheet in the page");
  assert.equal(probe.observers(), 0, "no DOM observer");
  assert.equal(probe.added.includes("scroll"), false);
  assert.equal(probe.added.includes("resize"), false);
  assert.ok(probe.added.includes("keydown"));
  for (const type of ["loadstart", "loadedmetadata", "play"]) assert.ok(probe.added.includes(type), type);
});

test("a video added later is found through its media events, and the last one leaving stops tracking", async (t) => {
  const removed = [];
  const { window, document } = await page(t, "https://example.com/", "<!doctype html><body></body>", {
    setup(w) {
      const original = w.removeEventListener.bind(w);
      w.removeEventListener = (type, ...rest) => { removed.push(type); return original(type, ...rest); };
    },
  });
  const video = document.createElement("video");
  document.body.append(video);
  playableVideos(window);
  await settle();
  assert.equal(controllers(document), 0, "no DOM search on insertion");
  video.dispatchEvent(new window.Event("loadstart"));
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(controllers(document), 1);
  assert.ok(document.getElementById("sl-vsc-style"));

  video.remove();
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(controllers(document), 0);
  assert.equal(document.getElementById("sl-vsc-style"), null);
  assert.ok(removed.includes("scroll") && removed.includes("resize"), "viewport tracking stops with the last badge");
});

test("an off-screen video gets its badge when it scrolls into view, without scroll listeners", async (t) => {
  let notify;
  const observed = [];
  let probe;
  const { window, document } = await page(t, "https://example.com/", "<!doctype html><body><video id=v></video></body>", {
    sizes: {},
    setup(w) {
      probe = instrument(w);
      w.IntersectionObserver = class {
        constructor(callback) { notify = callback; }
        observe(element) { observed.push(element); }
        unobserve() {}
      };
      const video = w.document.getElementById("v");
      video.getBoundingClientRect = () => ({ x: 0, y: 2000, top: 2000, left: 0, width: 640, height: 360, right: 640, bottom: 2360 });
    },
  });
  const video = document.getElementById("v");
  assert.equal(controllers(document), 0);
  assert.deepEqual(observed, [video]);
  assert.equal(probe.added.includes("scroll"), false);
  video.getBoundingClientRect = () => ({ x: 0, y: 100, top: 100, left: 0, width: 640, height: 360, right: 640, bottom: 460 });
  notify([{ target: video, isIntersecting: true }]);
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(controllers(document), 1);
  assert.equal(window.document.querySelector(".sl-vsc-rate").textContent, "1.00x");
});

test("an X viewer owns the only badge and shortcuts until it closes", async (t) => {
  const html = '<video id="feed"></video><video></video><div role="dialog" style="position:fixed"><video id="viewer"></video></div>';
  const { window, document } = await page(t, "https://x.com/home", html);
  const feed = document.getElementById("feed");
  const viewer = document.getElementById("viewer");
  feed.dispatchEvent(new window.Event("play"));
  assert.equal(controllers(document), 1);
  assert.equal(document.querySelector(".sl-vsc-controller").dataset.vscPosition, "fixed");
  press(window, document);
  assert.equal(viewer.playbackRate, 1.25);
  assert.equal(feed.playbackRate, 1);
  viewer.parentElement.remove();
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(controllers(document), 1);
  assert.equal(document.querySelector(".sl-vsc-controller").dataset.vscPosition, "absolute");
});

test("a dragged badge follows a layout shift and stays within a smaller player", async (t) => {
  const { window, document, data } = await page(t, "https://example.com/", "<video></video>");
  const video = document.querySelector("video");
  const badge = document.querySelector(".sl-vsc-controller");
  let left = 20;
  video.getBoundingClientRect = () => ({ left, top: 100, width: 640, height: 360, right: left + 640, bottom: 460 });
  badge.getBoundingClientRect = () => ({ left: 28, top: 108 });
  badge.dispatchEvent(new window.MouseEvent("mousedown", { clientX: 30, clientY: 110 }));
  document.dispatchEvent(new window.MouseEvent("mousemove", { clientX: 150, clientY: 160 }));
  document.dispatchEvent(new window.MouseEvent("mouseup"));
  await settle();
  assert.deepEqual({ ...data["vsc_position_example.com"] }, { x: 128, y: 58 });
  left = 80;
  document.body.prepend(document.createElement("header"));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(badge.style.left, "208px");
  assert.equal(badge.style.top, "158px");
  Object.defineProperty(badge, "offsetWidth", { value: 60 });
  video.getBoundingClientRect = () => ({ left, top: 100, width: 140, height: 100, right: 220, bottom: 200 });
  window.dispatchEvent(new window.Event("resize"));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(badge.style.left, "160px");
});

test("no edition takes keys typed into a field, also inside web components and with exclusive shortcuts", async (t) => {
  for (const target of ["chrome", "safari", "zen"]) {
    const loaded = await loadContent(target, "content/vsc.js", "https://example.com/", {
      html: "<!doctype html><body><video id=v></video><textarea></textarea><x-field></x-field></body>",
      data: { vsc_preferences: { exclusiveKeys: true } },
      setup: (window) => playableVideos(window),
    });
    t.after(() => loaded.window.close());
    await settle();
    const { window, document } = loaded;
    const video = document.getElementById("v");
    const root = document.querySelector("x-field").attachShadow({ mode: "open" });
    root.innerHTML = "<input>";
    for (const field of [root.querySelector("input"), document.querySelector("textarea")]) {
      const event = new window.KeyboardEvent("keydown", { key: ".", bubbles: true, cancelable: true, composed: true });
      field.dispatchEvent(event);
      assert.equal(event.defaultPrevented, false, `${target}: the character is typed`);
      assert.equal(video.playbackRate, 1, target);
    }
    press(window, video);
    assert.equal(video.playbackRate, 1.25, `${target}: shortcuts still work elsewhere`);
  }
});
