# Holster

Open-source, privacy-first browser extension that bundles up to 18 tools (Time & Focus,
Tab Cleaner, Cookie Editor, Redirect Tracer, Dark Mode, X/YouTube Unhook, JS Toggle, GDPR
consent rejecter, Live CSS, Video Speed, PiP, JSON Formatter, Tools; the README matrix is
the full list). One source tree builds three editions: Chrome (MV3 service worker), Safari
on macOS (MV3, wrapped in a Mac app) and Zen/Firefox (MV3 event page). Nothing ever talks
to a network.

**Follow [DESIGN.md](DESIGN.md) for all UI.**

## Stack

Plain JavaScript (ES2022, `"use strict"` IIFEs, globals like `HolsterPopup`,
`HolsterContent`, `HolsterBuild`), HTML and CSS. No framework, no bundler for Holster's own
code, no TypeScript. Custom Node build (`scripts/build.mjs`). Tests: `node:test` + jsdom.
Node 22+ (24 used). npm.

## Commands

```sh
npm ci --ignore-scripts                                        # once
npm --prefix vendor/time-tracker-4-browser ci --ignore-scripts # once, only for build:tracker
npm run build            # all editions → dist/ (or build:chrome | build:safari | build:zen)
npm test                 # builds every edition, then runs tests/*.test.js
npm run lint:zen         # Mozilla web-ext lint on dist/zen-extension
npm run preview          # serve dist/chrome-extension/popup.html with a fake chrome.* on :4310
                         #   (-- --target zen --port 4311; ?url=…&page=cookies&empty=1&private=1)
npm run build:tracker    # regenerate time-tracker/ from vendor source (rarely)
npm run package:safari-app
```

There is no separate typecheck or ESLint step; `npm test` (which includes build
invariants) plus `npm run lint:zen` is the definition of green.

## Folder map

```
scripts/features.mjs   THE feature table: editions, permissions, files, content scripts, CSP
scripts/build.mjs      build entry; scripts/lib/ = manifest merge, popup assembly, invariants
scripts/preview*       dev-only popup preview server + chrome.* stand-in (never shipped)
manifest/              base.json + per-edition overlays (chrome, safari, zen)
src/popup/             shell.html (head + all CSS), panels/<id>.html, features/<id>.js, core.js, boot.js
src/background/        message router, purge, content registry, feature modules
src/content/           common.js + one script per page tool
src/shared/            diagnostics.js, settings-schema.js
assets/                extension icons; icon.svg is the source of the PNGs
tests/                 node:test suites; tests/helpers/ has chrome.* mocks and jsdom loaders
docs/                  ARCHITECTURE.md (read before structural changes), VALIDATION.md, safari.md, zen.md
time-tracker/          GENERATED vendored build — never edit by hand
vendor/                pinned Time Tracker source
dist/                  build output (git-ignored)
```

## Conventions

- **Feature table is the single source of truth.** Adding/removing a feature, file,
  permission or content script means editing `scripts/features.mjs`; the build copies only
  files it names and fails on missing ones. Update the README feature matrix too
  (`tests/docs.test.js` enforces it).
- **No browser sniffing.** Per-edition behaviour is a `TARGET_FLAGS` flag or popup
  `data-targets="chrome safari"`; the build rejects user-agent / URL-scheme checks.
- **Privacy:** no network requests, remote code, analytics or remote fonts. Extension CSP
  is `connect-src 'none'`.
- **Popup:** register modules with `HolsterPopup.register()`; write storage only through
  `HolsterPopup.saveLocal/removeLocal` (no-ops in private Chrome windows); use
  `HolsterPopup.confirm()` — `window.confirm/alert/prompt` are banned. The popup only writes
  storage; content scripts react via `HolsterContent.watch`.
- **Background:** register every listener synchronously at top level; persist state in
  storage, not memory.
- **Content scripts:** start with `if (HolsterContent.once("<name>")) return;`, apply and
  tear down live, scope any injected styles.
- Settings that should survive backup/restore must be declared in
  `src/shared/settings-schema.js`.
- Keep builds reproducible; add or update tests in `tests/` with every behaviour change.
- Docs are plain and factual; update README and docs/ when behaviour changes.

## Done means

`npm test` and `npm run lint:zen` pass, the visual check in DESIGN.md was done for any UI
change, and the change is committed on a feature branch (never directly on `main`).
