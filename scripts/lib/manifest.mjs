// Manifest assembly: manifest/base.json + manifest/<target>.json overlay,
// permissions computed from the feature table, generated background entry
// and (while DYNAMIC_CONTENT_SCRIPTS is false) static feature content scripts.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DYNAMIC_CONTENT_SCRIPTS, featurePermissions } from "../features.mjs";

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Objects are merged recursively; arrays and scalars from the overlay replace the base value.
export function deepMerge(base, overlay) {
  const result = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    result[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return result;
}

const unique = (values) => [...new Set(values)];

// Static manifest entry for one content-table row (DYNAMIC_CONTENT_SCRIPTS =
// false, debug only). Row stylesheets are left out: they are only safe where
// the registry decides the feature is on (darkmode.css inverts every page it
// reaches until darkmode.js opts out).
export function manifestContentScript(entry) {
  const script = { matches: [...entry.matches] };
  if (entry.excludeMatches?.length) script.exclude_matches = [...entry.excludeMatches];
  script.js = [...entry.files];
  script.run_at = entry.runAt;
  if (entry.allFrames) script.all_frames = true;
  return script;
}

export async function buildManifest({ root, target, features, version, backgroundScripts, updateUrl }) {
  const read = async (name) => JSON.parse(await readFile(resolve(root, "manifest", name), "utf8"));
  const manifest = deepMerge(await read("base.json"), await read(`${target}.json`));

  manifest.version = version;
  manifest.permissions = unique([
    ...(manifest.permissions || []),
    ...features.flatMap((feature) => featurePermissions(feature, target)),
  ]);
  const required = new Set(manifest.permissions);
  for (const permission of manifest.optional_permissions || []) {
    if (required.has(permission)) throw new Error(`${target}: ${permission} is both required and optional`);
  }

  if (manifest.background?.service_worker) {
    if (manifest.background.service_worker !== "background.js") throw new Error(`${target}: unexpected service worker`);
  } else if (Array.isArray(manifest.background?.scripts) && manifest.background.scripts.length === 0) {
    // manifest/zen.json declares an empty list that the build fills.
    manifest.background = { ...manifest.background, scripts: [...backgroundScripts] };
  } else {
    throw new Error(`${target}: manifest overlay must declare background.service_worker or an empty background.scripts`);
  }

  if (!DYNAMIC_CONTENT_SCRIPTS) {
    manifest.content_scripts = [
      ...(manifest.content_scripts || []),
      ...features.flatMap((feature) => feature.content).map(manifestContentScript),
    ];
  }

  if (updateUrl) {
    if (target !== "zen") throw new Error("An update URL is only supported for the Zen edition");
    let url;
    try {
      url = new URL(updateUrl);
    } catch {
      throw new Error("HOLSTER_ZEN_UPDATE_URL is not a valid URL");
    }
    if (url.protocol !== "https:") throw new Error("HOLSTER_ZEN_UPDATE_URL must use https");
    manifest.browser_specific_settings.gecko.update_url = url.href;
  }
  return manifest;
}

// Every packaged file the manifest points at (globs excluded).
export function manifestReferences(manifest) {
  const refs = new Set();
  if (manifest.background?.service_worker) refs.add(manifest.background.service_worker);
  (manifest.background?.scripts || []).forEach((path) => refs.add(path));
  if (manifest.action?.default_popup) refs.add(manifest.action.default_popup);
  if (manifest.options_ui?.page) refs.add(manifest.options_ui.page);
  Object.values(manifest.icons || {}).forEach((path) => refs.add(path));
  (manifest.content_scripts || []).forEach((entry) => {
    (entry.js || []).forEach((path) => refs.add(path));
    (entry.css || []).forEach((path) => refs.add(path));
  });
  (manifest.web_accessible_resources || []).forEach((entry) => {
    (entry.resources || []).filter((path) => !path.includes("*")).forEach((path) => refs.add(path));
  });
  return [...refs];
}
