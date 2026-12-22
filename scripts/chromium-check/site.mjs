// Test pages for scripts/chromium-check, answered by Fetch interception for
// http://site.test/… (no server, no open port). Every page sends
// `Content-Security-Policy: style-src 'self'`, so anything Holster tries to add
// as an inline <style> would be blocked, the way it is on strict sites.
const PAGES = {
  "/plain": "<!doctype html><title>plain</title><h1 id=h>Plain page</h1><p>No video.</p>",
  "/video-late": "<!doctype html><title>late video</title><h1>Late video</h1><div id=slot></div>",
  "/video-offscreen": '<!doctype html><title>offscreen</title><canvas width=10 height=3000></canvas><video id=v controls width=640 height=360 src="/none.webm"></video>',
  "/banner": '<!doctype html><title>banner</title><h1>News</h1><div id="cookie-banner">We use cookies <button>Accept</button></div>',
  "/css": "<!doctype html><title>css</title><h1 id=h>Styled</h1>",
  "/frames": "<!doctype html><title>frames</title><h1>Frames</h1>" +
    Array.from({ length: 8 }, (_, i) => `<iframe src="/plain?f=${i}" width=200 height=100></iframe>`).join(""),
};

export function serve(url) {
  const body = PAGES[new URL(url).pathname];
  if (body === undefined) return { status: 404, headers: { "content-type": "text/plain" }, body: "Not found" };
  return { status: 200, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "style-src 'self'" }, body };
}
