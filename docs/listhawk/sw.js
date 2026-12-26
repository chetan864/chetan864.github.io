// ListHawk offline worker. Keeps the app on the phone so it opens with no internet.
// It only ever talks to the site ListHawk came from and never sends what you type.
const VERSION = "0.8.0-3";
const SHELL = ["./", "index.html", "app.css", "app.js", "core.js", "pii.js", "store.js", "ui.js", "api.js", "market.js", "rental.js", "inapp.js", "delete-account.html", "demo.js", "privacy.html", "terms.html", "rules.html", "grievance.html", "grievance.js", "pricing.html",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];
const CACHE = "listhawk-" + VERSION;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("listhawk-") && k !== CACHE)
    .map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.includes("/listhawk/")) return;
  // Network first so updates arrive quickly; the saved copy is used when offline.
  // Ask the server whether each file changed (a cheap check), so updates arrive at once.
  // The page itself too: an old page with new code would not work.
  const req = e.request.mode === "navigate" ? new Request(e.request.url, {cache: "no-cache"}) : new Request(e.request, {cache: "no-cache"});
  e.respondWith(fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(hit => hit || caches.match("index.html"))));
});
