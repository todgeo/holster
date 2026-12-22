"use strict";

// Live CSS Editor: per-site custom CSS. Edits are written to livecss_<host>
// while you type (debounced); content/livecss.js applies them live.
(() => {
  const { saveLocal, removeLocal, activeHost } = HolsterPopup;
  const SAVE_DELAY_MS = 250;

  const livecssHostEl = document.getElementById("livecssHost");
  const livecssEditor = document.getElementById("livecssEditor");
  const livecssSaved = document.getElementById("livecssSaved");
  const SAVED_HINT = livecssSaved.textContent;
  const livecssClear = document.getElementById("livecssClear");

  let livecssHost = "";
  let saveTimer = null;

  async function loadLiveCSS() {
    livecssHost = await activeHost();
    livecssHostEl.textContent = livecssHost ? `CSS for ${livecssHost}` : "Not available on this page";
    livecssEditor.disabled = !livecssHost;
    livecssClear.disabled = !livecssHost;
    if (!livecssHost) {
      livecssEditor.value = "";
      return;
    }

    const key = "livecss_" + livecssHost;
    const data = await chrome.storage.local.get([key]);
    livecssEditor.value = typeof data[key] === "string" ? data[key] : "";
  }

  // An empty editor removes the key, so the site stops getting the script.
  async function persist() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!livecssHost) return;
    const key = "livecss_" + livecssHost;
    if (livecssEditor.value.trim()) await saveLocal({ [key]: livecssEditor.value });
    else await removeLocal(key);
    livecssSaved.textContent = livecssEditor.value.trim() ? `Saved for ${livecssHost}.` : SAVED_HINT;
  }

  function persistSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, SAVE_DELAY_MS);
  }

  livecssEditor.addEventListener("input", persistSoon);
  // Best effort when the popup closes inside the debounce window.
  window.addEventListener("pagehide", () => { if (saveTimer) void persist(); });

  // Allow Tab key to insert spaces in textarea
  let tabReleased = false;
  livecssEditor.addEventListener("blur", () => { tabReleased = false; });
  livecssEditor.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      tabReleased = true;
      return;
    }
    if (e.key === "Tab" && !e.shiftKey && !tabReleased) {
      e.preventDefault();
      const start = livecssEditor.selectionStart;
      const end = livecssEditor.selectionEnd;
      livecssEditor.value = livecssEditor.value.substring(0, start) + "  " + livecssEditor.value.substring(end);
      livecssEditor.selectionStart = livecssEditor.selectionEnd = start + 2;
      livecssEditor.dispatchEvent(new Event("input"));
    }
  });

  livecssClear.addEventListener("click", async () => {
    if (!livecssEditor.value.trim()) return;
    const confirmed = await HolsterPopup.confirm(`Delete the custom CSS for ${livecssHost}?`, {
      confirmLabel: "Delete CSS",
      danger: true,
    });
    if (!confirmed) return;
    livecssEditor.value = "";
    await persist();
  });

  HolsterPopup.register({
    privateWrites: true,
    id: "livecss", label: "Live CSS", icon: "brush", load: loadLiveCSS,
    state: ({ data, host, paused }) => !paused && !!host &&
      typeof data["livecss_" + host] === "string" && data["livecss_" + host].trim() !== "",
    // Leaving the page (or closing the popup soon after) must not drop the last edit.
    onLeave: () => { if (saveTimer) void persist(); },
  });
})();
