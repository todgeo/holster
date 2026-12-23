"use strict";

// Phase 2 (content): every built content script is idempotent, reads its
// settings through HolsterContent.watch and applies enable/disable and
// site pause live, both when injected at document_start and after load.
const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const { chromeMock, ensureBuilt, fakePageCss, readDist, runScripts, settle } = require("./helpers/extension.js");

const BLANK = "<!doctype html><html><head><title>t</title></head><body><p>Hello</p></body></html>";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Loads a page, then injects engine.js + common.js + `file` for `target`.
 * phase "late":  injected after the load event (like scripting.executeScript into an open tab).
 * phase "start": injected while the document is "loading" with no <head>/<body>
 *                (document_start); `finish()` then completes parsing.
 */
async function inject(t, target, file, url, { html = BLANK, data = {}, phase = "late", setup } = {}) {
  ensureBuilt();
  const dom = new JSDOM(html, { runScripts: "outside-only", url });
  t.after(() => dom.window.close());
  const { window } = dom;
  const { document } = window;
  if (document.readyState !== "complete") await new Promise((resolve) => window.addEventListener("load", resolve));
  const mock = chromeMock(data);
  window.chrome = mock.chrome;
  window.requestAnimationFrame = (fn) => window.setTimeout(fn, 0);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  setup?.(window);

  let finish = async () => {};
  if (phase === "start") {
    let state = "loading";
    Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
    const { head, body } = document;
    head.remove();
    body.remove();
    finish = async () => {
      document.documentElement.append(head, body);
      state = "interactive";
      document.dispatchEvent(new window.Event("DOMContentLoaded"));
      await settle();
      state = "complete";
      window.dispatchEvent(new window.Event("load"));
      await settle();
    };
  }
  const files = ["engine.js", "content/common.js", file];
  runScripts(dom, target, files);
  await settle();
  await settle();
  const set = async (items) => {
    await mock.chrome.storage.local.set(items);
    await settle();
    await settle();
  };
  return { dom, window, document, ...mock, finish, set, reinject: () => runScripts(dom, target, files) };
}

const videoSetup = (w) => {
  for (const video of w.document.querySelectorAll("video")) {
    video.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, width: 640, height: 360, right: 640, bottom: 360 });
    Object.defineProperty(video, "paused", { value: false });
  }
};

