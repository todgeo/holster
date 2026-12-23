# Changelog

## 2.5.1 (2026-12-23)

- YouTube Unhook no longer hides YouTube's whole left menu. YouTube now keeps every entry in one
  section, which the homepage part was hiding; it hides the Home and Explore entries one by one instead.
- X Dim follows X's light and dark theme again.

## 2.5.0 (2026-12-23)

**Fixes**

- Video Speed no longer takes keys you type into a field, including fields inside web components and
  with exclusive shortcuts on.
- Tab Cleaner leaves a page alone when you typed something there or when the page cannot be checked.
- JSON Formatter shows and copies numbers exactly as the page sent them (long IDs, `1.10`) and keeps
  repeated keys.
- Live chat stays visible beside live streams on YouTube.
- A speed controller opacity of 0 is saved instead of turning into 0.3.

**Changes**

- Tab Cleaner is off in new installations, and its default time is 30 minutes instead of 5. An update
  keeps what you had.
- YouTube Unhook has a switch for each part: homepage feed, suggested videos, end screens and Shorts.
- JSON Formatter follows the light or dark theme, and its sections fold from the keyboard.
- Tools stays in place at the bottom of the popup's navigation while the list scrolls.
- The Fit button on Chrome is now called Shrink.
- Tab Cleaner says when a site to exclude is not valid.
- View Image runs only on Google Images instead of every Google search.
- Remove the Log level setting of Video Speed, which did nothing. Older backups still import.

## 2.4.0 (2026-12-22)

- X Reply is now off by default. If you used it, switch it on again in its panel.
- Fix View Image re-adding its button five times a second while a Google Images preview was open.
- Load the Time & Focus page script only while tracking is on, a limit rule is enabled or a focus
  session is running, instead of on every page.
- On YouTube and X, the popup lists the tools made for the site under This page at the top of the
  navigation.
- New installations open the popup on a Welcome panel that lists the tools that are on by default, each
  with its switch.
- While the popup is open, it reads storage once and updates the "on" dots from each change, instead
  of re-reading everything whenever Time & Focus saves.
- Public Safari builds use the bundle identifier `io.github.todgeo.holster`, based on the project's
  GitHub account, instead of `org.holsterbrowser.holster`.
- The generated Safari Xcode project no longer carries the build machine owner's name, and
  `docs/safari.md` shows a stripped command-line build without local paths.

**Safari users of 2.3.x** — The new bundle identifier creates a separate installation. Back up
settings (Tools) and tracker records (Time & Focus) in the old one, restore them in the new one,
then turn the old one off.

## 2.3.1 (2026-12-21)

- Use project identifiers for public Firefox and Safari builds. Chrome keeps its existing identity.
- Keep local installation IDs in an optional private configuration outside the release archives.

**Existing Firefox, Zen and Safari users** — The new identifiers create separate installations.
Keep your existing installation to retain settings and tracker history. Back up settings and tracker
records separately before switching. See the README for building with your original IDs.

## 2.3.0 (2026-12-20)

First public release candidate for Chrome, Safari on macOS and Firefox (including Zen).

- Use Holster for Chrome, Holster for Firefox and Holster for Safari as edition names. Zen uses the Firefox download.
- Fit the popup into narrow browser windows with a compact navigation rail and a remembered Fit option on Chrome.
- Keep the speed badge attached to the selected video as players move or change.
- Hide Shorts in YouTube's expanded sidebar, close chat replay on recorded streams and scroll from fullscreen to the comments.
- Remove the unused declarative network request permission on Chrome.
- Include privacy information and third-party notices in every build. The source includes a licensing review for Time Tracker 4.6.1, which Mozilla lists under MIT.
- Serialize Time & Focus database upgrades on first use and preserve existing records.
- Exclude private and unidentifiable tabs from Redirect Tracer.
- Set both Safari targets to macOS 26.0. Safari 26 or newer is required.
- Include X Dim attribution and replace the inherited cookie consent script and stylesheet.

Back up settings and tracker records separately before changing installation method. The unsigned Firefox ZIP and Safari web extension ZIP are development packages.
