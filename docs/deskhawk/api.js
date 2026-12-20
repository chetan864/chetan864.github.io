// DeskHawk data calls. Each call goes straight from this browser to the data provider, with the
// user's own key. DeskHawk has no server, so it never sees, stores or passes on the data.
import {Bucket, isTicker, isCcy, isoDate, addDays, parseTwelveSeries, parseFx, RANGE_DAYS,
  demoBars, demoQuote, DEMO_NAMES} from "./core.js?b=003";

const FINNHUB = "https://finnhub.io/api/v1";
const TWELVE = "https://api.twelvedata.com";
const FX = "https://api.frankfurter.dev";

export class DataError extends Error {
  constructor(code, msg) { super(msg); this.code = code; }
}

const buckets = {finnhub: new Bucket(25, 55), twelve: new Bucket(8, 7.5), fx: new Bucket(10, 30)};
const cache = new Map();
const inflight = new Map();

let keys = {finnhub: "", twelve: ""};
export function setKeys(k) { keys = {finnhub: (k.finnhub || "").trim(), twelve: (k.twelve || "").trim()}; cache.clear(); }
export const isDemo = () => !keys.finnhub;
export const hasChartKey = () => Boolean(keys.twelve);

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function slot(name) {
  for (let i = 0; i < 40; i++) { const w = buckets[name].wait(); if (!w) return; await sleep(Math.min(w, 3000)); }
  throw new DataError("busy", "Too many requests right now. Try again in a minute.");
}

