import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertFiles } from "./lib/files.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vendor = resolve(root, "vendor", "time-tracker-4-browser");
const source = resolve(vendor, "dist_prod");
const output = resolve(root, "time-tracker");
const required = [
  "background.js",
  "content_scripts.js",
  "content_scripts_limit.js",
  "content_scripts_limit.css",
  "app.js",
  "app.css",
  "static/app.html",
  "static/limit.html",
  "static/popup.html",
];

await rm(source, { recursive: true, force: true });
execFileSync("npm", ["run", "build"], { cwd: vendor, stdio: "inherit" });
await assertFiles(source, required, "Time Tracker build output");

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(source, output, {
  recursive: true,
  filter: (path) => !path.endsWith("manifest.json"),
});

// Rspack and lodash include an unreachable Function-constructor fallback for
// finding the global object. MV3 browsers all expose globalThis, so remove the
// fallback to keep the Firefox package free of eval-like code.
async function sanitizeGeneratedJavaScript(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      await sanitizeGeneratedJavaScript(file);
    } else if (entry.name.endsWith(".js")) {
      const sourceText = await readFile(file, "utf8");
      const sanitized = sourceText.replaceAll('Function("return this")()', "globalThis");
      if (sanitized !== sourceText) await writeFile(file, sanitized);
    }
  }
}
await sanitizeGeneratedJavaScript(output);
await cp(resolve(vendor, "LICENSE"), resolve(output, "LICENSE"));
await cp(resolve(vendor, "LICENSE_ANTI_996"), resolve(output, "LICENSE_ANTI_996"));
await cp(resolve(vendor, "HOLSTER_PIN.md"), resolve(output, "HOLSTER_PIN.md"));

const packageJson = JSON.parse(await readFile(resolve(vendor, "package.json"), "utf8"));
await writeFile(resolve(output, "INTEGRATION.json"), `${JSON.stringify({
  name: "Holster Time Tracker",
  upstream: "sheepzh/time-tracker-4-browser",
  commit: "2f400690b0eca1f3c60b3c6b3d4fad9e30929c4d",
  upstreamVersion: packageJson.version,
  localOnly: true,
}, null, 2)}\n`);

console.log(`Built isolated Time Tracker assets in ${output}`);
