<img src="assets/icon128.png" width="72" height="72" alt="">

# Holster

**One browser extension for focus, video controls and site tools.**

See where your browsing time goes, clear distractions from YouTube, change playback speed or inspect a redirect without switching extensions. Holster runs locally, with no account or analytics.

[Install](#install) · [Compare editions](#feature-matrix) · [Privacy and permissions](PRIVACY.md) · [Build from source](#build) · [Changelog](CHANGELOG.md)

<img src="docs/screenshots/chrome.png" width="600" alt="Chrome popup showing today's browsing time and a button to start a 25-minute focus session">

*Time & Focus on Chrome. These previews use sample browsing data.*

<details>
<summary>See video controls on Zen and YouTube settings on Safari</summary>

![Zen compact navigation with video speed preferences in dark mode](docs/screenshots/zen.png)

![Safari popup with a switch for each YouTube distraction Holster hides](docs/screenshots/safari.png)

</details>

## Browser editions

Choose your browser below. Minimum versions are declared in the manifests. Feature availability varies by browser.

| Edition | Tools | Minimum | Installation |
| --- | ---: | --- | --- |
| Chrome / Chromium | 18 | Chrome 121 | [Load unpacked](#chrome) |
| Firefox / Zen | 12 | Firefox engine 156 | [Temporary or signed add-on](#firefox-and-zen) |
| Safari for Mac | 11 | Safari 26 on macOS 26+ | [Temporary extension or Mac app](#safari-for-mac) |

There is no iPhone or iPad edition.

### Feature matrix

| Feature | id | Chrome | Safari | Firefox / Zen |
|---|---|:-:|:-:|:-:|
| ⏱ Time & Focus | `focus` | ✓ | ✓ | ✓ |
| 🚮 Tab Cleaner | `tabcleaner` | ✓ | – | – |
| 🌙 Dark Mode | `darkmode` | ✓ | – | ✓ |
| 🚫 GDPR Cookie Consent | `nocookie` | ✓ | ✓ | ✓ (reject only) |
| ⚡ JS Toggle | `jstoggle` | ✓ | ✓ | ✓ |
| 📺 YouTube Unhook | `unhook` | ✓ | ✓ | ✓ |
| 𝕏 X Dim | `xdim` | ✓ | – | – |
| 𝕏 X Unhook | `xunhook` | ✓ | ✓ | ✓ |
| 𝕏 X Reply | `xreply` | ✓ | – | – |
| 🍪 Cookie Editor | `cookies` | ✓ | ✓ | ✓ |
| 🔀 Redirect Tracer | `redirects` | ✓ | – | ✓ |
| 🎨 Live CSS Editor | `livecss` | ✓ | ✓ | ✓ |
| {} JSON Formatter | `jsonformat` | ✓ | ✓ | – |
| ⏩ Video Speed Controller | `speed` | ✓ | ✓ | ✓ |
| 🖼 Picture-in-Picture | `pip` | ✓ | – | – |
| ⚙️ Tools | `tools` | ✓ | ✓ | ✓ |
| 🗺 Google Maps Links | `gmaps` | ✓ | ✓ | ✓ |
| 🖼 View Image | `viewimage` | ✓ | – | – |

(`tests/docs.test.js` fails if this table and the feature table disagree.)

### What you can do

### ⏱ Time & Focus
Track active browsing time, review daily and historical reports, manage sites and categories, set visit or time limits, and run Focus or Pomodoro sessions. The popup shows today's total, tracking state, and quick session controls; the full dashboard opens in a browser tab and is also the extension's options page. Tracker data is local and separate in each browser. Tracking ignores hidden tabs, unfocused browser windows, idle periods, and sleep gaps.

### 🚮 Tab Cleaner (Chrome)
Off until you switch it on. Discards (unloads but keeps) tabs you have not used for a configurable time (default: 30 minutes), based on the browser's own last-used time, so they stop using memory and CPU but stay in place and reload when you click them. It can close them instead. It never touches the active tab, pinned or audible tabs, private tabs, excluded hosts, or the last tab of a window. A page where you typed something, or that does not answer the check for it, also stays open. Closed tabs are listed under Recently Closed for one-click reopening; discarded tabs are not listed.

### 🍪 Cookie Editor
View, edit, add, delete and export the cookies of the current site. Expand a cookie for domain, path, SameSite and its flags. Edits are written before the old cookie is removed, so a failed edit never loses a cookie. Partitioned (CHIPS) cookies, Firefox and Zen containers (shown as "Container N") and Firefox first-party isolation are handled. Deleting all cookies and exporting ask for confirmation first, because exports can contain sign-in tokens. On Chrome and Safari the cookie permission is requested the first time you open the page, so Holster holds no cookie access until you use the editor.

### 🔀 Redirect Tracer (Chrome, Firefox / Zen)
Every redirect hop the current tab took to reach its page, with status codes (301, 302, 307, …). Copy the chain to the clipboard. Private tabs are excluded. Chains are kept per tab for the browser session and deleted when the tab closes. On Chrome, opening the page the first time asks for permission to observe requests; chains are recorded from then on.

### 🌙 Dark Mode (Chrome, Firefox / Zen)
Dark mode for any website by CSS inversion, applied from the first paint. Per-site or global, with adjustable brightness. Images and videos are re-inverted. Sites that are already dark are detected and left alone (switch "Skip sites that are already dark" off to invert them anyway). The inversion pauses while something is fullscreen, so fullscreen video plays without the extra GPU work.

### 𝕏 X Dim, X Unhook, X Reply
X Dim (Chrome): a custom dim theme for X/Twitter with seven palettes or a custom hue; it applies while X uses its dark theme. X Unhook: hides Explore and the sidebar panels. X Reply (Chrome, off by default): when you start a post, selects "Accounts you follow and who they follow" as the reply audience. It matches the English X interface.

### ⚡ JS Toggle
Turn JavaScript off for the current site; the page reloads. Chrome uses the browser's per-site JavaScript setting and asks for permission to change it the first time you use the switch. Safari, Firefox and Zen block scripts with a `Content-Security-Policy: script-src 'none'` response header rule, so `<noscript>` content does not appear there; if the browser refuses such rules, the page says so.

### 🚫 GDPR Cookie Consent
Clicks the reject button of recognized consent frameworks (OneTrust, Cookiebot, Didomi, Quantcast and others). It works on banners that are part of the page; one inside an embedded frame stays as it is. It never clicks "accept". On Chrome and Safari it can also click a known close control, or hide a banner that matches its stylesheet after five seconds (checked once more at 15 seconds for late banners). **Reject only** disables both fallback actions. The Firefox edition always runs in reject-only mode.

### 🎨 Live CSS Editor
Custom CSS per site, saved and applied while you type. Holster first tries the browser's extension stylesheet API. If it is unavailable, a page style element is used where the site permits it.

### 📺 YouTube Unhook
Hides YouTube distractions, each with its own switch: the homepage feed (Home opens Subscriptions), suggested videos beside the player, end screens and Shorts. On recorded streams the chat replay is closed with the suggested videos; open it again and it stays open for that video. Live chat on live streams stays. With end screens hidden, scrolling in fullscreen moves down to the title, description and comments instead of YouTube's suggestions grid.

### ⏩ Video Speed Controller
One badge per frame follows the selected player, including after dragging. Fullscreen players and video dialogs take priority over the feed behind them.

HTML5 video speed controls with an on-video overlay and keyboard shortcuts: speed up, slow down, rewind, advance, reset, preferred speeds, markers, remembered speed, per-site defaults or disables, and custom overlay CSS. Shortcuts never fire while you type. On Firefox and Zen they also never fire with Ctrl/Alt/Command.

### 🖼 Picture-in-Picture (Chrome)
Pop the main video of the current tab into a floating window.

### {} JSON Formatter (Chrome, Safari)
Formats pure JSON pages with syntax highlighting and collapsible sections, in light or dark. Numbers and repeated keys are shown exactly as the page sent them. Raw restores the original. Never triggers on HTML pages.

### ⚙️ Tools
- **Pause page tools here**: turns every page tool off for the current site, immediately and without a reload (Time & Focus keeps tracking).
- **Google Search**: Google Maps links on every edition, the View Image button on Chrome.
- **Settings backup**: export and import a validated settings file. Backups from any edition import into any other; settings for features the edition lacks are skipped and counted.
- **Diagnostics**: recent errors of this browser session, with URLs redacted.

Page tools are only injected into pages where they are switched on.

## Install

Build locally using the instructions below or download the archive named for your browser from [GitHub Releases](https://github.com/todgeo/holster/releases/latest). GitHub's automatic source download requires a build. **The downloads are unsigned**, so each browser needs the steps below.

### Chrome

1. Extract the Chrome ZIP into a permanent folder, or build and use `dist/chrome-extension`.
2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`.
3. Pin Holster in the toolbar. Open **Time & Focus** to review local tracking, which starts enabled.

To update, replace the contents of the same folder and click **Reload** in the extensions manager. Unpacked installs need manual updates. Removing the extension first can delete local data.

### Firefox and Zen

For testing, extract the Firefox ZIP, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and select its `manifest.json`. This lasts until restart. A local build is in `dist/zen-extension`.

For a persistent installation, use a Mozilla-signed XPI when available. In `about:addons`, choose the gear menu and **Install Add-on From File**. An unsigned ZIP cannot be used for this. See [signing and updates](docs/zen.md#signing-and-installation).

### Safari for Mac

For temporary testing, extract the Safari web extension ZIP and follow the [developer instructions](docs/safari.md#temporary-installation-development-only). This archive contains extension resources. It cannot be opened as a Mac app.

To build the containing app locally, run `npm run package:safari-app` with full Xcode installed, then follow the [Mac app instructions](docs/safari.md#installed-build-containing-mac-app). An ad-hoc build requires unsigned extensions to be allowed again after Safari quits.

## Build

Firefox and Zen use the same package. The internal build target remains `zen` for compatibility with existing scripts and installs.

Use a current Node.js 24 LTS release, npm, `zip` and `unzip` on macOS or Linux. No network access is needed after the dependencies are installed.

```sh
npm --prefix vendor/time-tracker-4-browser ci --ignore-scripts   # once: tracker dependencies
npm ci --ignore-scripts                                          # once: jsdom, web-ext
npm run build:tracker   # rebuild time-tracker/ from the pinned vendor source (required for review source ZIPs)
npm run build           # all editions; or build:chrome, build:safari, build:zen
npm test                # builds every edition, then runs the test suite
npm run lint:zen        # Mozilla's linter on dist/zen-extension
```

`npm run package:all` runs the tracker build and then all editions. Outputs:
`dist/chrome-extension`, `dist/safari-extension`, `dist/zen-extension`, the zips
`holster-chrome-unsigned.zip`, `holster-safari-web-extension.zip`,
`holster-firefox-unsigned.zip`, the shared review source `holster-source.zip`, and
`dist/SHA256SUMS`. The build fixes ZIP timestamps and file order. How the build and the code are
organised, and how to add a feature: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). What is
tested automatically and what still needs a real browser: [docs/VALIDATION.md](docs/VALIDATION.md).

## Privacy

**Time & Focus records browsing activity locally by default.** Switch tracking off in that panel if you only want the other tools. Pausing page tools does not pause tracking. Read the [privacy policy and permission table](PRIVACY.md) before granting site access. Keep cookie exports private because they can contain sign-in tokens.

## Contributing

See the [contribution guide](CONTRIBUTING.md), [security reporting instructions](SECURITY.md) and [release checklist](docs/RELEASING.md).

## Local installation IDs

Firefox and Safari use project identifiers in public builds. Switching IDs creates a
separate installation. Keep your original installation and signing method to retain
settings and tracker history. Back up settings and tracker records separately.

For an earlier installation, create an ignored `.holster-local.json` in the repository
root with `{"zenId":"addon@example.invalid","safariId":"org.example.holster"}`.
Use your actual original IDs and omit any unused key. This affects the unpacked
`dist/zen-extension`, a private `dist/private/holster-firefox-unsigned.zip` and the
Safari app packaging and registration tools. Keep these private. The standard release
ZIPs always use public identifiers. Generate the public Safari app in a clean checkout
without the local file. Never publish a whole working directory or a local test app.

## Credits and licensing

Holster builds on [SuperLevels](https://github.com/levelsio/superlevels) by @levelsio and uses [Lucide](https://lucide.dev/) icons. Holster's own code is covered by the [MIT license](LICENSE).

Time & Focus integrates a modified [Time Tracker](https://github.com/sheepzh/time-tracker-4-browser) by Hengyang Zhang. See the [tracker licensing review](docs/TRACKER-LICENSE.md). The pinned source includes both [MIT](vendor/time-tracker-4-browser/LICENSE) and [Anti-996](vendor/time-tracker-4-browser/LICENSE_ANTI_996) notices. See the [integration notes](vendor/time-tracker-4-browser/HOLSTER_PIN.md) and [third-party notices](THIRD_PARTY_NOTICES.txt) for bundled components.
