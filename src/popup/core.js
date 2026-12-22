"use strict";

// Popup core: module registry, guarded storage helpers, active-tab helpers
// and the in-popup confirm dialog. Feature modules
// (popup/features/*.js) call HolsterPopup.register(); popup/boot.js then
// builds the navigation from the registry.
(() => {
  const modules = new Map();

  /**
   * register({ id, label, icon, load?, onLeave?, state? })
   *   label, icon              rail entry: plain name and a Lucide icon id from
   *                            the sprite in shell.html ("moon" → #i-moon).
   *   load({ userInitiated })  runs each time the page is shown; userInitiated is
   *                            true for nav clicks (a user gesture is available).
   *   onLeave()                runs when another page is shown.
   *   state({ data, host, paused, isPrivate })  rail dot: true when the tool is
   *                            on for the active page, "warn" for attention, else
   *                            no dot. data = all of storage.local; host =
   *                            activeHost(); paused = page tools are paused on host;
   *                            isPrivate = private Chrome window.
   *   site(host)               true when the tool is made for `host` (YouTube Unhook on
   *                            youtube.com); the rail then lists it under "This page".
   *   privateWrites            true when the page edits Holster settings, so it is
   *                            made read-only (inert) in a private window.
   */
  function register(module) {
    if (!module || typeof module.id !== "string" || modules.has(module.id)) {
      throw new Error(`Invalid or duplicate popup module: ${module?.id}`);
    }
    if (!document.getElementById(`page-${module.id}`)) throw new Error(`Missing popup panel: ${module.id}`);
    modules.set(module.id, Object.freeze({ ...module }));
  }

  // Registered modules in page order (the feature table's order).
  function registered() {
    const position = (module) => [...document.querySelectorAll(".page")].indexOf(document.getElementById(`page-${module.id}`));
    return [...modules.values()].sort((a, b) => position(a) - position(b));
  }

  // A spanning (Chrome) extension shares storage between normal and private
  // windows; keep private-window popup actions from writing into that store.
  // Safari and Zen are not allowed in private windows at all.
  const privatePopup = globalThis.HolsterBuild.target !== "chrome"
    ? Promise.resolve(false)
    : Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      chrome.windows.getCurrent(),
    ]).then(([tabs, window]) => tabs[0]?.incognito === true || window?.incognito === true)
      .catch(() => true);

  // chrome.storage.local writes from the popup; no-ops in a private Chrome window.
  async function saveLocal(items) {
    if (await privatePopup) return;
    await chrome.storage.local.set(items);
  }

  async function removeLocal(keys) {
    if (await privatePopup) return;
    await chrome.storage.local.remove(keys);
  }

  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }

  // Hostname of the active tab when it is an http(s) page, otherwise "".
  async function activeHost() {
    try {
      const url = new URL((await activeTab())?.url || "");
      return url.protocol === "http:" || url.protocol === "https:" ? url.hostname : "";
    } catch {
      return "";
    }
  }

  // The active page's host and whether page tools are paused there.
  async function pageContext() {
    const host = await activeHost();
    const { sl_paused_hosts: paused } = await chrome.storage.local.get(["sl_paused_hosts"]);
    return { host, paused: !!host && Array.isArray(paused) && paused.includes(host) };
  }

  /**
   * Header status line (DESIGN.md › Switch meaning): `acting` (green) only when the
   * tool is on AND works on the active page; otherwise the same muted line says why.
   * siteStatus(el, { on, appliesHere, ctx, name, acting: "Hiding … on x.com",
   *                  elsewhere: "On. Works on YouTube pages.", off: "Off. …" })
   */
  function siteStatus(el, { on, appliesHere, ctx, acting, elsewhere, off }) {
    let text = off;
    let active = false;
    if (on && ctx.paused) text = `Paused on ${ctx.host}. Resume it in Tools.`;
    else if (on && appliesHere) [text, active] = [acting, true];
    else if (on) text = elsewhere;
    el.textContent = text;
    el.classList.toggle("on", active);
  }

  // An icon from the sprite in shell.html: icon("trash") → <svg class="icon"><use href="#i-trash"></svg>.
  const SVG_NS = "http://www.w3.org/2000/svg";
  function icon(name, className = "icon") {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  }

  // True when this edition declares `permission` as optional (asked for on use).
  function isOptionalPermission(permission) {
    try {
      const optional = chrome.runtime.getManifest?.().optional_permissions;
      return Array.isArray(optional) && optional.includes(permission);
    } catch {
      return false;
    }
  }

  /**
   * Resolves whether `permission` is available. With `request` (a user gesture:
   * call it before the handler's first await) an optional permission that is
   * missing is asked for; a required one is only checked, because Firefox
   * refuses to `request` permissions that are not optional.
   */
  function ensurePermission(permission, request = false) {
    if (!chrome.permissions) return Promise.resolve(true);
    const details = { permissions: [permission] };
    const ask = request && isOptionalPermission(permission);
    return Promise.resolve(ask ? chrome.permissions.request(details) : chrome.permissions.contains(details))
      .then((granted) => granted === true, () => false);
  }

  /**
   * Accessible in-popup confirmation (replaces the browser's blocking dialog).
   * Resolves true on confirm; false on cancel, Escape or a backdrop click.
   */
  let confirmCount = 0;
  function confirm(message, { confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false } = {}) {
    return new Promise((resolve) => {
      const previousFocus = document.activeElement;
      const messageId = `confirmMessage${++confirmCount}`;
      const overlay = document.createElement("div");
      overlay.className = "modal-overlay show confirm-overlay";
      const dialog = document.createElement("div");
      dialog.className = "modal confirm-dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-labelledby", messageId);
      dialog.tabIndex = -1;
      const text = document.createElement("p");
      text.id = messageId;
      text.className = "confirm-message";
      text.textContent = message;
      const buttons = document.createElement("div");
      buttons.className = "modal-btns";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn btn-secondary btn-cancel";
      cancel.textContent = cancelLabel;
      const ok = document.createElement("button");
      ok.type = "button";
      ok.className = danger ? "btn btn-danger-fill btn-save confirm-danger" : "btn btn-primary btn-save";
      ok.textContent = confirmLabel;
      buttons.append(cancel, ok);
      dialog.append(text, buttons);
      overlay.append(dialog);

      let closed = false;
      function close(result) {
        if (closed) return;
        closed = true;
        document.removeEventListener("keydown", onKeydown, true);
        overlay.remove();
        if (previousFocus && typeof previousFocus.focus === "function") previousFocus.focus();
        resolve(result);
      }
      cancel.addEventListener("click", () => close(false));
      ok.addEventListener("click", () => close(true));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) close(false);
      });
      // Listens on the document (capture) so Escape and the focus trap work
      // even when focus has left the buttons (e.g. a click on the message).
      function onKeydown(event) {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close(false);
        } else if (event.key === "Tab") {
          // Keep keyboard focus inside the dialog (two buttons: Tab and
          // Shift+Tab both move to the other one).
          event.preventDefault();
          (document.activeElement === cancel ? ok : cancel).focus();
        }
      }
      document.addEventListener("keydown", onKeydown, true);

      (document.getElementById("modals") || document.body).append(overlay);
      // Destructive actions start on Cancel; others on the confirm button.
      (danger ? cancel : ok).focus();
    });
  }

  globalThis.HolsterPopup = Object.freeze({
    register,
    registered,
    privatePopup,
    saveLocal,
    removeLocal,
    activeTab,
    activeHost,
    confirm,
    icon,
    pageContext,
    siteStatus,
    isOptionalPermission,
    ensurePermission,
  });
})();
