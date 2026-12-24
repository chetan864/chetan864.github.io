// DeskHawk core: pure logic with no page or network access, so it can be tested on its own.

export const VERSION = "0.2.1";

// Words the command bar understands. Anything else that looks like a ticker opens that ticker.
export const VIEWS = {
  mkt: "markets", markets: "markets", home: "markets",
  world: "world", global: "world", crypto: "world", commod: "world",
  watch: "watch", wl: "watch",
  news: "news",
  earn: "earnings", earnings: "earnings", cal: "earnings",
  fx: "fx",
  keys: "settings", settings: "settings", set: "settings",
  help: "help", "?": "help",
};
// Sub views of a ticker, by short or long name: "AAPL c" or "AAPL chart".
export const SUBS = {o: "overview", overview: "overview", c: "chart", chart: "chart", g: "chart",
  n: "news", news: "news", f: "filings", filings: "filings"};
export const RANGES = ["1M", "3M", "6M", "1Y", "5Y"];
export const RANGE_DAYS = {"1M": 23, "3M": 65, "6M": 128, "1Y": 253, "5Y": 1262};

const TICKER = /^[A-Z][A-Z0-9]{0,6}([.-][A-Z0-9]{1,3})?$/;
const CCY = /^[A-Z]{3}$/;
// Exchanges outside the US that Alpha Vantage's free key covers (end-of-day prices).
export const AV_EXCH = {
  BSE: {name: "BSE India", ccy: "INR"}, LON: {name: "London", ccy: "GBp"}, DEX: {name: "XETRA Germany", ccy: "EUR"},
  TRT: {name: "Toronto", ccy: "CAD"}, TRV: {name: "Toronto Venture", ccy: "CAD"}, SHH: {name: "Shanghai", ccy: "CNY"}, SHZ: {name: "Shenzhen", ccy: "CNY"},
};
const AV_TICKER = new RegExp(`^[A-Z0-9][A-Z0-9&-]{0,14}\\.(${Object.keys(AV_EXCH).join("|")})$`);
const CRYPTO = /^[A-Z0-9]{2,10}-(USD|USDT|EUR|INR|GBP|BTC)$/;

// Which source a symbol needs: "us" (Finnhub), "intl" (Alpha Vantage) or "crypto" (Twelve Data).
export function market(s) {
  if (typeof s !== "string") return "";
  if (CRYPTO.test(s)) return "crypto";
  if (AV_TICKER.test(s)) return "intl";
  if (TICKER.test(s)) return "us";
  return "";
}
export function isTicker(s) { return market(s) !== ""; }
export const exchOf = s => AV_EXCH[String(s).split(".").pop()] || null;
export const cryptoPair = s => String(s).replace("-", "/");
export function isCcy(s) { return typeof s === "string" && CCY.test(s); }

// Turns what someone typed into one action. Never throws.
export function parseCommand(raw) {
  const text = String(raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!text) return {kind: "none"};
  if (text.length > 1000) return {kind: "error", msg: "That line is too long. Please split it into shorter lines."};
  const parts = text.split(/\s+/);
  const head = parts[0].toLowerCase();
  const rest = parts.slice(1);

  if (head === "find" || head === "search") {
    const q = rest.join(" ").slice(0, 40);
    return q ? {kind: "find", q} : {kind: "error", msg: "Type a company name after find, like: find apple"};
  }
  if (head === "alert") return parseAlert(rest);
  if (head === "add" || head === "rm" || head === "del") {
    const syms = [...new Set(rest.map(s => normSym(s.replace(/,+$/, ""))).filter(isTicker))];
    if (!syms.length) return {kind: "error", msg: `Type tickers after ${head}, like: ${head} AAPL MSFT`};
    return {kind: head === "add" ? "watchAdd" : "watchRemove", syms};
  }
  if (head === "fx" && rest.length) {
    const [a, b] = rest.map(s => s.toUpperCase());
    if (isCcy(a) && isCcy(b || "")) return {kind: "view", view: "fx", base: a, quote: b};
    if (isCcy(a)) return {kind: "view", view: "fx", base: "USD", quote: a};
    return {kind: "error", msg: "Use three-letter currency codes, like: fx usd inr"};
  }
  // A leading $ always means a ticker, so a stock called EARN or NEWS can still be opened.
  if (!head.startsWith("$") && VIEWS[head] && rest.length === 0) {
    const view = VIEWS[head];
    return view === "world" ? {kind: "view", view, tab: {crypto: "crypto", commod: "commodities"}[head] || "countries"} : {kind: "view", view};
  }

  const sym = normSym(parts[0]);
  if (/\.(NSE|NS)$/.test(sym)) return {kind: "error", msg: `NSE prices aren't on the free plans. Try ${sym.replace(/\.(NSE|NS)$/, ".BSE")} for the same company on BSE.`};
  if (isTicker(sym)) {
    const sub = rest.length ? SUBS[rest[0].toLowerCase()] : "overview";
    if (!sub) return {kind: "error", msg: `Unknown view "${rest[0].slice(0, 20)}". Try o, c, n or f after the ticker.`};
    return {kind: "sym", sym, sub};
  }
  return {kind: "error", msg: `"${text.slice(0, 30)}" isn't a ticker or a command. Type help for the list.`};
}