// One row per content script: how to turn it on/off and how to see it working.
const CASES = [
  {
    file: "content/darkmode.js", targets: ["chrome", "zen"], url: "https://example.com/",
    on: { darkmode_global: true }, off: { darkmode_global: false },
    applied: (w) => !w.document.documentElement.classList.contains("sl-dark-off"),
  },
  {
    file: "content/livecss.js", targets: ["chrome", "safari", "zen"], url: "https://example.com/",
    on: { "livecss_example.com": "p { color: red; }" }, off: { "livecss_example.com": "" },
    // Applied by the background (scripting.insertCSS), never as a page <style>.
    setup: (w) => fakePageCss(w),
    applied: (w) => w.__pageCss.livecss.join() === "p { color: red; }" && !w.document.getElementById("sl-livecss"),
    count: (w) => w.__pageCss.livecss.length,
  },
  {
    file: "content/xunhook.js", targets: ["chrome", "safari", "zen"], url: "https://x.com/home",
    on: { xunhook_enabled: true }, off: { xunhook_enabled: false },
    applied: (w) => !!w.document.getElementById("sl-xunhook"),
    count: (w) => w.document.querySelectorAll("#sl-xunhook").length,
  },
  {
    file: "content/unhook.js", targets: ["chrome", "safari", "zen"], url: "https://www.youtube.com/feed/subscriptions",
    on: { unhook_enabled: true }, off: { unhook_enabled: false },
    applied: (w) => !!w.document.getElementById("sl-unhook"),
    count: (w) => w.document.querySelectorAll("#sl-unhook").length,
  },
  {
    file: "content/xdim.js", targets: ["chrome"], url: "https://x.com/home",
    on: { xdim_enabled: true }, off: { xdim_enabled: false },
    applied: (w) => w.document.documentElement.classList.contains("x-dim-active") && !!w.document.getElementById("x-dim-base-ext"),
    count: (w) => w.document.querySelectorAll("#x-dim-base-ext").length,
  },
  {
    file: "content/xreply.js", targets: ["chrome"], url: "https://x.com/compose/post",
    on: { xreply_enabled: true }, off: { xreply_enabled: false },
    // Behavioural probe: a fresh "Who can reply?" picker gets the tighter audience selected.
    async applied(w) {
      const group = w.document.createElement("div");
      group.setAttribute("role", "radiogroup");
      group.innerHTML = '<label><span>Accounts you follow and who they follow</span><input type="radio" name="r"></label>';
      w.document.body.append(group);
      await settle(); await settle(); await settle();
      const checked = group.querySelector("input").checked;
      group.remove();
      await settle();
      return checked;
    },
  },
  {
    file: "content/jsonformat.js", targets: ["chrome", "safari"], url: "https://api.example.com/data",
    html: '<!doctype html><html><head></head><body><pre>{"a":[1,2,{"b":null}]}</pre></body></html>',
    on: { jsonformat_enabled: true }, off: { jsonformat_enabled: false },
    applied: (w) => !!w.document.querySelector(".sl-jf-wrap") && !!w.document.getElementById("sl-jsonformat"),
    count: (w) => w.document.querySelectorAll(".sl-jf-wrap").length,
  },
  {
    file: "content/vsc.js", targets: ["chrome", "safari", "zen"], url: "https://example.com/",
    html: "<!doctype html><html><head></head><body><video></video></body></html>", setup: videoSetup, scanMs: 260,
    on: { vsc_enabled: true }, off: { vsc_enabled: false },
    applied: (w) => w.document.querySelectorAll(".sl-vsc-controller").length === 1,
    count: (w) => w.document.querySelectorAll(".sl-vsc-controller").length,
  },
  {
    file: "content/gmaps.js", targets: ["chrome", "safari", "zen"], url: "https://www.google.com/search?q=Sofia", documentEnd: true,
    html: '<!doctype html><html><head></head><body><div class="beZ0tf"><a href="/a">All</a><a href="/b">Images</a></div></body></html>',
    on: { gmaps_enabled: true }, off: { gmaps_enabled: false },
    applied: (w) => w.document.querySelectorAll(".sl-maps-tab").length === 1,
    count: (w) => w.document.querySelectorAll(".sl-maps-tab").length,
  },
  {
    file: "content/viewimage.js", targets: ["chrome"], url: "https://www.google.com/search?tbm=isch&q=x", documentEnd: true,
    on: { viewimage_enabled: true }, off: { viewimage_enabled: false },
    applied: (w) => [...w.document.querySelectorAll("style")].some((style) => style.textContent.includes("sl-view-image")),
    count: (w) => [...w.document.querySelectorAll("style")].filter((style) => style.textContent.includes("sl-view-image")).length,
  },
];

for (const c of CASES) {
  const host = new URL(c.url).hostname;
  for (const target of c.targets) {
    for (const phase of c.documentEnd ? ["late"] : ["start", "late"]) {
      test(`${c.file} [${target}, injected ${phase === "start" ? "at document_start" : "after load"}]: idempotent, live enable/disable and pause`, async (t) => {
        const page = await inject(t, target, c.file, c.url, { html: c.html, data: { ...c.on }, phase, setup: c.setup });
        const { window, chrome, set } = page;
        const check = async (expected, label) => {
          if (c.scanMs) await wait(c.scanMs);
          assert.equal(await c.applied(window), expected, `${label} (${target}, ${phase})`);
          if (expected && c.count) assert.equal(c.count(window), 1, `${label}: exactly one instance`);
        };
        await page.finish();
        await check(true, "applied");

        // Double injection is a no-op: no second storage listener, no duplicates.
        const listeners = chrome.storage.onChanged.listeners.length;
        page.reinject();
        await settle(); await settle();
        assert.equal(chrome.storage.onChanged.listeners.length, listeners, "re-injection adds no listener");
        await check(true, "after re-injection");

        await set(c.off);
        await check(false, "disabled live");
        await set(c.on);
        await check(true, "re-enabled live");

        await set({ sl_paused_hosts: [host] });
        await check(false, "paused live");
        await set({ sl_paused_hosts: ["other.example"] });
        await check(true, "unpaused live");
      });
    }

    test(`${c.file} [${target}]: starts disabled and turns on live`, async (t) => {
      const page = await inject(t, target, c.file, c.url, { html: c.html, data: { ...c.off }, setup: c.setup });
      if (c.scanMs) await wait(c.scanMs);
      assert.equal(await c.applied(page.window), false, "off at start");
      await page.set(c.on);
      if (c.scanMs) await wait(c.scanMs);
      assert.equal(await c.applied(page.window), true, "on after the storage change");
    });
  }
}

// ── Dark mode ────────────────────────────────────────────────────────

