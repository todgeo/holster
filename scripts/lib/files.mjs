// File helpers shared by the build scripts: existence checks, sorted file
// listings, deterministic zip archives and checksums.
import { chmod, readFile, readdir, rm, stat, utimes } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

// Fixed timestamps + sorted entries + zip -X give byte-identical archives.
const archiveTime = new Date("2026-01-01T00:00:00Z");

export async function assertFiles(directory, files, label) {
  for (const file of files) {
    const path = resolve(directory, file);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new Error(`Missing ${label}: ${path}`);
  }
}

export async function listFiles(directory, prefix = "") {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await listFiles(resolve(directory, entry.name), relative));
    else files.push(relative);
  }
  return files.sort();
}

export async function archiveDirectory(directory, archive) {
  const files = await listFiles(directory);
  // Only staged extension resources and review sources reach this function.
  // zip -X still records Unix permissions, which vary with checkout umask.
  for (const file of files) {
    const path = resolve(directory, file);
    await chmod(path, 0o644);
    await utimes(path, archiveTime, archiveTime);
  }
  await rm(archive, { force: true });
  execFileSync("/usr/bin/zip", ["-X", "-q", archive, ...files], {
    cwd: directory,
    env: { ...process.env, TZ: "UTC" },
  });
}

export async function sha256(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}
