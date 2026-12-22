# Holster vendor pin

- Upstream: https://github.com/sheepzh/time-tracker-4-browser
- Commit: `2f400690b0eca1f3c60b3c6b3d4fad9e30929c4d`
- Retrieved: 2026-09-18
- Archive SHA-256: `b74d731cd4dd7619aad649c27b7db554c9314ce424fbe03fac9e29f94bcf70ac`
- License: MIT; see `LICENSE` and `LICENSE_ANTI_996` in this directory.

The IndexedDB adapter serializes schema upgrades across tracker tables and invalidates connections on version changes. Existing database names and records are retained.

Holster keeps this source isolated and applies a small local integration patch:

- use the upstream dashboard, limits, focus sessions, reports, and file migration;
- keep storage, runtime messages, alarms, and packaged assets under a Holster tracker namespace;
- default statistics to IndexedDB;
- disable remote backup, browser-account synchronization, install/uninstall web pages, side-panel ownership, and external callback notifications;
- add a local master pause for tracking.
- remove unused cloud-backup, callback-notification, side-panel, and contribution UI modules from this local build; keep stored-data compatibility and local file import/export.
- delete the unused browser-sync option code (`OptionDatabase` `#sync`/`sync()`/`download()`/`#copy` and `OptionHolder.sync()/download()`), so the packaged tracker never references `chrome.storage.sync`.
- only let content scripts make the requests they need (`src/background/sender-policy.ts`);
  everything else (import, delete, options, categories, limit editing) must come
  from the tracker's own extension pages.
- resolve packaged resources under `time-tracker/` (`getUrl` in `src/api/chrome/runtime.ts`),
  so the limit overlay, reminder icon and dashboard links point at real files.
- mark "already injected" in the content script's isolated world instead of a
  DOM element whose id carried the extension ID.
- battery: report focus time in 5-second batches (immediately on pause, window
  blur or page hide), run no tracking timer while a tab is paused, batch period
  statistics every 20 s on every browser, skip limit writes when no rule
  matches, follow same-document URL changes with the Navigation API instead of a
  500 ms poll, start the run/media-time timer only on sites that use it, and drop
  the once-a-minute option poll from every tab.
- deduplicate toolbar badge writes per tab and for the global focus badge, retry failed
  writes, and invalidate tab badge entries on navigation or tab removal.
- content scripts: start one tracker per frame (the injection guard runs before
  `NormalTracker`), because Holster's content registry re-injects the script into open
  tabs when it turns back on; publish whether a focus session is alive as
  `__holster_tt4b_focus_active` in `storage.local`, so the registry keeps the script
  while a session can block sites.
- `.gitignore`: `dist*` is anchored to the root so `src/**/Distribution/` is kept,
  and `package-lock.json` is committed so `npm ci` works from a clone.
- the limit overlay's message bridge trusts the extension's real origin
  (`getExtensionOrigin()`), because the Chrome edition loads the overlay through a
  per-session dynamic URL (`web_accessible_resources.use_dynamic_url`) while the framed
  page runs at the real origin.
