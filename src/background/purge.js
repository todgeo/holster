"use strict";

// One-time cleanup on install/update: AI Summarize and Music Recognizer were
// removed; their settings, API keys and history are purged from local and
// session storage. No defaults are written: every reader of a setting applies
// its own default when the key is absent (tab-cleaner.js, content scripts,
// popup modules, content-registry.js gates).
(() => {
  const PURGED_KEYS = Object.freeze([
    "ai_provider", "ai_length", "ai_model_openai", "ai_model_anthropic", "ai_model_xai",
    "ai_key_openai", "ai_key_anthropic", "ai_key_xai",
    "acr_host", "acr_key", "acr_secret", "music_history",
  ]);

  chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.remove([...PURGED_KEYS]).catch(() => {});
    chrome.storage.session?.remove?.([...PURGED_KEYS])?.catch?.(() => {});
  });
})();
