/* Rental Ledger service worker: caches the app itself (so it opens offline and shows a clear message).
   Your ledger is never cached: requests to GitHub always go to the network. */
const VERSION = "rl-mobile-2.0.12";
const SHELL = ["./", "index.html", "app.js", "core.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];
const SHELL_NAMES = new Set(["", "index.html", "app.js", "core.js", "sw.js", "manifest.webmanifest"]);

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;   // GitHub API, CDN: straight to the network
  const name = url.pathname.split("/").pop();
  const noStore = SHELL_NAMES.has(name) || url.pathname.endsWith("/");
  // Network first. For the app shell, bypass the HTTP cache so a new upload is seen immediately
  // and index.html / app.js / sw.js can't be served as a mixed old+new set from the browser cache.
  const go = noStore ? fetch(url, { cache: "no-store" }) : fetch(req);
  e.respondWith(go.then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("index.html"))));
});
