"use strict";

// Ephemeral, bounded, URL-redacted error log shared by the popup and the
// background. Nothing is persisted; the Tools panel shows and clears it.
(() => {
  const entries = [];
  const MAX_ENTRIES = 25;
  const MAX_TEXT_LENGTH = 2000;

  function sanitize(value) {
    return String(value || "")
      .replace(/https?:\/\/[^\s)\]}]+/gi, "[redacted-url]")
      .slice(0, MAX_TEXT_LENGTH);
  }

  function describe(value) {
    if (value instanceof Error) {
      return { message: sanitize(`${value.name}: ${value.message}`), stack: sanitize(value.stack) };
    }
    if (value && typeof value === "object") {
      return {
        message: sanitize(value.message || value.reason || value.name || "Extension error"),
        stack: sanitize(value.stack),
      };
    }
    return { message: sanitize(value || "Extension error"), stack: "" };
  }

  function record(kind, value) {
    const detail = describe(value);
    entries.push(Object.freeze({
      timestamp: Date.now(),
      kind: sanitize(kind || "error"),
      message: detail.message,
      stack: detail.stack,
    }));
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  }

  const diagnostics = Object.freeze({
    record,
    snapshot: () => entries.map((entry) => ({ ...entry })),
    clear: () => entries.splice(0, entries.length),
  });

  globalThis.HolsterDiagnostics = diagnostics;

  if (typeof globalThis.addEventListener !== "function") return;
  globalThis.addEventListener("error", (event) => {
    record("uncaught-error", event?.error || event?.message);
  });
  globalThis.addEventListener("unhandledrejection", (event) => {
    record("unhandled-rejection", event?.reason);
  });
})();