const DARK_PAGE = "<!doctype html><html><head><style>body { background: #121212; color: #eee; }</style></head><body><p>Dark</p></body></html>";
const LIGHT_PAGE = "<!doctype html><html><head><style>body { background: #fafafa; color: #222; }</style></head><body><p>Light</p></body></html>";
const isOff = (page) => page.document.documentElement.classList.contains("sl-dark-off");

test("dark mode: already-dark pages are skipped after DOMContentLoaded; light pages never flash", async (t) => {
  for (const target of ["chrome", "zen"]) {
    const dark = await inject(t, target, "content/darkmode.js", "https://example.com/", { html: DARK_PAGE, data: { darkmode_global: true }, phase: "start" });
    assert.equal(isOff(dark), false, `${target}: inverted until the page can be measured`);
    await dark.finish();
    assert.equal(isOff(dark), true, `${target}: dark page left as it is`);

    const light = await inject(t, target, "content/darkmode.js", "https://example.com/", { html: LIGHT_PAGE, data: { darkmode_global: true }, phase: "start" });
    assert.equal(isOff(light), false, target);
    await light.finish();
    assert.equal(isOff(light), false, `${target}: light page stays inverted, class never toggled on`);

    // The skip setting is applied live.
    const live = await inject(t, target, "content/darkmode.js", "https://example.com/", { html: DARK_PAGE, data: { darkmode_global: true, darkmode_skip_dark_sites: false } });
    assert.equal(isOff(live), false, `${target}: skip disabled inverts dark pages too`);
    await live.set({ darkmode_skip_dark_sites: true });
    assert.equal(isOff(live), true, `${target}: skip enabled live`);
    await live.set({ darkmode_skip_dark_sites: false });
    assert.equal(isOff(live), false, `${target}: skip disabled live`);
  }
});

test("dark mode: the filter is off while something is fullscreen", async (t) => {
  for (const target of ["chrome", "zen"]) {
    const page = await inject(t, target, "content/darkmode.js", "https://example.com/", { html: LIGHT_PAGE, data: { darkmode_global: true } });
    const { document } = page;
    assert.equal(isOff(page), false, target);
    let fullscreen = null;
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreen });
    fullscreen = document.body;
    document.dispatchEvent(new page.window.Event("fullscreenchange"));
    assert.equal(isOff(page), true, `${target}: no page-wide filter over fullscreen video`);
    fullscreen = null;
    document.dispatchEvent(new page.window.Event("fullscreenchange"));
    assert.equal(isOff(page), false, `${target}: inverted again after leaving fullscreen`);
  }
});

test("dark mode: color-scheme dark and light text on a transparent page count as dark", async (t) => {
  const pages = [
    '<!doctype html><html><head><meta name="color-scheme" content="dark"></head><body>x</body></html>',
    '<!doctype html><html><head><style>:root { color-scheme: only dark; }</style></head><body>x</body></html>',
    "<!doctype html><html><head><style>body { color: #f0f0f0; }</style></head><body>x</body></html>",
    "<!doctype html><html><head><style>html { background: rgb(20 20 30); }</style></head><body>x</body></html>",
  ];
  for (const html of pages) {
    const page = await inject(t, "zen", "content/darkmode.js", "https://example.com/", { html, data: { darkmode_global: true } });
    assert.equal(isOff(page), true, html);
  }
  const light = await inject(t, "zen", "content/darkmode.js", "https://example.com/", {
    html: '<!doctype html><html><head><meta name="color-scheme" content="light dark"></head><body>x</body></html>',
    data: { darkmode_global: true },
  });
  assert.equal(isOff(light), false, "light dark on a light system is a light page");
});

test("dark mode: per-site switch overrides the global one, brightness is a CSS variable", async (t) => {
  const page = await inject(t, "chrome", "content/darkmode.js", "https://example.com/", { data: { darkmode_global: true, "darkmode_example.com": false } });
  const root = page.document.documentElement;
  assert.equal(isOff(page), true, "site off beats global on");
  await page.set({ darkmode_global: false, "darkmode_example.com": true });
  assert.equal(isOff(page), false, "site on beats global off");
  assert.equal(root.style.getPropertyValue("--sl-dark-brightness"), "", "100% needs no variable");
  await page.set({ darkmode_brightness: 80 });
  assert.equal(root.style.getPropertyValue("--sl-dark-brightness"), "0.8");
  await page.set({ darkmode_brightness: 115 });
  assert.equal(root.style.getPropertyValue("--sl-dark-brightness"), "1.15");
  await page.set({ darkmode_brightness: 100 });
  assert.equal(root.style.getPropertyValue("--sl-dark-brightness"), "");
  await page.set({ darkmode_brightness: 70, "darkmode_example.com": false });
  assert.equal(root.style.getPropertyValue("--sl-dark-brightness"), "", "no variable while off");
  // A page that rewrites <html class> does not undo the off marker.
  root.className = "page-owned";
  await settle();
  assert.equal(isOff(page), true);
});

