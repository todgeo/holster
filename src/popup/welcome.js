"use strict";

// Welcome panel of a new installation: the tools that are on by default, each
// with the switch its own page has. background/first-run.js sets
// `first_run_pending`; popup/boot.js shows this panel while it is set and
// clears it when the user presses Done or opens a tool. Never shown in a
// private window, where settings are read-only.
(() => {
  const PENDING_KEY = "first_run_pending";
  // Time & Focus stores a pause; every other row an "enabled" flag that is on when absent.
  const PAUSE_KEYS = new Set(["__holster_tt4b_paused"]);
  const page = document.getElementById("page-welcome");
  const inputs = page ? [...page.querySelectorAll("input[data-key]")] : [];

  const isOn = (key, value) => (PAUSE_KEYS.has(key) ? value !== true : value !== false);
  const stored = (key, on) => (PAUSE_KEYS.has(key) ? !on : on);

  for (const input of inputs) {
    input.addEventListener("change", () => {
      const key = input.dataset.key;
      void HolsterPopup.saveLocal({ [key]: stored(key, input.checked) });
    });
  }

  async function pending() {
    if (!page || (await HolsterPopup.privatePopup)) return false;
    const data = await chrome.storage.local.get([PENDING_KEY]);
    return data[PENDING_KEY] === true;
  }

  async function load() {
    const data = await chrome.storage.local.get(inputs.map((input) => input.dataset.key));
    for (const input of inputs) input.checked = isOn(input.dataset.key, data[input.dataset.key]);
  }

  const finish = () => HolsterPopup.removeLocal([PENDING_KEY]);

  globalThis.HolsterWelcome = Object.freeze({ pending, load, finish });
})();
