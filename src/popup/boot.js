"use strict";

// Runs after every feature module: builds the navigation rail from the
// registry (grouped by each page's data-group, set by the build; the "tools"
// group stays at the bottom while the rest scrolls), moves the
// tools made for the active site to a "This page" group at the top, keeps the
// "on here" dots current, opens a new installation on the Welcome panel and
// otherwise restores the last open page, and shows edition-specific notices.
(() => {
  const { registered, privatePopup, saveLocal, activeHost, icon } = HolsterPopup;
  const modules = registered();
  const navList = document.getElementById("navList");
  const navFoot = document.getElementById("navFoot");
  const buttons = new Map();
  let current = null;
  let welcomeOpen = false;

  function groupHeading(label, className = "nav-group") {
    const heading = document.createElement("div");
    heading.className = className;
    heading.setAttribute("role", "presentation");
    heading.textContent = label;
    return heading;
  }

  let group = null;
  for (const module of modules) {
    const page = document.getElementById(`page-${module.id}`);
    const pageGroup = page.dataset.group || "";
    if (pageGroup !== group) {
      group = pageGroup;
      if (group !== "tools") navList.append(groupHeading(page.dataset.groupLabel || ""));
    }
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.page = module.id;
    button.title = module.label;
    const label = document.createElement("span");
    label.className = "nav-label";
    label.textContent = module.label;
    button.append(icon(module.icon), label);
    button.addEventListener("click", () => show(module.id, true));
    (group === "tools" ? navFoot : navList).append(button);
    buttons.set(module.id, button);
  }

  // `load` is called synchronously from the click handler so modules that
  // request permissions (Cookies on Safari) still have the user gesture.
  function show(id, userInitiated) {
    const module = modules.find((item) => item.id === id);
    if (!module) return false;
    // Opening any tool from the Welcome panel counts as having seen it.
    if (welcomeOpen) {
      welcomeOpen = false;
      void HolsterWelcome.finish();
    }
    if (current && current !== module) current.onLeave?.();
    current = module;
    for (const [pageId, button] of buttons) {
      button.classList.toggle("active", pageId === id);
      if (pageId === id) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    for (const page of document.querySelectorAll(".page")) page.classList.toggle("active", page.id === `page-${id}`);
    // The rail scrolls; keep the active row in view.
    buttons.get(id)?.scrollIntoView?.({ block: "nearest" });
    const report = (error) => globalThis.HolsterDiagnostics?.record(`popup:${id}`, error);
    try {
      Promise.resolve(module.load?.({ userInitiated })).catch(report);
    } catch (error) {
      report(error);
    }
    saveLocal({ last_tab: id });
    return true;
  }

  // Local to this browser installation, excluded from portable backups.
  const fitButton = document.getElementById("fitPopup");
  function fitPopup(enabled) {
    if (!fitButton) return;
    document.body.classList.toggle("fit-popup", enabled);
    fitButton.textContent = enabled ? "Full" : "Shrink";
    fitButton.title = enabled ? "Back to the full-size popup" : "Popup cut off? Make it smaller";
    buttons.get(current?.id)?.scrollIntoView?.({ block: "nearest" });
  }
  fitButton?.addEventListener("click", () => {
    const enabled = !document.body.classList.contains("fit-popup");
    fitPopup(enabled);
    saveLocal({ popup_fit: enabled });
  });

  // Tools made for the active site move, in rail order, to a "This page"
  // group at the top; a group left without rows loses its heading. Other
  // sites and non-web pages keep the rail as built.
  function placeSiteTools(host) {
    const here = modules.filter((module) => {
      try {
        return !!host && module.site?.(host) === true;
      } catch (error) {
        globalThis.HolsterDiagnostics?.record(`popup:${module.id}:site`, error);
        return false;
      }
    });
    if (!here.length) return;
    const heading = groupHeading("This page", "nav-group nav-here");
    navList.prepend(heading, ...here.map((module) => buttons.get(module.id)));
    for (const other of navList.querySelectorAll(".nav-group")) {
      const next = other.nextElementSibling;
      if (!next || next.classList.contains("nav-group")) other.remove();
    }
    buttons.get(current?.id)?.scrollIntoView?.({ block: "nearest" });
  }
  activeHost().then(placeSiteTools, () => {});

  // A new installation's Welcome panel: no rail row is current while it shows.
  function showWelcome() {
    welcomeOpen = true;
    for (const page of document.querySelectorAll(".page")) page.classList.toggle("active", page.id === "page-welcome");
    Promise.resolve(HolsterWelcome.load()).catch((error) => globalThis.HolsterDiagnostics?.record("popup:welcome", error));
  }
  document.getElementById("welcomeDone")?.addEventListener("click", () => {
    if (!show("focus", true)) show(modules[0]?.id, true);
  });

  chrome.storage.local.get(["last_tab", "popup_fit"], async (data) => {
    fitPopup(data.popup_fit === true);
    const firstRun = await Promise.resolve(globalThis.HolsterWelcome?.pending()).catch(() => false);
    if (firstRun) showWelcome();
    else if (!show(data.last_tab, false)) show("focus", false) || show(modules[0]?.id, false);
  });

  window.addEventListener("pagehide", () => current?.onLeave?.());

  // ── "On here" dots: each module may report state({ data, host, paused }) →
  // true (on for this page), "warn" (needs attention) or anything else (no dot).
  const DOT_TEXT = { on: "on", warn: "paused on this site" };
  function setDot(button, state) {
    const kind = state === true ? "on" : state === "warn" ? "warn" : "";
    if (button.dataset.dot === kind) return;
    button.dataset.dot = kind;
    button.querySelector(".nav-dot")?.remove();
    button.querySelector("[data-dot-text]")?.remove();
    button.title = button.querySelector(".nav-label").textContent;
    if (!kind) return;
    const dot = document.createElement("span");
    dot.className = kind === "warn" ? "nav-dot warn" : "nav-dot";
    const text = document.createElement("span");
    text.className = "visually-hidden";
    text.dataset.dotText = "";
    text.textContent = `, ${DOT_TEXT[kind]}`;
    button.append(dot, text);
    button.title += ` (${DOT_TEXT[kind]})`;
  }

  // Storage is read once; later changes are applied from onChanged, in order, so
  // frequent writes (Time & Focus saves usage often) don't re-read everything.
  // Changes that arrive before the first read finishes are replayed after it.
  let snapshot = null;
  const early = [];
  function applyChanges(changes) {
    for (const [key, change] of Object.entries(changes)) {
      if (change && "newValue" in change) snapshot[key] = change.newValue;
      else delete snapshot[key];
    }
  }
  const loaded = chrome.storage.local.get(null).then((data) => {
    snapshot = { ...data };
    for (const changes of early.splice(0)) applyChanges(changes);
  });

  async function refreshDots() {
    const [, host, isPrivate] = await Promise.all([loaded, activeHost(), privatePopup]);
    const data = snapshot;
    const paused = !!host && Array.isArray(data.sl_paused_hosts) && data.sl_paused_hosts.includes(host);
    for (const module of modules) {
      let state;
      try {
        state = module.state?.({ data, host, paused, isPrivate });
      } catch (error) {
        globalThis.HolsterDiagnostics?.record(`popup:${module.id}:state`, error);
      }
      setDot(buttons.get(module.id), state);
    }
  }

  // Single flight: changes that arrive during a refresh cause one more pass.
  let refreshing = false;
  let again = false;
  async function scheduleDots() {
    if (refreshing) {
      again = true;
      return;
    }
    refreshing = true;
    try {
      do {
        again = false;
        await refreshDots();
      } while (again);
    } catch (error) {
      globalThis.HolsterDiagnostics?.record("popup:dots", error);
    } finally {
      refreshing = false;
    }
  }
  scheduleDots();
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    if (snapshot) applyChanges(changes);
    else early.push(changes);
    scheduleDots();
  });

  privatePopup.then((isPrivate) => {
    if (!isPrivate) return;
    const notice = document.createElement("div");
    notice.className = "notice";
    notice.setAttribute("role", "status");
    const title = document.createElement("strong");
    title.textContent = "Private window.";
    const detail = document.createElement("span");
    detail.textContent = " Settings are read-only here and nothing you browse is recorded. Time & Focus is paused.";
    const text = document.createElement("div");
    text.append(title, detail);
    notice.append(icon("eye-off"), text);
    document.body.prepend(notice);
    // Settings cannot be saved from here (saveLocal is a no-op), so pages that only
    // edit settings become read-only instead of accepting changes that won't stick.
    for (const module of modules) {
      if (!module.privateWrites) continue;
      const page = document.getElementById(`page-${module.id}`);
      for (const part of page.querySelectorAll(".page-head .switch, .page-body")) part.inert = true;
    }
  });

  // Zen (the only edition whose panel has #permissionStatus): say when the
  // user has restricted website access in the Add-ons settings.
  const permissionStatus = document.getElementById("permissionStatus");
  if (permissionStatus) {
    chrome.permissions.contains({ origins: ["http://*/*", "https://*/*"] }).then((allowed) => {
      permissionStatus.textContent = allowed
        ? ""
        : "Website access is restricted. Allow website access in Add-ons settings for page tools and Focus blocking.";
    });
  }
})();