test("dark mode: darkmode.css is shipped where dark mode is and inverts unless html.sl-dark-off", async () => {
  ensureBuilt();
  for (const target of ["chrome", "zen"]) {
    const css = readDist(target, "content/darkmode.css");
    assert.match(css, /html:not\(\.sl-dark-off\)\s*\{[^}]*filter:\s*invert\(1\) hue-rotate\(180deg\) brightness\(var\(--sl-dark-brightness, 1\)\)/);
    assert.doesNotMatch(css, /-webkit-|@-moz-document/, "no engine-specific CSS");
    const context = {};
    new Function("globalThis", readDist(target, "background/content-table.js"))(context);
    const row = context.HolsterContentTable.find((entry) => entry.id === "darkmode");
    assert.deepEqual([...row.css], ["content/darkmode.css"], target);
  }
  const source = readDist("zen", "content/darkmode.js");
  assert.doesNotMatch(source, /chrome\.(tabs|scripting|runtime\.onMessage)/, "no privileged or Chrome-only API in the content script");
});

// ── Cookie consent ───────────────────────────────────────────────────

const CONSENT_PAGE = '<!doctype html><html><head></head><body><div id="cookie-banner"><button id="onetrust-reject-all-handler">Reject</button><button id="accept">Accept</button></div></body></html>';

// nocookie.js with captured timers; `recognized` controls whether the reject button is visible.
async function consentPage(t, target, data, { recognized = false } = {}) {
  const timers = [];
  const counts = { accepted: 0, rejected: 0 };
  const page = await inject(t, target, "content/nocookie.js", "https://example.com/", {
    html: CONSENT_PAGE, data,
    setup(w) {
      w.setTimeout = (fn) => (timers.push(fn), timers.length);
      w.clearTimeout = () => {};
      w.document.getElementById("accept").onclick = () => counts.accepted++;
      const reject = w.document.getElementById("onetrust-reject-all-handler");
      reject.onclick = () => counts.rejected++;
      Object.defineProperty(reject, "offsetParent", { get: () => (recognized ? w.document.body : null) });
      fakePageCss(w);
    },
  });
  const run = () => timers.splice(0).forEach((fn) => fn());
  // The hiding sheet is inserted by the background; nothing lands in the page's DOM.
  const hidden = async () => {
    await settle();
    assert.equal(page.document.getElementById("sl-nocookie"), null);
    assert.equal(page.document.querySelectorAll("style").length, 0);
    return page.window.__pageCss.nocookie;
  };
  return { ...page, timers, counts, run, hidden };
}

test("nocookie: normal mode hides unrecognized banners, reject-only never does, switched live", async (t) => {
  for (const target of ["chrome", "safari"]) {
    const page = await consentPage(t, target, {});
    page.run();
    assert.equal(await page.hidden(), true, `${target}: normal mode falls back to hiding`);
    await page.set({ nocookie_reject_only: true });
    assert.equal(await page.hidden(), false, `${target}: reject-only removes the hiding CSS at once`);
    page.run();
    assert.equal(await page.hidden(), false, `${target}: and never hides again`);
    await page.set({ nocookie_reject_only: false });
    page.run();
    assert.equal(await page.hidden(), true, `${target}: normal mode again`);
    await page.set({ sl_paused_hosts: ["example.com"] });
    assert.equal(await page.hidden(), false, `${target}: pause removes it`);
    assert.equal(page.counts.accepted, 0);
  }
  const zen = await consentPage(t, "zen", { nocookie_reject_only: false });
  zen.run();
  assert.equal(await zen.hidden(), false, "Zen is always reject-only");
});

test("nocookie: canceled checks and stale timers cannot click or hide a banner", async t => {
  for (const target of ["chrome", "safari", "zen"]) {
    const page = await consentPage(t, target, {}, { recognized: true });
    await page.set({ nocookie_enabled: false });
    page.run(); // clearTimeout is intentionally stubbed out
    assert.deepEqual(page.counts, { accepted: 0, rejected: 0 });
    assert.equal(await page.hidden(), false);
    await page.set({ nocookie_enabled: true });
    page.run();
    assert.deepEqual(page.counts, { accepted: 0, rejected: 1 });
  }
});

