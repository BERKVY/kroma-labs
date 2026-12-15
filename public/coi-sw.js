/**
 * Cross-origin isolation for the static build. GitHub Pages can't send
 * COOP/COEP headers, and without them the browser withholds SharedArrayBuffer,
 * which the multi-threaded ffmpeg.wasm core (10-bit HEVC) needs.
 * This worker only adds headers to same-origin GETs; it caches nothing.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  if (req.cache === "only-if-cached" && req.mode !== "same-origin") return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.status === 0 || res.status === 204 || res.status === 304) return res; // redirects / null bodies
      const headers = new Headers(res.headers);
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
      headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      headers.set("Cross-Origin-Resource-Policy", "same-origin");
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }),
  );
});
