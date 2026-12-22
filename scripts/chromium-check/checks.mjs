// The checks scripts/chromium-check runs against the built Chrome edition in a
// real Chromium browser. Each returns through `check(name, ok, detail)`.
// The limit check runs last: it leaves a visit limit on site.test.

export async function runChecks(b, { site, check }) {
  // A section that throws fails as a whole; the next one still runs.
  const section = async (name, body) => {
    try {
      await body();
    } catch (error) {
      check(`${name}: ran to the end`, false, error.message.split("\n")[0]);
    }
  };
  const sleep = b.sleep;
  const sw = await b.worker();
  const ext = sw.extensionId;
  const set = (items) => sw.eval(`chrome.storage.local.set(${JSON.stringify(items)})`);
  const remove = (keys) => sw.eval(`chrome.storage.local.remove(${JSON.stringify(keys)})`);
  const url = (path) => `${site}${path}`;

  // Background state after install.
  const state = await sw.eval(`(async () => ({
    apis: [typeof chrome.cookies, typeof chrome.webRequest, typeof chrome.contentSettings],
    registered: (await chrome.scripting.getRegisteredContentScripts()).map((r) => r.id),
    synced: (await chrome.storage.session.get("content_registry_synced")).content_registry_synced,
  }))()`);
  check("background: cookies, webRequest and contentSettings absent until granted", state.apis.every((t) => t === "undefined"), state.apis.join());
  check("background: default page tools registered, session marked synced", state.registered.includes("holster-speed") && !!state.synced,
    `${state.registered.join(",")} · ${state.synced}`);

  // Warm-up: in a browser that has just started, the first page can be committed
  // before the extension's content scripts are ready. Load pages until they are.
  {
    const warm = await b.page(url("/plain?warmup"));
    for (let i = 0; i < 3; i++) {
      try {
        await warm.evalIsolated(ext, "true");
        break;
      } catch {
        await warm.go(url(`/plain?warmup=${i}`));
      }
    }
    await warm.close();
  }

  // Count tracker requests and storage writes seen by the background.
  await sw.eval(`(() => {
    if (globalThis.__probe) return;
    globalThis.__probe = { codes: {}, writes: 0 };
    chrome.runtime.onMessage.addListener((m) => { if (m?.namespace) __probe.codes[m.code] = (__probe.codes[m.code] || 0) + 1; });
    chrome.storage.onChanged.addListener((changes, area) => { if (area === "local") __probe.writes += 1; });
  })()`);
  const probe = () => sw.eval("JSON.parse(JSON.stringify(__probe))");
  const resetProbe = () => sw.eval("__probe.codes = {}; __probe.writes = 0;");

  // ── Idle page ──
  await section("Idle page", async () => {
    const p = await b.page(url("/plain"));
    await sleep(800);
    const doc = await p.eval(`({ styles: document.querySelectorAll("style").length, flag: !!document.querySelector('[id^="__TIMER_INJECTION_FLAG__"]') })`);
    check("idle: no <style> added to a page without video", doc.styles === 0, JSON.stringify(doc));
    check("idle: no extension-ID marker in the page", !doc.flag);
    const world = await p.evalIsolated(ext, `({ content: typeof HolsterContent, tracker: globalThis.__holsterTrackerInjected === true })`);
    check("idle: tracker marks injection in its own isolated world", world.content === "object" && world.tracker, JSON.stringify(world));
    const { result } = await b.send("Runtime.evaluate", { expression: "window" }, p.sessionId);
    const { listeners } = await b.send("DOMDebugger.getEventListeners", { objectId: result.objectId }, p.sessionId);
    const types = listeners.map((l) => l.type);
    check("idle: no scroll or resize listeners", !types.includes("resize") && !types.includes("scroll"), types.join(",") || "none");
    await p.close();
  });

  // ── Video speed ──
  await section("Video speed", async () => {
    const p = await b.page(url("/video-late"));
    await p.eval(`document.getElementById("slot").innerHTML = '<video id=v controls width=640 height=360 src="/none.webm"></video>'`);
    await sleep(900);
    check("video: a player added later gets its badge", (await p.eval(`document.querySelectorAll(".sl-vsc-controller").length`)) === 1);
    await p.eval(`document.getElementById("v").remove()`);
    await sleep(700);
    check("video: the badge goes with the player", (await p.eval(`document.querySelectorAll(".sl-vsc-controller").length`)) === 0);
    await p.close();

    const o = await b.page(url("/video-offscreen"));
    await sleep(900);
    const before = await o.eval(`document.querySelectorAll(".sl-vsc-controller").length`);
    await o.eval(`document.getElementById("v").scrollIntoView()`);
    await sleep(900);
    const after = await o.eval(`document.querySelectorAll(".sl-vsc-controller").length`);
    check("video: an off-screen player gets its badge when scrolled into view", before === 0 && after === 1, `before ${before}, after ${after}`);
    await o.close();

    const f = await b.page(url("/frames"));
    await sleep(1000);
    const styles = await f.eval(`[...document.querySelectorAll("iframe")].reduce((n, x) => n + x.contentDocument.querySelectorAll("style").length, 0)`);
    check("video: nothing added to 8 iframes without video", styles === 0, `styles ${styles}`);
    await f.close();
  });

  // ── Live CSS ──
  await section("Live CSS", async () => {
    const color = (p) => p.eval(`getComputedStyle(document.getElementById("h")).color`);
    await set({ "livecss_site.test": "#h { color: rgb(255, 0, 0) !important; }" });
    await sleep(800);
    const p = await b.page(url("/css"));
    await sleep(800);
    const first = await p.eval(`({ styles: document.querySelectorAll("style").length, sheets: document.styleSheets.length })`);
    check("livecss: applied on a page whose CSP forbids inline styles", (await color(p)) === "rgb(255, 0, 0)");
    check("livecss: invisible to the page (no <style>, no document stylesheet)", first.styles === 0 && first.sheets === 0, JSON.stringify(first));
    await set({ "livecss_site.test": "#h { color: rgb(0, 0, 255) !important; }" });
    await sleep(800);
    check("livecss: edits replace the sheet live", (await color(p)) === "rgb(0, 0, 255)");
    await set({ sl_paused_hosts: ["site.test"] });
    await sleep(900);
    check("livecss: pausing the site removes it", (await color(p)) === "rgb(0, 0, 0)");
    await set({ sl_paused_hosts: [] });
    await sleep(900);
    check("livecss: unpausing applies it again", (await color(p)) === "rgb(0, 0, 255)");
    await p.go(url("/css?again"));
    await sleep(800);
    check("livecss: re-applied after a navigation", (await color(p)) === "rgb(0, 0, 255)");
    await remove(["livecss_site.test"]);
    await sleep(900);
    check("livecss: clearing the CSS removes it", (await color(p)) === "rgb(0, 0, 0)");
    await p.close();
  });

  // ── Cookie banner fallback ──
  await section("Cookie banner fallback", async () => {
    const p = await b.page(url("/banner"));
    const before = await p.eval(`getComputedStyle(document.getElementById("cookie-banner")).display`);
    await sleep(5800);
    const after = await p.eval(`({ display: getComputedStyle(document.getElementById("cookie-banner")).display, styles: document.querySelectorAll("style").length })`);
    check("banner: an unrecognized banner is hidden after the reject attempts", before !== "none" && after.display === "none", `${before} → ${after.display}`);
    check("banner: the hiding CSS is not in the page's DOM", after.styles === 0);
    await p.close();
  });

  // ── Time tracker ──
  await section("Time tracker", async () => {
    const p = await b.page(url("/plain"));
    const ask = (code, data) => p.evalIsolated(ext, `new Promise((resolve) => chrome.runtime.sendMessage({ namespace: "holster-time-tracker", code: ${JSON.stringify(code)}, data: ${JSON.stringify(data)} }, resolve))`);
    check("tracker: content scripts may read options", (await ask("option.get"))?.code === "success");
    const denied = [await ask("option.set", { displayBadgeText: false }), await ask("stat.batchDelete", []), await ask("immigration.import", {})];
    check("tracker: content scripts may not change options, delete or import", denied.every((r) => r?.code === "fail"), denied[0]?.msg);

    const fixed = await p.eval(`(async () => {
      const load = (path) => fetch("chrome-extension://${ext}/" + path, { mode: "no-cors" }).then(() => "loaded", () => "blocked");
      return [await load("time-tracker/static/limit.html"), await load("time-tracker/static/app.html"), await load("time-tracker/background.js"), await load("popup.html")];
    })()`);
    check("tracker: no extension file is reachable at its fixed-ID URL", fixed.every((r) => r === "blocked"), fixed.join(","));
    const dynamicUrl = await p.evalIsolated(ext, `chrome.runtime.getURL("time-tracker/static/limit.html")`);
    const dynamic = await p.eval(`fetch(${JSON.stringify(dynamicUrl)}, { mode: "no-cors" }).then(() => "loaded", () => "blocked")`);
    check("tracker: the limit overlay loads through its per-session URL", dynamic === "loaded" && !dynamicUrl.includes(ext), dynamicUrl);

    await resetProbe();
    await p.eval(`history.pushState({}, "", "/plain?route=2")`);
    await sleep(400);
    check("tracker: a pushState route change is seen without polling", ((await probe()).codes["site.current"] || 0) >= 1);

    await b.send("Page.bringToFront", {}, p.sessionId);
    await b.send("Emulation.setFocusEmulationEnabled", { enabled: true }, p.sessionId);
    await resetProbe();
    await sleep(12500);
    const seen = await probe();
    const reports = seen.codes["track.time"] || 0;
    check("tracker: a visible tab reports every ~5 s, not every second", reports >= 1 && reports <= 3,
      `${reports} reports, ${seen.writes} storage.local writes in 12.5 s`);
    await p.close();
  });

  // ── Dark mode ──
  await section("Dark mode", async () => {
    await set({ darkmode_global: true });
    await sleep(900);
    const p = await b.page(url("/plain"));
    await sleep(800);
    const on = await p.eval(`getComputedStyle(document.documentElement).filter`);
    await b.send("Page.bringToFront", {}, p.sessionId);
    await p.eval(`document.documentElement.requestFullscreen()`, { userGesture: true });
    await sleep(600);
    const full = await p.eval(`({ fullscreen: !!document.fullscreenElement, filter: getComputedStyle(document.documentElement).filter })`);
    await p.eval(`document.exitFullscreen()`);
    await sleep(600);
    const back = await p.eval(`getComputedStyle(document.documentElement).filter`);
    check("darkmode: the page is inverted", on.includes("invert"), on);
    check("darkmode: no filter while fullscreen, back after",
      full.fullscreen ? full.filter === "none" && back.includes("invert") : "skip", JSON.stringify(full));
    await set({ darkmode_global: false });
    await p.close();
  });

  // ── Popup (toolbar popup over a website) ──
  await section("Popup", async () => {
    const pageTab = await b.page(url("/plain"));
    await b.send("Page.bringToFront", {}, pageTab.sessionId);
    await sleep(400);
    // The throwaway profile is a new installation, so the popup would open on Welcome.
    const firstRun = await sw.eval(`chrome.storage.local.get("first_run_pending")`);
    check("popup: a new installation opens on Welcome", firstRun.first_run_pending === true, JSON.stringify(firstRun));
    await remove(["first_run_pending"]);
    await set({ last_tab: "jstoggle" });
    await sw.eval("chrome.action.openPopup()").catch(() => {});
    let target;
    for (let i = 0; i < 20 && !target; i++) {
      await sleep(250);
      target = (await b.targets()).find((t) => t.type === "page" && t.url.endsWith("/popup.html"));
    }
    if (!target) {
      // Headless browsers have no toolbar to open the popup from.
      check("popup: toolbar popup over a website", "skip", "action.openPopup is not available here (headless); run with --headed");
    } else {
      const session = await b.attach(target.targetId);
      await sleep(700);
      const size = await b.evaluate(session, "({ width: innerWidth, height: innerHeight })");
      check("popup: toolbar opens at usable dimensions", size.width >= 375 && size.height >= 350, JSON.stringify(size));
      const js = await b.evaluate(session, `({ host: document.getElementById("jsHostLabel").textContent, status: document.getElementById("jsStatus").textContent, enabled: !document.getElementById("jsToggle").disabled })`);
      check("popup: JavaScript page waits for its permission on first use", js.host === "site.test" && js.status === "Asks for permission on first use" && js.enabled, JSON.stringify(js));
      const pages = await b.evaluate(session, `(async () => {
        const open = async (id) => { document.querySelector('#nav button[data-page="' + id + '"]').click(); await new Promise((r) => setTimeout(r, 400)); };
        await open("redirects");
        const redirects = document.getElementById("redirectChain").textContent;
        await open("cookies");
        return { redirects, cookies: document.getElementById("cookieList").textContent,
          granted: await chrome.permissions.contains({ permissions: ["cookies", "webRequest", "contentSettings"] }) };
      })()`);
      check("popup: Redirects explains tracing is off until allowed", /Redirect tracing is off/.test(pages.redirects));
      check("popup: Cookies explains access is needed", /allow/i.test(pages.cookies));
      check("popup: nothing is granted without a user gesture", pages.granted === false);
      await b.send("Target.closeTarget", { targetId: target.targetId }).catch(() => {});
    }
    await pageTab.close();
  });

  // ── Tracker script on demand ──
  // Paused tracking with no limit rule or focus session unregisters the
  // tracker's script; a focus session brings it back into open tabs, and
  // resuming tracking never starts a second tracker in a tab that has one.
  await section("Tracker on demand", async () => {
    const registered = () => sw.eval(`chrome.scripting.getRegisteredContentScripts().then((list) => list.some((r) => r.id === "holster-tracker"))`);
    const hasTracker = (p) => p.evalIsolated(ext, "globalThis.__holsterTrackerInjected === true");
    const before = await b.page(url("/plain?gate=before"));
    await sleep(600);
    await set({ __holster_tt4b_paused: true });
    await sleep(600);
    const off = await registered();
    const paused = await b.page(url("/plain?gate=paused"));
    await sleep(800);
    const pausedTracker = await hasTracker(paused);
    check("on demand: paused tracking unregisters the tracker, new pages load without it", !off && !pausedTracker,
      `registered ${off}, page has tracker ${pausedTracker}`);

    const dash = await b.page(`chrome-extension://${ext}/time-tracker/static/app.html`);
    const focus = (data) => dash.eval(`new Promise((resolve) => chrome.runtime.sendMessage({ namespace: "holster-time-tracker", code: "focus.action", data: ${JSON.stringify(data)} }, resolve))`);
    const started = await focus({ action: "start", config: { method: "focus", policy: "block", cond: [], duration: 1500, allowDelay: true } });
    await sleep(800);
    const during = { registered: await registered(), injected: await hasTracker(paused),
      flag: (await sw.eval(`chrome.storage.local.get("__holster_tt4b_focus_active")`)).__holster_tt4b_focus_active };
    check("on demand: a focus session registers it and injects it into open tabs", started?.code === "success" && during.registered &&
      during.injected && during.flag === true, JSON.stringify(during));
    await focus("stop");
    await sleep(800);
    const after = await registered();
    check("on demand: stopping the session unregisters it again", !after, `registered ${after}`);
    await dash.close();
    await paused.close();

    await set({ __holster_tt4b_paused: false });
    await sleep(800);
    await b.send("Page.bringToFront", {}, before.sessionId);
    await b.send("Emulation.setFocusEmulationEnabled", { enabled: true }, before.sessionId);
    await resetProbe();
    await sleep(12500);
    const reports = (await probe()).codes["track.time"] || 0;
    check("on demand: resuming in a tab that kept its tracker does not double the reports", (await registered()) && reports >= 1 && reports <= 3,
      `${reports} reports in 12.5 s`);
    await before.close();
  });

  // ── Limit overlay (last: blocks site.test afterwards) ──
  await section("Limit overlay", async () => {
    const dash = await b.page(`chrome-extension://${ext}/time-tracker/static/app.html`);
    const added = await dash.eval(`new Promise((resolve) => chrome.runtime.sendMessage({ namespace: "holster-time-tracker", code: "limit.add",
      data: { name: "Holster check", cond: ["site.test"], count: 1, enabled: true, weekdays: [0,1,2,3,4,5,6], allowDelay: false, locked: false } }, resolve))`);
    check("limit: the dashboard may add a rule", added?.code === "success");
    await dash.close();
    const p = await b.page(url("/plain?visit=1"));
    await sleep(1200);
    await p.go(url("/plain?visit=2"));
    await sleep(3000);
    const frame = (await b.targets()).find((t) => t.url.includes("limit.html"));
    let text = "";
    if (frame) text = await b.evaluate(await b.attach(frame.targetId), "document.body.innerText");
    check("limit: the overlay shows the rule (frame and message bridge work)", /Holster check/.test(text), text.replace(/\s+/g, " ").slice(0, 80));
    await p.close();
  });
}
