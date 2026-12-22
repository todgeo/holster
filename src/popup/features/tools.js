"use strict";

// Tools: pause page tools on the current site (sl_paused_hosts; content scripts
// react live), Google Search toggles, settings backup
// (src/shared/settings-schema.js) and diagnostics.
(() => {
  const { privatePopup, saveLocal, activeTab, activeHost } = HolsterPopup;
  const target = globalThis.HolsterBuild.target;

  const healthCurrentSite = document.getElementById("healthCurrentSite");
  const pauseSiteBtn = document.getElementById("pauseSiteBtn");
  const reloadTabBtn = document.getElementById("reloadTabBtn");
  const pauseStatus = document.getElementById("pauseStatus");
  const gmapsToggle = document.getElementById("gmapsToggle");
  // Only present in editions that include View Image (data-targets in the panel).
  const viewimageToggle = document.getElementById("viewimageToggle");
  const googleStatus = document.getElementById("googleStatus");
  const settingsExport = document.getElementById("settingsExport");
  const settingsImport = document.getElementById("settingsImport");
  const settingsImportBtn = document.getElementById("settingsImportBtn");
  const settingsBackupStatus = document.getElementById("settingsBackupStatus");
  const diagnosticsOutput = document.getElementById("diagnosticsOutput");
  let healthTab = null;
  let healthHost = "";

  const pausedList = (value) => (Array.isArray(value) ? value.filter((host) => typeof host === "string") : []);

  async function loadTools() {
    const isPrivate = await privatePopup;
    healthTab = await activeTab();
    healthHost = await activeHost();
    healthCurrentSite.textContent = healthHost || "No accessible website";
    const data = await chrome.storage.local.get(["sl_paused_hosts", "gmaps_enabled", "viewimage_enabled"]);
    renderPause(pausedList(data.sl_paused_hosts).includes(healthHost));
    pauseSiteBtn.disabled = !healthHost || isPrivate;
    reloadTabBtn.disabled = healthTab?.id === undefined;
    gmapsToggle.checked = data.gmaps_enabled !== false;
    if (viewimageToggle) viewimageToggle.checked = data.viewimage_enabled !== false;
    for (const control of [gmapsToggle, viewimageToggle, settingsImport, settingsImportBtn]) if (control) control.disabled = isPrivate;
    if (isPrivate) pauseStatus.textContent = "Settings cannot be changed from a private window.";
    await renderDiagnostics();
  }

  function renderPause(paused) {
    pauseSiteBtn.textContent = paused ? "Resume page tools here" : "Pause page tools here";
    pauseSiteBtn.setAttribute("aria-pressed", String(paused));
  }

  pauseSiteBtn.addEventListener("click", async () => {
    if (!healthHost || (await privatePopup)) return;
    const { sl_paused_hosts: stored } = await chrome.storage.local.get(["sl_paused_hosts"]);
    const hosts = new Set(pausedList(stored));
    const paused = !hosts.has(healthHost);
    if (paused) hosts.add(healthHost);
    else hosts.delete(healthHost);
    // Content scripts watch this key and apply or undo their changes live.
    await saveLocal({ sl_paused_hosts: [...hosts].sort() });
    renderPause(paused);
    pauseStatus.textContent = paused
      ? `Page tools are paused on ${healthHost}.`
      : `Page tools are active on ${healthHost} again.`;
  });

  reloadTabBtn.addEventListener("click", async () => {
    if (healthTab?.id === undefined) return;
    await chrome.tabs.reload(healthTab.id).catch(() => {});
  });

  gmapsToggle.addEventListener("change", async () => {
    await saveLocal({ gmaps_enabled: gmapsToggle.checked });
    googleStatus.textContent = "Maps preference saved.";
  });

  viewimageToggle?.addEventListener("change", async () => {
    await saveLocal({ viewimage_enabled: viewimageToggle.checked });
    googleStatus.textContent = "View Image preference saved.";
  });

  settingsExport.addEventListener("click", async () => {
    try {
      const payload = HolsterSettings.encode(await chrome.storage.local.get(null), { target });
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `holster-settings-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      settingsBackupStatus.textContent =
        `Exported ${Object.keys(payload.settings).length} settings, without cookies, secrets or activity history.`;
    } catch (error) {
      settingsBackupStatus.textContent = error.message || "Could not export settings.";
    }
  });

  // Reads and validates a backup file; resolves { settings, dropped }.
  async function readBackup(file) {
    if (file.size > 2_000_000) throw new Error("That backup is too large.");
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      throw new Error("This is not a valid Holster settings backup.");
    }
    try {
      return HolsterSettings.decodeWithReport(payload, { target });
    } catch (error) {
      throw new Error(`${error.message}. Nothing was imported.`);
    }
  }

  settingsImportBtn.addEventListener("click", () => settingsImport.click());

  settingsImport.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (await privatePopup) throw new Error("Settings cannot be imported from a private window.");
      const { settings, dropped } = await readBackup(file);
      const count = Object.keys(settings).length;
      const skipped = dropped.length ? ` ${dropped.length} entries are not supported by this edition and will be skipped.` : "";
      if (!count) {
        settingsBackupStatus.textContent = `Nothing to import.${skipped}`;
        return;
      }
      const confirmed = await HolsterPopup.confirm(`Import ${count} settings? Your current values for them will be replaced.${skipped}`, {
        confirmLabel: "Import",
      });
      if (!confirmed) {
        settingsBackupStatus.textContent = "Import cancelled.";
        return;
      }
      await saveLocal(settings);
      settingsBackupStatus.textContent = `Imported ${count} settings; skipped ${dropped.length}.`;
      await loadTools();
    } catch (error) {
      settingsBackupStatus.textContent = error.message || "Could not import settings.";
    }
  });

  async function renderDiagnostics() {
    const localEntries = globalThis.HolsterDiagnostics?.snapshot() || [];
    let backgroundEntries = [];
    try {
      const response = await chrome.runtime.sendMessage({ type: "diagnostics:get" });
      backgroundEntries = response?.entries || [];
    } catch {}
    const entries = [...backgroundEntries, ...localEntries].sort((a, b) => a.timestamp - b.timestamp);
    document.getElementById("diagnosticsCount").textContent =
      entries.length ? `${entries.length} ${entries.length === 1 ? "error" : "errors"}` : "No errors";
    diagnosticsOutput.textContent = entries.length
      ? entries.map((entry) => `${new Date(entry.timestamp).toLocaleTimeString()}  ${entry.kind}\n${entry.message}`).join("\n\n")
      : "No errors recorded.";
  }

  document.getElementById("diagnosticsClear").addEventListener("click", async () => {
    globalThis.HolsterDiagnostics?.clear();
    await chrome.runtime.sendMessage({ type: "diagnostics:clear" }).catch(() => {});
    await renderDiagnostics();
  });

  HolsterPopup.register({
    id: "tools", label: "Tools", icon: "wrench", load: loadTools,
    state: ({ paused }) => (paused ? "warn" : undefined),
  });
})();