test("nocookie: the fallback only messages the background when a hiding selector matches", async (t) => {
  for (const target of ["chrome", "safari"]) {
    const page = await consentPage(t, target, {});
    const banner = page.document.getElementById("cookie-banner");
    banner.remove();
    page.run(); // 5 s check: nothing found, one later look is scheduled
    assert.equal(page.timers.length, 1, `${target}: one late re-check`);
    page.run(); // late re-check: still no banner
    assert.equal(page.timers.length, 0, `${target}: no further checks`);
    assert.equal(await page.hidden(), false);
    assert.equal(page.window.__pageCss.messages.length, 0, target);

    // A consent tool that appears after the 5 s check is still handled.
    const late = await consentPage(t, target, {});
    const lateBanner = late.document.getElementById("cookie-banner");
    lateBanner.remove();
    late.run();
    late.document.body.append(lateBanner);
    late.run();
    assert.equal(await late.hidden(), true, `${target}: late banner hidden`);

    await page.set({ nocookie_enabled: false });
    await page.set({ nocookie_enabled: true });
    const unrecognized = page.document.createElement("div");
    unrecognized.dataset.testid = "cookie-consent";
    page.document.body.append(unrecognized);
    page.run();
    assert.equal(await page.hidden(), true);
    assert.deepEqual(page.window.__pageCss.messages, ["nocookie:css"], target);
  }
});

test("nocookie: enabled live, rejects recognized banners, re-injection does not double the work", async (t) => {
  for (const target of ["chrome", "safari", "zen"]) {
    const page = await consentPage(t, target, { nocookie_enabled: false }, { recognized: true });
    assert.equal(page.timers.length, 0, `${target}: nothing scheduled while off`);
    await page.set({ nocookie_enabled: true });
    const scheduled = page.timers.length;
    assert.ok(scheduled > 0, target);
    page.reinject();
    await settle();
    assert.equal(page.timers.length, scheduled, `${target}: second injection is a no-op`);
    page.run();
    assert.ok(page.counts.rejected > 0, target);
    assert.equal(page.counts.accepted, 0, target);
    await page.set({ nocookie_enabled: false });
    assert.equal(page.timers.length, 0, `${target}: disabling schedules nothing`);
  }
});

// ── Live CSS ─────────────────────────────────────────────────────────

test("livecss: asks the background to apply the CSS and puts nothing in the page", async (t) => {
  const page = await inject(t, "chrome", "content/livecss.js", "https://example.com/", {
    data: { "livecss_example.com": "p { color: red; }" }, setup: (w) => fakePageCss(w),
  });
  assert.deepEqual(page.window.__pageCss.livecss, ["p { color: red; }"]);
  assert.equal(page.document.querySelectorAll("style").length, 0, "no <style> for the page to read");
  await page.set({ "livecss_example.com": "p { color: blue; }" });
  assert.deepEqual(page.window.__pageCss.livecss, ["p { color: blue; }"]);
  await page.set({ "livecss_other.example": "p {}" });
  assert.equal(page.window.__pageCss.messages.length, 2, "other hosts' CSS sends nothing");
});

test("livecss fallback: after an unsuccessful background response, <style> works without <head> and follows edits", async (t) => {
  for (const target of ["chrome", "safari", "zen"]) {
    const page = await inject(t, target, "content/livecss.js", "https://example.com/", {
      data: { "livecss_example.com": "p { color: red; }" }, phase: "start",
      setup(w) { w.chrome.runtime.sendMessage = async () => ({ ok: false }); },
    });
    const style = () => page.document.getElementById("sl-livecss");
    assert.equal(page.document.head, null);
    assert.equal(style().parentNode, page.document.documentElement, `${target}: created under <html>`);
    await page.finish();
    assert.equal(style().parentNode, page.document.head, `${target}: moved into <head>`);
    assert.equal(page.document.head.lastElementChild, style(), `${target}: after the page's own styles`);
    await page.set({ "livecss_example.com": "p { color: blue; }" });
    assert.equal(style().textContent, "p { color: blue; }", target);
    await page.chrome.storage.local.remove("livecss_example.com");
    await settle(); await settle();
    assert.equal(style(), null, `${target}: removed with the key`);
    await page.set({ "livecss_other.example": "p { color: green; }" });
    assert.equal(style(), null, `${target}: other hosts' CSS is ignored`);
  }
});

