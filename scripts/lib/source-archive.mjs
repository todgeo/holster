// Reviewable source bundle for the Zen (AMO) submission: everything needed to
// reproduce dist/zen-extension, never a recursive copy of the workspace.
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { archiveDirectory, listFiles } from "./files.mjs";

const VENDOR = "vendor/time-tracker-4-browser";
const VENDOR_FILES = ["package.json", "package-lock.json", "tsconfig.json", "tsconfig.node.json",
  "LICENSE", "LICENSE_ANTI_996", "HOLSTER_PIN.md"];
// Vendor source trees only: never node_modules, dist_prod or market packages.
const VENDOR_TREES = ["src", "public", "rspack", "types", "test"];
const TREES = ["src", "manifest", "scripts", "tests", "docs", "assets"];
const ROOT_FILES = ["README.md", "LICENSE", "PRIVACY.md", "SECURITY.md", "CONTRIBUTING.md",
  "THIRD_PARTY_NOTICES.txt", "CHANGELOG.md", "DESIGN.md", "package.json", "package-lock.json"];

export async function sourceFileList(root) {
  const files = [...ROOT_FILES, ...VENDOR_FILES.map((file) => `${VENDOR}/${file}`)];
  for (const tree of TREES) files.push(...await listFiles(resolve(root, tree), tree));
  for (const tree of VENDOR_TREES) files.push(...await listFiles(resolve(root, VENDOR, tree), `${VENDOR}/${tree}`));
  return [...new Set(files)].sort();
}

export async function buildSourceArchive(root, archive) {
  const stage = await mkdtemp(resolve(tmpdir(), "holster-zen-source-"));
  try {
    for (const file of await sourceFileList(root)) {
      const destination = resolve(stage, file);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(resolve(root, file), destination);
    }
    await archiveDirectory(stage, archive);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
