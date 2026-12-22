"use strict";

// Picture-in-Picture: pops the main video of the active tab into a floating window.
(() => {
  const { activeTab } = HolsterPopup;
  const pipBtn = document.getElementById("pipBtn");
  const pipStatus = document.getElementById("pipStatus");
  const pipLabel = document.getElementById("pipLabel");

  pipBtn.addEventListener("click", enterPiP);

  async function enterPiP() {
    pipStatus.textContent = "";
    pipStatus.className = "pip-status";

    const tab = await activeTab();
    if (!tab) {
      pipStatus.textContent = "No active tab";
      pipStatus.className = "pip-status err";
      return;
    }

    try {
      const result = await chrome.runtime.sendMessage({ type: "pip", tabId: tab.id });
      if (!result) {
        pipStatus.textContent = "Could not access page";
        pipStatus.className = "pip-status err";
      } else if (result.error) {
        pipStatus.textContent = result.error;
        pipStatus.className = "pip-status err";
      } else if (result.action === "entered") {
        pipStatus.textContent = "Video in Picture-in-Picture";
        pipStatus.className = "pip-status ok";
        pipBtn.classList.add("active");
        pipLabel.textContent = "Bring video back";
      } else if (result.action === "exited") {
        pipStatus.textContent = "Exited Picture-in-Picture";
        pipStatus.className = "pip-status ok";
        pipBtn.classList.remove("active");
        pipLabel.textContent = "Pop out video";
      }
    } catch (err) {
      globalThis.HolsterDiagnostics?.record("pip-popup", err);
      pipStatus.textContent = err.message;
      pipStatus.className = "pip-status err";
    }
  }

  HolsterPopup.register({ id: "pip", label: "Picture-in-Picture", icon: "pip" });
})();
