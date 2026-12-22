// Dev preview: serves a built edition's popup.html in a normal browser tab with
// the chrome.* stand-in from scripts/preview/chrome-mock.js.
//   npm run preview                 → Chrome edition on http://localhost:4310/popup.html
//   npm run preview -- --target zen --port 4311
// Add ?url=https://x.com/home, ?page=cookies, ?empty=1 or ?private=1 to the page URL.
// Build first (npm run build:<target>); nothing here is shipped.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const target = option("target", "chrome");
const port = Number(option("port", 4310));
const distDir = join(root, "dist", `${target}-extension`);
const mockFile = join(root, "scripts", "preview", "chrome-mock.js");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  try {
    let body;
    let file = pathname === "/__preview/chrome-mock.js" ? mockFile : normalize(join(distDir, decodeURIComponent(pathname)));
    if (pathname === "/") file = join(distDir, "popup.html");
    if (file !== mockFile && !file.startsWith(distDir)) throw Object.assign(new Error("outside dist"), { code: "ENOENT" });
    body = await readFile(file);
    if (file.endsWith("popup.html")) {
      body = String(body).replace("<script src=", '<script src="/__preview/chrome-mock.js"></script>\n<script src=');
    }
    response.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    response.end(body);
  } catch (error) {
    response.writeHead(error.code === "ENOENT" ? 404 : 500, { "content-type": "text/plain" });
    response.end(error.code === "ENOENT" ? "Not found" : String(error));
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`Holster ${target} popup preview: http://localhost:${port}/popup.html`);
});
