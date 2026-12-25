// Everything ListHawk keeps stays in this browser's local storage. Nothing is sent to a server.
import {purge, defaultCurrency} from "./core.js?b=048";

const KEY = "listhawk.v1";

function fresh() {
  return {v: 1, listings: [], watch: [], draft: null,
    settings: {currency: defaultCurrency(globalThis.navigator?.language, Intl.DateTimeFormat().resolvedOptions().timeZone), retention: 30, city: ""}};
}

// What was in storage when this tab last read or wrote it, so a save can tell its own changes from another tab's.
let base = null;
const snapshot = s => JSON.parse(JSON.stringify(s));

export function load() {
  const s = read();
  base = snapshot(s);
  return s;
}

function read() {
  let s;
  try { s = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { s = null; }
  if (!s || s.v !== 1) s = fresh();
  s.listings = Array.isArray(s.listings) ? s.listings : [];
  s.watch = Array.isArray(s.watch) ? s.watch : [];
  s.settings = {...fresh().settings, ...(s.settings || {})};
  // Early versions saved dollars for people in India. Put that right unless they chose dollars themselves.
  if (s.settings.currency === "USD" && !s.settings.currencyPicked) s.settings.currency = fresh().settings.currency;
  const days = Number(s.settings.retention) || 0;
  s.listings = purge(s.listings, days);
  s.watch = purge(s.watch, days);
  return s;
}

function mergeList(mine, was, disk) {
  const by = xs => new Map(xs.map(x => [x.id, x])), w = by(was), d = by(disk), m = by(mine), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const out = [];
  for (const x of mine) {
    const changed = !w.has(x.id) || !same(x, w.get(x.id));
    if (changed) out.push(x);                                   // this tab's own change wins
    else if (d.has(x.id)) out.push(d.get(x.id));                // unchanged here: take what is stored, it may be newer
  }                                                             // unchanged here and gone from storage: deleted in the other tab
  const added = disk.filter(x => !m.has(x.id) && !w.has(x.id)); // saved in another tab since we last looked
  return [...added, ...out];
}

// Brings in what another tab saved. Changes `state` in place and says whether anything was new.
export function sync(state) {
  const before = JSON.stringify([state.listings, state.watch, state.settings]);
  const disk = read(), was = base || fresh();
  for (const k of ["listings", "watch"]) state[k] = mergeList(state[k], was[k], disk[k]);
  for (const k of Object.keys(disk.settings)) if (state.settings[k] === was.settings[k]) state.settings[k] = disk.settings[k];
  base = snapshot(disk);
  return JSON.stringify([state.listings, state.watch, state.settings]) !== before;
}

export function save(state) {
  try {
    sync(state);
    localStorage.setItem(KEY, JSON.stringify(state));
    base = snapshot(state);
    return true;
  } catch { return false; }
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
