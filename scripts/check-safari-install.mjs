import { safariId } from "./lib/build-identity.mjs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const appName = "Holster for Safari.app";
const expectedBundlePrefix = safariId;
const appCandidates = [
  join(homedir(), "Applications", appName),
  join("/Applications", appName),
];

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

const installedApp = (await Promise.all(appCandidates.map(async (path) => [path, await exists(path)])))
  .find(([, present]) => present)?.[0] || null;

let registered = false;
let registeredPaths = [];
let appleSigned = false;
try {
  const output = execFileSync("/usr/bin/pluginkit", ["-m", "-D", "-v", "-v", "-v", "-i", `${expectedBundlePrefix}.Extension`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  registered = output.toLowerCase().includes(expectedBundlePrefix.toLowerCase());
  registeredPaths = [...output.matchAll(/^\s*Path = (.+)$/gm)].map((match) => match[1].trim());
} catch {
  // A missing registration is reported below with a useful recovery message.
}

if (installedApp) {
  const signingResult = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=4", installedApp], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const signingDetails = `${signingResult.stdout || ""}${signingResult.stderr || ""}`;
  appleSigned = /TeamIdentifier=(?!not set\b)\S+/.test(signingDetails);
}

if (!installedApp) {
  console.error(`NOT INSTALLED: ${appName} is absent from ~/Applications and /Applications.`);
  console.error("A temporary Safari extension can disappear automatically. Build and install the containing app instead.");
  process.exitCode = 1;
} else if (!registered) {
  console.error(`APP FOUND: ${installedApp}`);
  console.error("EXTENSION NOT REGISTERED: run the containing app once, then enable Holster in Safari Settings > Extensions.");
  process.exitCode = 1;
} else if (registeredPaths.length > 1) {
  console.error(`DUPLICATE REGISTRATIONS: macOS found ${registeredPaths.length} copies of the Holster extension.`);
  for (const path of registeredPaths) console.error(`- ${path}`);
  console.error("Safari may hide the installed copy when a build-folder copy has precedence. Unregister or remove the duplicate build product.");
  process.exitCode = 1;
} else if (!appleSigned) {
  console.error(`LOCAL APP INSTALLED: ${installedApp}`);
  console.error("REGISTERED BUT AD-HOC SIGNED: Safari requires Allow unsigned extensions after every Safari restart.");
  console.error("Use an Apple-issued development or distribution certificate for restart-persistent availability.");
  process.exitCode = 2;
} else {
  console.log(`PERSISTENT INSTALLATION OK: ${installedApp}`);
  console.log("The Safari extension is registered with macOS.");
}
