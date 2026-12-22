// node scripts/package-safari-app.mjs (npm run package:safari-app)
//
// Builds dist/safari-extension and wraps it in a macOS-only Xcode project at
// dist/safari-app with Apple's safari-web-extension-packager. Needs full
// Xcode; signing, building and installing the app happen in Xcode afterwards
// (see docs/safari.md). It never launches Safari or changes its settings.
import { safariId } from "./lib/build-identity.mjs";
import { stripAuthorHeader, versionSafariProject } from "./lib/safari-version.mjs";
import { access, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = resolve(root, "dist", "safari-extension");
const projectPath = resolve(root, "dist", "safari-app");
const xcodeDeveloperDir = "/Applications/Xcode.app/Contents/Developer";
const env = { ...process.env, DEVELOPER_DIR: xcodeDeveloperDir };

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.status !== 0) {
    if (options.capture) process.stderr.write(result.stderr || result.stdout || "");
    process.exit(result.status || 1);
  }
  return result.stdout || "";
}

try {
  await access(xcodeDeveloperDir);
} catch {
  console.error("Full Xcode is required at /Applications/Xcode.app. The Command Line Tools alone cannot package a Safari extension.");
  process.exit(1);
}

run(process.execPath, [resolve(root, "scripts", "build.mjs"), "--target", "safari"]);

const packager = run("/usr/bin/xcrun", ["--find", "safari-web-extension-packager"], { capture: true }).trim();
if (!packager) {
  console.error("Xcode does not contain safari-web-extension-packager.");
  process.exit(1);
}

await rm(projectPath, { recursive: true, force: true });
run("/usr/bin/xcrun", [
  "safari-web-extension-packager",
  extensionPath,
  "--project-location", projectPath,
  "--app-name", "Holster for Safari",
  "--bundle-identifier", safariId,
  "--swift",
  "--macos-only",
  "--copy-resources",
  "--no-open",
  "--no-prompt",
]);

// Xcode applies the supplied identifier to the extension target but still
// derives a separate app identifier from the display name. Keep the containing
// app on the stable identifier promised by the selected build configuration.
// Xcode 26 writes project.pbxproj (the identifier once per build configuration);
// Xcode 27 writes project.xcproj (one shared setting).
const projectDir = resolve(projectPath, "Holster for Safari", "Holster for Safari.xcodeproj");
const PROJECT_FORMATS = [
  { file: "project.xcproj", expected: 1 },
  { file: "project.pbxproj", expected: 2 },
];
let format = null;
for (const candidate of PROJECT_FORMATS) {
  try {
    await access(resolve(projectDir, candidate.file));
    format = candidate;
    break;
  } catch {}
}
if (!format) {
  throw new Error(`No Xcode project file in ${projectDir} (looked for ${PROJECT_FORMATS.map((item) => item.file).join(", ")})`);
}
const projectFile = resolve(projectDir, format.file);
const generatedAppIdentifier = JSON.stringify(safariId.replace(/[^.]+$/, "Holster-for-Safari"));
const stableAppIdentifier = JSON.stringify(safariId);
const projectSource = await readFile(projectFile, "utf8");
const occurrences = projectSource.split(generatedAppIdentifier).length - 1;
if (occurrences !== format.expected) {
  throw new Error(`Expected ${format.expected} generated app bundle identifier(s) in ${format.file}, found ${occurrences}`);
}
const { version } = JSON.parse(await readFile(resolve(extensionPath, "manifest.json"), "utf8"));
const stable = projectSource.replaceAll(generatedAppIdentifier, stableAppIdentifier);
await writeFile(projectFile, versionSafariProject(stable, version, format.file));

// The generated sources carry the Mac account's full name in their headers.
const SOURCE_TYPES = new Set([".swift", ".h", ".m"]);
for (const entry of await readdir(projectPath, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !SOURCE_TYPES.has(extname(entry.name))) continue;
  const file = resolve(entry.parentPath, entry.name);
  const source = await readFile(file, "utf8");
  const stripped = stripAuthorHeader(source);
  if (stripped !== source) await writeFile(file, stripped);
}

console.log(`Generated the local Safari app project in ${projectPath}`);
