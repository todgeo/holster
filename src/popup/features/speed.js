"use strict";

// Video Speed Controller: shortcuts, preferences, site rules and custom CSS.
(() => {
  const { saveLocal } = HolsterPopup;

  const VSC_DEFAULT_SHORTCUTS = [
    { id: "display", label: "Show/hide controller", action: "display", key: "V", value: "", enabled: true, ctrl: false, shift: false, alt: false },
    { id: "slower", label: "Decrease speed", action: "slower", key: ",", value: 0.25, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "faster", label: "Increase speed", action: "faster", key: ".", value: 0.25, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "rewind", label: "Rewind", action: "rewind", key: "Z", value: 10, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "advance", label: "Advance", action: "advance", key: "X", value: 10, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "reset", label: "Reset speed", action: "reset", key: "R", value: 1, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "preferred_1", label: "Preferred speed", action: "preferred", key: "E", value: 1.75, enabled: true, ctrl: false, shift: false, alt: false },
    { id: "marker_set", label: "Set marker", action: "mark", key: "", value: "", enabled: false, ctrl: false, shift: false, alt: false },
    { id: "marker_jump", label: "Jump to marker", action: "jump", key: "", value: "", enabled: false, ctrl: false, shift: false, alt: false },
    { id: "preferred_2", label: "Preferred speed", action: "preferred", key: "W", value: 2, enabled: true, ctrl: false, shift: false, alt: false },
  ];

  const VSC_DEFAULT_PREFERENCES = {
    audioSupport: false,
    rememberSpeed: false,
    hideController: false,
    exclusiveKeys: false,
  };

  const VSC_DEFAULT_ADVANCED = {
    opacity: 0.3,
    buttonSize: 14,
    logLevel: "Warning",
  };

  const VSC_DEFAULT_SITE_RULES = [
    { pattern: "www.instagram.com", disabled: true, speed: "" },
    { pattern: "imgur.com", disabled: true, speed: "" },
    { pattern: "teams.microsoft.com", disabled: true, speed: "" },
    { pattern: "meet.google.com", disabled: true, speed: "" },
  ];

  const vscEnabled = document.getElementById("vscEnabled");
  const vscHost = document.getElementById("vscHost");
  const vscSaveStatus = document.getElementById("vscSaveStatus");
  const vscShortcutList = document.getElementById("vscShortcutList");
  const vscAddPreferred = document.getElementById("vscAddPreferred");
  const vscAudioSupport = document.getElementById("vscAudioSupport");
  const vscRememberSpeed = document.getElementById("vscRememberSpeed");
  const vscHideDefault = document.getElementById("vscHideDefault");
  const vscExclusiveKeys = document.getElementById("vscExclusiveKeys");
  const vscOpacity = document.getElementById("vscOpacity");
  const vscButtonSize = document.getElementById("vscButtonSize");
  const vscLogLevel = document.getElementById("vscLogLevel");
  const vscSiteRules = document.getElementById("vscSiteRules");
  const vscAddSiteRule = document.getElementById("vscAddSiteRule");
  const vscCustomCss = document.getElementById("vscCustomCss");

  let vscState = null;
  let vscSaveTimer = null;

  async function loadVsc() {
    ctx = await HolsterPopup.pageContext();

    const data = await chrome.storage.local.get([
      "vsc_enabled",
      "vsc_shortcuts",
      "vsc_preferences",
      "vsc_advanced",
      "vsc_siteRules",
      "vsc_customCss",
    ]);
    vscState = normalizeVscState(data);
    renderVsc();
  }

  function normalizeVscState(data) {
    return {
      enabled: data.vsc_enabled !== false,
      shortcuts: mergeVscShortcuts(data.vsc_shortcuts),
      preferences: { ...VSC_DEFAULT_PREFERENCES, ...(data.vsc_preferences || {}) },
      advanced: { ...VSC_DEFAULT_ADVANCED, ...(data.vsc_advanced || {}) },
      siteRules: Array.isArray(data.vsc_siteRules) ? data.vsc_siteRules : VSC_DEFAULT_SITE_RULES.slice(),
      customCss: data.vsc_customCss || "",
    };
  }

  function mergeVscShortcuts(saved) {
    const savedList = Array.isArray(saved) ? saved : [];
    const byId = {};
    savedList.forEach((item) => {
      if (item && item.id) byId[item.id] = item;
    });
    const defaults = VSC_DEFAULT_SHORTCUTS.map((item) => ({ ...item, ...(byId[item.id] || {}) }));
    savedList.forEach((item) => {
      if (item && item.id && !defaults.some((d) => d.id === item.id)) {
        defaults.push({ ...item });
      }
    });
    return defaults;
  }

  let ctx = { host: "", paused: false };

  function renderVscStatus() {
    HolsterPopup.siteStatus(vscHost, {
      on: vscEnabled.checked, ctx, appliesHere: !!ctx.host,
      acting: `On for videos on ${ctx.host}`, elsewhere: "On. Works on pages with video.",
      off: "Off. Videos play without the controller.",
    });
  }

  function renderVsc() {
    if (!vscState) return;
    vscEnabled.checked = vscState.enabled;
    renderVscStatus();
    vscAudioSupport.checked = !!vscState.preferences.audioSupport;
    vscRememberSpeed.checked = !!vscState.preferences.rememberSpeed;
    vscHideDefault.checked = !!vscState.preferences.hideController;
    vscExclusiveKeys.checked = !!vscState.preferences.exclusiveKeys;
    vscOpacity.value = vscState.advanced.opacity;
    vscButtonSize.value = vscState.advanced.buttonSize;
    vscLogLevel.value = vscState.advanced.logLevel || "Warning";
    vscCustomCss.value = vscState.customCss;
    renderVscShortcuts();
    renderVscSiteRules();
  }

  // Builds an element: el("input", { type: "text", dataset: { vscField: "key" } }, ...children)
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name === "dataset") Object.assign(node.dataset, value);
      else if (name === "className") node.className = value;
      else if (typeof value === "boolean") node[name] = value;
      else node.setAttribute(name, String(value));
    }
    node.append(...children);
    return node;
  }

  function renderVscShortcuts() {
    vscShortcutList.replaceChildren(...vscState.shortcuts.map((shortcut, index) => {
      const hasValue = ["slower", "faster", "rewind", "advance", "reset", "preferred"].includes(shortcut.action);
      const valuePlaceholder = ["preferred", "reset"].includes(shortcut.action) ? "Speed" : "Step";
      const name = String(shortcut.label ?? "");
      const modifier = (field, label) => el("label", {},
        el("input", { type: "checkbox", dataset: { vscField: field }, checked: !!shortcut[field] }), ` ${label}`);
      return el("div", { className: "vsc-row", dataset: { vscShortcut: String(index) } },
        el("div", { className: "vsc-row-label" }, String(shortcut.label ?? "")),
        el("input", { type: "text", dataset: { vscField: "key" }, value: String(shortcut.key || ""), placeholder: "–", "aria-label": `${name}: key` }),
        el("input", {
          type: "number", dataset: { vscField: "value" }, value: hasValue ? String(shortcut.value ?? "") : "",
          placeholder: valuePlaceholder, step: "0.01", disabled: !hasValue, "aria-label": `${name}: ${valuePlaceholder.toLowerCase()}`,
        }),
        el("input", { type: "checkbox", dataset: { vscField: "enabled" }, checked: !!shortcut.enabled, "aria-label": `${name}: on` }),
        el("div", { className: "vsc-mods" }, modifier("ctrl", "Ctrl"), modifier("shift", "Shift"), modifier("alt", "Alt")),
      );
    }));

    vscShortcutList.querySelectorAll("[data-vsc-field]").forEach((input) => {
      input.addEventListener("change", () => {
        const row = input.closest("[data-vsc-shortcut]");
        const shortcut = vscState.shortcuts[parseInt(row.dataset.vscShortcut)];
        const field = input.dataset.vscField;
        if (field === "enabled" || field === "ctrl" || field === "shift" || field === "alt") {
          shortcut[field] = input.checked;
        } else if (field === "value") {
          shortcut.value = input.value === "" ? "" : Number(input.value);
        } else if (field === "key") {
          shortcut.key = normalizeVscKey(input.value);
          input.value = shortcut.key;
        }
        saveVscSoon();
      });
    });
  }

  function renderVscSiteRules() {
    vscSiteRules.replaceChildren(...vscState.siteRules.map((rule, index) =>
      el("div", { className: "vsc-rule-row", dataset: { vscRule: String(index) } },
        el("input", { type: "text", dataset: { vscRuleField: "pattern" }, value: String(rule.pattern || ""), placeholder: "example.com", "aria-label": "Site" }),
        el("input", { type: "checkbox", dataset: { vscRuleField: "disabled" }, checked: !!rule.disabled, "aria-label": "Disable on this site" }),
        el("input", {
          type: "number", dataset: { vscRuleField: "speed" }, value: String(rule.speed || ""),
          placeholder: "global", step: "0.01", min: "0.07", max: "16", "aria-label": "Default speed",
        }),
        el("button", { type: "button", title: "Remove rule", "aria-label": "Remove rule", dataset: { vscRuleRemove: "" } }, "\u00d7"),
      )));

    vscSiteRules.querySelectorAll("[data-vsc-rule-field]").forEach((input) => {
      input.addEventListener("change", () => {
        const row = input.closest("[data-vsc-rule]");
        const rule = vscState.siteRules[parseInt(row.dataset.vscRule)];
        const field = input.dataset.vscRuleField;
        if (field === "disabled") rule.disabled = input.checked;
        else rule[field] = input.value.trim();
        saveVscSoon();
      });
    });

    vscSiteRules.querySelectorAll("[data-vsc-rule-remove]").forEach((button) => {
      button.addEventListener("click", () => {
        const row = button.closest("[data-vsc-rule]");
        vscState.siteRules.splice(parseInt(row.dataset.vscRule), 1);
        renderVscSiteRules();
        saveVscSoon();
      });
    });
  }

  function normalizeVscKey(value) {
    const trimmed = String(value || "").trim();
    if (!trimmed || trimmed.toLowerCase() === "null") return "";
    if (trimmed.length === 1) return trimmed.toUpperCase();
    const aliases = { space: "Space", esc: "Escape", escape: "Escape", arrowleft: "ArrowLeft", arrowright: "ArrowRight" };
    return aliases[trimmed.toLowerCase()] || trimmed;
  }

  function collectVscPreferences() {
    vscState.enabled = vscEnabled.checked;
    vscState.preferences = {
      audioSupport: vscAudioSupport.checked,
      rememberSpeed: vscRememberSpeed.checked,
      hideController: vscHideDefault.checked,
      exclusiveKeys: vscExclusiveKeys.checked,
    };
    vscState.advanced = {
      opacity: Math.max(0, Math.min(1, Number(vscOpacity.value) || VSC_DEFAULT_ADVANCED.opacity)),
      buttonSize: Math.max(10, Math.min(32, parseInt(vscButtonSize.value) || VSC_DEFAULT_ADVANCED.buttonSize)),
      logLevel: vscLogLevel.value || "Warning",
    };
    vscState.customCss = vscCustomCss.value;
  }

  async function saveVscSoon() {
    if (!vscState) return;
    clearTimeout(vscSaveTimer);
    vscSaveStatus.textContent = "Saving...";
    vscSaveTimer = setTimeout(saveVsc, 150);
  }

  async function saveVsc() {
    collectVscPreferences();
    await saveLocal({
      vsc_enabled: vscState.enabled,
      vsc_shortcuts: vscState.shortcuts,
      vsc_preferences: vscState.preferences,
      vsc_advanced: vscState.advanced,
      vsc_siteRules: vscState.siteRules,
      vsc_customCss: vscState.customCss,
    });
    vscSaveStatus.textContent = "Saved";
    setTimeout(() => { vscSaveStatus.textContent = ""; }, 1200);
  }

  [
    vscEnabled,
    vscAudioSupport,
    vscRememberSpeed,
    vscHideDefault,
    vscExclusiveKeys,
    vscOpacity,
    vscButtonSize,
    vscLogLevel,
    vscCustomCss,
  ].forEach((el) => {
    el.addEventListener(el === vscCustomCss ? "input" : "change", saveVscSoon);
  });

  vscAddPreferred.addEventListener("click", () => {
    const count = vscState.shortcuts.filter((s) => s.action === "preferred").length + 1;
    vscState.shortcuts.push({
      id: "preferred_" + Date.now(),
      label: "Preferred speed",
      action: "preferred",
      key: "",
      value: count === 3 ? 2.5 : 2,
      enabled: true,
      ctrl: false,
      shift: false,
      alt: false,
    });
    renderVscShortcuts();
    saveVscSoon();
  });

  vscAddSiteRule.addEventListener("click", () => {
    vscState.siteRules.push({ pattern: "", disabled: false, speed: "" });
    renderVscSiteRules();
    saveVscSoon();
  });

  vscEnabled.addEventListener("change", renderVscStatus);

  HolsterPopup.register({
    privateWrites: true,
    id: "speed", label: "Video Speed", icon: "gauge", load: loadVsc,
    state: ({ data, host, paused }) => !paused && !!host && data.vsc_enabled !== false,
  });
})();
