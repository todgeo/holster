# Releasing Holster

Keep Chrome, Safari for Mac and Firefox (including Zen) on the same numeric version. The local process creates unsigned candidates. No build script or workflow publishes a release or contacts a signing service.

## Before the first public repository

- Confirm the public owner and repository name. Review the intended commit range for private author addresses, old assets and secrets. For a history-free start, import a reviewed snapshot into a new repository and keep the original repository private. Preserve attribution and license files either way.
- Review the [tracker licensing evidence and clarification draft](TRACKER-LICENSE.md). The recommendation is to use the MIT grant for 4.6.1 and retain both notices. Record any upstream clarification and reassess when updating the pin. Keep dependency notices current.
- Enable GitHub private vulnerability reporting, secret scanning and branch protection. Require the verify job on the default branch. Keep signing keys outside Git and CI artifacts.
- Review [the privacy policy](../PRIVACY.md), [store copy](LAUNCH.md), screenshots and [manual validation](VALIDATION.md). Check each supported stable browser before claiming availability.

## Build a candidate

Start from a clean branch. Update package.json and the root lockfile together, add an entry in CHANGELOG.md, and keep the browser IDs unchanged. Leave HOLSTER_ZEN_UPDATE_URL unset for the standard candidate.

```sh
npm ci --ignore-scripts
npm --prefix vendor/time-tracker-4-browser ci --ignore-scripts
npm run build:tracker
git status --short -- time-tracker
npm run release:prepare
npm run check:chromium
```

Investigate any unexpected tracker changes before proceeding. When changing tracker dependencies, review the Rspack module graph and refresh THIRD_PARTY_NOTICES.txt from the locked packages, including transitive licenses and NOTICE files.

The staging command rebuilds all editions, runs tests and Zen lint, then copies the four known ZIPs into `dist/release/v<version>/` with SHA256SUMS and RELEASE.md. From that directory verify with `shasum -a 256 -c SHA256SUMS`. For an independent check, unpack the review source into an empty directory, install both dependency sets as above and run `npm run package:all`. Compare the extension ZIPs with those from the same environment. The review ZIP intentionally excludes generated tracker files.

The GitHub workflow repeats the build from the lockfiles and checks generated tracker drift. Pull requests and main pushes run verification. Manual runs and matching version tags also save an unsigned Actions artifact for 14 days. The workflow token has read-only repository access.

## Prepare final downloads

1. **Chrome** — Test Load unpacked and reload from a fixed directory. Keep the ZIP labelled as a developer install. A store listing needs separate review against the [single-purpose policy](https://developer.chrome.com/docs/webstore/program-policies/quality-guidelines).
2. **Firefox and Zen** — Choose [listed or self-distributed signing](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/). Confirm ownership of the existing ID. Submit the Firefox extension ZIP and review source separately. Keep the signed XPI unchanged. Test a clean install and an upgrade including settings, containers and restart. Without an update URL, self-distributed updates are manual.
3. **Safari** — Generate the Xcode project in a fresh checkout. The command replaces the generated project. Check both targets' bundle IDs and versions. Test the Apple-signed build and website access after restarting Safari. For direct distribution follow [Apple's signing and notarization instructions](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension). Verify the stapled delivery image on another Mac. Keep unsigned Xcode output separate.
4. Copy only approved files to a separate final directory. Update RELEASE.md to describe exactly those downloads. Recompute SHA256SUMS over the final filenames after signing and packaging, including the signed downloads. Verify the hashes again.
5. After explicit approval, tag the verified commit, use the matching GitHub tag to create a draft release and review its assets, links and notes. Publish only after final approval. Test each public download and verify its checksum before announcing it.
