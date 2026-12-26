// DeskHawk offline worker. Keeps the app's own files so it opens fast and works offline.
// It never touches calls to data providers, so prices are always fetched fresh.
const VERSION = "0.2.1-1-id";
const SHELL = ["./", "index.html", "app.css", "app.js", "core.js", "api.js", "chart.js", "privacy.html", "terms.html",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];
const CACHE = "deskhawk-" + VERSION;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("deskhawk-") && k !== CACHE)
    .map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.includes("/deskhawk/")) return;
  const req = e.request.mode === "navigate" ? e.request : new Request(e.request, {cache: "no-cache"});
  e.respondWith(fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(hit => hit || caches.match("index.html"))));
});
