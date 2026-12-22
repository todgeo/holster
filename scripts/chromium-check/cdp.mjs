// Minimal Chrome DevTools Protocol client (flattened sessions) for scripts/chromium-check.
// Talks over --remote-debugging-pipe (fd 3 → browser, fd 4 ← browser, messages
// separated by NUL), so no TCP port is opened. `serve(url)` answers requests to
// http://site.test/… from the test site (site.mjs) via Fetch interception.
export async function connect({ input, output }, serve) {
  let buffer = "";
  output.setEncoding("utf8");
  const write = (text) => input.write(`${text}\0`);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  const onMessage = (data) => {
    const msg = JSON.parse(data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const message = { id: ++id, method, params };
    if (sessionId) message.sessionId = sessionId;
    pending.set(message.id, { resolve, reject });
    write(JSON.stringify(message));
  });
  output.on("data", (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf("\0")) >= 0) {
      const text = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (text) onMessage(text);
    }
  });
  const on = (fn) => { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function targets() { return (await send("Target.getTargets")).targetInfos; }
  async function attach(targetId) {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    return sessionId;
  }
  async function evaluate(sessionId, expression, extra = {}) {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, ...extra }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function worker(extensionUrlPart = "background.js") {
    for (let i = 0; i < 40; i++) {
      const t = (await targets()).find((x) => x.type === "service_worker" && x.url.includes(extensionUrlPart) && x.url.startsWith("chrome-extension://"));
      if (t) {
        const sessionId = await attach(t.targetId);
        await send("Runtime.enable", {}, sessionId);
        return { sessionId, extensionId: new URL(t.url).host, eval: (e) => evaluate(sessionId, e) };
      }
      // Wake the worker by opening a page if it is asleep.
      await sleep(250);
    }
    throw new Error("service worker not found");
  }
  // Opens a page; collects execution contexts so the extension's isolated world can be used.
  async function page(url) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const sessionId = await attach(targetId);
    const contexts = new Map();
    on((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === "Runtime.executionContextCreated") contexts.set(msg.params.context.id, msg.params.context);
      if (msg.method === "Runtime.executionContextsCleared") contexts.clear();
    });
    // Test pages are answered here, not by a server.
    on((msg) => {
      if (msg.sessionId !== sessionId || msg.method !== "Fetch.requestPaused") return;
      const { status, headers, body } = serve(msg.params.request.url);
      void send("Fetch.fulfillRequest", {
        requestId: msg.params.requestId, responseCode: status,
        responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
        body: Buffer.from(body).toString("base64"),
      }, sessionId).catch(() => {});
    });
    await send("Fetch.enable", { patterns: [{ urlPattern: "http://site.test/*", requestStage: "Request" }] }, sessionId);
    await send("Runtime.enable", {}, sessionId);
    await send("Page.enable", {}, sessionId);
    const go = async (next) => {
      const loaded = new Promise((resolve) => {
        const off = on((msg) => { if (msg.sessionId === sessionId && msg.method === "Page.loadEventFired") { off(); resolve(); } });
      });
      await send("Page.navigate", { url: next }, sessionId);
      await loaded;
      await sleep(400);
    };
    if (url) await go(url);
    // The extension's content-script world in the top frame (other extensions, e.g. Helium's
    // bundled uBlock Origin, have their own isolated worlds).
    const isolated = (extensionId) => [...contexts.values()].find((c) => c.auxData?.type === "isolated" &&
      c.auxData?.frameId === targetId && c.origin === `chrome-extension://${extensionId}`);
    return {
      sessionId, targetId, go, contexts,
      eval: (e, extra) => evaluate(sessionId, e, extra),
      // Waits up to 5 s for the content scripts to be injected (slow or busy machines).
      // A page committed while a just-started browser was still loading the
      // extension can miss its content scripts; it is reloaded once.
      evalIsolated: async (extensionId, e) => {
        let ctx = isolated(extensionId);
        for (let i = 0; i < 100 && !ctx; i++) {
          if (i === 50) {
            const loaded = new Promise((resolve) => {
              const off = on((msg) => { if (msg.sessionId === sessionId && msg.method === "Page.loadEventFired") { off(); resolve(); } });
            });
            await send("Page.reload", {}, sessionId);
            await loaded;
          }
          await sleep(100);
          ctx = isolated(extensionId);
        }
        if (!ctx) {
          const seen = [...contexts.values()].map((c) => `${c.auxData?.type}:${c.name || c.origin}`).join(", ");
          throw new Error(`the extension's content scripts did not run in this page, even after a reload (contexts: ${seen || "none"})`);
        }
        return evaluate(sessionId, e, { contextId: ctx.id });
      },
      close: () => send("Target.closeTarget", { targetId }),
    };
  }
  return { send, on, sleep, targets, attach, evaluate, worker, page, close: () => {} };
}
