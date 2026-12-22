# Holster validation checklist

What is verified automatically on every `npm test`, what was checked once by hand on the
build machine, and what still needs a real browser.

## Automated checks

`npm test` builds Chrome, Safari and Zen from scratch and then runs `node --test` with the
suites in `tests/`. Everything runs offline in Node with jsdom and `chrome.*` mocks
(`tests/helpers/extension.js`, `tests/helpers/browser.js`); it takes about 30 seconds.

| Area | Suites | What is checked |
|---|---|---|
| Build output | `build.test.js`, `build-options.test.js`, `docs.test.js` | version and identity per edition; permissions = base ∪ features; identical CSP with `connect-src 'none'`; service worker vs event page; `engine.js` and the content table encode the feature table; each edition ships exactly its features' files; no forbidden patterns; web-accessible resources limited to the tracker's limit overlay and icon; checksums; a rebuild is byte-identical; Zen source archive contents; `HOLSTER_ZEN_UPDATE_URL` (https only, Zen only); README matrix = feature table; docs point at existing files |
| End to end | `e2e-popup.test.js` | per edition: the built popup in jsdom wired through messaging to the built background (router, JS Toggle backend, content registry, redirect tracer, PiP) over one fake browser state. Every page opens from the nav without an error or diagnostics entry, the nav is the feature table, the last page is restored; JS Toggle round trip (Chrome content settings / DNR rule); pausing a site reaches the registry's `excludeMatches`; dark mode for a site registers and injects into the open tab; recorded redirect chains show and are deleted with the tab; PiP; a Chrome backup imports into Zen and reaches the registry |
| Background | `background.test.js`, `content-registry.test.js`, `tab-cleaner.test.js`, `redirect-tracer.test.js`, `js-toggle.test.js`, `pip-core.test.js` | load order; router trust rules (extension-page and content-script routes kept apart); Live CSS and cookie-banner sheets inserted only into the asking frame, CSS from storage; install purge of AI/music keys and no default writes; registry gates, per-host rules, paused hosts, injection into open tabs (private/restricted skipped), single flight, webNavigation fallback, no reconcile on a same-session wake-up, only its own keys read, Live CSS edits ignored; Tab Cleaner selection (`lastAccessed`, never active/pinned/audible/private/excluded/last tab), close vs discard, pages with typed text or that cannot be checked kept, off by default with the pre-2.5.0 behaviour kept on update, alarm not postponed and only present while enabled; redirect chains in session storage across restarts, reset by a new top-level request, listeners added once webRequest is granted; DNR rules for exactly one host, rebuilt idempotently, support cached across worker wake-ups, rejection reported as unsupported; one JS Toggle backend per edition |
| Content scripts | `content-scripts.test.js`, `content.test.js`, `vsc-lifecycle.test.js` | every script in every edition at `document_start` and after load: idempotent, live enable/disable and pause; dark-site detection; dark mode CSS contract; reject-only cookie consent (forced on Zen), never accepting; Live CSS applied by the background, `<style>` fallback on failed requests and without `<head>`; cookie-banner CSS requested only when a selector matches and kept out of the page DOM; dark mode off while fullscreen; X Dim inline surfaces matched by CSS; one storage listener and one batched read per frame; JSON formatter limits, literal keys, values, numbers and repeated keys, nested collapse and restore; X Dim without web storage; YouTube Unhook parts and live chat; Maps links; View Image only on Google Images; video controller: one instance, one badge per frame, YouTube main player and X viewer selection, player-relative drag offsets, no rate feedback loop, full teardown, no writes from private windows, no keys taken while typing, idle without a player (no observer, scroll listener or stylesheet), media-event pickup, IntersectionObserver for off-screen players |
| Popup | `popup-dom.test.js`, `popup-page-tools.test.js`, `cookie-editor.test.js`, `tools.test.js`, `confirm-dialog.test.js`, `time-tracker-integration.test.js`, `private-window.test.js` | accessible confirm dialog (focus, Esc, trap); every switch writes its key and sends no tab message; Safari overlap notes only on Safari; cookie stores (containers labelled "Container N", Chrome private store), partitioned cookies, first-party isolation, safe edits, on-demand cookie permission (Chrome, Safari); Tools pause/import/export with a real file input; Time & Focus totals, sessions, pause and dashboard links; private Chrome windows write nothing |
| Settings | `settings-schema.test.js`, `settings-schema-coverage.test.js` | every documented key per edition, strict rejection, prototype safety, cross-edition round trips, `last_tab` = popup pages of the feature table, one hostname rule |
| Sources | `privacy-hardening.test.js`, `diagnostics.test.js` | AI/music and the legacy Focus engine are absent; YouTube Unhook does not poll; diagnostics are bounded and redacted |

