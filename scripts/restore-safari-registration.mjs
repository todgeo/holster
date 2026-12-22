import { safariId } from "./lib/build-identity.mjs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const extensionIdentifier = safariId + ".Extension";
const extensionPath = join(
  homedir(),
  "Applications",
  "Holster for Safari.app",
  "Contents",
  "PlugIns",
  "Holster for Safari Extension.appex",
);

try {
  await access(extensionPath);
} catch {
  console.error(`Installed extension not found: ${extensionPath}`);
  process.exit(1);
}

function pluginkit(args, capture = false, allowFailure = false) {
  const result = spawnSync("/usr/bin/pluginkit", args, {
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.status !== 0 && !allowFailure) {
    if (capture) process.stderr.write(result.stderr || result.stdout || "");
    process.exit(result.status || 1);
  }
  return result.stdout || "";
}

// Safari can omit an ad-hoc-signed extension after a restart even though the
// installed app remains present. Refresh only this exact installed appex.
// A full Safari restart can remove the registration already. Treat that as
// the expected starting state instead of failing before the add operation.
pluginkit(["-r", extensionPath], false, true);
pluginkit(["-a", extensionPath]);

const registrations = pluginkit(["-m", "-D", "-v", "-v", "-v", "-i", extensionIdentifier], true);
const paths = [...registrations.matchAll(/^\s*Path = (.+)$/gm)].map((match) => match[1].trim());

if (paths.length !== 1 || paths[0] !== extensionPath) {
  console.error("Registration refresh did not resolve to exactly the installed Holster extension.");
  for (const path of paths) console.error(`- ${path}`);
  process.exit(1);
}

console.log("Holster registration refreshed.");
console.log("In Safari, enable Allow unsigned extensions, then reopen Settings > Extensions.");
