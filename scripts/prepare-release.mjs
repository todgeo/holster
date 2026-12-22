// Stage only known, freshly tested development packages. Never sign or publish.
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256 } from "./lib/files.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { version } = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Invalid release version");
const dist = resolve(root, "dist");
const output = resolve(dist, "release", "v" + version);
const packages = ["chrome-unsigned", "safari-web-extension", "firefox-unsigned", "source"];
const filenames = packages.map(name => `holster-${name}-${version}.zip`);
const sums = (await readFile(resolve(dist, "SHA256SUMS"), "utf8")).split("\n");
const changelog = await readFile(resolve(root, "CHANGELOG.md"), "utf8");
const entry = changelog.split(/^## /m).slice(1).find(section => section.split(/\s/)[0] === version);
if (!entry) throw new Error("Add a changelog entry for " + version);
await mkdir(output, { recursive: true });
for (const name of await readdir(output)) {
  if (![...filenames, "SHA256SUMS", "RELEASE.md"].includes(name)) {
    throw new Error("Move unexpected release file before staging: " + name);
  }
}
const checksums = [];
for (const [index, name] of packages.entries()) {
  const input = `holster-${name}.zip`;
  const path = resolve(output, filenames[index]);
  await copyFile(resolve(dist, input), path);
  const hash = await sha256(path);
  if (!sums.includes(hash + "  " + input)) throw new Error("Checksum mismatch: " + input);
  checksums.push(hash + "  " + filenames[index]);
}
await writeFile(resolve(output, "SHA256SUMS"), checksums.join("\n") + "\n");
await writeFile(resolve(output, "RELEASE.md"), `# Holster ${version}

${entry.slice(entry.indexOf("\n")).trim()}

## Downloads

- **Chrome / Chromium** — Extract \`${filenames[0]}\` and load its folder in Developer mode.
- **Safari on macOS** — \`${filenames[1]}\` contains resources for temporary testing or Xcode.
- **Firefox / Zen** — \`${filenames[2]}\` is for temporary testing or Mozilla signing.
- **Review source** — \`${filenames[3]}\` includes the tracker source. Follow the README build instructions.

Time & Focus records activity locally by default. Switch it off in the popup if desired.
Check the four ZIPs with \`shasum -a 256 -c SHA256SUMS\` in the download folder.
`);
console.log("Prepared unsigned candidate in " + output);
