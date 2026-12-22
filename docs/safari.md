# Holster for Safari (macOS 26+, Safari 26 and 27)

The Safari edition is generated from the shared source (`npm run build:safari` →
`dist/safari-extension`). Do not edit `dist/safari-extension`; rebuild it. There is no iOS
or iPadOS build.

## What is included

Time & Focus, Cookie Editor, X Unhook, JS Toggle, GDPR cookie consent, Live CSS Editor,
YouTube Unhook, Video Speed Controller, JSON Formatter, Google Maps links, and Tools
(per-site pause, settings backup, diagnostics). The full matrix is in the
[README](../README.md#feature-matrix).

Not included: Tab Cleaner, Redirect Tracer, Dark Mode, X Dim, X Reply, View Image and the
Picture-in-Picture button. Safari already offers some of this natively, and the popup
points there:

- **Picture in Picture and Video Viewer** are in Safari's Page menu (note on the Speed page).
- **Hide Distracting Items** in the Page menu hides page elements (note on the YouTube page).

Safari-specific behaviour:

- **Cookie access** is an optional permission. Safari asks for it the first time you open
  the Cookies page from the popup's navigation.
- **JS Toggle** blocks scripts with a `Content-Security-Policy: script-src 'none'` response
  header rule (declarativeNetRequest), so `<noscript>` content does not appear. If Safari
  refuses such rules, the page says the feature is not available.
- **Private windows** are unsupported. Leave private browsing access off. Apple's packager warns that Safari does not support the `incognito` manifest key or the optional `notifications` permission. Do not rely on that key to prevent private access or assume tracker notifications will work.
- Page tools are registered only for the features and sites where they are on, and can be
  paused per site from Tools.

## Build

```sh
npm ci --ignore-scripts
npm run build:safari      # dist/safari-extension and dist/holster-safari-web-extension.zip
```

## Temporary installation (development only)

A temporary extension is not an installation: Safari removes it when Safari quits, when its
developer session resets, or when the temporary period expires.

1. Safari › Settings › Developer: enable **Allow unsigned extensions**.
2. Click **Add Temporary Extension…** and select `dist/safari-extension`.
3. Enable Holster in Safari › Settings › Extensions and allow access to websites.

## Installed build (containing Mac app)

Install the current Xcode, accept its license and make it the active developer directory.
Then generate the Xcode project:

```sh
npm run package:safari-app
```

This builds `dist/safari-extension` and runs Apple's `safari-web-extension-packager`
(`--macos-only`) into `dist/safari-app`, with the app and extension bundle identifiers
`io.github.todgeo.holster` and `io.github.todgeo.holster.Extension`. The prefix is the
project's GitHub account (`todgeo.github.io`). Keep it stable: a different bundle identifier is a
separate installation in Safari.

For a previous installation, use the [local ID override](../README.md#local-installation-ids)
before packaging. Distribute only an archived Release export with stripped binaries.
Check both executables for local paths before signing or sharing. Keep build products,
debug symbols and generated Xcode projects private.

In Xcode, choose a signing team (or **Sign to Run Locally**), build the macOS target, copy
`Holster for Safari.app` into `~/Applications`, and run that installed copy once. Then
enable the extension in Safari › Settings › Extensions.

The same ad-hoc build from Terminal, with stripped binaries (otherwise the executables keep
absolute build paths, which include your macOS account name):

```sh
cd "dist/safari-app/Holster for Safari"
xcodebuild -scheme "Holster for Safari" -configuration Release -destination "platform=macOS" \
  -derivedDataPath ../../safari-build CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= \
  DEPLOYMENT_POSTPROCESSING=YES STRIP_INSTALLED_PRODUCT=YES STRIP_STYLE=all DEBUG_INFORMATION_FORMAT=dwarf build
```

The app is in `dist/safari-build/Build/Products/Release`. Move it (do not copy it) into
`~/Applications`; see the note on second copies below. `package:safari-app` also removes
Xcode's "Created by <name>" line from the generated sources.

Signing realities:

- **Sign to Run Locally** is an ad-hoc signature. Safari only lists ad-hoc-signed extensions
  while **Allow unsigned extensions** is enabled, and Safari turns that setting off every
  time it quits. Use an Apple Development or Distribution certificate for an extension
  that stays available across Safari restarts. Do not automate enabling the extension or
  that security setting.
- Do not keep or launch a second built copy of the app with the same bundle identifier
  (for example inside Xcode's build folder). PlugInKit can give that copy precedence, and
  the installed extension then disappears from Safari's list.

Check the installation at any time:

```sh
node scripts/check-safari-install.mjs
```

It reports whether the app is in `~/Applications` or `/Applications`, whether exactly one
copy of the extension is registered with macOS, and whether it is Apple-signed (exit code 2
for an ad-hoc-signed install).

If, after a Safari restart, the installed extension is missing from the list even with
**Allow unsigned extensions** enabled, refresh the registration of the installed copy and
reopen Safari › Settings › Extensions:

```sh
node scripts/restore-safari-registration.mjs
```

## Privacy

- Website access is limited to http and https pages.
- No analytics, telemetry or network features; extension pages run with
  `connect-src 'none'`.
- Cookie consent rejects optional cookies when a known reject control is available and
  never accepts.
- The Cookie Editor can read authentication cookies of the site you have open, only when
  you open its page; nothing is sent anywhere. Exported cookie files may contain sign-in
  tokens, so export asks first.
- Settings backups exclude cookies, secrets, activity history and active sessions.

## Validation

See [VALIDATION.md](VALIDATION.md) for what is tested automatically and what still has to be
checked in Safari 26 and 27.
