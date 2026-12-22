"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { root, readRoot } = require("./helpers/extension.js");

test("Safari wrapper versions follow the extension across Xcode project formats", async () => {
  const { versionSafariProject } = await import("../scripts/lib/safari-version.mjs");
  const modern = '"MACOSX_DEPLOYMENT_TARGET": "27.3", ' + '"MARKETING_VERSION": "1.0", "CURRENT_PROJECT_VERSION": "1"\n'.repeat(2);
  const classic = "MACOSX_DEPLOYMENT_TARGET = 27.3; " + "MARKETING_VERSION = 1.0; CURRENT_PROJECT_VERSION = 1;\n".repeat(4);
  for (const [input, format] of [[modern, "project.xcproj"], [classic, "project.pbxproj"]]) {
    const result = versionSafariProject(input, "2.3.0", format);
    assert.equal(result, input.replace("27.3", "26.0").replace(/\b1(?:\.0)?\b/g, "2.3.0"));
    assert.throws(() => versionSafariProject(input + input, "2.3.0", format), /Unexpected/);
  }
});

test("release lockfiles have no local dependencies and archives exclude private files", () => {
  for (const prefix of ["", "vendor/time-tracker-4-browser/"]) {
    const { packages } = JSON.parse(readRoot(prefix + "package-lock.json"));
    for (const [name, pkg] of Object.entries(packages)) {
      assert.ok(!name || name.startsWith("node_modules/"), name);
      assert.ok(!pkg.resolved || pkg.resolved.startsWith("https://registry.npmjs.org/"), name);
    }
  }
  for (const line of readRoot("dist/SHA256SUMS").trim().split("\n")) {
    const archive = line.split("  ")[1];
    const files = execFileSync("/usr/bin/unzip", ["-Z1", "dist/" + archive], { cwd: root, encoding: "utf8" });
    assert.doesNotMatch(files, /(?:^|\/)(?:\.git|\.holster-local\.json|\.env(?:\..*)?|\.claude|node_modules|\.npmrc|\.\.)$|\.(?:p8|p12|pem|key|mobileprovision|xpi|crx)$/im);
    assert.ok(files.split("\n").every(file => !file.split("/").some(part => [".git", ".claude", "node_modules", ".."].includes(part))));
  }
});

test("package hashes are independent of checkout permissions", async t => {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const { archiveDirectory, sha256 } = await import("../scripts/lib/files.mjs");
  const dir = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "holster-modes-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const stage = path.join(dir, "stage");
  const resource = path.join(stage, "LICENSE");
  const archive = path.join(dir, "test.zip");
  await fs.mkdir(stage);
  await fs.writeFile(resource, "example");
  await archiveDirectory(stage, archive);
  const first = await sha256(archive);
  await fs.chmod(resource, 0o664);
  await archiveDirectory(stage, archive);
  assert.equal(await sha256(archive), first);
});

test("every edition retains both pinned tracker notices verbatim", () => {
  for (const name of ["LICENSE", "LICENSE_ANTI_996"]) {
    const original = readRoot("vendor/time-tracker-4-browser/" + name);
    for (const target of ["chrome", "zen", "safari"]) {
      assert.equal(readRoot("dist/" + target + "-extension/time-tracker/" + name), original);
    }
  }
});

test("Chrome carries X Dim attribution and the MIT permission notice", () => {
  const notices = readRoot("dist/chrome-extension/THIRD_PARTY_NOTICES.txt");
  assert.match(notices, /Copyright \(c\) 2026 Juan Buis[\s\S]*The above copyright notice and this permission notice/);
});

test("generated Safari sources lose Xcode's author line", async () => {
  const { stripAuthorHeader } = await import("../scripts/lib/safari-version.mjs");
  const header = "//\n//  AppDelegate.swift\n//  Holster for Safari\n//\n";
  const source = header + "//  Created by Jane Example on 22.12.26.\n//\n\nimport Cocoa\n";
  assert.equal(stripAuthorHeader(source), header + "//\n\nimport Cocoa\n");
  assert.equal(stripAuthorHeader("let note = \"Created by\"\n"), "let note = \"Created by\"\n");
});

test("local build identities are optional and validated", async () => {
  const { buildIdentity } = await import("../scripts/lib/build-identity.mjs");
  assert.deepEqual(buildIdentity({}), { zenId: undefined, safariId: "io.github.todgeo.holster" });
  const ids = { zenId: "existing@example.invalid", safariId: "org.example.private" };
  assert.deepEqual(buildIdentity(ids), ids);
  assert.throws(() => buildIdentity({ zenId: "" }), /zenId/);
  assert.throws(() => buildIdentity({ safariId: "invalid/path" }), /safariId/);
});
