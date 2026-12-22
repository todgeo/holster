// node scripts/build.mjs --target chrome|safari|zen|all
//
// Builds dist/<target>-extension and its zip from src/, manifest/ and
// scripts/features.mjs, then refreshes dist/SHA256SUMS. The Zen build also
// writes the reviewable source archive. Optional env:
//   HOLSTER_ZEN_UPDATE_URL  https URL written to gecko.update_url (Zen only).
import { copyFile, cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CORE_BACKGROUND, LATE_BACKGROUND, TARGETS, featureBackground, featuresFor,
} from "./features.mjs";
import { archiveDirectory, assertFiles, listFiles, sha256 } from "./lib/files.mjs";
import { contentTableSource, engineSource, nocookieSource, serviceWorkerSource } from "./lib/generate.mjs";
import { checkInvariants } from "./lib/invariants.mjs";
import { zenId } from "./lib/build-identity.mjs";
import { buildManifest } from "./lib/manifest.mjs";
import { assemblePopup, popupScripts } from "./lib/popup.mjs";
import { buildSourceArchive } from "./lib/source-archive.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = resolve(root, "src");
const distDir = resolve(root, "dist");

const OUTPUTS = Object.freeze({
  chrome: { dir: "chrome-extension", zip: "holster-chrome-unsigned.zip" },
  safari: { dir: "safari-extension", zip: "holster-safari-web-extension.zip" },
  zen: { dir: "zen-extension", zip: "holster-firefox-unsigned.zip" },
});
const ZEN_SOURCE_ZIP = "holster-source.zip";

// Files written by this script rather than copied from src/.
const GENERATED = new Set(["engine.js", "background.js", "background/content-table.js", "popup.html"]);
const ICONS = ["icon16.png", "icon48.png", "icon128.png"];
const TRACKER_FILES = [
  "background.js", "content_scripts.js", "static/app.html", "static/limit.html", "static/popup.html",
];

function backgroundScripts(features, target) {
  return [
    ...CORE_BACKGROUND,
    ...features.flatMap((feature) => featureBackground(feature, target)),
    ...LATE_BACKGROUND,
  ];
}

// Every src/ file the included features need, as dist-relative paths.
function sourceFiles(features, target) {
  const files = [
    ...backgroundScripts(features, target),
    ...features.flatMap((feature) => feature.content.flatMap((entry) => [...entry.files, ...(entry.css || [])])),
    ...features.flatMap((feature) => feature.assets || []),
    ...popupScripts(features),
  ];
  return [...new Set(files)].filter((file) => !GENERATED.has(file) && !file.startsWith("time-tracker/"));
}

// Readable key order for the emitted manifest.
function orderManifest(manifest) {
  const { manifest_version, name, version, description, ...rest } = manifest;
  return { manifest_version, name, version, description, ...rest };
}

async function buildTarget(target, version) {
  const features = featuresFor(target);
  const localZen = target === "zen" && zenId;
  const out = resolve(distDir, localZen ? "public-zen-extension" : OUTPUTS[target].dir);
  const background = backgroundScripts(features, target);

  await assertFiles(srcDir, sourceFiles(features, target), `${target} source file`);
  await assertFiles(resolve(root, "time-tracker"), TRACKER_FILES, "Time Tracker build output (run npm run build:tracker)");

  await rm(out, { recursive: true, force: true });
  await mkdir(resolve(out, "background"), { recursive: true });
  for (const file of sourceFiles(features, target)) {
    await mkdir(dirname(resolve(out, file)), { recursive: true });
    if (file === "content/nocookie.js") {
      const [css, script] = await Promise.all([
        readFile(resolve(srcDir, "content/nocookie.css"), "utf8"),
        readFile(resolve(srcDir, file), "utf8"),
      ]);
      await writeFile(resolve(out, file), nocookieSource(target, css, script));
    } else {
      await copyFile(resolve(srcDir, file), resolve(out, file));
    }
  }
  for (const icon of ICONS) await copyFile(resolve(root, "assets", icon), resolve(out, icon));
  for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.txt", "PRIVACY.md"]) {
    await copyFile(resolve(root, file), resolve(out, file));
  }
  await cp(resolve(root, "time-tracker"), resolve(out, "time-tracker"), {
    recursive: true,
    filter: (path) => !path.endsWith(".DS_Store"),
  });

  await writeFile(resolve(out, "engine.js"), engineSource(target, version, features));
  await writeFile(resolve(out, "background/content-table.js"), contentTableSource(target, features));
  await writeFile(resolve(out, "popup.html"), await assemblePopup({ srcDir, target, features }));

  const manifest = orderManifest(await buildManifest({
    root,
    target,
    features,
    version,
    backgroundScripts: background,
    updateUrl: target === "zen" ? process.env.HOLSTER_ZEN_UPDATE_URL : undefined,
  }));
  if (manifest.background.service_worker) {
    await writeFile(resolve(out, "background.js"), serviceWorkerSource(target, background));
  }
  await writeFile(resolve(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  const files = await listFiles(out);
  for (const file of files.filter((name) => name.endsWith(".js"))) {
    execFileSync(process.execPath, ["--check", resolve(out, file)]);
  }
  await checkInvariants(out, target, manifest);

  const archive = resolve(distDir, OUTPUTS[target].zip);
  await archiveDirectory(out, archive);
  console.log(`Built ${target}: ${files.length} files in ${out}\nPackage: ${archive}`);
  if (target === "zen") {
    if (localZen) {
      // Keep the unpacked installation on its original ID, outside release staging.
      const local = resolve(distDir, OUTPUTS.zen.dir);
      await rm(local, { recursive: true, force: true });
      await cp(out, local, { recursive: true });
      manifest.browser_specific_settings.gecko.id = zenId;
      await writeFile(resolve(local, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
      await mkdir(resolve(distDir, "private"), { recursive: true });
      await archiveDirectory(local, resolve(distDir, "private", OUTPUTS.zen.zip));
      console.log("Private Firefox build prepared separately for local use.");
    }
    const sourceArchive = resolve(distDir, ZEN_SOURCE_ZIP);
    await buildSourceArchive(root, sourceArchive);
    console.log(`Review source: ${sourceArchive}`);
  }
}

async function writeChecksums() {
  const names = [...Object.values(OUTPUTS).map((output) => output.zip), ZEN_SOURCE_ZIP];
  const lines = [];
  for (const name of names) {
    const path = resolve(distDir, name);
    if (await stat(path).catch(() => null)) lines.push(`${await sha256(path)}  ${name}`);
  }
  await writeFile(resolve(distDir, "SHA256SUMS"), `${lines.join("\n")}\n`);
}

function parseTargets(argv) {
  const index = argv.indexOf("--target");
  const value = index >= 0 ? argv[index + 1] : undefined;
  if (value === "all") return [...TARGETS];
  if (TARGETS.includes(value)) return [value];
  throw new Error(`Usage: node scripts/build.mjs --target ${[...TARGETS, "all"].join("|")}`);
}

const targets = parseTargets(process.argv.slice(2));
const { version } = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
await mkdir(distDir, { recursive: true });
for (const target of targets) await buildTarget(target, version);
await writeChecksums();
