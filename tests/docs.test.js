"use strict";

// The README feature matrix must say exactly what scripts/features.mjs builds,
// and the docs must not point at deleted files or features.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { root, readRoot, features, TARGETS } = require("./helpers/extension.js");

const DOCS = ["README.md", "PRIVACY.md", "SECURITY.md", "CONTRIBUTING.md", "docs/RELEASING.md", "docs/LAUNCH.md", "docs/ARCHITECTURE.md", "docs/zen.md", "docs/safari.md", "docs/VALIDATION.md"];

test("the README feature matrix matches the feature table", async () => {
  const { FEATURES } = await features();
  const rows = [...readRoot("README.md").matchAll(/^\|[^|\n]+\| `([a-z]+)` \|([^\n]+)\|$/gm)].map(([, id, cells]) => [
    id, cells.split("|").map((cell) => cell.trim().startsWith("✓")),
  ]);
  assert.deepEqual(rows.map(([id]) => id), FEATURES.map((feature) => feature.id));
  for (const [id, marks] of rows) {
    const feature = FEATURES.find((item) => item.id === id);
    assert.deepEqual(marks, TARGETS.map((target) => feature.targets.includes(target)), id);
  }
});

test("docs reference files that exist and no deleted feature or script", () => {
  for (const doc of DOCS) {
    const text = readRoot(doc);
    for (const [, file] of text.matchAll(/`((?:src|scripts|manifest|tests|docs|vendor)\/[\w./-]+\.(?:m?js|json|md|html|css))`/g)) {
      assert.ok(fs.existsSync(path.join(root, file)), `${doc}: ${file}`);
    }
    assert.doesNotMatch(text, /build-zen\.mjs|build-safari\.mjs|package-chrome\.mjs|platform-config|zen\/README|zen\/VALIDATION|sitePausedInSafari/, doc);
    assert.doesNotMatch(text, /🎵|✨ AI Summarize|ACRCloud signup|bring your own API key/i, doc);
  }
});