async function getJson(provider, url, ttlMs) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  if (inflight.has(url)) return inflight.get(url);
  const p = (async () => {
    await slot(provider);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    let res;
    try {
      // No cookies and no referrer go with the call; only the address (with the key) is sent.
      res = await fetch(url, {signal: ctl.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store"});
    } catch (e) {
      throw new DataError("network", e.name === "AbortError" ? "The data provider took too long to answer." : "Couldn't reach the data provider. Check your connection.");
    } finally { clearTimeout(timer); }
    if (res.status === 401) throw new DataError("key", "The provider refused your key. Check it under Settings.");
    if (res.status === 403) throw new DataError("plan", "Your free plan doesn't include this.");
    if (res.status === 429) throw new DataError("limit", "The provider's per-minute limit was reached. It refreshes on its own shortly.");
    if (!res.ok) throw new DataError("http", `The provider answered with an error (${res.status}).`);
    const text = await res.text();
    if (text.length > 3_000_000) throw new DataError("size", "The answer was too large to show.");
    let v;
    try { v = JSON.parse(text); } catch { throw new DataError("format", "The provider's answer couldn't be read."); }
    if (v && typeof v === "object" && !Array.isArray(v) && typeof v.error === "string") {
      const m = v.error.toLowerCase();
      throw new DataError(m.includes("access") || m.includes("premium") ? "plan" : "http",
        m.includes("access") || m.includes("premium") ? "Your free plan doesn't include this." : "The provider returned an error.");
    }
    cache.set(url, {t: Date.now(), v});
    return v;
  })();
  inflight.set(url, p);
  try { return await p; } finally { inflight.delete(url); }
}

function fh(path, params, ttl) {
  const q = new URLSearchParams(params);
  q.set("token", keys.finnhub);
  return getJson("finnhub", `${FINNHUB}${path}?${q}`, ttl);
}
function need(sym) { if (!isTicker(sym)) throw new DataError("input", "That isn't a ticker."); }

// ---------- Stocks (Finnhub free plan, US) ----------
export async function quote(sym) {
  need(sym);
  if (isDemo()) return demoQuote(sym);
  const q = await fh("/quote", {symbol: sym}, 15000);
  if (!q || !Number.isFinite(q.c) || (q.c === 0 && q.t === 0)) throw new DataError("nosym", `No price found for ${sym}.`);
  return q;
}
export async function profile(sym) {
  need(sym);
  if (isDemo()) return {name: DEMO_NAMES[sym] || "Sample company", ticker: sym, exchange: "DEMO", finnhubIndustry: "Sample industry", country: "–", currency: "USD", marketCapitalization: 12345, ipo: "2001-01-01", weburl: ""};
  return fh("/stock/profile2", {symbol: sym}, 86400000);
}
export async function metrics(sym) {
  need(sym);
  if (isDemo()) {
    const b = demoBars(sym, 253);
    return {metric: {"52WeekHigh": Math.max(...b.map(x => x.h)), "52WeekLow": Math.min(...b.map(x => x.l)), peTTM: 18.4, beta: 1.1, dividendYieldIndicatedAnnual: 1.2, epsTTM: 4.2, netProfitMarginTTM: 11.5, roeTTM: 16.2, "10DayAverageTradingVolume": 5.1, "52WeekPriceReturnDaily": (b[b.length - 1].c / b[0].c - 1) * 100}};
  }
  return fh("/stock/metric", {symbol: sym, metric: "all"}, 3600000);
}
export async function companyNews(sym) {
  need(sym);
  if (isDemo()) return demoNews(sym);
  const to = new Date(), from = addDays(to, -10);
  return fh("/company-news", {symbol: sym, from: isoDate(from), to: isoDate(to)}, 300000);
}
export async function marketNews(category = "general") {
  if (!["general", "forex", "crypto", "merger"].includes(category)) category = "general";
  if (isDemo()) return demoNews("market");
  return fh("/news", {category}, 300000);
}
export async function recommendations(sym) {
  need(sym);
  if (isDemo()) return [{period: isoDate(new Date()), strongBuy: 6, buy: 10, hold: 8, sell: 2, strongSell: 0}];
  return fh("/stock/recommendation", {symbol: sym}, 21600000);
}
export async function earningsHistory(sym) {
  need(sym);
  if (isDemo()) return [1, 2, 3, 4].map(i => ({period: isoDate(addDays(new Date(), -91 * i)), actual: 1 + i / 10, estimate: 1 + i / 12, surprisePercent: 4.1 - i}));
  return fh("/stock/earnings", {symbol: sym}, 21600000);
}
export async function peers(sym) {
  need(sym);
  if (isDemo()) return Object.keys(DEMO_NAMES).filter(s => s !== sym).slice(0, 5);
  return fh("/stock/peers", {symbol: sym}, 86400000);
}
export async function filings(sym) {
  need(sym);
  if (isDemo()) return [];
  return fh("/stock/filings", {symbol: sym}, 3600000);
}
export async function earningsCalendar(days = 7) {
  const from = new Date(), to = addDays(from, days);
  if (isDemo()) return {earningsCalendar: Object.keys(DEMO_NAMES).slice(0, 5).map((s, i) => ({symbol: s, date: isoDate(addDays(from, i + 1)), hour: i % 2 ? "amc" : "bmo", epsEstimate: 1.1 + i / 10, revenueEstimate: 1e9 * (i + 1)}))};
  return fh("/calendar/earnings", {from: isoDate(from), to: isoDate(to)}, 3600000);
}
export async function search(q) {
  const t = String(q).slice(0, 40);
  if (isDemo()) {
    const l = t.toLowerCase();
    return {result: Object.entries(DEMO_NAMES).filter(([s, n]) => (s + n).toLowerCase().includes(l)).map(([symbol, description]) => ({symbol, description, type: "Demo"}))};
  }
  return fh("/search", {q: t}, 3600000);
}

// ---------- Daily price history for charts (Twelve Data free plan) ----------
export async function history(sym, range) {
  need(sym);
  const n = RANGE_DAYS[range] || 253;
  if (isDemo()) return demoBars(sym, 1262).slice(-n);
  if (!keys.twelve) throw new DataError("nokey", "Charts need a free Twelve Data key. Add it under Settings.");
  const q = new URLSearchParams({symbol: sym, interval: "1day", outputsize: String(n), apikey: keys.twelve});
  const json = await getJson("twelve", `${TWELVE}/time_series?${q}`, 900000);
  if (json && json.status === "error") {
    const code = Number(json.code);
    if (code === 401) throw new DataError("key", "Twelve Data refused your key. Check it under Settings.");
    if (code === 429) throw new DataError("limit", "Twelve Data's free limit was reached (8 a minute, 800 a day).");
    if (code === 403) throw new DataError("plan", "Your Twelve Data plan doesn't include this ticker.");
    throw new DataError("nosym", `No price history found for ${sym}.`);
  }
  return parseTwelveSeries(json);
}

// ---------- Currencies (Frankfurter, no key, central bank reference rates) ----------
export async function fxLatest(base, quotes) {
  if (!isCcy(base) || !quotes.every(isCcy)) throw new DataError("input", "Use three-letter currency codes.");
  const q = new URLSearchParams({base, quotes: quotes.join(",")});
  return parseFx(await getJson("fx", `${FX}/v2/rates?${q}`, 1800000), base);
}
export async function fxSeries(base, quote, days = 365) {
  if (!isCcy(base) || !isCcy(quote)) throw new DataError("input", "Use three-letter currency codes.");
  const q = new URLSearchParams({from: isoDate(addDays(new Date(), -days)), to: isoDate(new Date()), base, quotes: quote});
  return parseFx(await getJson("fx", `${FX}/v2/rates?${q}`, 3600000), base).filter(r => r.quote === quote);
}

// ---------- Demo ----------
function demoNews(about) {
  const now = Math.floor(Date.now() / 1000);
  const items = [
    "Sample headline: a made-up company beats its made-up estimates",
    "Sample headline: demo market closes slightly higher",
    "Sample headline: this is demo text, not real news",
  ];
  return items.map((h, i) => ({headline: h, source: "DeskHawk demo", datetime: now - i * 3600, summary: `Demo item about ${about}. Add your free Finnhub key under Settings to see real news.`, url: ""}));
}

// ---------- Connection check (Settings) ----------
// One small call per provider, outside the cache, to say whether this browser can reach it and whether the key works.
// Without a Twelve Data key it uses that provider's public demo key, which only answers for AAPL.
export async function ping(name) {
  const urls = {
    finnhub: `${FINNHUB}/quote?symbol=AAPL&token=${encodeURIComponent(keys.finnhub)}`,
    twelve: `${TWELVE}/quote?symbol=AAPL&apikey=${encodeURIComponent(keys.twelve || "demo")}`,
    fx: `${FX}/v2/rates?base=USD&quotes=INR`,
  };
  try {
    const r = await fetch(urls[name], {credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store"});
    let json = null; try { json = await r.json(); } catch {}
    return {reach: true, status: r.status, json};
  } catch { return {reach: false}; }
}
