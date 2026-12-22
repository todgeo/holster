# Holster architecture

One source tree, three browser editions (Chrome, Safari, Zen/Firefox). Nothing is
copied or patched per edition: the build selects files from a feature table, merges a
manifest overlay, generates a small `engine.js` describing the edition, and strips
edition-specific popup markup. Runtime code never sniffs the browser.

## Layout

```
manifest/base.json          shared manifest (name, permissions, host access, CSP, popup, options page)
manifest/<target>.json      overlay per edition: chrome (service worker, incognito spanning, Chrome 121),
                            safari (service worker, Safari 26, optional cookies), zen (gecko id, Firefox 156, event page);
                            chrome also makes cookies, webRequest and contentSettings optional
scripts/features.mjs        THE feature table, edition flags, CSP, load-order lists
scripts/build.mjs           node scripts/build.mjs --target chrome|safari|zen|all
scripts/lib/                manifest merge, generated files, popup assembly, invariants, zips, Zen source archive
scripts/build-time-tracker.mjs                       rebuilds time-tracker/ from vendor/time-tracker-4-browser
scripts/package-safari-app.mjs, check-safari-install.mjs, restore-safari-registration.mjs   Safari app tooling
src/shared/                 diagnostics.js, settings-schema.js (popup + background)
src/background/             message router, purge, content registry, feature modules
src/content/                common.js + one script per page tool (+ darkmode.css)
src/popup/                  shell.html, panels/<id>.html, core.js, features/<id>.js, boot.js
assets/                     icons
time-tracker/               generated Time Tracker build (do not edit; see vendor/…/HOLSTER_PIN.md)
vendor/time-tracker-4-browser/   pinned tracker source
tests/                      node:test suites; tests/helpers/ has the chrome.* mocks and jsdom loaders
dist/                       build output (git-ignored)
```

Inside `dist/<target>-extension` paths mirror `src/` (`background/…`, `content/…`,
`popup/…`, `shared/…`), plus the generated `engine.js`, `background.js` (service-worker
editions), `background/content-table.js`, `popup.html` and `manifest.json`, the icons,
`LICENSE`, `THIRD_PARTY_NOTICES.txt`, `PRIVACY.md` and `time-tracker/`.

## The feature table (`scripts/features.mjs`)

`FEATURES` is the single source of truth. Each entry:

```js
{
  id: "darkmode",                       // popup page id and HolsterBuild.features key
  targets: ["chrome", "zen"],           // editions that include it
  permissions: { default: [...], safari: [...] },   // per-target entry wins over default
  popup: { module: "popup/features/darkmode.js", panel: "popup/panels/darkmode.html" } | null,
  background: ["background/…js"] | { default: [...], chrome: [...] },
  content: [{ id, files: ["engine.js", "content/common.js", "content/darkmode.js"], css?, matches,
              excludeMatches?, runAt, allFrames, gate: { key, default } | null, perHost?: { prefix } }],
  assets?: ["content/nocookie.css"],    // packaged files the background injects on demand
}
```

The array order is the order of popup panels, popup modules and background modules.
`popup.group` (a `POPUP_GROUPS` key: everyday, sites, developer, video, tools) places a page
in a section of the popup's navigation rail; features of one group must be adjacent and the
groups in `POPUP_GROUPS` order (the build checks this).
Everything else derives from it:

- **Permissions** = `manifest/base.json` permissions ∪ the included features' permissions
  (the overlay can replace the base list and add `optional_permissions`).
- **Files**: the build copies exactly the files the included features name (plus the core
  lists below) and fails on a missing one; nothing else from `src/` ships.
- **`engine.js`**, **`background/content-table.js`**, **`popup.html`** and the background
  load order are generated from it.
- `tests/build.test.js` checks each edition ships exactly these files, permissions and
  pages; `tests/docs.test.js` checks the README matrix against it.

Other exports: `TARGETS`, `TARGET_FLAGS`, `EXTENSION_PAGES_CSP`, `CORE_BACKGROUND`,
`LATE_BACKGROUND`, `POPUP_HEAD_SCRIPTS`, `POPUP_TAIL_SCRIPTS`, the match lists, and
`DYNAMIC_CONTENT_SCRIPTS` (true; `false` emits feature content scripts as static manifest
entries without their CSS, for debugging only).

## `engine.js`

Generated per edition and loaded first in the background, the popup and every content
script injection:

```js
globalThis.HolsterBuild = Object.freeze({
  target: "zen", version: "2.3.0",
  features: Object.freeze({ tabcleaner: false, focus: true, … every feature id … }),
  flags: Object.freeze({ nocookieRejectOnlyForced: true, jstoggleBackend: "dnr",
                         speedStrictKeys: true, dynamicContentScripts: true }),
});
```