Historical checks for 2.2.0 (2026-11-04), to repeat for each candidate:

- `npm run build` twice → identical `dist/SHA256SUMS`.
- `npx web-ext lint --source-dir dist/zen-extension` → **0 errors, 0 notices, 10 warnings**,
  all `UNSAFE_VAR_ASSIGNMENT` (innerHTML) in the vendored tracker:
  `time-tracker/vendor/vue.js` (1), `time-tracker/vendor/echarts.js` (8),
  `time-tracker/vendor/element-plus.js` (1). Holster's own code has no lint warnings
  (the Chrome-only `contentSettings` code is no longer in the Zen package).
- `grep -rn "storage.sync" time-tracker/*.js` → no matches (the dead sync code was removed
  from the vendored tracker before it was rebuilt).

## Browser smoke runs

Use a temporary profile for manual checks. For automated checks see the Chromium section below.

```sh
"/path/to/Google Chrome for Testing" --user-data-dir="$(mktemp -d)" \
  --disable-extensions-except="$PWD/dist/chrome-extension" --load-extension="$PWD/dist/chrome-extension"
npx web-ext run --source-dir dist/zen-extension --firefox=/path/to/firefox   # temporary profile
```

## Still to check by hand

In a fresh profile of each browser, after installing the build:

**All editions**
- Every popup page opens; Tools › Diagnostics stays empty while using the features.
- Time & Focus: tracking, reports, limits and the block page, Focus/Pomodoro, export/import,
  restart, midnight rollover, sleep/wake (unchanged tracker, but rebuilt).
- Settings export from one edition imports into another with the reported skip count.
- Page tools appear on an already-open tab right after being switched on, and stop right
  after Tools › Pause, without a reload.

**Real Chromium, automated (`npm run check:chromium`)**
Runs the built Chrome edition in an installed Chromium browser (Helium, Brave, Chromium or
Chrome for Testing; `--browser <path>` picks one) with a throwaway profile, headless by
default (`--headed` to watch), against test pages that forbid inline styles. It opens no
window and no port: DevTools runs over `--remote-debugging-pipe` and the pages for
`http://site.test` are answered by request interception, so it also runs inside sandboxes
that forbid listening. It
checks: optional APIs absent until granted; registrations and the session sync marker; a
page without video gets no stylesheet, scroll/resize listener or extension-ID marker;
video badges for late, removed and off-screen players and none in video-less iframes; Live
CSS applied under a strict CSP without a page stylesheet, edited, paused, re-applied after
navigation and cleared; cookie-banner hiding without DOM styles; tracker sender policy,
fixed-ID URLs blocked and the overlay reachable only through its dynamic URL, SPA route
changes via the Navigation API, about one time report per 5 s; the tracker script
unregistered while tracking is paused, brought back into open tabs by a focus session and
never doubled on resume; dark mode off in fullscreen; a new installation flagged for Welcome;
popup permission states; the daily-limit overlay rendering through its message bridge.
Last run: 39/39 headless on
Helium (Chromium 159.0.8154.112) on 2026-12-23. Google Chrome ignores `--load-extension` (137+) and Ardia hands a
second launch to its running instance, so neither can host this run; their engine is the
same.

**Chromium browsers (Chrome 121+, Ardia, Brave, Helium) — by hand**
- Registered content scripts after an extension update or reload: does Chrome keep the
  `holster-*` registrations? Either way the start-up reconcile must re-register and
  inject into open tabs; check that pages work without a reload after updating.
- `chrome.cookies.getAll({ url, partitionKey: {} })` returns partitioned (CHIPS) and
  unpartitioned cookies together; editing/deleting a partitioned cookie keeps its partition.
- JS Toggle through content settings; Tab Cleaner close and discard on real tabs;
  `_favicon` icons in Recently Closed; PiP.
- Private window (Allow in Incognito on): notice shown, settings not saved, tracker and Tab
  Cleaner ignore private tabs, newly enabled tools reach open private tabs only after reload.
- Optional permissions: first Cookies and Redirects nav click and first JavaScript switch
  show Chrome's prompt; granting works without reopening the popup (webRequest listeners and
  `chrome.contentSettings` appear in the running worker); denying leaves the page explaining
  why.
