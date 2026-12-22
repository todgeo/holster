"use strict";

// Time & Focus: today's tracked time, tracking pause and quick focus sessions.
(() => {
  const { privatePopup, saveLocal } = HolsterPopup;

  const TRACKER_NAMESPACE = "holster-time-tracker";
  const TRACKER_PAUSE_KEY = "__holster_tt4b_paused";
  const trackerPaused = document.getElementById("trackerPaused");
  const trackerToday = document.getElementById("trackerToday");
  const trackerTodayDetail = document.getElementById("trackerTodayDetail");
  const trackerState = document.getElementById("trackerState");
  const trackerSession = document.getElementById("trackerSession");
  const trackerStartSession = document.getElementById("trackerStartSession");
  const trackerStopSession = document.getElementById("trackerStopSession");
  const trackerMessage = document.getElementById("trackerMessage");
  let trackerRefreshTimer = null;

  async function trackerRequest(code, data) {
    if (await privatePopup) throw new Error("Time & Focus is off in private windows.");
    const response = await chrome.runtime.sendMessage({
      namespace: TRACKER_NAMESPACE,
      code,
      data,
    });
    if (!response || response.code !== "success") {
      throw new Error(response?.msg || "Time Tracker is unavailable.");
    }
    return response.data;
  }

  function trackerDateKey(value = new Date()) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return year + month + day;
  }

  function formatTrackedTime(milliseconds) {
    const minutes = Math.floor(Math.max(0, milliseconds) / 60000);
    if (minutes < 60) return minutes + "m";
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? hours + "h " + rest + "m" : hours + "h";
  }

  async function loadFocus() {
    clearInterval(trackerRefreshTimer);
    if (await privatePopup) {
      trackerPaused.disabled = true;
      trackerStartSession.disabled = true;
      trackerStopSession.disabled = true;
      document.getElementById("trackerOpenDashboard").disabled = true;
      document.getElementById("trackerOpenFocus").disabled = true;
      trackerToday.textContent = "Not tracked";
      trackerState.textContent = "Off in private windows";
      trackerTodayDetail.textContent = "Private browsing is excluded.";
      trackerMessage.textContent = "Time & Focus is off in private windows.";
      return;
    }
    try {
      const pauseState = await chrome.storage.local.get(TRACKER_PAUSE_KEY);
      trackerPaused.checked = pauseState[TRACKER_PAUSE_KEY] !== true;
      await refreshTrackerPanel();
      trackerRefreshTimer = setInterval(refreshTrackerPanel, 5000);
    } catch (error) {
      trackerMessage.textContent = error.message;
    }
  }

  async function refreshTrackerPanel() {
    try {
      const [rows, session] = await Promise.all([
        trackerRequest("stat.sites", { date: trackerDateKey(), mergeDate: true }),
        trackerRequest("focus.current"),
      ]);
      const siteRows = Array.isArray(rows) ? rows : [];
      const milliseconds = siteRows.reduce((total, row) => total + (Number(row.focus) || 0), 0);
      const visits = siteRows.reduce((total, row) => total + (Number(row.time) || 0), 0);
      const sites = new Set(siteRows.map((row) => row?.siteKey?.host).filter(Boolean)).size;
      const paused = (await chrome.storage.local.get(TRACKER_PAUSE_KEY))[TRACKER_PAUSE_KEY] === true;

      trackerPaused.checked = !paused;
      trackerToday.textContent = formatTrackedTime(milliseconds);
      trackerState.textContent = paused ? "Tracking paused" : "Tracking active";
      trackerState.classList.toggle("on", !paused);
      trackerTodayDetail.textContent = sites
        ? `${sites} ${sites === 1 ? "site" : "sites"}, ${visits} ${visits === 1 ? "visit" : "visits"}`
        : "Nothing tracked yet today. Time counts while a page is focused.";

      const active = session && (session.state === "running" || session.state === "paused");
      trackerSession.textContent = active
        ? `${session.state === "paused" ? "Paused" : "Running"}: ` +
          `${Math.round((session.duration || 0) / 60)}-minute ${session.phase === "break" ? "break" : "focus"}`
        : "No session is running.";
      trackerStartSession.hidden = !!active;
      trackerStopSession.hidden = !active;
      trackerMessage.textContent = "";
    } catch (error) {
      trackerMessage.textContent = error.message;
    }
  }

  trackerPaused.addEventListener("change", async () => {
    await saveLocal({ [TRACKER_PAUSE_KEY]: !trackerPaused.checked });
    await refreshTrackerPanel();
  });

  trackerStartSession.addEventListener("click", async () => {
    trackerStartSession.disabled = true;
    try {
      await trackerRequest("focus.action", {
        action: "start",
        config: {
          method: "focus",
          policy: "block",
          cond: [],
          duration: 25 * 60,
          allowDelay: true,
        },
      });
      await refreshTrackerPanel();
    } catch (error) {
      trackerMessage.textContent = error.message;
    } finally {
      trackerStartSession.disabled = false;
    }
  });

  trackerStopSession.addEventListener("click", async () => {
    try {
      await trackerRequest("focus.action", "stop");
      await refreshTrackerPanel();
    } catch (error) {
      trackerMessage.textContent = error.message;
    }
  });

  function openTrackerRoute(route) {
    chrome.tabs.create({
      url: chrome.runtime.getURL("time-tracker/static/app.html#" + route),
    });
  }

  document.getElementById("trackerOpenDashboard").addEventListener("click", () => {
    openTrackerRoute("/tracking/dashboard");
  });

  document.getElementById("trackerOpenFocus").addEventListener("click", () => {
    chrome.tabs.create({
      url: chrome.runtime.getURL("time-tracker/static/popup.html#/focus"),
    });
  });

  HolsterPopup.register({
    id: "focus",
    label: "Time & Focus",
    icon: "timer",
    load: loadFocus,
    state: ({ data, isPrivate }) => !isPrivate && data.__holster_tt4b_paused !== true,
    onLeave: () => clearInterval(trackerRefreshTimer),
  });
})();
