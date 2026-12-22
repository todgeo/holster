# Holster design

The visual contract for every Holster surface. Follow it exactly; when something is not
covered here, choose the quietest option that fits these rules and add the decision here.

## Product & audience

Holster is one open-source, privacy-first browser extension that replaces a dozen single-
purpose extensions (Time & Focus, Tab Cleaner, Cookie Editor, Dark Mode, YouTube/X Unhook,
Video Speed, Live CSS, JSON Formatter, …) for Chrome, Safari and Zen/Firefox. It is
built for people who want one dependable toolkit that is pleasant to use every day. The
main job: click the toolbar icon, glance at or flip one tool for the current site, close
the popup — in a few seconds. The popup is the product; content-script UI on web pages
(video overlay, JSON viewer) is secondary.

## Personality

**Crafted, quiet, utilitarian, warm, trustworthy.**

- *Crafted* — like good leather gear: precise alignment, consistent 4px rhythm, one
  carefully chosen accent, nothing decorative that does not do a job.
- *Quiet* — warm neutral surfaces carry the UI; the accent appears only on the thing that is
  on, selected or primary. Most of the popup is greyscale.
- *Utilitarian* — dense but calm: 13px body text, compact rows, the state of every tool is
  readable at a glance without reading prose.
- *Warm* — warm graphite and parchment neutrals, never blue-navy or pure grey.
- *Trustworthy* — privacy is the point: plain language, honest states ("Not available on
  this page"), destructive actions always confirmed and coloured as danger.

## Brand

- **Name:** Holster (never "SuperLevels"; credit stays in README only).
- **Mark:** a holster silhouette — a belt strap over a rounded, tapered pocket with a dashed
  stitch line inside it. In the popup it is the `#i-holster` symbol stroked in `--accent`.
  The extension icon (`assets/icon.svg` → `icon16/48/128.png`) is the same mark in cream
  (`#F7F5F0`) on a cognac (`#A8501C`) rounded tile, so it reads on light and dark toolbars;
  the 16px version drops the stitch and uses a heavier stroke. No 🚀 anywhere.
- **Wordmark:** "Holster" in the UI font, weight 600, `--text`, tracking −0.01em.
- **Stitch line:** the rail's right edge carries a 1.5px dashed seam in `--accent` at 38%
  opacity — the one decorative detail in the UI. Do not add others.

## Tokens

All popup CSS uses these custom properties, declared once on `:root` in
`src/popup/shell.html`. Never hardcode a hex value in a rule. The popup follows the system
theme via `@media (prefers-color-scheme: dark)`; both themes are first-class. Helper
tokens beyond the table: `--knob` (switch knob), `--code-text` (CSS editors), `--scrim`
(modal backdrop).

### Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F7F5F0` | `#151412` | popup background |
| `--surface` | `#FFFFFF` | `#1E1C19` | cards, rows, inputs |
| `--surface-2` | `#F0ECE4` | `#282521` | hover, nav rail, selected row, code blocks |
| `--border` | `#E3DDD2` | `#34302A` | hairlines, input borders |
| `--border-strong` | `#CFC7B9` | `#48423A` | hovered/focused input border |
| `--text` | `#1F1C17` | `#EDE8DF` | primary text |
| `--text-muted` | `#6B6357` | `#A39A8C` | labels, secondary text |
| `--text-faint` | `#8A8174` | `#6F675C` | hints, timestamps, empty states (≥ 3:1 only, never body copy) |
| `--accent` | `#A8501C` | `#E08A4F` | cognac: switches on, primary button, active nav, links |
| `--accent-hover` | `#8F4316` | `#EB9A62` | hover of accent fills |
| `--accent-soft` | `#F6E6DA` | `#3A2618` | active nav item bg, selected segment, badges |
| `--on-accent` | `#FFFFFF` | `#1A120B` | text/icons on `--accent` |
| `--success` | `#2F7D4F` | `#6CC58F` | "on", 200, saved |
| `--warning` | `#9A6A00` | `#E3B341` | partial support, limits near |
| `--danger` | `#B42318` | `#F07A6C` | delete, errors, 4xx/5xx |
| `--info` | `#2F6DB5` | `#7FB0EC` | 3xx redirects, neutral notices |
| `--focus` | `--accent` | `--accent` | 2px focus ring, 2px offset |

Status colours get a tinted background via `color-mix(in srgb, var(--danger) 8%,
var(--surface))` rather than separate tokens (8% keeps small badge text at 4.5:1 in light). Text on `--accent` must meet 4.5:1 (it does
with `--on-accent` in both themes); recheck if you change any value.

### Typography

- **UI:** `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` (native on
  every edition, zero bytes; extension CSP forbids remote fonts anyway).
- **Mono:** `ui-monospace, "SF Mono", Menlo, Consolas, monospace` — cookie values, CSS
  editor, URLs in the redirect chain, JSON.
- **Scale (px / line-height / weight):**
  - `--fs-xs` 11 / 16 — captions, timestamps, badges (minimum size anywhere)
  - `--fs-sm` 12 / 16 — labels, secondary rows
  - `--fs-md` 13 / 20 — body, rows, inputs, buttons (default)
  - `--fs-lg` 15 / 20 / 600 — page title
  - `--fs-xl` 20 / 24 / 600 — one hero figure per page (e.g. today's tracked time)
  - `--fs-2xl` 28 / 32 / 600 — Focus timer countdown only
- Weights: 400, 500, 600 only. Numbers that change (timers, counts, percentages) use
  `font-variant-numeric: tabular-nums`.
- Sentence case everywhere. No ALL-CAPS labels, no "ON/OFF" shouting; section labels are
  `--fs-xs`, weight 600, `--text-muted`.

### Spacing, radii, elevation, motion

- **Spacing (4px base):** `--sp-1` 4, `--sp-2` 8, `--sp-3` 12, `--sp-4` 16, `--sp-5` 20,
  `--sp-6` 24, `--sp-8` 32. Page padding 16; gap between cards 12; row padding 8×12.
- **Control heights:** 28 (compact/icon buttons), 32 (inputs, buttons), 20×36 switch.
- **Radii:** `--r-sm` 4 (badges, code chips), `--r-md` 6 (inputs, buttons, rows),
  `--r-lg` 10 (cards, dialog), `--r-full` 999 (switch, pills, colour dots).
- **Elevation:** flat by default — cards are separated by `--border` hairlines, not shadows.
  Only the confirm dialog and menus float: `--shadow-pop: 0 8px 24px rgb(0 0 0 / .14),
  0 1px 2px rgb(0 0 0 / .08)` (dark: `.45` / `.3`).
- **Motion:** `--dur-fast` 120ms (hover, colour), `--dur-base` 180ms (switch, expand,
  page change), easing `cubic-bezier(.2, .7, .2, 1)`. Layout never animates: only
  `opacity`, `transform` and, for hover/selection feedback, colours.
  Wrap all transitions in `@media (prefers-reduced-motion: no-preference)`.

## Components

- **No UI library.** The popup is plain HTML + CSS + vanilla JS by design (auditable, no
  build step for UI, strict CSP). Do not add React, Tailwind, shadcn or any CSS framework.
- **Reuse existing components before creating new ones.** The shared set lives in
  `src/popup/shell.html` CSS; feature-specific classes are a last resort and must be built
  from tokens. Canonical components:
  - **Page header** — feature icon (20px) + title (`--fs-lg`) + a one-line status + the
    feature's master switch on the right. The status says what the tool is doing and,
    for site tools, names the host ("Rejecting optional cookies on example.com"). It is
    `--success` only when the tool is on *and* acts on the active page; "on, but not
    here" ("On. Works on x.com."), "paused here" and "off" stay muted
    (`HolsterPopup.siteStatus`).
  - **Card** — `--surface`, 1px `--border`, `--r-lg`, padding 12.
  - **Row** — label left, control right (switch, select, value), 8×12 padding, hairline
    between rows inside a card. Optional helper text below the label in `--text-muted`.
  - **Switch** — 20×36, track `--border-strong` off / `--accent` on, white knob.
  - **Segmented control** — "This site / All sites" style choices.
  - **Buttons** — primary (accent fill), secondary (`--surface-2` fill), ghost (text only),
    danger (`--danger` text, filled only inside the confirm dialog). One primary per view.
  - **Input / textarea / select** — `--surface`, 1px `--border`, `--r-md`, 32px high.
  - **Badge** — status codes, counts; tinted background, `--fs-xs`, `--r-sm`.
  - **Empty state** — 32px muted icon, one line of what is missing, one line of what to do.
  - **Notice row** — tinted info row (icon, bold line, muted line) for states the user must
    know about, such as "Not available on this page".
  - **Disclosure card** — `<details class="card">` for secondary settings (shortcuts, site
    rules, advanced) so a page's main job fits on one screen.
  - **Confirm dialog** — `HolsterPopup.confirm()` only; `window.confirm/alert/prompt` are
    banned by the build.
- **Icons:** [Lucide](https://lucide.dev) (ISC licence), inlined as an SVG `<symbol>` sprite
  in `shell.html` and used via `<svg class="icon"><use href="#i-name"/></svg>`. 16px in nav
  and rows, 20px in page headers, `stroke-width: 1.75`, `stroke: currentColor`. No emoji as
  icons, no brand logos (draw X/YouTube features with generic glyphs). Feature map (sprite
  id → Lucide name): Time & Focus `timer`, Tab Cleaner `copy-x`, Dark Mode `moon`, Cookie
  Consent `shield-x`, JavaScript `code-xml`, YouTube Unhook `monitor-play`, X Dim
  `sun-moon`, X Unhook `eye-off`, X Reply `reply`, Cookies `cookie`, Redirects `route`,
  Live CSS `brush`, JSON Formatter `braces`, Video Speed `gauge`, Picture-in-Picture `pip`
  (`picture-in-picture-2`), Tools `wrench`. Add a new icon as a `<symbol id="i-…">` in the
  sprite, copied from Lucide.

## Layout patterns

- **Popup:** fixed 600×500 (Safari and Chrome cap popups near 800×600; keep this size).
  Two columns:
  - **Nav rail (left, 184px):** `--surface-2` background, Holster mark + wordmark at the
    top, then one 32px row per feature (icon + label), grouped under small section labels
    that come from `popup.group` in the feature table: *Everyday* (Time & Focus, Tab
    Cleaner, Dark Mode, Cookie Consent, JavaScript), *Sites* (YouTube Unhook, X Dim,
    X Unhook, X Reply), *Developer* (Cookies, Redirects, Live CSS, JSON Formatter), *Video*
    (Video Speed, Picture-in-Picture). Tools sits below a hairline at the bottom. On a site
    that has tools made for
    it (YouTube, X), those rows move to a *This page* group at the top, in rail order; a
    group left without rows drops its heading, and every other page keeps the rail as
    built. The popup still opens on the last panel used. Active row: `--accent-soft` bg,
    `--accent` icon and text. A 6px `--success` dot when the tool is on and acts on the
    current page (site tools only on their sites; nothing while the site is paused); Tools
    gets a `--warning` dot when page tools are paused here. The rail scrolls on its own
    (scrollbar hidden) above the fixed Tools row and always scrolls the active row into view;
    it never wraps. Chrome's header has a **Shrink**/**Full** button for hosts that cut the
    popup off.
  - **Zen (440px popup):** the rail collapses to 56px, icons only; labels stay in the
    accessibility tree and as tooltips, group headings become short dividers.
  - **Content (right, 416px):** page header, then a single column of cards with 12px gaps,
    padding 16, vertical scroll only. Tool actions that apply to the whole page (Cookies,
    Redirects) sit in a bottom toolbar. No horizontal scroll ever; long hosts/URLs truncate
    with ellipsis or wrap in mono.
  - Edition differences come only from the feature table and `data-targets`; the layout
    must look complete with any subset of features (Zen and Safari have fewer).
- **Full pages** (Time & Focus dashboard/options): vendored Time Tracker build in
  `time-tracker/` — do not restyle it. Holster's own popup Time panel follows this file.
- **Content-script UI on websites** (video speed overlay, JSON formatter, dark-mode
  toggles): must be fully scoped (shadow DOM or a unique prefix plus `all: initial`), never
  leak styles into the page, and use the same palette and type values hardcoded inside the
  scoped stylesheet (page CSS cannot see the popup's variables).
- **Switch meaning:** a page's master switch is on when the tool is acting (JavaScript's
  switch is "Block JavaScript on this site"). The header icon turns `--accent` only then.
- **Welcome (new installations):** the popup's first panel lists the tools that are on by
  default (only those the edition has), each with the same switch as its own page, plus a
  bottom toolbar with **Done** (opens Time & Focus). No rail row is current while it shows;
  opening any tool or Done ends it, closing the popup does not. Never in private windows.
- **Private windows:** pages that only edit Holster settings declare `privateWrites` and
  become read-only (`inert`; controls fade, labels stay readable) under the private-window
  banner, which is a full-width notice row ("Private window. Settings are read-only here…").
- **States every panel must handle:** loading (skeleton rows, no spinners longer than
  300ms), empty, error (`--danger` text + what to do), not available on this page
  (`chrome://`, `about:`, store pages, PDFs), private window (read-only notice), and
  feature unsupported in this edition.

## Visual check

The popup cannot be viewed at 375px / 1440px — its size is fixed. Check instead:

1. `npm run build:chrome` (and `build:zen` for the 440px layout), then `npm run preview`
   (and `npm run preview -- --target zen --port 4311`). Open
   `http://localhost:4310/popup.html` in a 600×500 viewport (Zen: 440×500).
2. Every panel you touched in light **and** dark theme, with sample sites
   (`?url=https://www.youtube.com/…`, `?url=https://x.com/home`), a fresh install
   (`?empty=1`, which opens on the Welcome panel), a page without a web host (`?url=chrome://extensions/`) and a private
   window (`?private=1`). `?page=<id>` opens a panel directly.
3. Keyboard only: tab through the nav and the panel; focus ring visible on everything.
4. Before release, load `dist/<edition>-extension` in the real browser once: the preview
   fakes the `chrome.*` APIs.

## References

No external reference sites were chosen. The direction draws on:

- **Things / Craft (macOS)** — warm, quiet neutrals and generous but tight spacing.
- **Raycast** — dense keyboard-friendly lists where the state of each item is readable at a
  glance.
- **Linear's settings pages** — row + switch layout, hairline cards, restrained accent.

Take the feel, never copy their assets or colours.

## Never

- Navy/blue-purple backgrounds or the old pink-red `#e94560`; pure `#000`/`#fff` page
  backgrounds.
- Emoji as icons, brand logos, giant decorative icons (48px emoji heroes).
- Gradients (except functional hue pickers like X Dim's custom hue), glows, glassmorphism,
  drop shadows on cards.
- ALL-CAPS labels, "ON/OFF" status text, exclamation marks, marketing copy inside the UI.
- Text below 11px, `--text-faint` for anything a user must read, colour as the only signal
  (pair status colour with an icon or word).
- Hardcoded hex values outside the `:root` token block; new one-off component styles when a
  canonical component fits.
- Remote fonts, images or any network request (extension CSP is `connect-src 'none'`).
- Lorem ipsum or invented placeholder data — use the real feature copy and real site data.
- `window.confirm/alert/prompt`; destructive actions without the confirm dialog.
