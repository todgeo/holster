// Real-browser checks of the built Chrome edition (dev only, never shipped).
//   npm run build:chrome && npm run check:chromium
//   npm run check:chromium -- --browser "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
//   npm run check:chromium -- --headed     (show the window; the default is headless, so no
//                                           window opens and nothing takes focus from you)
// Launches an installed Chromium browser with a throwaway profile, only this
// build loaded (--load-extension), and test pages on http://site.test answered
// through DevTools request interception. It talks to the browser over a pipe
// (--remote-debugging-pipe): nothing listens on a port, so it also works in
// sandboxes that forbid listening. Your own browser profiles are not touched. Google Chrome ignores --load-extension since version 137, and Ardia
// hands a second launch to its running instance, so use Helium, Brave,
// Chromium or Chrome for Testing (same engine as the browsers you use daily).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect } from "./cdp.mjs";
import { runChecks } from "./checks.mjs";
import { serve } from "./site.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const CANDIDATES = [
  "/Applications/Helium.app/Contents/MacOS/Helium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
];
const browser = option("browser", process.env.HOLSTER_CHROMIUM || CANDIDATES.find(existsSync));
const extension = join(root, "dist", "chrome-extension");
const headed = args.includes("--headed");

if (!browser || !existsSync(browser)) {
  console.error("No Chromium browser found. Pass --browser <path to the executable>.");
  process.exit(2);
}
if (!existsSync(join(extension, "manifest.json"))) {
  console.error("dist/chrome-extension is missing. Run npm run build:chrome first.");
  process.exit(2);
}

const profile = await mkdtemp(join(tmpdir(), "holster-chromium-check-"));
const child = spawn(browser, [
  `--user-data-dir=${profile}`, "--remote-debugging-pipe",
  `--load-extension=${extension}`, `--disable-extensions-except=${extension}`,
  "--no-first-run", "--no-default-browser-check",
  // Any request that escaped interception fails instead of reaching the network.
  "--host-resolver-rules=MAP *.test ~NOTFOUND",
  // Headless by default: no window, no Dock activation, no focus changes on the desktop.
  ...(headed ? [] : ["--headless=new", "--window-size=1280,900"]),
  "about:blank",
], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
// Keep the browser's last stderr lines to explain a browser that never answers
// (for example a sandbox that does not let Chromium start).
let stderrTail = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => { stderrTail = (stderrTail + chunk).slice(-4000); });
let exited = null;
child.on("exit", (code, signal) => { exited = signal || code; });

const results = [];
// ok: true / false, or "skip" for a check this browser mode cannot run.
const check = (name, ok, detail = "") => {
  if (ok === "skip") {
    console.log(`SKIP  ${name}${detail ? `  — ${detail}` : ""}`);
    return;
  }
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};

let exitCode = 1;
try {
  const b = await connect({ input: child.stdio[3], output: child.stdio[4] }, serve);
  const version = await Promise.race([
    b.send("Browser.getVersion"),
    new Promise((_, reject) => setTimeout(() => reject(new Error("The browser did not answer over the DevTools pipe.")), 20000)),
  ]);
  console.log(`${browser}\n${version.product}${headed ? "" : " (headless)"}\n`);
  await runChecks(b, { site: "http://site.test", check });
  b.close();
  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  exitCode = failed ? 1 : 0;
} catch (error) {
  console.error(error.message);
  if (exited !== null) console.error(`The browser exited (${exited}).`);
  const lines = stderrTail.trim().split("\n").slice(-12).join("\n");
  if (lines) console.error(`Last browser output:\n${lines}`);
} finally {
  child.kill();
  await new Promise((r) => setTimeout(r, 500));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
  process.exit(exitCode);
}