// "$tcs.bse" -> "TCS.BSE", "btc/usd" -> "BTC-USD"
export function normSym(s) { return String(s || "").replace(/^\$/, "").toUpperCase().replace("/", "-"); }

function parseAlert(rest) {
  // alert AAPL above 200 · alert AAPL < 150 · alert rm AAPL
  if ((rest[0] || "").toLowerCase() === "rm") {
    const sym = normSym(rest[1]);
    return isTicker(sym) ? {kind: "alertRemove", sym} : {kind: "error", msg: "Like: alert rm AAPL"};
  }
  const sym = normSym(rest[0]);
  const op = (rest[1] || "").toLowerCase();
  const level = Number(String(rest[2] ?? "").replace(/^(US)?[$₹€£]/i, "").replace(/,(?=\d{2,3}(\D|$))/g, "") || NaN);
  const dir = op === "above" || op === ">" || op === ">=" ? "above" : op === "below" || op === "<" || op === "<=" ? "below" : "";
  if (!isTicker(sym) || !dir || !Number.isFinite(level) || level <= 0) {
    return {kind: "error", msg: "Like: alert AAPL above 200, or alert AAPL below 150"};
  }
  return {kind: "alertAdd", alert: {sym, dir, level}};
}

// The address bar (#/AAPL/chart, #/watch) maps to the same actions, so Back and links work.
export function parseHash(hash) {
  const h = String(hash || "").replace(/^#\/?/, "");
  if (!h) return {kind: "view", view: "markets"};
  let parts;
  try { parts = h.split("/").map(x => decodeURIComponent(x)); } catch { return {kind: "view", view: "markets"}; }   // a link cut short by a chat app
  const [a, b = "", c = ""] = parts;
  if (a === "s") {
    const sym = b.toUpperCase();
    return isTicker(sym) ? {kind: "sym", sym, sub: SUBS[c] || "overview"} : {kind: "view", view: "markets"};
  }
  if (a === "world") return {kind: "view", view: "world", tab: ["countries", "commodities", "crypto", "exchanges"].includes(b) ? b : "countries"};
  if (a === "fx" && isCcy(b.toUpperCase()) && isCcy(c.toUpperCase())) return {kind: "view", view: "fx", base: b.toUpperCase(), quote: c.toUpperCase()};
  const view = Object.values(VIEWS).includes(a) ? a : "markets";
  return {kind: "view", view};
}

export function hashFor(action) {
  if (action.kind === "sym") return `#/s/${encodeURIComponent(action.sym)}/${action.sub}`;
  if (action.kind === "view" && action.view === "world") return `#/world/${action.tab || "countries"}`;
  if (action.kind === "view" && action.view === "fx" && action.base) return `#/fx/${action.base}/${action.quote}`;
  if (action.kind === "view") return `#/${action.view}`;
  return "";
}

// ---------- Formatting ----------
export function num(n, d = 2) {
  if (n === null || n === undefined || n === "" || !Number.isFinite(Number(n))) return "–";
  return Number(n).toLocaleString("en-US", {minimumFractionDigits: d, maximumFractionDigits: d});
}
export function pct(n, d = 2) {
  if (!Number.isFinite(Number(n)) || n === null) return "–";
  const v = Number(n);
  return (v > 0 ? "+" : "") + v.toFixed(d) + "%";
}
export function signed(n, d = 2) {
  if (!Number.isFinite(Number(n)) || n === null) return "–";
  const v = Number(n);
  return (v > 0 ? "+" : "") + num(v, d);
}
// Big amounts given in millions (as the free plan gives market cap): 2,950,000 -> 2.95T
export function bigFromMillions(m) {
  if (!Number.isFinite(Number(m)) || m === null || Number(m) <= 0) return "–";
  return big(Number(m) * 1e6);
}
export function big(n) {
  if (!Number.isFinite(Number(n)) || n === null) return "–";
  const v = Math.abs(Number(n)), s = Number(n) < 0 ? "-" : "";
  if (v >= 1e12) return s + (v / 1e12).toFixed(2) + "T";
  if (v >= 1e9) return s + (v / 1e9).toFixed(2) + "B";
  if (v >= 1e6) return s + (v / 1e6).toFixed(2) + "M";
  if (v >= 1e3) return s + (v / 1e3).toFixed(1) + "K";
  return s + v.toFixed(0);
}
export function tone(n) { return !Number.isFinite(Number(n)) || Number(n) === 0 ? "flat" : Number(n) > 0 ? "up" : "down"; }

export function isoDate(d) {
  const x = new Date(d);
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}-${String(x.getUTCDate()).padStart(2, "0")}`;
}
export function addDays(d, n) { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; }

// ---------- Text from data providers ----------
// Headlines and summaries come from other people, so they are cleaned and only ever shown as plain text.
export function cleanText(s, max = 400) {
  let t = String(s ?? "").replace(/<[^>]{0,200}>/g, " ").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ");
  t = t.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}
// Only plain https links are opened, never javascript:, data: or links with a username in them.
export function safeUrl(u) {
  try {
    const x = new URL(String(u));
    if (x.protocol !== "https:" || x.username || x.password) return "";
    return x.href;
  } catch { return ""; }
}

// ---------- Rate limits ----------
// A token bucket per provider keeps calls under the free plan's per-minute limit.
export class Bucket {
  constructor(capacity, perMinute, now = () => Date.now()) {
    this.cap = capacity; this.rate = perMinute / 60000; this.tokens = capacity; this.now = now; this.t = now();
  }
  refill() { const t = this.now(); this.tokens = Math.min(this.cap, this.tokens + (t - this.t) * this.rate); this.t = t; }
  // How long to wait before the next call, in ms; takes a token when it returns 0.
  wait(n = 1) {
    n = Math.min(n, this.cap);
    this.refill();
    if (this.tokens >= n) { this.tokens -= n; return 0; }
    return Math.ceil((n - this.tokens) / this.rate);
  }
}

// ---------- Numbers for charts ----------
export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}
export function extent(values) {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (lo === Infinity) return [0, 1];
  if (lo === hi) return [lo - 1, hi + 1];
  const pad = (hi - lo) * 0.06;
  return [lo - pad, hi + pad];
}
export function niceTicks(lo, hi, count = 5) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const step0 = span / count, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0) || mag * 10;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
export function periodStats(bars) {
  if (!bars.length) return null;
  const first = bars[0].c, last = bars[bars.length - 1].c;
  let hi = -Infinity, lo = Infinity;
  for (const b of bars) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  return {first, last, chg: last - first, chgPct: first ? (last / first - 1) * 100 : 0, hi, lo};
}

// ---------- Provider responses ----------
// Twelve Data daily bars, newest first, into oldest-first numbers.
export function parseTwelveSeries(json) {
  if (!json || json.status === "error" || !Array.isArray(json.values)) return [];
  return json.values.filter(v => v && typeof v === "object").map(v => ({t: String(v.datetime).slice(0, 10), o: +v.open, h: +v.high, l: +v.low, c: +v.close, v: +v.volume || 0}))
    .filter(b => Number.isFinite(b.c) && /^\d{4}-\d{2}-\d{2}$/.test(b.t)).reverse();
}
// Alpha Vantage daily prices into oldest-first bars. Its errors come back as 200 with a message.
export function avError(json) {
  if (!json || typeof json !== "object") return "format";
  if (json["Error Message"]) return "nosym";
  if (json.Information || json.Note) return /premium|subscribe/i.test(json.Information || json.Note || "") && !/rate limit|requests per day/i.test(json.Information || json.Note || "") ? "plan" : "limit";
  return "";
}
export function parseAvDaily(json) {
  const ts = json && json["Time Series (Daily)"];
  if (!ts || typeof ts !== "object") return [];
  return Object.entries(ts).filter(([t]) => /^\d{4}-\d{2}-\d{2}$/.test(t))
    .map(([t, v]) => ({t, o: +v["1. open"], h: +v["2. high"], l: +v["3. low"], c: +v["4. close"], v: +v["5. volume"] || 0}))
    .filter(b => Number.isFinite(b.c)).sort((a, b) => a.t < b.t ? -1 : 1);
}
// A quote in the same shape as Finnhub's, built from the last two daily bars.
export function quoteFromBars(bars) {
  if (bars.length < 2) return null;
  const a = bars[bars.length - 2], b = bars[bars.length - 1];
  return {c: b.c, d: b.c - a.c, dp: a.c ? (b.c / a.c - 1) * 100 : 0, h: b.h, l: b.l, o: b.o, pc: a.c, t: Math.floor(Date.parse(b.t + "T00:00:00Z") / 1000), asOf: b.t};
}
// Twelve Data quote into the same shape.
export function quoteFromTwelve(q) {
  if (!q || q.status === "error" || !Number.isFinite(+q.close)) return null;
  return {c: +q.close, d: +q.change, dp: +q.percent_change, h: +q.high, l: +q.low, o: +q.open, pc: +q.previous_close,
    t: +q.timestamp || 0, hi52: q.fifty_two_week ? +q.fifty_two_week.high : NaN, lo52: q.fifty_two_week ? +q.fifty_two_week.low : NaN, name: q.name || ""};
}

// Frankfurter has answered in a few shapes over time; accept each and return [{date, base, quote, rate}].
export function parseFx(json, base) {
  const rows = [];
  const push = (date, b, q, r) => { if (isCcy(q) && Number.isFinite(+r)) rows.push({date: String(date || "").slice(0, 10), base: b || base, quote: q, rate: +r}); };
  if (Array.isArray(json)) {
    for (const r of json) if (r && typeof r === "object") push(r.date, (r.base || base || "").toUpperCase(), String(r.quote || r.currency || "").toUpperCase(), r.rate ?? r.value);
  } else if (json && typeof json.rates === "object" && json.rates) {
    const b = String(json.base || base || "").toUpperCase();
    for (const [k, v] of Object.entries(json.rates)) {
      if (typeof v === "object" && v) for (const [q, r] of Object.entries(v)) push(k, b, q.toUpperCase(), r);
      else push(json.date, b, k.toUpperCase(), v);
    }
  }
  return rows.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
}

// ---------- Alerts ----------
// True once when the price crosses the level since the last check.
export function alertHit(alert, prev, price) {
  if (!Number.isFinite(price)) return false;
  const now = alert.dir === "above" ? price >= alert.level : price <= alert.level;
  if (!now) return false;
  if (!Number.isFinite(prev)) return true;
  const before = alert.dir === "above" ? prev >= alert.level : prev <= alert.level;
  return !before;
}

// ---------- US market clock ----------
// Regular hours, 9:30 to 16:00 New York time on weekdays. Exchange holidays aren't counted.
export function usSession(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23"})
    .formatToParts(date).map(p => [p.type, p.value]));
  const mins = (+parts.hour) * 60 + (+parts.minute);
  const weekday = !["Sat", "Sun"].includes(parts.weekday);
  if (!weekday) return "closed";
  if (mins >= 570 && mins < 960) return "open";
  if (mins >= 240 && mins < 570) return "pre";
  if (mins >= 960 && mins < 1200) return "post";
  return "closed";
}

// ---------- Demo data ----------
// Made-up companies and prices, so the app can be tried before adding a key. Never real tickers.
export const DEMO_NAMES = {
  "DEMO.A": "Sample Rockets Co", "DEMO.B": "Sample Grocers Inc", "DEMO.C": "Sample Chips Ltd",
  "DEMO.D": "Sample Power Corp", "DEMO.E": "Sample Bank Group", "DEMO.F": "Sample Health plc",
  "DEMO.G": "Sample Rail Co", "DEMO.H": "Sample Media Inc",
};
function seed(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(n) { return () => { n = (Math.imul(n ^ (n >>> 15), 2246822507) + 0x6d2b79f5) >>> 0; n ^= n >>> 13; return (n >>> 0) / 4294967296; }; }
export function demoBars(sym, days = 1262, end = new Date()) {
  // Walk back from the last weekday on or before `end`, so the newest bar is always today's (or Friday's).
  const r = rng(seed(sym));
  const dates = [];
  let d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (dates.length < 1262) { const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6) dates.push(isoDate(d)); d = addDays(d, -1); }
  dates.reverse();
  let p = 20 + r() * 300;
  const out = dates.map(t => {
    const o = p; p = Math.max(1, p * (1 + (r() - 0.485) * 0.035));
    const h = Math.max(o, p) * (1 + r() * 0.01), l = Math.min(o, p) * (1 - r() * 0.01);
    return {t, o, h, l, c: p, v: Math.round(1e6 + r() * 9e6)};
  });
  return out.slice(-Math.min(days, 1262));
}
export function demoQuote(sym, end = new Date()) {
  const bars = demoBars(sym, 2, end);
  const a = bars[bars.length - 2], b = bars[bars.length - 1];
  return {c: b.c, d: b.c - a.c, dp: (b.c / a.c - 1) * 100, h: b.h, l: b.l, o: b.o, pc: a.c, t: Math.floor(end.getTime() / 1000)};
}