test("livecss fallback: a rejected Safari message uses a style element until background insertion succeeds", async (t) => {
  let insertionSucceeds = false;
  const key = "livecss_example.com";
  const page = await inject(t, "safari", "content/livecss.js", "https://example.com/", {
    data: { [key]: "p { color: red; }" },
    setup(w) {
      w.chrome.runtime.sendMessage = async () => {
        if (!insertionSucceeds) throw new Error("Could not contact the background");
        return { ok: true, applied: true };
      };
    },
  });
  assert.equal(page.document.getElementById("sl-livecss")?.textContent, "p { color: red; }");
  insertionSucceeds = true;
  await page.set({ [key]: "p { color: blue; }" });
  assert.equal(page.document.getElementById("sl-livecss"), null);
});

// ── JSON formatter ───────────────────────────────────────────────────

test("jsonformat: renders markup in keys and values as text and keeps nested toggles", async (t) => {
  const key = "<img src=x onerror=alert(1)>";
  const value = "</span><script>x</script>";
  const data = { [key]: [value, true, null, 12, {}, []] };
  const page = await inject(t, "safari", "content/jsonformat.js", "https://api.example.com/hostile", {
    html: "<!doctype html><html><head></head><body><pre></pre></body></html>",
    setup(w) { w.document.querySelector("pre").textContent = JSON.stringify(data); },
  });
  const wrap = page.document.querySelector(".sl-jf-wrap");
  assert.equal(page.document.querySelector("img, script"), null);
  assert.equal(wrap.querySelector(".sl-jf-key").textContent, JSON.stringify(key));
  assert.equal(wrap.querySelector(".sl-jf-string").textContent, JSON.stringify(value));
  assert.equal(wrap.textContent.replaceAll("...", ""), JSON.stringify(data, null, 2));

  const [, nested] = wrap.querySelectorAll(".sl-jf-toggle");
  const contents = nested.nextElementSibling;
  const ellipsis = contents.nextElementSibling;
  nested.click();
  assert.equal(nested.dataset.collapsed, "true");
  assert.equal(contents.style.display, "none");
  assert.equal(ellipsis.style.display, "inline");
  const collapseAll = page.document.querySelector(".sl-jf-toolbar button:nth-child(2)");
  collapseAll.click();
  assert.equal(wrap.querySelectorAll('.sl-jf-toggle[data-collapsed="true"]').length, 2);
  collapseAll.click();
  assert.equal(nested.dataset.collapsed, "false");
  assert.equal(contents.style.display, "");
  assert.equal(ellipsis.style.display, "none");
});

test("jsonformat: restores the original page when turned off and keeps its limits", async (t) => {
  const page = await inject(t, "chrome", "content/jsonformat.js", "https://api.example.com/x", {
    html: '<!doctype html><html><head></head><body><pre>{"k":"&lt;img src=x onerror=alert(1)&gt;"}</pre></body></html>',
  });
  assert.ok(page.document.querySelector(".sl-jf-wrap"));
  assert.equal(page.document.querySelector(".sl-jf-wrap img"), null, "values are escaped");
  await page.set({ jsonformat_enabled: false });
  assert.equal(page.document.body.children.length, 1);
  assert.equal(page.document.body.firstElementChild.tagName, "PRE");
  assert.equal(page.document.body.firstElementChild.textContent, '{"k":"<img src=x onerror=alert(1)>"}');

  const deep = "[".repeat(150) + "]".repeat(150);
  const nested = await inject(t, "safari", "content/jsonformat.js", "https://api.example.com/deep", {
    html: `<!doctype html><html><head></head><body><pre>${deep}</pre></body></html>`,
  });
  assert.match(nested.document.querySelector(".sl-jf-wrap").textContent, /\[depth limit\]/);

  const huge = `{"a":"${"x".repeat(1_000_001)}"}`;
  const big = await inject(t, "chrome", "content/jsonformat.js", "https://api.example.com/big", {
    html: `<!doctype html><html><head></head><body><pre>${huge}</pre></body></html>`,
  });
  assert.equal(big.document.querySelector(".sl-jf-wrap"), null, "over 1 MB stays raw");

  const html = await inject(t, "chrome", "content/jsonformat.js", "https://example.com/", { html: BLANK });
  assert.equal(html.document.querySelector(".sl-jf-wrap"), null, "HTML pages are never touched");
});