- Live CSS and cookie-banner hiding via `scripting.insertCSS`: applied at page load on a
  strict-CSP site (no `<style>` in the DOM), edits swap the sheet without duplicates, pause
  removes it, a reload re-applies it.
- Time & Focus after the tracker changes: totals still match wall-clock time on a visible
  tab (5-second batches, flushed on tab switch, window blur and close); SPA route changes
  (YouTube, X) are attributed to the right URL through the Navigation API; the daily-limit
  overlay and reminder icon load from `time-tracker/static/`.
- Video speed badge on players inserted late, scrolled into view, and in iframes (YouTube
  embeds); badge position follows scrolling of fixed and in-flow players.

**Safari 26 and 27 (macOS)**
- Check private browsing access is off after install and upgrade. Verify tracker reminders with notifications unavailable. The packager flags both manifest settings as unsupported.
- `scripting.registerContentScripts` / `getRegisteredContentScripts` round trip: does Safari
  return `excludeMatches`, `css`, `allFrames` and `runAt` in the shape registered? If not,
  the registry re-registers on every reconcile (harmless but wasteful; visible as repeated
  injections). Once `registerContentScripts` is confirmed on Safari 26 and 27,
  `webNavigation` can move from `manifest/base.json` to the Chrome and Zen overlays.
- Live CSS and cookie banners: verify that background `scripting.insertCSS` and
  `removeCSS` affect only the requesting `frameId`. Edit, clear and pause Live CSS.
  Confirm a matching banner with no usable reject or close control is hidden after
  five seconds (or at the one re-check at 15 seconds if it appears later), and that
  banner-free pages send no CSS request. Confirm disabling
  cookie consent or switching to reject-only removes the sheet. If insertion fails,
  Live CSS uses a page `<style>` when the background returns `{ ok: false }` or the
  message fails. The page's CSP can block that fallback. A failed cookie-banner
  insertion leaves the banner visible. Verify removal succeeds as well.
- Time & Focus: follow same-document URL changes in the tracker content script.
  Confirm `navigation.currententrychange` attributes time to the new URL when the
  Navigation API is available there, and that the 500 ms polling fallback does so
  otherwise. Trigger a daily limit and verify the overlay loads
  `time-tracker/static/limit.html` and its icon through the narrowed
  `web_accessible_resources` list.
- Time & Focus: verify that 20-second batches of period statistics reach persistent
  storage across Safari worker suspension and wake-up, including when the worker goes
  idle with a partial batch.
- JS Toggle: does Safari accept a dynamic `modifyHeaders` rule that appends a response
  header with `requestDomains` + `regexFilter`, and does it enforce the resulting CSP? If it
  rejects the rule the page must say "Not available in this browser". Verify the probe
  runs at most once across worker wake-ups in the same Safari session.
- The cookie permission prompt on the first visit to the Cookies page; cookie editing.
- Installed-app path: `npm run package:safari-app`, Xcode build with a real signing
  identity, `node scripts/check-safari-install.mjs` reports PERSISTENT INSTALLATION OK, and
  the extension survives a Safari restart.

**Zen / Firefox (156+)**
- Signing through AMO (unlisted) and install from file; still enabled after restart.
- JS Toggle: same DNR `modifyHeaders` question as Safari, and CSP enforcement.
- Dynamic registration and injection with the event page being suspended and woken.
- Redirect Tracer on real redirects (webRequest in the event page, session storage).
- Cookie Editor inside containers, with first-party isolation on, and with partitioned
  cookies; the "Container N" label.
- Website access restricted in Add-ons settings → the popup's warning line.

**Dark mode (Chrome, Zen)**
- Sites that are already dark are left alone: pages whose dark background comes from
  html/body, a dark-only `color-scheme`, or light text on a transparent page. Known edge
  cases that stay inverted by design: dark backgrounds painted by a full-page wrapper
  element, canvas-only pages. Dark pages show inverted until DOMContentLoaded (or `load`
  for late stylesheets) before they are measured.
- Heavy pages (long feeds, maps, video sites) with the CSS filter: scrolling performance.

**Performance**
- Idle background CPU and memory compared with 2.1 under the same pages.
- Chrome Task Manager with the "Idle wake ups" column, 20+ open tabs: Holster's content
  processes should stay near zero wake-ups in background tabs; `chrome://serviceworker-internals`
  should show the worker stopping when no tab is visible.
- Fullscreen video with Dark Mode on: GPU process CPU and Activity Monitor energy impact
  versus Dark Mode off.
