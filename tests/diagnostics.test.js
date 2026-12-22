"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readRoot } = require("./helpers/extension.js");

const source = readRoot("src/shared/diagnostics.js");

function load() {
  const listeners = {};
  const context = vm.createContext({
    Date,
    Error,
    addEventListener(type, listener) { listeners[type] = listener; },
  });
  vm.runInContext(source, context, { filename: "diagnostics.js" });
  return { diagnostics: context.HolsterDiagnostics, listeners };
}

test("diagnostics are ephemeral, bounded, and redact page URLs", () => {
  const { diagnostics, listeners } = load();
  assert.equal(typeof listeners.error, "function");
  assert.equal(typeof listeners.unhandledrejection, "function");
  for (let i = 0; i < 30; i += 1) {
    diagnostics.record("test", new Error(`Failure ${i} at https://private.example/account?id=42`));
  }
  const entries = diagnostics.snapshot();
  assert.equal(entries.length, 25);
  assert.doesNotMatch(JSON.stringify(entries), /private\.example|account\?id=42/);
  diagnostics.clear();
  assert.equal(diagnostics.snapshot().length, 0);
});

test("diagnostics need no browser or platform detection", () => {
  assert.doesNotMatch(source, /userAgent|HolsterBuild|safariMajor/);
  const { diagnostics, listeners } = load();
  listeners.unhandledrejection({ reason: new Error("boom") });
  assert.equal(diagnostics.snapshot()[0].kind, "unhandled-rejection");
});
