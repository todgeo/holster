"use strict";

// Tab Cleaner: auto-clean settings (close or discard), excluded hosts and
// recently closed tabs. The background (background/tab-cleaner.js) does the work.
(() => {
  const { saveLocal, removeLocal } = HolsterPopup;

  const DEFAULT_TIMEOUT_MIN = 30; // as in background/tab-cleaner.js

  const enabledEl = document.getElementById("enabled");
  const timeoutEl = document.getElementById("timeout");
  const hostInput = document.getElementById("hostInput");
  const hostError = document.getElementById("hostError");
  const addBtn = document.getElementById("addBtn");
  const listEl = document.getElementById("list");
  const actionEl = document.getElementById("tabcleanerAction");
  const timeoutLabel = document.getElementById("timeoutLabel");

  const stateEl = document.getElementById("tabcleanerState");

  function showAction(action) {
    actionEl.value = action === "close" ? "close" : "discard";
    timeoutLabel.textContent = actionEl.value === "discard" ? "Discard after" : "Close after";
    showState();
  }

  function showState() {
    const on = enabledEl.checked;
    const verb = actionEl.value === "discard" ? "Unloading" : "Closing";
    stateEl.textContent = on ? `${verb} tabs idle for ${timeoutEl.value} min` : "Off. Idle tabs stay open.";
    stateEl.classList.toggle("on", on);
  }

  const exclusionsOf = (data) => (Array.isArray(data.exclusions) ? data.exclusions.filter((host) => typeof host === "string") : []);

  async function loadTabCleaner() {
    const data = await chrome.storage.local.get(["enabled", "timeoutMin", "exclusions", "tabcleaner_action"]);
    enabledEl.checked = data.enabled === true;
    timeoutEl.value = data.timeoutMin || DEFAULT_TIMEOUT_MIN;
    showState();
    showAction(data.tabcleaner_action);
    renderExclusionList(exclusionsOf(data));
    await loadClosedTabs();
  }

  enabledEl.addEventListener("change", () => {
    showState();
    saveLocal({ enabled: enabledEl.checked });
  });

  actionEl.addEventListener("change", () => {
    showAction(actionEl.value);
    saveLocal({ tabcleaner_action: actionEl.value });
  });

  timeoutEl.addEventListener("change", () => {
    const val = Math.max(1, Math.min(1440, parseInt(timeoutEl.value, 10) || DEFAULT_TIMEOUT_MIN));
    timeoutEl.value = val;
    showState();
    saveLocal({ timeoutMin: val });
  });

  function showHostError(message) {
    hostError.textContent = message;
    hostError.hidden = !message;
    hostInput.toggleAttribute("aria-invalid", !!message);
  }

  async function addHost() {
    const host = hostInput.value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:?#].*$/, "");
    if (!host) return;
    // Same rule as the settings backup: plain hostnames only.
    if (!HolsterSettings.isHostname(host)) {
      showHostError("Enter a site name such as example.com.");
      return;
    }
    const exclusions = exclusionsOf(await chrome.storage.local.get(["exclusions"]));
    if (!exclusions.includes(host)) {
      exclusions.push(host);
      await saveLocal({ exclusions });
    }
    hostInput.value = "";
    renderExclusionList(exclusions);
  }

  addBtn.addEventListener("click", addHost);
  hostInput.addEventListener("input", () => showHostError(""));
  hostInput.addEventListener("keydown", (e) => { if (e.key === "Enter") addHost(); });

  async function removeHost(host) {
    const exclusions = exclusionsOf(await chrome.storage.local.get(["exclusions"])).filter((h) => h !== host);
    await saveLocal({ exclusions });
    renderExclusionList(exclusions);
  }

  function renderExclusionList(exclusions) {
    if (!exclusions.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No excluded sites. Every idle tab can be cleaned.";
      listEl.replaceChildren(empty);
      return;
    }
    listEl.replaceChildren(...exclusions.map((host) => {
      const item = document.createElement("div");
      item.className = "item";
      const name = document.createElement("span");
      name.textContent = host;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.dataset.host = host;
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Remove ${host}`);
      remove.addEventListener("click", () => removeHost(host));
      item.append(name, remove);
      return item;
    }));
  }

  // ── Closed Tabs History ──
  const closedSection = document.getElementById("closedSection");

  // Remote favicons are blocked by the popup CSP; Chrome's _favicon service
  // (permission "favicon") serves them from the extension's own origin.
  function faviconUrl(pageUrl) {
    return chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=16`);
  }

  function closedItem(entry) {
    const item = document.createElement("div");
    item.className = "closed-item";
    const icon = document.createElement("img");
    icon.className = "favicon";
    icon.alt = "";
    icon.addEventListener("error", () => icon.replaceWith(HolsterPopup.icon("globe", "icon favicon")));
    icon.src = faviconUrl(entry.url);
    const title = document.createElement("span");
    title.className = "closed-title";
    title.title = entry.url;
    title.textContent = entry.title || entry.url;
    const time = document.createElement("span");
    time.className = "closed-time";
    time.textContent = timeAgo(entry.time);
    const reopen = document.createElement("button");
    reopen.type = "button";
    reopen.className = "reopen";
    reopen.title = "Reopen";
    reopen.setAttribute("aria-label", `Reopen ${entry.title || entry.url}`);
    reopen.append(HolsterPopup.icon("external"));
    item.append(icon, title, time, reopen);
    item.addEventListener("click", () => chrome.tabs.create({ url: entry.url }));
    return item;
  }

  async function loadClosedTabs() {
    const data = await chrome.storage.local.get(["closed_tabs"]);
    const closed = (Array.isArray(data.closed_tabs) ? data.closed_tabs : [])
      .filter((entry) => entry && typeof entry.url === "string" && /^https?:\/\//i.test(entry.url));
    closedSection.replaceChildren();
    if (!closed.length) return;
    const header = document.createElement("div");
    header.className = "closed-header";
    const heading = document.createElement("h2");
    heading.textContent = "Recently closed";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.id = "clearClosed";
    clear.textContent = "Clear";
    clear.className = "btn btn-danger btn-sm";
    clear.addEventListener("click", async () => {
      const confirmed = await HolsterPopup.confirm(
        `Clear the ${closed.length} recently closed ${closed.length === 1 ? "tab" : "tabs"}? They can no longer be reopened from Holster.`,
        { confirmLabel: "Clear list", danger: true },
      );
      if (!confirmed) return;
      await removeLocal("closed_tabs");
      await loadClosedTabs();
    });
    header.append(heading, clear);
    const list = document.createElement("div");
    list.className = "card closed-list";
    list.append(...closed.map(closedItem));
    closedSection.append(header, list);
  }

  function timeAgo(ts) {
    const diff = Date.now() - ts;
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return mins + "m ago";
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + "h ago";
    return Math.floor(hrs / 24) + "d ago";
  }

  HolsterPopup.register({
    privateWrites: true,
    id: "tabcleaner", label: "Tab Cleaner", icon: "copy-x", load: loadTabCleaner,
    state: ({ data }) => data.enabled === true,
  });
})();
