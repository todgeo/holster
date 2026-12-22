"use strict";

// Redirect Tracer: shows the redirect chain the background recorded for the
// active tab (background/redirect-tracer.js, route "redirects:get").
(() => {
  const { activeTab } = HolsterPopup;
  const redirectChainEl = document.getElementById("redirectChain");
  let lastRedirectText = "";

  // Chrome: webRequest is optional and asked for from the nav click (before
  // the first await, so the user gesture is kept).
  async function loadRedirects({ userInitiated = false } = {}) {
    const granted = await HolsterPopup.ensurePermission("webRequest", userInitiated);
    if (!granted) {
      const empty = el("div", "empty");
      empty.append(
        HolsterPopup.icon("route"),
        el("strong", "", "Redirect tracing is off"),
        el("span", "", "Click Redirects again to allow Holster to see where pages redirect. Only each tab's latest chain is kept, until the browser closes."),
      );
      redirectChainEl.replaceChildren(empty);
      lastRedirectText = "";
      return;
    }
    const tab = await activeTab();
    if (!tab) {
      const empty = el("div", "empty");
      empty.append(HolsterPopup.icon("route"), el("strong", "", "No active tab"), el("span", "", "Open a page, then come back here."));
      redirectChainEl.replaceChildren(empty);
      lastRedirectText = "";
      return;
    }

    // The route waits for writes still in flight, so the chain is complete.
    // Only web pages are recorded; a browser page keeps no chain of its own.
    const webPage = /^https?:\/\//i.test(tab.url || "");
    const data = webPage ? (await chrome.runtime.sendMessage({ type: "redirects:get", tabId: tab.id })) || {} : {};
    const chain = (Array.isArray(data.chain) ? data.chain : []).filter((hop) => hop && typeof hop.url === "string");
    const finalUrl = data.finalUrl || tab.url || "";
    const finalStatus = Number.isInteger(data.finalStatus) ? data.finalStatus : null;

    const steps = [];
    let text = "";
    for (const hop of chain) {
      steps.push(renderStep(hop.url, hop.statusCode, false, true));
      text += `${hop.url}\n${hop.statusCode}: ${getRedirectLabel(hop.statusCode)} to ${hop.redirectUrl}\n\n`;
    }
    steps.push(renderStep(finalUrl, finalStatus, true, false));
    text += finalStatus ? `${finalUrl}\n${finalStatus}: Final destination` : `${finalUrl}\nFinal destination (status unavailable)`;

    redirectChainEl.replaceChildren(...steps);
    lastRedirectText = text;
  }

  function el(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function renderStep(url, statusCode, isFinal, hasConnector) {
    const code = Number.isInteger(statusCode) ? statusCode : 0;
    const iconClass = isFinal ? (code >= 400 ? "error" : "final") : "redirect";
    const unknown = !code;
    const codeClass = unknown ? "" : code >= 400 ? "err" : isFinal ? "ok" : "info";
    const label = isFinal ? (unknown ? "Final destination, status unavailable" : "Final destination") : getRedirectLabel(code);

    const step = el("div", "redirect-step");
    const rail = el("div", "step-rail");
    const icon = el("div", `step-icon ${unknown && isFinal ? "unknown" : iconClass}`);
    icon.append(HolsterPopup.icon(iconClass === "error" ? "alert" : unknown && isFinal ? "globe" : isFinal ? "check" : "arrow-down"));
    rail.append(icon);
    if (hasConnector) rail.append(el("div", "step-connector"));
    const content = el("div", "step-content");
    const status = el("div", "step-status");
    status.append(el("span", `badge ${codeClass}`, unknown ? "—" : String(code)), label);
    content.append(el("div", "step-url", url), status);
    step.append(rail, content);
    return step;
  }

  function getRedirectLabel(code) {
    const labels = {
      301: "Permanent redirect",
      302: "Temporary redirect (found)",
      303: "See other",
      307: "Temporary redirect",
      308: "Permanent redirect",
    };
    return labels[code] || `Redirect (${code})`;
  }

  document.getElementById("btnRedirectRefresh").addEventListener("click", () => loadRedirects({ userInitiated: true }));

  document.getElementById("btnRedirectCopy").addEventListener("click", async () => {
    if (!lastRedirectText) return;
    await navigator.clipboard.writeText(lastRedirectText);
    const btn = document.getElementById("btnRedirectCopy");
    const orig = btn.querySelector("span").textContent;
    btn.querySelector("span").textContent = "Copied";
    setTimeout(() => { btn.querySelector("span").textContent = orig; }, 1500);
  });

  HolsterPopup.register({ id: "redirects", label: "Redirects", icon: "route", load: loadRedirects });
})();