test("jsonformat: numbers and repeated keys stay exactly as the page sent them", async (t) => {
  const source = String.raw`{"id":1234567890123456789,"price":1.10,"big":1e400,"zero":-0,"a":1,"a":2,"s":"caf\u00e9 \"q\" , [x]","e":[],"o":{}}`;
  const page = await inject(t, "chrome", "content/jsonformat.js", "https://api.example.com/ids", {
    html: `<!doctype html><html><head></head><body><pre></pre></body></html>`,
    setup: (window) => {
      window.document.querySelector("pre").textContent = source;
      window.navigator.clipboard = { writeText: async (text) => { window.copied = text; } };
    },
  });
  const { document } = page.window;
  const expected = [
    "{", '  "id": 1234567890123456789,', '  "price": 1.10,', '  "big": 1e400,', '  "zero": -0,', '  "a": 1,', '  "a": 2,',
    '  "s": "café \\"q\\" , [x]",', '  "e": [],', '  "o": {}', "}",
  ].join("\n");
  const wrap = document.querySelector(".sl-jf-wrap").cloneNode(true);
  for (const node of wrap.querySelectorAll(".sl-jf-ellipsis")) node.remove();
  assert.equal(wrap.textContent, expected);
  document.querySelector(".sl-jf-toolbar button").click();
  await settle();
  assert.equal(page.window.copied, expected, "Copy keeps them too");
});

test("jsonformat: Copy keeps extremely nested data without growing it out of proportion", async (t) => {
  const depth = 20_000;
  const source = "[".repeat(depth) + "1.10" + "]".repeat(depth);
  const page = await inject(t, "chrome", "content/jsonformat.js", "https://api.example.com/nested", {
    html: `<!doctype html><html><head></head><body><pre>${source}</pre></body></html>`,
    setup: (window) => { window.navigator.clipboard = { writeText: async (text) => { window.copied = text; } }; },
  });
  page.window.document.querySelector(".sl-jf-toolbar button").click();
  await settle();
  assert.equal(page.window.copied.replace(/\s/g, ""), source);
  assert.ok(page.window.copied.length < 10_000_000, `${page.window.copied.length} characters`);
});

test("jsonformat: brackets fold from the keyboard", async (t) => {
  const page = await inject(t, "chrome", "content/jsonformat.js", "https://api.example.com/k", {
    html: `<!doctype html><html><head></head><body><pre>{"a":[1,2]}</pre></body></html>`,
  });
  const { document, KeyboardEvent } = page.window;
  const toggle = document.querySelectorAll(".sl-jf-toggle")[1];
  assert.equal(toggle.getAttribute("role"), "button");
  assert.equal(toggle.getAttribute("aria-label"), "Array, 2 entries");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(toggle.nextElementSibling.style.display, "none");
  toggle.nextElementSibling.nextElementSibling.click();
  assert.equal(toggle.getAttribute("aria-expanded"), "true", "clicking the dots opens it again");
});

test("jsonformat: the Raw button wins until the formatter is switched off and on again", async (t) => {
  const page = await inject(t, "chrome", "content/jsonformat.js", "https://api.example.com/x", {
    html: '<!doctype html><html><head></head><body><pre>{"a":1}</pre></body></html>',
  });
  [...page.document.querySelectorAll(".sl-jf-toolbar button")].find((b) => b.textContent === "Raw").click();
  assert.equal(page.document.querySelector(".sl-jf-wrap"), null);
  assert.equal(page.document.body.firstElementChild.tagName, "PRE");
  await page.set({ sl_paused_hosts: [] });
  assert.equal(page.document.querySelector(".sl-jf-wrap"), null, "an unrelated change keeps the raw view");
  await page.set({ jsonformat_enabled: false });
  await page.set({ jsonformat_enabled: true });
  assert.ok(page.document.querySelector(".sl-jf-wrap"));
});

// ── X Dim ────────────────────────────────────────────────────────────

test("xdim: theme and hue change live, nothing is written to website storage", async (t) => {
  const page = await inject(t, "chrome", "content/xdim.js", "https://x.com/home", { data: { xdim_enabled: true } });
  const css = () => page.document.getElementById("x-dim-base-ext").textContent;
  assert.match(css(), /hsl\(210, 34%, 13%\)/);
  await page.set({ xdim_theme: "jade" });
  assert.match(css(), /hsl\(150, 34%, 13%\)/);
  await page.set({ xdim_theme: "custom", xdim_customHue: 42 });
  assert.match(css(), /hsl\(42, 34%, 13%\)/);
  assert.equal(page.window.localStorage.length, 0);
  assert.equal(page.window.sessionStorage.length, 0);
  await page.set({ xdim_enabled: false });
  assert.equal(page.document.querySelector('meta[name="theme-color"]'), null, "the theme-color meta it created is removed");
});

