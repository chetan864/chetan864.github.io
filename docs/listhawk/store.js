// Everything ListHawk keeps stays in this browser's local storage. Nothing is sent to a server.
import {purge, defaultCurrency} from "./core.js?b=025";

const KEY = "listhawk.v1";

function fresh() {
  return {v: 1, listings: [], watch: [], draft: null,
    settings: {currency: defaultCurrency(globalThis.navigator?.language), retention: 30, city: ""}};
}

export function load() {
  let s;
  try { s = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { s = null; }
  if (!s || s.v !== 1) s = fresh();
  s.listings = Array.isArray(s.listings) ? s.listings : [];
  s.watch = Array.isArray(s.watch) ? s.watch : [];
  s.settings = {...fresh().settings, ...(s.settings || {})};
  const days = Number(s.settings.retention) || 0;
  s.listings = purge(s.listings, days);
  s.watch = purge(s.watch, days);
  return s;
}

export function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}

export async function deleteAll() {
  try { for (const k of [KEY, "listhawk.session", "listhawk.inboxSeen"]) localStorage.removeItem(k); } catch { /* storage blocked */ }
  if (globalThis.caches) {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith("listhawk-")).map(k => caches.delete(k)));
  }
  if (navigator.serviceWorker) {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.filter(r => r.scope.includes("/listhawk/")).map(r => r.unregister()));
  }
}

export function exportJson(state) {
  return JSON.stringify({app: "ListHawk", exported: new Date().toISOString(), listings: state.listings, watch: state.watch, settings: state.settings}, null, 2);
}