Behaviour that differs between editions is a flag in `TARGET_FLAGS`, not a check of the
user agent or of the extension URL scheme (the build rejects both). Feature detection of an
API (`if (chrome.declarativeNetRequest?.updateDynamicRules)`) is fine.

- `nocookieRejectOnlyForced`: cookie banners only get recognized reject clicks (Zen).
- `jstoggleBackend`: `contentSettings` (Chrome) or `dnr` (Safari, Zen). It also selects the
  background file: `background/js-toggle-content-settings.js` or `background/js-toggle-dnr.js`,
  so no edition ships the other backend's API (this keeps `web-ext lint` free of the
  Chrome-only `contentSettings` warning).
- `speedStrictKeys`: video shortcuts never fire with Ctrl/Alt (Zen). No edition fires them while typing.

## Background

Chrome and Safari get a generated `background.js` that `importScripts(...)` the list;
Zen gets the same list as `manifest.background.scripts` (event page). Order:

1. `CORE_BACKGROUND`: `engine.js`, `shared/diagnostics.js`, `shared/settings-schema.js`,
   `time-tracker/background.js`, `background/content-table.js`, `background/purge.js`,
   `background/messages.js`
2. feature modules in table order (tab-cleaner, nocookie, the JS Toggle backend,
   redirect-tracer, livecss, pip-core + pip)
3. `LATE_BACKGROUND`: `background/content-registry.js`

Rules: every listener is added synchronously at top level (MV3 workers and event pages
are restarted at will), and state that must survive a restart lives in storage
(`chrome.storage.session` for the redirect chains), not in memory.

