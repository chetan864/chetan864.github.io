// Keeps QueueHawk's own files on the device, so the installed app opens with no internet. Tokens and names always come live from the server and are never stored here.
const CACHE = "queuehawk-2.0.1";
const SHELL = ["./", "index.html", "staff.html", "join.html", "token.html", "book.html", "tv.html", "api.html", "runbooks.html", "privacy.html", "terms.html", "app.css", "lib.js", "home.js", "staff.js", "join.js", "token.js", "book.js", "tv.js", "config.json", "vendor/qrcode.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("queuehawk-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.includes("/queuehawk/") || url.pathname.includes("/media/")) return;   // pictures and the video are not kept
  // The newest file first. The saved copy is used only when there is no internet.
  e.respondWith(fetch(e.request.mode === "navigate" ? new Request(e.request.url, {cache: "no-cache"}) : new Request(e.request, {cache: "no-cache"}))
    .then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(url.origin + url.pathname, copy)); } return r; })
    .catch(async () => (await caches.match(url.origin + url.pathname)) || (e.request.mode === "navigate" ? caches.match("staff.html") : Response.error())));
});
