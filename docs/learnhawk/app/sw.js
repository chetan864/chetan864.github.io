// LearnHawk offline worker. Keeps the app and lessons on the phone so it works with no internet.
// It only ever talks to the site LearnHawk came from; it never sends what you do in the app.
const VERSION = "0.6.2-1-eng";
const SHELL = ["./", "index.html", "app.js", "core.js", "guard.js", "pii.js", "privacy.html", "terms.html", "backup.js", "config.json", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];
const DATA = ["data/business_owners.json", "data/artisans.json", "data/homemakers.json", "data/data_engineers.json", "data/ai.json", "data/ml.json", "data/architecture.json", "data/engineering.json", "data/explore_vizag.json", "data/skills_2026.json", "data/practice_cases.json", "data/index.json"];
const CACHE = "learnhawk-" + VERSION;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([...SHELL, ...DATA])).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("learnhawk-") && k !== CACHE)
    .map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Lessons: try the network for updated lessons, fall back to the saved copy when offline.
  if (url.pathname.includes("/data/")) {
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; })
      .catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(hit => hit || fetch(e.request)));
});
