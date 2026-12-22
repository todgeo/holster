"use strict";

// Things that must stay absent from the sources, plus YouTube Unhook's
// no-polling behaviour. Dialogs, consent clicking, site pause, X Dim storage
// and the settings boundary are covered by behaviour tests elsewhere
// (confirm-dialog, content, content-scripts, tools, settings-schema).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { root, readRoot, loadContent, settle } = require("./helpers/extension.js");

function sourceFiles(directory) {
  return fs.readdirSync(path.join(root, directory), { recursive: true })
    .filter((file) => /\.(js|html|css)$/.test(file))
    .map((file) => `${directory}/${file}`);
}

test("AI Summarize and Music Recognizer are gone from the sources and manifests", () => {
  for (const file of [...sourceFiles("src"), "manifest/base.json", "manifest/chrome.json", "manifest/safari.json", "manifest/zen.json"]) {
    const source = readRoot(file);
    assert.doesNotMatch(source, /api\.openai\.com|api\.anthropic\.com|api\.x\.ai|acrcloud|tabCapture/i, file);
    assert.doesNotMatch(source, /page-summarize|page-music|loadSummarize|identifyWithACR/, file);
  }
});

test("legacy Focus engine and its cleanup are absent from the background", () => {
  for (const file of sourceFiles("src/background")) {
    assert.doesNotMatch(readRoot(file), /captureBlockedFocusAttempt|saveFocusAttempt|FocusCore|focusTick|focus_config_v1|900001/, file);
  }
});

test("YouTube Unhook follows navigation events instead of polling", async (t) => {
  const intervals = [];
  const { window, document } = await loadContent("chrome", "content/unhook.js", "https://www.youtube.com/", {
    setup(w) {
      w.setInterval = (...args) => { intervals.push(args); return 0; };
    },
  });
  t.after(() => window.close());
  await settle();
  assert.ok(document.getElementById("sl-unhook"));
  window.dispatchEvent(new window.Event("yt-navigate-finish"));
  document.dispatchEvent(new window.Event("yt-navigate-finish"));
  await settle();
  assert.deepEqual(intervals, []);
});
