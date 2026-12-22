// Post-build checks. A violation fails the build. The generated Time Tracker
// (time-tracker/) is third-party output and is only checked for existence of
// the files the manifest references.
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { DYNAMIC_CONTENT_SCRIPTS, EXTENSION_PAGES_CSP } from "../features.mjs";
import { listFiles } from "./files.mjs";
import { manifestReferences } from "./manifest.mjs";

// Patterns that must not appear in Holster' own packaged code.
export const FORBIDDEN_SOURCE_PATTERNS = Object.freeze([
  [/window\s*\.\s*(confirm|alert|prompt)\b/, "blocking browser dialog"],
  [/(?<![\w.$]|function )(confirm|alert|prompt)\s*\(/, "blocking browser dialog"],
  [/navigator\s*\.\s*userAgent/, "user-agent sniffing"],
  [/safari-web-extension:|moz-extension:|chrome-extension:/, "extension URL scheme sniffing"],
  [/tabCapture/, "tabCapture"],
  [/<all_urls>/, "<all_urls>"],
  [/api\.openai\.com|api\.anthropic\.com|api\.x\.ai|acrcloud/i, "AI or music-recognition host"],
  [/sitePausedInSafari|HOLSTER_TARGET|platform-config/, "legacy platform detection"],
]);

export const WEB_ACCESSIBLE_ALLOWED = Object.freeze([
  "time-tracker/static/limit.html",
  "time-tracker/static/images/icon.png",
]);

export async function checkInvariants(outDir, target, manifest) {
  const problems = [];
  const json = JSON.stringify(manifest);
  if (json.includes("<all_urls>")) problems.push("manifest requests <all_urls>");
  if ((manifest.permissions || []).includes("tabCapture")) problems.push("manifest requests tabCapture");
  if (manifest.content_security_policy?.extension_pages !== EXTENSION_PAGES_CSP) {
    problems.push("extension_pages CSP differs from EXTENSION_PAGES_CSP");
  }
  // Websites may load only these files (the tracker's limit overlay and its
  // reminder icon). Anything else lets every site probe or frame the extension.
  const webAccessible = (manifest.web_accessible_resources || []).flatMap((entry) => entry.resources || []);
  const unexpected = webAccessible.filter((path) => !WEB_ACCESSIBLE_ALLOWED.includes(path));
  if (unexpected.length) problems.push(`web_accessible_resources beyond the allowlist: ${unexpected.join(", ")}`);
  if (target === "zen" && manifest.background?.service_worker) problems.push("zen manifest has background.service_worker");
  if (target !== "zen" && manifest.background?.scripts) problems.push(`${target} manifest has background.scripts`);

  if (DYNAMIC_CONTENT_SCRIPTS) {
    // Feature scripts are registered by background/content-registry.js; only
    // the Time Tracker stays static.
    const staticFiles = (manifest.content_scripts || []).flatMap((entry) => [...(entry.js || []), ...(entry.css || [])]);
    const foreign = staticFiles.filter((file) => !file.startsWith("time-tracker/"));
    if (foreign.length) problems.push(`static content scripts besides the tracker: ${foreign.join(", ")}`);
    const context = {};
    new Function("globalThis", await readFile(resolve(outDir, "background/content-table.js"), "utf8"))(context);
    for (const row of context.HolsterContentTable || []) {
      for (const file of [...row.files, ...(row.css || [])]) {
        const info = await stat(resolve(outDir, file)).catch(() => null);
        if (!info?.isFile()) problems.push(`content table row ${row.id} references a missing file: ${file}`);
      }
    }
  }

  for (const reference of manifestReferences(manifest)) {
    const info = await stat(resolve(outDir, reference)).catch(() => null);
    if (!info?.isFile()) problems.push(`manifest references a missing file: ${reference}`);
  }

  const own = (await listFiles(outDir)).filter((file) =>
    !file.startsWith("time-tracker/") && /\.(js|html|json)$/.test(file));
  for (const file of own) {
    const text = await readFile(resolve(outDir, file), "utf8");
    for (const [pattern, label] of FORBIDDEN_SOURCE_PATTERNS) {
      if (pattern.test(text)) problems.push(`${file}: ${label} (${pattern})`);
    }
  }

  if (problems.length) throw new Error(`Build invariants failed for ${target}:\n- ${problems.join("\n- ")}`);
}
