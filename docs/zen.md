# Holster for Firefox

One package for Firefox 156 or newer and compatible Zen releases (MV3, background event page, add-on id
`{2a509f81-a08b-4823-af4d-48e4ef499f6e}`). It is built from the same source as the Chrome and
Safari editions (`npm run build:zen` → `dist/zen-extension`).

## What is included

Time & Focus, Cookie Editor, Redirect Tracer, Dark Mode, X Unhook, JS Toggle, GDPR cookie
consent (reject only), Live CSS Editor, YouTube Unhook, Video Speed Controller, Google Maps
links, and Tools (per-site pause, settings backup, diagnostics). The full matrix is in the
[README](../README.md#feature-matrix).

Not included, because Zen/Firefox has it built in or it is Chrome-specific:
Picture-in-Picture (built in), Tab Cleaner (Zen unloads tabs itself), JSON Formatter
(Firefox's JSON viewer), X Dim, X Reply, View Image.

Firefox edition behaviour:

- **Cookie consent** always runs in reject-only mode: it clicks the reject control of
  recognized frameworks and leaves unrecognized banners visible. It never accepts, hides or
  closes a banner.
- **Cookie Editor** works per container: it reads and edits the cookie store of the active
  tab and labels it "Container N" (the extension does not ask for the
  `contextualIdentities` permission, so container names are not shown). First-party
  isolation and partitioned cookies are handled.
- **JS Toggle** blocks scripts with a `Content-Security-Policy: script-src 'none'` response
  header rule (declarativeNetRequest), so `<noscript>` content does not appear. If Zen
  refuses such rules, the page says the feature is not available.
- **Redirect Tracer** keeps each tab's chain in session storage, so it survives the event
  page being unloaded; it is deleted when the tab closes.
- **Video shortcuts** never run in editable fields, during text composition, or with
  Command, Control or Option.
- **Private windows** are not supported (`incognito: not_allowed`).
- **Time & Focus** applies across workspaces and containers; only the active tab of the
  focused window accrues time. Pausing page tools does not pause tracking; use the Time
  panel's tracking switch for that.

## Website access

Access is http/https only. Firefox lets you restrict an add-on's website access in the
Add-ons settings; when it is restricted, the popup says that page tools and Focus blocking
cannot fully work. Browser-protected pages stay inaccessible.

## Build and checks

```sh
npm ci --ignore-scripts
# When starting from the review ZIP or rebuilding the tracker:
npm --prefix vendor/time-tracker-4-browser ci --ignore-scripts
npm run build:tracker
npm run build:zen
npm test
npm run lint:zen          # expect 0 errors; the remaining warnings are innerHTML in the vendored tracker (Vue, ECharts, Element Plus)
```

Outputs: `dist/zen-extension` (unpacked), `dist/holster-firefox-unsigned.zip` (for
signing), `dist/holster-source.zip` (review source: everything needed to reproduce
the build, including the pinned tracker source without `node_modules`), and
`dist/SHA256SUMS`. Builds are reproducible byte for byte.

### Optional self-hosted updates

```sh
HOLSTER_ZEN_UPDATE_URL=https://example.org/holster/updates.json npm run build:zen
```

writes `browser_specific_settings.gecko.update_url`. Only https URLs are accepted, and the
variable is ignored by the other editions' builds. You host the update manifest and the
signed `.xpi` files yourself. Without the variable no update URL is set and updates are
installed by hand.

The public UUID is a separate installation from earlier builds. To update an existing
installation, keep its ID and signing method. See the [local build instructions](../README.md#local-installation-ids).

## Signing and installation

Release Zen/Firefox installs signed add-ons only.

1. Sign in to the Mozilla Add-ons Developer Hub.
2. Submit `dist/holster-firefox-unsigned.zip` with **On your own** (unlisted) distribution.
3. Supply `dist/holster-source.zip` and the build instructions above if asked.
4. Download the signed `.xpi` and use **Install Add-on From File** in Firefox or Zen.
5. Grant website access, open the popup and check Time & Focus, the page tools and the
   video controls. Restart the browser and check it is still enabled.

Do not disable signature enforcement. A temporary install through `about:debugging` is for
testing only and disappears on restart. Each new version must be signed again with the
same add-on id. Unlisted means there is no public listing; Mozilla still receives the
package for review and signing.

## Privacy

No analytics, backend, sync, remote backup or external requests; extension pages run with
`connect-src 'none'`. Google Maps links navigate only when clicked. Settings and tracker
records are local; settings backups contain no cookies, secrets or history, reject
malformed values, regular-expression site rules and CSS with network references, and
skip settings of features this edition does not have. Diagnostics stay in memory, are
capped and redact URLs. The Cookie Editor reads the cookies of the site you have open when
you open its page; nothing is sent anywhere.

## Validation

See [VALIDATION.md](VALIDATION.md): what the automated tests cover, and what still has to be
checked in real Firefox and Zen profiles.
