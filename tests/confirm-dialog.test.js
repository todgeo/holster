"use strict";

// The in-popup confirm dialog (HolsterPopup.confirm) is keyboard
// accessible, and no blocking browser dialog is left in the source.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { root, loadPopup, settle } = require("./helpers/extension.js");

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(js|html)$/.test(entry.name) ? [full] : [];
  });
}

test("no window.confirm / alert / prompt anywhere in src/", () => {
  for (const file of sourceFiles(path.join(root, "src"))) {
    const text = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(text, /\bwindow\.(confirm|alert|prompt)\b/, file);
    assert.doesNotMatch(text, /(?<![\w.$]|function )(confirm|alert|prompt)\s*\(/, file);
  }
});

test("confirm traps focus, closes on Escape from anywhere and restores focus", async (t) => {
  const popup = await loadPopup("zen");
  t.after(() => popup.window.close());
  const { document, window } = popup;
  const opener = document.getElementById("pauseSiteBtn");
  opener.disabled = false;
  opener.focus();
  assert.equal(document.activeElement, opener);

  const answer = window.HolsterPopup.confirm("Really?", { confirmLabel: "Yes", danger: true });
  const dialog = document.querySelector(".confirm-dialog");
  const [cancel, ok] = dialog.querySelectorAll("button");
  assert.equal(document.activeElement, cancel, "destructive dialogs start on Cancel");
  const key = (target, init) => target.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  key(document.activeElement, { key: "Tab" });
  assert.equal(document.activeElement, ok);
  key(document.activeElement, { key: "Tab", shiftKey: true });
  assert.equal(document.activeElement, cancel);
  // Focus lost to the page body (e.g. a click on the message): Escape still closes.
  document.activeElement.blur();
  key(document.body, { key: "Escape" });
  assert.equal(await answer, false);
  assert.equal(document.querySelector(".confirm-dialog"), null);
  assert.equal(document.activeElement, opener, "focus returns to the opener");

  // Two dialogs never share an id for aria-labelledby.
  const first = window.HolsterPopup.confirm("One");
  const firstId = document.querySelector(".confirm-dialog").getAttribute("aria-labelledby");
  key(document.body, { key: "Escape" });
  await first;
  const second = window.HolsterPopup.confirm("Two");
  const secondDialog = document.querySelector(".confirm-dialog");
  assert.notEqual(secondDialog.getAttribute("aria-labelledby"), firstId);
  assert.equal(document.getElementById(secondDialog.getAttribute("aria-labelledby")).textContent, "Two");
  document.querySelector(".confirm-overlay").click(); // backdrop
  assert.equal(await second, false);
  await settle();
});
