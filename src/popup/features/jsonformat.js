"use strict";

// JSON Formatter: formats pure JSON responses.
(() => {
  const { saveLocal } = HolsterPopup;

  const jsonformatToggle = document.getElementById("jsonformatToggle");
  const jsonformatStatus = document.getElementById("jsonformatStatus");

  let ctx = { host: "", paused: false };

  async function loadJsonFormat() {
    ctx = await HolsterPopup.pageContext();
    const data = await chrome.storage.local.get(["jsonformat_enabled"]);
    const enabled = data.jsonformat_enabled !== false;
    jsonformatToggle.checked = enabled;
    updateJsonFormatUI(enabled);
  }

  function updateJsonFormatUI(on) {
    HolsterPopup.siteStatus(jsonformatStatus, {
      on, ctx, appliesHere: false,
      acting: "", elsewhere: "On for JSON responses", off: "Off. JSON pages show as raw text.",
    });
    document.getElementById("page-jsonformat").classList.toggle("page-off", !on);
  }

  jsonformatToggle.addEventListener("change", async () => {
    const enabled = jsonformatToggle.checked;
    updateJsonFormatUI(enabled);
    await saveLocal({ jsonformat_enabled: enabled });
  });

  HolsterPopup.register({
    privateWrites: true,
    // No rail dot: whether the current page is JSON is only known to the page.
    id: "jsonformat", label: "JSON Formatter", icon: "braces", load: loadJsonFormat,
  });
})();