**Message router** (`background/messages.js`): `HolsterMessages.on(type, async
(message, sender) => response)`. It answers only messages whose `type` has a handler and
whose sender is this extension's own page (`sender.id === chrome.runtime.id` and
`sender.url` under `chrome.runtime.getURL("")`); everything else is left to other
listeners (the Time Tracker's namespaced messages). A throwing handler is recorded in
diagnostics and answered `{ ok: false, error }`.

Content scripts get a separate route table, `HolsterMessages.onContent(type, async
(message, frame) => response)`, answered only for this extension's content scripts in an
http(s) frame of a tab. `frame` = `{ tabId, frameId, url, host }` comes from the browser's
sender record; a handler acts only on that frame and treats the message as untrusted (CSS
is read from storage, never taken from the message). Extension-page routes stay closed to
content scripts. Routes:

| type | module | reply |
|---|---|---|
| `diagnostics:get`, `diagnostics:clear` | messages.js | `{ entries }`, `{ ok }` |
| `redirects:get { tabId }` | redirect-tracer.js | `{ chain, finalUrl, finalStatus }` |
| `jstoggle:get { host }`, `jstoggle:set { host, enabled }` | js-toggle-*.js | `{ supported, enabled }` or `{ supported: false, reason }` |
| `pip { tabId }` | pip.js | `{ action }` or `{ error }` |
| content: `livecss:apply` | livecss.js | `{ ok, applied }`: swaps the frame's inserted sheet for the stored `livecss_<host>` (none while paused) |
| content: `nocookie:css { hide }` | nocookie.js | `{ ok }`: inserts or removes `content/nocookie.css` in the frame |

**Optional permissions (Chrome)**: `cookies`, `webRequest` and `contentSettings` are
requested from a user gesture with `HolsterPopup.ensurePermission(name, request)` (Cookies
and Redirects nav clicks, the JavaScript switch). The redirect tracer adds its webRequest
listeners at start-up when the API exists and again on `permissions.onAdded`; the
contentSettings backend looks the API up on every call.

**Purge** (`background/purge.js`): on install/update, removes the storage of deleted
features (AI Summarize, Music Recognizer) from local and session storage. No defaults are
written; every reader applies its own default for an absent key.

**JS Toggle, DNR backend**: blocked hosts in `jstoggle_blocked_hosts`; one dynamic rule per
host in the reserved id range 910000–919999 that appends `Content-Security-Policy:
script-src 'none'` to the host's documents and frames. Rules are reconciled from storage at
every start and on storage changes. Existing rules or a successful update establish support.
If needed, the probe (id 919999) runs once per browser session: proven support is saved in
`storage.session`. A rejected rule is reported as `{ supported: false, reason }` and kept in
memory only, so the next worker start probes again.

## Content scripts

Every feature content script is injected after `engine.js` and `content/common.js`:

```js
globalThis.HolsterContent ??= { host, isPaused(data), watch(keys, cb) → unsubscribe, once(name) }
```

Rules for every script: start with `if (HolsterContent.once("<name>")) return;`, read
settings only through `watch` (which adds `sl_paused_hosts` and calls back again on every
relevant `storage.onChanged`), apply and tear down live, work both at `document_start` and
when injected into an already-loaded page, and never listen for popup messages. The popup
only writes storage. `watch` keeps one `storage.onChanged` listener per frame for all
feature scripts and batches their reads into one `storage.local.get`. Scripts that run on
every page stay idle until there is work (the video controller adds its DOM observer,
scroll listeners and stylesheet only once a player exists). Styles a page should not see
(Live CSS, the cookie-banner rules) are inserted by the background through the content
routes above. Live CSS falls back to a page `<style>` if the background request fails.
Cookie consent requests hiding CSS only if the document matches a banner selector and
no reject or close control was clicked. The build reads the selector list from the first
rule of `content/nocookie.css` and supplies it to `content/nocookie.js`.

**Dynamic registration** (`background/content-registry.js`) turns the content table and
storage into `scripting.registerContentScripts` registrations with ids
`holster-<row id>`:

- `gate: { key, default }`: registered while the stored boolean (or the default) is true.
- `perHost` with a gate (dark mode): gate on → all matches except hosts whose
  `darkmode_<host>` is false; gate off → only hosts whose `darkmode_<host>` is true.
- `perHost` without a gate (Live CSS): only hosts with a non-empty `livecss_<host>`.
- `gate: { tracker: true }` (the Time Tracker's `time-tracker/content_scripts.js`):
  registered while tracking is on (`__holster_tt4b_paused` is not true), an enabled limit
  rule exists (`__holster_tt4b__LIMIT`) or a focus session is running or paused
  (`__holster_tt4b_focus_active`, written by the tracker's focus service). The script also
  enforces limits and focus blocking, so pausing tracking alone keeps it. It starts one
  tracker per frame, so re-injection into a tab that still runs it counts no time twice.
- Hosts in `sl_paused_hosts` become `excludeMatches`, except for rows with `ignorePause`
  (the tracker keeps tracking where page tools are paused).

It reconciles at the first background start of a browser session (marked in
`storage.session` as `content_registry_synced`; a worker woken later in the same session
skips it), on `runtime.onStartup`, and on changes of any gate key, per-host key or
`sl_paused_hosts`, except Live CSS edits that keep a site's CSS non-empty (single flight:
changes during a run cause one more pass). Limit rule writes reconcile only when "any rule
enabled" changes, not when the tracker records usage. It reads only those keys (`storage.local.getKeys`
where available). It diffs against `getRegisteredContentScripts`, so it is idempotent across
worker restarts, and injects (`insertCSS`, then `executeScript`) into already-open tabs that
a changed registration newly covers; private, discarded and restricted tabs are skipped.
Without `registerContentScripts` it keeps the registrations in session storage and injects
from `webNavigation.onCommitted` instead. No content script is a static manifest entry.

## Popup

`popup.html` is assembled at build time: `src/popup/shell.html` (head, all CSS and the
design tokens, the icon sprite, empty `#nav`, `#pages`, `#modals`) + `panels/<id>.html` of
each included feature in table order, each page tagged with `data-group` and
`data-group-label` from the feature table +
the scripts `engine.js`, `shared/diagnostics.js`, `shared/settings-schema.js`,
`popup/core.js`, `popup/features/<id>.js` …, `popup/boot.js`.

**`data-targets`** is the only per-edition popup mechanism: an element with
`data-targets="chrome safari"` is kept only in those editions (the attribute is then
removed; an unknown edition name fails the build). There is no string replacement of HTML
or JS anywhere in the build.

**`popup/core.js`** exposes `HolsterPopup`:

- `register({ id, label, icon, load?, onLeave?, state? })`; `icon` is a sprite id from
  `shell.html` (`"moon"` → `#i-moon`); `load({ userInitiated })` runs each time the page is
  shown, synchronously from the nav click (so Safari's cookie permission request keeps the
  user gesture); `state({ data, host, paused })` returns `true` for the rail's "on" dot,
  `"warn"` for attention, anything else for no dot (`data` is all of `storage.local`).
- `registered()`, `privatePopup` (Promise<boolean>, only ever true on Chrome),
  `saveLocal(items)`, `removeLocal(keys)` (both no-ops in a private Chrome window),
  `activeTab()`, `activeHost()` (http(s) hostname or "").
- `confirm(message, { confirmLabel, cancelLabel, danger })` → Promise<boolean>: the
  in-popup accessible dialog. `window.confirm/alert/prompt` are banned by the build.
- `icon(name)` → an `<svg class="icon">` using the sprite.

**`popup/boot.js`** builds the navigation rail from the registry (page order, with a
heading per group), keeps the "on" dots current from `storage.onChanged`, restores
`last_tab` (falling back to Time), shows the private-window notice, and fills Zen's
website-permission line.

**Preview**: `npm run preview [-- --target zen --port 4311]` serves a built edition's
`popup.html` with `scripts/preview/chrome-mock.js` (a `chrome.*` stand-in with sample data;
`?url=`, `?page=`, `?empty=1`, `?private=1`) for visual checks in a normal browser tab.
Nothing in `scripts/` ships.

## Settings schema (`src/shared/settings-schema.js`)

`HolsterSettings` is the only gate between storage and backup files:

- `encode(storage, { target })` → `{ format: "holster-settings", version: 1, createdAt,
  settings }` with only portable preferences (lenient: an invalid stored value is left out).
- `decode(payload, { target })` / `decodeWithReport` → `{ settings, dropped }` (strict: any
  invalid value of a known key rejects the whole file). Keys of features the edition lacks,
  and unknown keys, are dropped and counted.
- `sanitize(settings, { target })`, and `isHostname(value)`: the one hostname rule used by
  the schema, the content registry, the JS Toggle and the Tab Cleaner popup.

Every key has an exact rule and an owning feature: hostnames only in host lists and
per-site keys, no regex site rules, CSS without `@import`, `url(`, `image-set(`,
`-moz-binding` or backslashes, enums, finite numbers in range, unique shortcut ids, no
prototype keys. `closed_tabs`, tracker data, session data and anything unknown are never
exported.

## Build pipeline and invariants (`scripts/build.mjs`)

For each target: read the feature table and manifests → deep-merge base + overlay (objects
merge, arrays replace) → version from `package.json` → compute permissions → fill the
background list (Zen) → generate `engine.js`, `background/content-table.js`, `popup.html`
and `background.js` → copy the allowlisted files, icons, LICENSE and `time-tracker/` →
`node --check` every JS file → invariants → deterministic zip. The Zen build also writes the
review source archive (src, manifest, scripts, tests, docs, assets, root files and the
vendor sources without `node_modules`/`dist_prod`). Finally `dist/SHA256SUMS`.

Invariants (`scripts/lib/invariants.mjs`, build fails on any):

- `web_accessible_resources` lists only the tracker's limit overlay and its icon
  (`WEB_ACCESSIBLE_ALLOWED`). The Chrome overlay marks them `use_dynamic_url`: content
  scripts get a per-session ID from `runtime.getURL`, the framed page still runs at the
  real extension origin, so the tracker's modal bridge pins that origin
  (`getExtensionOrigin()`), not the URL's
- no `<all_urls>`, no `tabCapture`; the extension-page CSP equals `EXTENSION_PAGES_CSP`
  (`… connect-src 'none' …`) on every edition
- Zen has no `service_worker`; Chrome/Safari have no `background.scripts`
- no static content scripts (all are registered at runtime); every file of every content-table row
  and every file the manifest references exists
- Holster's own JS/HTML/JSON contains no blocking dialogs, no `navigator.userAgent`, no
  extension URL scheme literals, no AI/ACRCloud hosts, no legacy platform detection

Zips use fixed timestamps and sorted entries, so two builds of the same tree are
byte-identical (`tests/build.test.js` rebuilds and compares).

## How to add a feature

1. Add an entry to `FEATURES` in `scripts/features.mjs` (id, targets, permissions, popup,
   background, content rows). Place it in its popup group, where its panel should appear.
2. Popup: `src/popup/panels/<id>.html` containing exactly one
   `<div class="page" id="page-<id>">`, and `src/popup/features/<id>.js` that wires the panel
   and calls `HolsterPopup.register({ id, label, icon, load, state })`. Follow DESIGN.md
   (page header, cards, tokens). Write settings with
   `saveLocal`; use `data-targets` for edition-specific wording.
3. Content script: `src/content/<name>.js` starting with the `once` guard and reading its
   settings through `HolsterContent.watch`, with live teardown. Give its row a `gate` (or
   `perHost`) so it is only registered where it is on.
4. Background: a module under `src/background/` that registers listeners at top level and
   router handlers with `HolsterMessages.on`.
5. Storage keys: add a rule to `src/shared/settings-schema.js` if the key is a portable
   preference (and to `DOCUMENTED` in `tests/settings-schema-coverage.test.js`).
6. Add a row to the README feature matrix, then `npm test` and `npm run lint:zen`.