test("xdim: follows X's own theme from html[data-theme] and from the older body.LightsOut", async (t) => {
  const url = "https://x.com/home";
  const file = "content/xdim.js";
  const html = (theme) => `<!doctype html><html data-theme="${theme}"><head></head><body></body></html>`;
  const dimmed = (page) => page.document.documentElement.classList.contains("x-dim-active");
  const setTheme = async (page, theme) => {
    page.document.documentElement.setAttribute("data-theme", theme);
    await settle();
  };
  const system = (dark) => (w) => { w.matchMedia = () => ({ matches: dark }); };

  const page = await inject(t, "chrome", file, url, { html: html("dark"), data: { xdim_enabled: true } });
  assert.equal(dimmed(page), true, "dark");
  await setTheme(page, "light");
  assert.equal(dimmed(page), false, "switched to light");
  assert.equal(page.document.querySelector('meta[name="theme-color"]'), null, "theme-color restored");
  page.document.body.append(page.document.createElement("div"));
  await settle();
  assert.equal(dimmed(page), false, "new content does not bring it back");
  await setTheme(page, "dark");
  assert.equal(dimmed(page), true, "switched back to dark");

  // Switched on from the popup while X is light: waits for the dark theme.
  const light = await inject(t, "chrome", file, url, { html: html("light"), data: { xdim_enabled: false } });
  await light.set({ xdim_enabled: true });
  assert.equal(dimmed(light), false, "light X is left alone");
  await setTheme(light, "dark");
  assert.equal(dimmed(light), true);

  // At document_start X has not set its theme yet: the system theme decides until it does.
  const early = await inject(t, "chrome", file, url, { data: { xdim_enabled: true }, phase: "start", setup: system(false) });
  await early.finish();
  assert.equal(dimmed(early), false, "light system, theme unknown");
  await setTheme(early, "dark");
  assert.equal(dimmed(early), true, "dark X on a light system");
  const earlyDark = await inject(t, "chrome", file, url, { data: { xdim_enabled: true }, phase: "start", setup: system(true) });
  assert.equal(dimmed(earlyDark), true, "dark system, theme unknown");
  await earlyDark.finish();
  await setTheme(earlyDark, "light");
  assert.equal(dimmed(earlyDark), false, "light X on a dark system");

  const older = await inject(t, "chrome", file, url, {
    html: '<!doctype html><html><head></head><body class="LightsOut"></body></html>', data: { xdim_enabled: true },
  });
  assert.equal(dimmed(older), true, "LightsOut");
  older.document.body.className = "";
  await settle();
  assert.equal(dimmed(older), false, "LightsOut removed");
});

test("xdim: inline black surfaces are matched by CSS; only .jf-element is inspected", async (t) => {
  const html = '<!doctype html><html><head><style>.jf-element.black { background-color: rgb(0, 0, 0); }</style></head><body class="LightsOut">' +
    '<div id="inline" style="background-color: rgb(0, 0, 0);"></div><div id="half" style="background-color: rgba(0, 0, 0, 0.5);"></div>' +
    '<div id="elevated" style="background-color: rgb(24, 24, 27);"></div><div id="jf" class="jf-element black"></div></body></html>';
  const page = await inject(t, "chrome", "content/xdim.js", "https://x.com/home", { html, data: { xdim_enabled: true } });
  await wait(50);
  const { document } = page;
  const css = document.getElementById("x-dim-base-ext").textContent;
  const rule = (pattern) => css.match(pattern)[1].trim();
  // The selectors of the dim and elevated rules, as the browser would match them.
  const dimSelector = rule(/([^{}]*?),\s*html\.x-dim-active \.xdm-dimmed \{/);
  const elevatedSelector = rule(/([^{}]*?),\s*html\.x-dim-active \.xdm-dimmed-elevated \{/);
  assert.ok(document.getElementById("inline").matches(dimSelector));
  assert.equal(document.getElementById("half").matches(dimSelector), false);
  assert.ok(document.getElementById("elevated").matches(elevatedSelector));
  // No JS marking for inline surfaces; the stylesheet-coloured .jf-element is marked.
  assert.equal(document.getElementById("inline").className, "");
  assert.ok(document.getElementById("jf").classList.contains("xdm-dimmed"));
});

// ── Static guarantees ────────────────────────────────────────────────

test("content scripts start with the once guard and never listen for popup messages", () => {
  ensureBuilt();
  for (const file of ["darkmode", "gmaps", "jsonformat", "livecss", "nocookie", "unhook", "viewimage", "vsc", "xdim", "xreply", "xunhook"]) {
    const source = readDist("chrome", `content/${file}.js`);
    assert.match(source, /HolsterContent\.once\("\w+"\)\) return;/, file);
    assert.match(source, /HolsterContent\.watch\(/, file);
    assert.doesNotMatch(source, /runtime\.onMessage|storage\.onChanged|storage\.local\.get|target === "zen" *\) *\{?\s*chrome\.storage/, file);
  }
});
