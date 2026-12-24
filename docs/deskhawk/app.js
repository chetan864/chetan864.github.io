// DeskHawk: a light market terminal. Plain JavaScript, no framework, no tracking.
import * as C from "./core.js?b=006";
import * as A from "./api.js?b=006";
import {drawChart, barAt} from "./chart.js?b=006";

const STORE = "deskhawk.v1", KEYSTORE = "deskhawk.keys";
const $ = s => document.querySelector(s);
const main = $("#view");

// ---------- Saved settings (this browser only) ----------
function load() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(STORE) || "{}") || {}; } catch {}
  const watch = Array.isArray(s.watch) ? s.watch.filter(C.isTicker).slice(0, 60) : null;
  const alerts = Array.isArray(s.alerts) ? s.alerts.filter(a => a && C.isTicker(a.sym) && ["above", "below"].includes(a.dir) && a.level > 0).slice(0, 50) : [];
  return {watch: watch ?? ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN"], alerts, remember: s.remember !== false, notify: !!s.notify,
    range: C.RANGES.includes(s.range) ? s.range : "6M", ma: s.ma !== false, fxBase: C.isCcy(s.fxBase) ? s.fxBase : "USD"};
}
const state = load();
function save() {
  try { localStorage.setItem(STORE, JSON.stringify({watch: state.watch, alerts: state.alerts, remember: state.remember, notify: state.notify, range: state.range, ma: state.ma, fxBase: state.fxBase})); } catch {}
}
function loadKeys() {
  try { return JSON.parse(localStorage.getItem(KEYSTORE) || sessionStorage.getItem(KEYSTORE) || "{}") || {}; } catch { return {}; }
}
function saveKeys(k) {
  const clean = {finnhub: String(k.finnhub || "").trim().slice(0, 80), twelve: String(k.twelve || "").trim().slice(0, 80), alpha: String(k.alpha || "").trim().slice(0, 80)};
  A.setKeys(clean); showDemo();                      // the keys work now, even if this browser won't store them
  try {
    localStorage.removeItem(KEYSTORE); sessionStorage.removeItem(KEYSTORE);
    (state.remember ? localStorage : sessionStorage).setItem(KEYSTORE, JSON.stringify(clean));
    return true;
  } catch { return false; }
}
A.setKeys(loadKeys());

// ---------- Small DOM helper: text is always set as text, never as HTML ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "href") { const u = String(v).startsWith("#") || String(v).startsWith("./") ? v : C.safeUrl(v); if (u) el.setAttribute("href", u); }
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
// replaceChildren would print "null" for an empty slot, so empty slots are dropped first.
const put = (el, ...kids) => el.replaceChildren(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
const ext = (url, text) => { const u = C.safeUrl(url); return u ? h("a", {href: u, target: "_blank", rel: "noopener noreferrer nofollow"}, text) : h("span", {}, text); };
function toast(msg, kind = "") {
  const t = $("#toast"); t.textContent = msg; t.className = "toast show " + kind;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.className = "toast", 4200);
}
function errBox(e) {      // our own messages are plain sentences; a fault in the code is not something to show
  const ours = e && e.message && !(e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError || e instanceof SyntaxError);
  return h("div", {class: "err"}, ours ? e.message : "The provider's answer couldn't be read. Please try again in a minute.");
}
function panel(title, ...kids) { return h("section", {class: "panel"}, h("h2", {}, title), ...kids); }
const loading = () => h("div", {class: "muted small"}, "Loading…");
function chg(n, text) { return h("span", {class: C.tone(n)}, text); }

// ---------- Routing ----------
let current = {action: null, refresh: null, keys: null, token: 0};
function go(action) {
  const hash = C.hashFor(action);
  if (hash && location.hash !== hash) location.hash = hash; else render(action);
}
addEventListener("hashchange", () => render(C.parseHash(location.hash)));

async function render(action) {
  const token = ++current.token;
  current = {action, refresh: null, keys: null, token};
  main.replaceChildren();
  document.querySelectorAll("#nav button").forEach(b => b.setAttribute("aria-current", String(b.dataset.view === (action.kind === "sym" ? "" : action.view))));
  const live = () => current.token === token;
  const views = {markets: viewMarkets, world: viewWorld, watch: viewWatch, news: viewNews, earnings: viewEarnings, fx: viewFx, settings: viewSettings, help: viewHelp};
  try {
    if (action.kind === "sym") await viewSym(action.sym, action.sub, live);
    else await (views[action.view] || viewMarkets)(live, action);
  } catch (e) { if (live()) main.append(errBox(e)); }
  document.title = action.kind === "sym" ? `${action.sym} · DeskHawk` : `DeskHawk · ${action.view || "markets"}`;
}

// ---------- Command bar ----------
const cmd = $("#cmd");
$("#cmdForm").addEventListener("submit", e => {
  e.preventDefault();
  const a = C.parseCommand(cmd.value);
  cmd.value = "";
  run(a);
});
function run(a) {
  switch (a.kind) {
    case "none": return;
    case "error": return toast(a.msg, "bad");
    case "view": case "sym": cmd.blur(); return go(a);
    case "find": cmd.blur(); return viewFind(a.q);
    case "watchAdd": addWatch(a.syms); return;
    case "watchRemove": state.watch = state.watch.filter(s => !a.syms.includes(s)); save(); toast(`Removed ${a.syms.join(", ")} from your watchlist`); refreshList(); rerenderIf("watch"); return;
    case "alertAdd": {
      state.alerts = state.alerts.filter(x => !(x.sym === a.alert.sym && x.dir === a.alert.dir)).concat([{...a.alert, prev: null}]);
      save(); toast(`Alert set: ${a.alert.sym} ${a.alert.dir} ${C.num(a.alert.level)}`); rerenderIf("watch"); return;
    }
    case "alertRemove": state.alerts = state.alerts.filter(x => x.sym !== a.sym); save(); toast(`Alerts for ${a.sym} removed`); rerenderIf("watch"); return;
  }
}
function addWatch(syms) {
  const fresh = syms.filter(s => !state.watch.includes(s));
  const room = Math.max(0, 60 - state.watch.length), take = fresh.slice(0, room), left = fresh.slice(room);
  state.watch = state.watch.concat(take); save(); refreshList();
  toast((take.length ? `Added ${take.join(", ")} to your watchlist` : left.length ? "" : "Already on your watchlist")
    + (left.length ? `${take.length ? ". " : ""}The watchlist holds 60, so these weren't added: ${left.join(", ")}` : ""));
  rerenderIf("watch");
}
function rerenderIf(view) { if (current.action && current.action.view === view) render(current.action); }
function refreshList() {
  const dl = $("#cmdList"); dl.replaceChildren();
  for (const s of [...state.watch, "mkt", "watch", "news", "earn", "fx", "keys", "help"]) dl.append(h("option", {value: s}));
}
refreshList();

// ---------- Keyboard ----------
let rows = [], sel = -1;
function setRows(list) { rows = list; sel = -1; }
function select(i) {
  if (!rows.length) return;
  sel = (i + rows.length) % rows.length;
  rows.forEach((r, k) => r.el.classList.toggle("sel", k === sel));
  rows[sel].el.scrollIntoView({block: "nearest"});
}
addEventListener("keydown", e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === "Escape") { if (typing) e.target.blur(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  const keyed = current.keys && current.keys[k];
  if (keyed) { e.preventDefault(); keyed(e); return; }
  const nav = {"1": "markets", "2": "world", "3": "watch", "4": "news", "5": "earnings", "6": "fx", "7": "settings", "?": "help"};
  if (k === "/" || k === ":") { e.preventDefault(); cmd.focus(); }
  else if (nav[k]) { e.preventDefault(); go({kind: "view", view: nav[k]}); }
  else if (k === "r" && current.refresh) { e.preventDefault(); current.refresh(true); toast("Refreshed"); }
  else if ((k === "j" || k === "ArrowDown") && rows.length) { e.preventDefault(); select(sel + 1); }
  else if ((k === "k" || k === "ArrowUp") && rows.length) { e.preventDefault(); select(sel - 1); }
  else if (k === "Enter" && sel >= 0 && rows[sel]) { e.preventDefault(); rows[sel].open(); }
  else if ((k === "x" || k === "Delete") && sel >= 0 && rows[sel] && rows[sel].remove) { e.preventDefault(); rows[sel].remove(); }
});
document.querySelectorAll("#nav button").forEach(b => b.addEventListener("click", () => go({kind: "view", view: b.dataset.view})));

// ---------- Markets ----------
const INDEXES = [["SPY", "S&P 500 fund"], ["QQQ", "Nasdaq-100 fund"], ["DIA", "Dow 30 fund"], ["IWM", "Russell 2000 fund"],
  ["GLD", "Gold fund"], ["TLT", "20+ yr Treasury fund"], ["USO", "Oil fund"], ["VIXY", "Volatility fund"]];
const SECTORS = [["XLK", "Tech"], ["XLF", "Financials"], ["XLV", "Health"], ["XLE", "Energy"], ["XLY", "Consumer disc."],
  ["XLP", "Staples"], ["XLI", "Industrials"], ["XLU", "Utilities"], ["XLB", "Materials"], ["XLRE", "Real estate"], ["XLC", "Communication"]];
const demoList = () => Object.keys(C.DEMO_NAMES).map(s => [s, C.DEMO_NAMES[s]]);

function tile(sym, label) {
  const price = h("b", {}, "…"), move = h("span", {class: "flat"}, "");
  const el = h("button", {class: "tile", type: "button", onclick: () => go({kind: "sym", sym, sub: "overview"}), title: `Open ${sym}`},
    h("span", {class: "sym"}, sym), h("span", {class: "lbl"}, label), price, move);
  el.fill = q => { price.textContent = C.num(q.c); move.textContent = `${C.signed(q.d)}  ${C.pct(q.dp)}`; move.className = C.tone(q.dp); };
  el.fail = () => { price.textContent = "–"; move.textContent = "no data"; };
  return el;
}
async function fillTiles(tiles) {
  await Promise.all(tiles.map(async t => { try { t.el.fill(await A.quote(t.sym)); } catch (e) { t.el.fail(); if (e.code === "key") toast(e.message, "bad"); } }));
}
async function viewMarkets(live) {
  const idx = A.isDemo() ? demoList().slice(0, 4) : INDEXES, sec = A.isDemo() ? demoList().slice(4) : SECTORS;
  const t1 = idx.map(([s, l]) => ({sym: s, el: tile(s, l)})), t2 = sec.map(([s, l]) => ({sym: s, el: tile(s, l)}));
  const tw = A.isDemo() ? [] : COUNTRIES.filter(([s]) => ["INDA", "FXI", "EWJ", "VGK", "EWU", "EWG"].includes(s)).map(([s, l]) => ({sym: s, el: tile(s, l)}));
  const fxBox = h("div", {class: "fxrow"}, loading()), newsBox = h("div", {}, loading());
  main.append(...[h("div", {class: "grid2"},
    panel(A.isDemo() ? "Demo market (made-up)" : "US markets", h("div", {class: "tiles"}, t1.map(t => t.el))),
    panel(A.isDemo() ? "More demo names" : "US sectors", h("div", {class: "tiles"}, t2.map(t => t.el)))),
    A.isDemo() ? null : panel("World markets (US-listed funds that track them)", h("div", {class: "tiles"}, tw.map(t => t.el)), h("p", {class: "muted small"}, h("a", {href: "#/world/countries"}, "All countries, commodities, crypto and local exchanges (2)"))),
    panel("Currencies per 1 US dollar", fxBox, h("p", {class: "muted small"}, "Central bank reference rates via Frankfurter, updated once a working day. ", h("a", {href: "#/fx"}, "More currencies (6)"))),
    panel(A.isDemo() ? "Demo news" : "Market news", newsBox)].filter(Boolean));
  const refresh = async () => {
    await fillTiles([...t1, ...t2, ...tw]);
    if (live()) checkAlerts();
  };
  current.refresh = refresh;
  refresh();
  A.fxLatest("USD", ["INR", "EUR", "GBP", "JPY", "CNY", "CHF", "CAD", "AUD"]).then(rs => {
    if (!live()) return;
    put(fxBox, ...(rs.length ? rs.map(r => h("a", {class: "fx", href: `#/fx/USD/${r.quote}`}, h("span", {}, r.quote), h("b", {}, C.num(r.rate, r.rate > 50 ? 2 : 4)))) : [h("span", {class: "muted"}, "No rates came back.")]));
  }).catch(e => live() && put(fxBox, errBox(e)));
  A.marketNews().then(items => live() && put(newsBox, newsList(items, 8))).catch(e => live() && put(newsBox, errBox(e)));
}

// ---------- World: countries, commodities, crypto, local exchanges ----------
const COUNTRIES = [["INDA", "India"], ["SMIN", "India small caps"], ["FXI", "China large caps"], ["MCHI", "China"], ["EWJ", "Japan"], ["EWH", "Hong Kong"],
  ["EWY", "South Korea"], ["EWT", "Taiwan"], ["EWS", "Singapore"], ["EWA", "Australia"], ["VGK", "Europe"], ["EWU", "UK"], ["EWG", "Germany"],
  ["EWQ", "France"], ["EWL", "Switzerland"], ["EWC", "Canada"], ["EWZ", "Brazil"], ["EWW", "Mexico"], ["KSA", "Saudi Arabia"], ["EEM", "Emerging markets"]];
const COMMODITIES = [["GLD", "Gold"], ["SLV", "Silver"], ["PPLT", "Platinum"], ["USO", "Oil (WTI)"], ["BNO", "Oil (Brent)"], ["UNG", "Natural gas"],
  ["CPER", "Copper"], ["DBA", "Farm goods"], ["CORN", "Corn"], ["WEAT", "Wheat"]];
const CRYPTOS = [["BTC-USD", "Bitcoin"], ["ETH-USD", "Ether"], ["SOL-USD", "Solana"], ["XRP-USD", "XRP"], ["BNB-USD", "BNB"], ["DOGE-USD", "Dogecoin"]];
const EXCH_PICKS = {BSE: ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN", "BHARTIARTL", "ITC", "LT", "HINDUNILVR"],
  LON: ["SHEL", "AZN", "HSBA", "ULVR", "BP", "RIO", "GSK", "LSEG"], DEX: ["SAP", "SIE", "ALV", "DTE", "MBG", "BMW", "BAS", "ADS"],
  TRT: ["RY", "TD", "SHOP", "ENB", "CNR", "BNS"], SHH: ["600519|Moutai", "601398|ICBC", "600036|China Merchants Bank", "601318|Ping An"], SHZ: ["000858|Wuliangye", "000333|Midea", "300750|CATL", "000001|Ping An Bank"]};
const WORLD_TABS = [["countries", "Countries", "c"], ["commodities", "Commodities", "m"], ["crypto", "Crypto", "y"], ["exchanges", "Local exchanges", "e"]];

async function viewWorld(live, action) {
  const tab = WORLD_TABS.some(([t]) => t === action.tab) ? action.tab : "countries";
  const tabs = h("div", {class: "tabs", role: "tablist"}, WORLD_TABS.map(([id, label, key]) =>
    h("button", {type: "button", role: "tab", "aria-selected": String(id === tab), onclick: () => go({kind: "view", view: "world", tab: id})}, label, h("kbd", {}, key))));
  current.keys = Object.fromEntries(WORLD_TABS.map(([id, , key]) => [key, () => go({kind: "view", view: "world", tab: id})]));
  main.append(tabs);
  const needKey = (name, what) => panel(what, h("p", {}, `Add your free ${name} key under Settings to see these.`), h("a", {href: "#/settings"}, "Open Settings (7)"));

  if (tab === "countries" || tab === "commodities") {
    const list = tab === "countries" ? COUNTRIES : COMMODITIES;
    if (A.isDemo()) {
      const box = needKey("Finnhub", tab === "countries" ? "Countries" : "Commodities");
      box.append(h("p", {class: "muted small"}, "Covered: " + list.map(([s, l]) => `${l} (${s})`).join(", ") + "."));
      return main.append(box);
    }
    const tiles = list.map(([s, l]) => ({sym: s, el: tile(s, l)}));
    main.append(panel(tab === "countries" ? "Countries, through US-listed funds that track them" : "Commodities, through US-listed funds",
      h("div", {class: "tiles"}, tiles.map(t => t.el)),
      h("p", {class: "muted small"}, tab === "countries"
        ? "Each tile is a fund traded in New York that holds that country's shares, priced in US dollars during US hours. It moves with the market but isn't the index itself (index levels like Nifty 50, FTSE 100 or Nikkei 225 aren't free). Open the Local exchanges tab for single stocks."
        : "Funds that hold the commodity or its futures, priced in US dollars during US hours. They follow the price closely but not exactly.")));
    current.refresh = () => fillTiles(tiles);
    return current.refresh();
  }
  if (tab === "crypto") {
    if (!A.hasKey("twelve")) return main.append(needKey("Twelve Data", "Crypto"));
    const tiles = CRYPTOS.map(([s, l]) => ({sym: s, el: tile(s, l)}));
    main.append(panel("Crypto in US dollars", h("div", {class: "tiles"}, tiles.map(t => t.el)),
      h("p", {class: "muted small"}, "From Twelve Data with your key. Type any pair, like eth/inr or sol/usd. Crypto trades all day, every day, and is risky.")));
    current.refresh = async () => {
      try { const qs = await A.cryptoQuotes(CRYPTOS.map(([s]) => s)); tiles.forEach(t => qs[t.sym] ? t.el.fill(qs[t.sym]) : t.el.fail()); }
      catch (e) { tiles.forEach(t => t.el.fail()); toast(e.message, "bad"); }
    };
    return current.refresh();
  }
  // Local exchanges
  if (!A.hasKey("alpha")) {
    main.append(needKey("Alpha Vantage", "Local exchanges"));
  }
  const open = h("form", {class: "inline", onsubmit: e => { e.preventDefault(); run(C.parseCommand(inp.value)); inp.value = ""; }});
  const inp = h("input", {type: "text", placeholder: "Like TATAMOTORS.BSE or VOD.LON", "aria-label": "Open a ticker on another exchange", autocomplete: "off", spellcheck: "false", autocapitalize: "characters"});
  open.append(inp, h("button", {class: "btn", type: "submit"}, "Open"));
  main.append(panel("Stocks on other exchanges", open,
    h("p", {class: "muted small"}, "End-of-day prices from Alpha Vantage. The free key allows 25 calls a day, so prices load only when you open a stock, and each one is kept for 12 hours. NSE isn't on the free key; most big Indian companies are also listed on BSE."),
    ...Object.entries(EXCH_PICKS).map(([ex, syms]) => h("div", {class: "exrow"}, h("b", {}, C.AV_EXCH[ex].name, h("span", {class: "muted small"}, ` .${ex} · ${C.AV_EXCH[ex].ccy}`)),
      h("div", {class: "chips"}, syms.map(x => { const [s, n] = x.split("|"); return h("a", {class: "chip", href: `#/s/${encodeURIComponent(s + "." + ex)}/overview`}, n ? `${s} ${n}` : s); }))))));
}

// ---------- News list (shared) ----------
function newsList(items, max = 40) {
  if (!Array.isArray(items) || !items.length) return h("p", {class: "muted"}, "No news in the last few days.");
  const list = h("ol", {class: "news"});
  const rowsHere = [];
  for (const it of items.slice(0, max)) {
    const when = Number.isFinite(it.datetime) ? new Date(it.datetime * 1000) : null;
    const title = C.cleanText(it.headline, 220);
    if (!title) continue;
    const li = h("li", {},
      h("div", {class: "nh"}, ext(it.url, title)),
      h("div", {class: "meta"}, C.cleanText(it.source, 40), when ? " · " + when.toLocaleString([], {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"}) : ""),
      it.summary ? h("p", {class: "sum"}, C.cleanText(it.summary, 300)) : null);
    list.append(li);
    rowsHere.push({el: li, open: () => { const a = li.querySelector("a"); if (a) a.click(); }});
  }
  setRows(rowsHere);
  return list;
}

// ---------- Watchlist ----------
async function viewWatch(live) {
  const body = h("tbody");
  const addForm = h("form", {class: "inline", onsubmit: e => { e.preventDefault(); const a = C.parseCommand("add " + addIn.value); addIn.value = ""; run(a); }});
  const addIn = h("input", {type: "text", placeholder: "Add tickers, like AAPL MSFT", "aria-label": "Add tickers to your watchlist", autocomplete: "off", spellcheck: "false", autocapitalize: "characters"});
  addForm.append(addIn, h("button", {class: "btn", type: "submit"}, "Add"));
  const syms = A.isDemo() ? Object.keys(C.DEMO_NAMES) : state.watch;
  main.append(panel(A.isDemo() ? "Watchlist (demo names until you add a key)" : "Watchlist", addForm,
    h("div", {class: "scroll"}, h("table", {class: "tbl"}, h("thead", {}, h("tr", {}, ["Ticker", "Last", "Change", "%", "Open", "High", "Low", "Prev close", "Alert", ""].map(t => h("th", {}, t)))), body)),
    h("p", {class: "muted small"}, "j and k move, Enter opens, x removes. Set an alert by typing: alert AAPL above 200.")));
  if (!syms.length) { body.append(h("tr", {}, h("td", {colspan: "10", class: "muted"}, "Your watchlist is empty. Add a ticker above."))); return; }
  const rowMap = {};
  const list = syms.map(sym => {
    const cells = Array.from({length: 7}, () => h("td", {class: "n"}, "…"));
    const al = state.alerts.filter(a => a.sym === sym).map(a => `${a.dir === "above" ? "≥" : "≤"} ${C.num(a.level)}`).join(", ");
    const rm = h("button", {class: "x", type: "button", title: `Remove ${sym}`, "aria-label": `Remove ${sym}`, onclick: e => { e.stopPropagation(); run({kind: "watchRemove", syms: [sym]}); }}, "×");
    const tr = h("tr", {tabindex: "0", onclick: () => go({kind: "sym", sym, sub: "overview"}), onkeydown: e => { if (e.key === "Enter") go({kind: "sym", sym, sub: "overview"}); }},
      h("td", {}, h("b", {}, sym)), ...cells, h("td", {class: "small"}, al || "–"), h("td", {}, A.isDemo() ? "" : rm));
    body.append(tr);
    rowMap[sym] = {tr, cells};
    return {el: tr, open: () => go({kind: "sym", sym, sub: "overview"}), remove: A.isDemo() ? null : () => run({kind: "watchRemove", syms: [sym]})};
  });
  setRows(list);
  const refresh = async () => {
    await Promise.all(syms.map(async sym => {
      const r = rowMap[sym];
      try {
        const q = await A.quote(sym);
        const vals = [C.num(q.c), C.signed(q.d), C.pct(q.dp), C.num(q.o), C.num(q.h), C.num(q.l), C.num(q.pc)];
        r.cells.forEach((c, i) => { c.textContent = vals[i]; c.className = "n " + (i === 1 || i === 2 ? C.tone(q.dp) : ""); });
        r.tr.classList.toggle("hit", state.alerts.some(a => a.sym === sym && (a.dir === "above" ? q.c >= a.level : q.c <= a.level)));
      } catch (e) { r.cells[0].textContent = "–"; r.cells[1].textContent = e.code === "nosym" ? "not found" : "no data"; }
    }));
    if (live()) checkAlerts();
  };
  current.refresh = refresh;
  refresh();
}

// Alerts are checked whenever quotes refresh, for every ticker that has one.
let checking = false;
async function checkAlerts() {
  if (checking || A.isDemo() || !state.alerts.length) return;
  checking = true;
  try { await lookAtAlerts(); } finally { checking = false; }
}
async function lookAtAlerts() {
  let changed = false;
  for (const a of state.alerts) {
    try {
      const q = await A.quote(a.sym);
      if (C.alertHit(a, a.prev, q.c)) {
        const msg = `${a.sym} is ${a.dir} ${C.num(a.level)}: now ${C.num(q.c)}`;
        toast(msg, "hit");
        if (state.notify && "Notification" in window && Notification.permission === "granted") new Notification("DeskHawk alert", {body: msg, tag: "dh-" + a.sym});
      }
      if (a.prev !== q.c) { a.prev = q.c; changed = true; }
    } catch {}
  }
  if (changed) save();
}

// ---------- One ticker ----------
async function viewSym(sym, sub, live) {
  const head = h("div", {class: "symhead"}), tabs = h("div", {class: "tabs", role: "tablist"}), body = h("div", {});
  main.append(head, tabs, body);
  const mkt = C.market(sym);
  const subs = [["overview", "o", "Overview"], ["chart", "c", "Chart"], ["news", "n", "News"], ["filings", "f", "Filings"]].filter(([id]) => mkt === "us" || id === "overview" || id === "chart");
  if (mkt !== "us" && (sub === "news" || sub === "filings")) sub = "overview";
  for (const [id, key, label] of subs) {
    tabs.append(h("button", {type: "button", role: "tab", "aria-selected": String(id === sub), onclick: () => go({kind: "sym", sym, sub: id})}, label, h("kbd", {}, key)));
  }
  const onWatch = () => state.watch.includes(sym);
  const toggleWatch = () => { onWatch() ? run({kind: "watchRemove", syms: [sym]}) : addWatch([sym]); star.firstChild.textContent = onWatch() ? "On watchlist ✓ " : "Add to watchlist "; };
  const keys = {o: () => go({kind: "sym", sym, sub: "overview"}), c: () => go({kind: "sym", sym, sub: "chart"}), n: () => go({kind: "sym", sym, sub: "news"}), f: () => go({kind: "sym", sym, sub: "filings"}),
    a: () => toggleWatch()};
  current.keys = keys;

  const nameEl = h("span", {class: "nm"}, ""), priceEl = h("b", {class: "px"}, "…"), moveEl = h("span", {}, ""), rangeEl = h("span", {class: "muted small"}, "");
  const star = h("button", {type: "button", class: "pill", onclick: () => toggleWatch()}, onWatch() ? "On watchlist ✓ " : "Add to watchlist ", h("kbd", {}, "a"));
  head.append(h("div", {}, h("h1", {}, sym, " ", nameEl), h("div", {class: "line"}, priceEl, moveEl, rangeEl)), star);
  const refreshQuote = async () => {
    try {
      const q = await A.quote(sym);
      if (!live()) return;
      priceEl.textContent = C.num(q.c); moveEl.textContent = `${C.signed(q.d)} (${C.pct(q.dp)})`; moveEl.className = C.tone(q.dp);
      rangeEl.textContent = `Day ${C.num(q.l)} – ${C.num(q.h)} · Open ${C.num(q.o)} · Prev ${C.num(q.pc)}` + (mkt === "intl" ? ` · ${C.exchOf(sym).ccy} · close of ${q.asOf}` : mkt === "crypto" ? " · trades all day" : "");
      if (mkt === "crypto" && q.name) nameEl.textContent = C.cleanText(q.name, 60);
    } catch (e) { if (live()) { priceEl.textContent = "–"; rangeEl.textContent = e.message; } }
  };
  current.refresh = async () => { await refreshQuote(); if (live()) checkAlerts(); };
  refreshQuote();
  if (mkt === "us") A.profile(sym).then(p => { if (live() && p && p.name) nameEl.textContent = C.cleanText(p.name, 60); }).catch(() => {});
  if (mkt === "intl") nameEl.textContent = C.exchOf(sym).name;

  if (sub === "chart") return symChart(sym, body, live, keys);
  if (sub === "news") { body.append(loading()); const items = await A.companyNews(sym).catch(e => e); if (live()) put(body, items instanceof Error ? errBox(items) : panel("News, last 10 days", newsList(items))); return; }
  if (sub === "filings") return symFilings(sym, body, live);
  if (mkt !== "us") return symOverviewLite(sym, mkt, body, live);
  return symOverview(sym, body, live);
}

// Stocks outside the US and crypto: the free plans give prices only, so this shows what the prices tell.
async function symOverviewLite(sym, mkt, body, live) {
  const box = h("div", {}, loading());
  body.append(panel("Price summary", box));
  try {
    const q = await A.quote(sym);
    const bars = mkt === "intl" ? await A.history(sym, "6M") : [];
    if (!live()) return;
    const hi = mkt === "crypto" ? q.hi52 : Math.max(...bars.map(b => b.h)), lo = mkt === "crypto" ? q.lo52 : Math.min(...bars.map(b => b.l));
    const span = mkt === "crypto" ? "52-week" : `${bars.length}-day`;
    const first = bars[0];
    put(box, h("div", {class: "stats"},
      stat("Last", C.num(q.c)), stat("Change", `${C.signed(q.d)} (${C.pct(q.dp)})`, C.tone(q.dp)), stat("Previous close", C.num(q.pc)),
      stat(`${span} high`, C.num(hi)), stat(`${span} low`, C.num(lo)),
      first ? stat(`Change over ${bars.length} days`, C.pct((q.c / first.c - 1) * 100), C.tone(q.c - first.c)) : null,
      stat("Market", mkt === "crypto" ? "Crypto, trades all day" : C.exchOf(sym).name), stat("Currency", mkt === "crypto" ? sym.split("-")[1] : C.exchOf(sym).ccy)),
      h("p", {class: "muted small"}, mkt === "crypto" ? "Prices from Twelve Data with your key. Crypto is risky and prices move fast." :
        "End-of-day prices from Alpha Vantage with your key (25 calls a day, kept here for 12 hours). London prices are in pence. Company details, news and filings on the free plans cover US stocks only."));
  } catch (e) { if (live()) { put(box, errBox(e)); if (e.code === "nokey") box.append(h("a", {href: "#/settings"}, "Open Settings (7)")); } }
}

function stat(label, value, cls = "") { return h("div", {class: "stat"}, h("span", {}, label), h("b", {class: cls}, value)); }

async function symOverview(sym, body, live) {
  const prof = h("div", {}, loading()), stats = h("div", {}, loading()), recs = h("div", {}, loading()), earn = h("div", {}, loading()), peer = h("div", {}, loading());
  body.append(h("div", {class: "grid2"}, panel("Company", prof), panel("Key numbers", stats)), h("div", {class: "grid3"}, panel("Analyst views", recs), panel("Earnings vs estimate", earn), panel("Similar companies", peer)));
  A.profile(sym).then(p => {
    if (!live()) return;
    if (!p || !p.name) return put(prof, h("p", {class: "muted"}, "No company profile on the free plan for this ticker (funds and some foreign listings have none)."));
    put(prof, h("div", {class: "stats"},
      stat("Name", C.cleanText(p.name, 60)), stat("Industry", C.cleanText(p.finnhubIndustry, 40) || "–"), stat("Exchange", C.cleanText(p.exchange, 40) || "–"),
      stat("Country", C.cleanText(p.country, 20) || "–"), stat("Market cap", C.bigFromMillions(p.marketCapitalization)), stat("Listed since", C.cleanText(p.ipo, 12) || "–")),
      p.weburl ? h("p", {class: "small"}, ext(p.weburl, "Company website")) : null);
  }).catch(e => live() && put(prof, errBox(e)));
  A.metrics(sym).then(m => {
    if (!live()) return;
    const x = (m && m.metric) || {};
    const pe = x.peTTM ?? x.peBasicExclExtraTTM ?? x.peExclExtraTTM;
    const hi = x["52WeekHigh"], lo = x["52WeekLow"];
    const bar = h("div", {class: "range"}, h("i"));
    put(stats, h("div", {class: "stats"},
      stat("52-week high", C.num(hi)), stat("52-week low", C.num(lo)), stat("1-year return", C.pct(x["52WeekPriceReturnDaily"]), C.tone(x["52WeekPriceReturnDaily"])),
      stat("P/E (12 months)", C.num(pe, 1)), stat("EPS (12 months)", C.num(x.epsTTM ?? x.epsBasicExclExtraItemsTTM)), stat("Beta", C.num(x.beta)),
      stat("Dividend yield", Number.isFinite(x.dividendYieldIndicatedAnnual) ? C.num(x.dividendYieldIndicatedAnnual) + "%" : "–"),
      stat("Net margin", Number.isFinite(x.netProfitMarginTTM) ? C.num(x.netProfitMarginTTM, 1) + "%" : "–"),
      stat("Return on equity", Number.isFinite(x.roeTTM) ? C.num(x.roeTTM, 1) + "%" : "–"),
      stat("Avg volume (10 days)", Number.isFinite(x["10DayAverageTradingVolume"]) ? C.num(x["10DayAverageTradingVolume"]) + "M" : "–")),
      Number.isFinite(hi) && Number.isFinite(lo) && hi > lo ? h("div", {class: "rangebox"}, h("span", {class: "small muted"}, "Where today's price sits in its 52-week range"), bar) : null);
    if (Number.isFinite(hi) && hi > lo) A.quote(sym).then(q => { const f = Math.max(0, Math.min(1, (q.c - lo) / (hi - lo))); bar.firstChild.style.left = (f * 100).toFixed(1) + "%"; }).catch(() => {});
  }).catch(e => live() && put(stats, errBox(e)));
  A.recommendations(sym).then(r => {
    if (!live()) return;
    const last = Array.isArray(r) && r[0];
    if (!last) return put(recs, h("p", {class: "muted"}, "No analyst ratings."));
    const parts = [["Strong buy", last.strongBuy, "sb"], ["Buy", last.buy, "b"], ["Hold", last.hold, "h"], ["Sell", last.sell, "s"], ["Strong sell", last.strongSell, "ss"]];
    const total = parts.reduce((t, p) => t + (+p[1] || 0), 0) || 1;
    const stack = h("div", {class: "stack"}, parts.map(([, n, c]) => { const i = h("i", {class: c}); i.style.width = ((+n || 0) / total * 100) + "%"; return i; }));
    put(recs, stack, h("ul", {class: "legend"}, parts.map(([l, n, c]) => h("li", {}, h("i", {class: c}), `${l}: ${+n || 0}`))), h("p", {class: "muted small"}, `Ratings for ${C.cleanText(last.period, 12)}. Ratings are other people's opinions, not advice.`));
  }).catch(e => live() && put(recs, errBox(e)));
  A.earningsHistory(sym).then(r => {
    if (!live()) return;
    if (!Array.isArray(r) || !r.length) return put(earn, h("p", {class: "muted"}, "No earnings history."));
    put(earn, h("table", {class: "tbl small"}, h("thead", {}, h("tr", {}, ["Quarter", "EPS", "Estimate", "Surprise"].map(t => h("th", {}, t)))),
      h("tbody", {}, r.slice(0, 4).map(q => h("tr", {}, h("td", {}, C.cleanText(q.period, 12)), h("td", {class: "n"}, C.num(q.actual)), h("td", {class: "n"}, C.num(q.estimate)), h("td", {class: "n " + C.tone(q.surprisePercent)}, C.pct(q.surprisePercent, 1)))))));
  }).catch(e => live() && put(earn, errBox(e)));
  A.peers(sym).then(list => {
    if (!live()) return;
    const ps = (Array.isArray(list) ? list : []).filter(s => C.isTicker(s) && s !== sym).slice(0, 12);
    put(peer, ps.length ? h("div", {class: "chips"}, ps.map(s => h("a", {class: "chip", href: `#/s/${s}/overview`}, s))) : h("p", {class: "muted"}, "None listed."));
  }).catch(e => live() && put(peer, errBox(e)));
}

async function symChart(sym, body, live, keys) {
  const canvas = h("canvas", {class: "chart", tabindex: "0", "aria-label": `${sym} price chart. Left and right arrows move along it.`, role: "img"});
  const read = h("div", {class: "readout n"}, " "), statsEl = h("div", {class: "stats4"});
  const rangeBtns = h("div", {class: "chips"});
  const maBtn = h("button", {type: "button", class: "chip", "aria-pressed": String(state.ma), onclick: () => { state.ma = !state.ma; save(); maBtn.setAttribute("aria-pressed", String(state.ma)); paint(); }}, "Average line ", h("kbd", {}, "m"));
  for (const r of C.RANGES) rangeBtns.append(h("button", {type: "button", class: "chip", "aria-pressed": String(r === state.range), onclick: () => setRange(r)}, r));
  rangeBtns.append(maBtn);
  const box = panel("Daily closing prices", rangeBtns, h("div", {class: "chartwrap"}, canvas), read, statsEl, h("p", {class: "muted small"}, "Left and right arrows move the marker, [ and ] change the range."));
  body.append(box);
  if (C.market(sym) === "intl") box.insertBefore(h("p", {class: "muted small"}, "The free plan gives the last 100 trading days for this exchange, so 6M and longer show those 100 days."), box.querySelector(".chartwrap"));
  let bars = [], cross = () => null, at = null;
  function showBar(r) {
    if (!r) { read.textContent = " "; return; }
    const b = r.bar;
    read.textContent = `${b.t}   Open ${C.num(b.o)}   High ${C.num(b.h)}   Low ${C.num(b.l)}   Close ${C.num(b.c)}   Volume ${C.big(b.v)}`;
  }
  function paint() {
    cross = drawChart(canvas, bars, {ma: state.ma});
    const s = C.periodStats(bars);
    put(statsEl, ...(s ? [stat(`Change over ${state.range}`, `${C.signed(s.chg)} (${C.pct(s.chgPct)})`, C.tone(s.chg)), stat("Highest", C.num(s.hi)), stat("Lowest", C.num(s.lo)), stat("Trading days", String(bars.length))] : []));
    at = null; showBar(null);
  }
  async function setRange(r) {
    state.range = r; save();
    rangeBtns.querySelectorAll("button").forEach(b => { if (C.RANGES.includes(b.textContent)) b.setAttribute("aria-pressed", String(b.textContent === r)); });
    read.textContent = "Loading…";
    try { bars = await A.history(sym, r); if (!live()) return; paint(); if (!bars.length) read.textContent = "No price history came back."; }
    catch (e) { if (live()) { bars = []; paint(); put(read, errBox(e)); if (e.code === "nokey") read.append(h("a", {href: "#/settings"}, "Open Settings (7)")); } }
  }
  canvas.addEventListener("mousemove", e => { if (bars.length) { at = barAt(canvas, bars.length, e.clientX); showBar(cross(at)); } });
  canvas.addEventListener("mouseleave", () => { at = null; cross(null); showBar(null); });
  const move = d => { if (!bars.length) return; at = at === null ? bars.length - 1 : at + d; showBar(cross(at)); at = Math.max(0, Math.min(bars.length - 1, at)); };
  Object.assign(keys, {ArrowLeft: () => move(-1), ArrowRight: () => move(1), m: () => maBtn.click(),
    "[": () => setRange(C.RANGES[Math.max(0, C.RANGES.indexOf(state.range) - 1)]), "]": () => setRange(C.RANGES[Math.min(C.RANGES.length - 1, C.RANGES.indexOf(state.range) + 1)])});
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => live() && bars.length && paint(), 150); });
  await setRange(state.range);
}

async function symFilings(sym, body, live) {
  body.append(loading());
  const r = await A.filings(sym).catch(e => e);
  if (!live()) return;
  if (r instanceof Error) return put(body, errBox(r));
  if (!Array.isArray(r) || !r.length) return put(body, panel("Filings", h("p", {class: "muted"}, A.isDemo() ? "Demo names have no filings. Add your key to see SEC filings." : "No filings found.")));
  const list = r.slice(0, 60);
  const tb = h("tbody", {}, list.map(f => h("tr", {}, h("td", {}, C.cleanText(f.filedDate, 10)), h("td", {}, h("b", {}, C.cleanText(f.form, 16))), h("td", {}, ext(f.reportUrl || f.filingUrl, "Open on SEC site")))));
  put(body, panel("SEC filings", h("table", {class: "tbl"}, h("thead", {}, h("tr", {}, ["Filed", "Form", ""].map(t => h("th", {}, t)))), tb)));
  setRows([...tb.children].map(tr => ({el: tr, open: () => { const a = tr.querySelector("a"); if (a) a.click(); }})));
}

// ---------- Market news ----------
async function viewNews(live) {
  const box = h("div", {}, loading());
  const cats = [["general", "General"], ["merger", "Deals"], ["forex", "Currencies"], ["crypto", "Crypto"]];
  const chips = h("div", {class: "chips"});
  const show = async c => {
    chips.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.c === c)));
    put(box, loading());
    try { const items = await A.marketNews(c); if (live()) put(box, newsList(items, 60)); } catch (e) { if (live()) put(box, errBox(e)); }
  };
  for (const [c, l] of cats) chips.append(h("button", {type: "button", class: "chip", "data-c": c, onclick: () => show(c)}, l));
  main.append(panel(A.isDemo() ? "News (demo)" : "Market news", chips, box, h("p", {class: "muted small"}, "Headlines link to their publishers. j and k move, Enter opens.")));
  current.refresh = () => show(chips.querySelector("[aria-pressed=true]")?.dataset.c || "general");
  await show("general");
}

// ---------- Earnings calendar ----------
async function viewEarnings(live) {
  let days = 7, mine = false;
  const box = h("div", {}, loading()), chips = h("div", {class: "chips"});
  const draw = async () => {
    chips.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.d ? +b.dataset.d === days : mine)));
    put(box, loading());
    try {
      const r = await A.earningsCalendar(days);
      if (!live()) return;
      let rowsAll = ((r && r.earningsCalendar) || []).filter(x => C.isTicker(x.symbol));
      if (mine && !A.isDemo()) rowsAll = rowsAll.filter(x => state.watch.includes(x.symbol));
      rowsAll.sort((a, b) => (a.date + a.symbol).localeCompare(b.date + b.symbol));
      const shown = rowsAll.slice(0, 400);
      if (!shown.length) return put(box, h("p", {class: "muted"}, mine ? "None of your watchlist reports in this window." : "No earnings dates came back."));
      const when = x => x.hour === "bmo" ? "Before open" : x.hour === "amc" ? "After close" : x.hour === "dmh" ? "During day" : "–";
      const tb = h("tbody", {}, shown.map(x => h("tr", {tabindex: "0", onclick: () => go({kind: "sym", sym: x.symbol, sub: "overview"})},
        h("td", {}, C.cleanText(x.date, 10)), h("td", {}, when(x)), h("td", {}, h("b", {}, x.symbol)), h("td", {class: "n"}, C.num(x.epsEstimate)), h("td", {class: "n"}, C.big(x.revenueEstimate)))));
      put(box, h("div", {class: "scroll"}, h("table", {class: "tbl"}, h("thead", {}, h("tr", {}, ["Date", "Time", "Ticker", "EPS estimate", "Revenue estimate"].map(t => h("th", {}, t)))), tb)),
        rowsAll.length > shown.length ? h("p", {class: "muted small"}, `Showing the first ${shown.length} of ${rowsAll.length}. Turn on "Only my watchlist" to narrow it.`) : null);
      setRows([...tb.children].map((tr, i) => ({el: tr, open: () => go({kind: "sym", sym: shown[i].symbol, sub: "overview"})})));
    } catch (e) { if (live()) put(box, errBox(e)); }
  };
  for (const d of [7, 14, 30]) chips.append(h("button", {type: "button", class: "chip", "data-d": d, onclick: () => { days = d; draw(); }}, `Next ${d} days`));
  chips.append(h("button", {type: "button", class: "chip", onclick: () => { mine = !mine; draw(); }}, "Only my watchlist"));
  main.append(panel(A.isDemo() ? "Earnings dates (demo)" : "Earnings dates", chips, box));
  current.refresh = draw;
  await draw();
}

// ---------- Currencies ----------
const CCYS = ["USD", "INR", "EUR", "GBP", "JPY", "CNY", "CHF", "CAD", "AUD", "SGD", "HKD", "AED", "SEK", "NZD", "KRW", "BRL", "MXN", "ZAR"];
async function viewFx(live, action) {
  const base = action.base && C.isCcy(action.base) ? action.base : state.fxBase;
  const quote = action.quote && C.isCcy(action.quote) ? action.quote : (base === "INR" ? "USD" : "INR");
  const sel = (val, on) => h("select", {onchange: on}, CCYS.map(c => h("option", {value: c, selected: c === val}, c)));
  const baseSel = sel(base, e => { state.fxBase = e.target.value; save(); go({kind: "view", view: "fx", base: e.target.value, quote: e.target.value === quote ? (quote === "USD" ? "INR" : "USD") : quote}); });
  const quoteSel = sel(quote, e => go({kind: "view", view: "fx", base, quote: e.target.value}));
  const table = h("div", {class: "fxrow"}, loading());
  const canvas = h("canvas", {class: "chart", tabindex: "0", role: "img", "aria-label": `${base} to ${quote} over one year`});
  const read = h("div", {class: "readout n"}, " ");
  main.append(panel(`Currencies per 1 ${base}`, h("div", {class: "inline"}, h("label", {}, "Base ", baseSel)), table),
    panel(`${base} to ${quote}, last 12 months`, h("div", {class: "inline"}, h("label", {}, "Compare with ", quoteSel)), h("div", {class: "chartwrap"}, canvas), read,
      h("p", {class: "muted small"}, "Reference rates from central banks via Frankfurter (no key needed). Banks and card networks charge their own rates.")));
  A.fxLatest(base, CCYS.filter(c => c !== base)).then(rs => live() && put(table, ...rs.map(r => h("a", {class: "fx", href: `#/fx/${base}/${r.quote}`}, h("span", {}, r.quote), h("b", {}, C.num(r.rate, r.rate > 50 ? 2 : 4)))))).catch(e => live() && put(table, errBox(e)));
  try {
    const s = await A.fxSeries(base, quote, 365);
    if (!live()) return;
    const bars = s.map(r => ({t: r.date, o: r.rate, h: r.rate, l: r.rate, c: r.rate, v: 0}));
    const cross = drawChart(canvas, bars, {volume: false});
    const st = C.periodStats(bars);
    read.textContent = st ? `Now ${C.num(st.last, 4)} · 12-month change ${C.pct(st.chgPct)} · high ${C.num(st.hi, 4)} · low ${C.num(st.lo, 4)}` : "No rates came back.";
    let at = null;
    canvas.addEventListener("mousemove", e => { at = barAt(canvas, bars.length, e.clientX); const r = cross(at); if (r) read.textContent = `${r.bar.t}  ${C.num(r.bar.c, 4)}`; });
    current.keys = {ArrowLeft: () => { at = at === null ? bars.length - 1 : Math.max(0, at - 1); const r = cross(at); if (r) read.textContent = `${r.bar.t}  ${C.num(r.bar.c, 4)}`; },
      ArrowRight: () => { at = at === null ? bars.length - 1 : Math.min(bars.length - 1, at + 1); const r = cross(at); if (r) read.textContent = `${r.bar.t}  ${C.num(r.bar.c, 4)}`; }};
  } catch (e) { if (live()) put(read, errBox(e)); }
}

// ---------- Find a ticker ----------
async function viewFind(q) {
  const token = ++current.token;
  current = {action: {kind: "view", view: "find"}, refresh: null, keys: null, token};
  put(main, panel(`Results for "${C.cleanText(q, 40)}"`, loading()));
  try {
    const [r, intl] = await Promise.all([A.search(q).catch(() => ({result: []})), A.intlSearch(q).catch(() => [])]);
    if (current.token !== token) return;
    const list = [...((r && r.result) || []), ...intl.filter(x => C.market(x.symbol) === "intl")].filter(x => C.isTicker(x.symbol)).slice(0, 40);
    const tb = h("tbody", {}, list.map(x => h("tr", {tabindex: "0", onclick: () => go({kind: "sym", sym: x.symbol, sub: "overview"})}, h("td", {}, h("b", {}, x.symbol)), h("td", {}, C.cleanText(x.description, 80)), h("td", {class: "muted"}, C.cleanText(x.type, 30)))));
    put(main, panel(`Results for "${C.cleanText(q, 40)}"`, list.length ? h("table", {class: "tbl"}, tb) : h("p", {class: "muted"}, A.hasKey("alpha") ? "Nothing found." : "Nothing found. US names are searched; add a free Alpha Vantage key to search exchanges like BSE India and London too.")));
    setRows([...tb.children].map((tr, i) => ({el: tr, open: () => go({kind: "sym", sym: list[i].symbol, sub: "overview"})})));
    if (list.length) select(0);
  } catch (e) { put(main, errBox(e)); }
}

// ---------- Settings ----------
async function viewSettings() {
  const k = loadKeys();
  const fin = h("input", {type: "password", id: "kf", autocomplete: "off", spellcheck: "false", value: k.finnhub || "", placeholder: "Paste your Finnhub key"});
  const tw = h("input", {type: "password", id: "kt", autocomplete: "off", spellcheck: "false", value: k.twelve || "", placeholder: "Paste your Twelve Data key (charts, crypto)"});
  const av = h("input", {type: "password", id: "ka", autocomplete: "off", spellcheck: "false", value: k.alpha || "", placeholder: "Paste your Alpha Vantage key (other exchanges)"});
  const rem = h("input", {type: "checkbox", checked: state.remember});
  const form = h("form", {onsubmit: e => { e.preventDefault(); state.remember = rem.checked; save(); const kept = saveKeys({finnhub: fin.value, twelve: tw.value, alpha: av.value}); toast(!kept ? "The keys work for this visit, but your browser is blocking storage, so they weren't saved." : fin.value.trim() ? "Keys saved on this device. Loading real data." : "Saved. US stocks show demo data until you add a Finnhub key."); go({kind: "view", view: "markets"}); }},
    h("label", {for: "kf"}, "Finnhub key (prices, news, company data)"), fin,
    h("p", {class: "hint"}, "Free, about a minute to get: ", ext("https://finnhub.io/register", "finnhub.io/register"), ". The free plan is for personal use and covers US stocks."),
    h("label", {for: "kt"}, "Twelve Data key (charts and crypto, optional)"), tw,
    h("p", {class: "hint"}, "Free: ", ext("https://twelvedata.com/register", "twelvedata.com/register"), ". 800 calls a day, 8 a minute. Covers US stock charts, crypto and currencies."),
    h("label", {for: "ka"}, "Alpha Vantage key (India BSE, London, Germany, Toronto, Shanghai, Shenzhen; optional)"), av,
    h("p", {class: "hint"}, "Free: ", ext("https://www.alphavantage.co/support/#api-key", "alphavantage.co/support"), ". 25 calls a day, end-of-day prices. DeskHawk keeps each ticker's prices for 12 hours to save calls."),
    h("label", {class: "check"}, rem, " Remember my keys on this device (off: forget them when this tab closes)"),
    h("button", {class: "btn", type: "submit"}, "Save keys"));
  const notifyBtn = h("button", {type: "button", class: "btn ghost", onclick: async () => {
    if (!("Notification" in window)) return toast("This browser can't show notifications.", "bad");
    if (state.notify) { state.notify = false; save(); notifyBtn.textContent = "Turn on alert notifications"; return toast("Alert notifications off"); }
    const p = await Notification.requestPermission();
    state.notify = p === "granted"; save(); notifyBtn.textContent = state.notify ? "Turn off alert notifications" : "Turn on alert notifications";
    toast(state.notify ? "You'll get a notification when an alert triggers while DeskHawk is open." : "Notifications weren't allowed.");
  }}, state.notify ? "Turn off alert notifications" : "Turn on alert notifications");
  let armed = false;
  const wipe = h("button", {type: "button", class: "btn danger", onclick: async () => {
    if (!armed) { armed = true; wipe.textContent = "Tap again to delete everything"; wipe.classList.add("armed"); setTimeout(() => { armed = false; wipe.textContent = "Delete everything"; wipe.classList.remove("armed"); }, 5000); return; }
    localStorage.removeItem(STORE); localStorage.removeItem(KEYSTORE); sessionStorage.removeItem(KEYSTORE);
    try { for (const c of await caches.keys()) if (c.startsWith("deskhawk-")) await caches.delete(c); const regs = await navigator.serviceWorker?.getRegistrations?.() || []; for (const r of regs) if (r.scope.includes("/deskhawk/")) await r.unregister(); } catch {}
    location.replace("./");
  }}, "Delete everything");
  const dl = h("button", {type: "button", class: "btn ghost", onclick: () => {
    const blob = new Blob([JSON.stringify({app: "DeskHawk", version: C.VERSION, watchlist: state.watch, alerts: state.alerts.map(({sym, dir, level}) => ({sym, dir, level}))}, null, 2)], {type: "application/json"});
    const a = h("a", {download: "deskhawk-watchlist.json"}); a.href = URL.createObjectURL(blob); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }}, "Download my watchlist and alerts");
  const checkOut = h("ul", {class: "checks"});
  const checkBtn = h("button", {type: "button", class: "btn ghost", onclick: async () => {
    checkBtn.disabled = true; put(checkOut, h("li", {class: "muted"}, "Checking…"));
    const k2 = loadKeys();
    const [f, t, x, a] = await Promise.all([A.ping("finnhub"), A.ping("twelve"), A.ping("fx"), A.ping("alpha")]);
    const line = (name, ok, text) => h("li", {}, h("b", {class: ok ? "up" : "down"}, ok ? "✓ " : "✗ "), h("b", {}, name + ": "), text);
    const fText = !f.reach ? [false, "this browser couldn't reach it."] : f.status === 200 ? [true, `working, AAPL last ${C.num(f.json && f.json.c)}.`]
      : f.status === 401 ? [!k2.finnhub, k2.finnhub ? "reachable, but your key was refused." : "reachable. Add your key to use it."] : [false, `answered with an error (${f.status}).`];
    const tOk = t.reach && t.json && Number.isFinite(+t.json.close);
    const tText = !t.reach ? [false, "this browser couldn't reach it."] : tOk ? [true, k2.twelve ? `working, AAPL close ${C.num(t.json.close)}.` : `reachable with the public demo key (AAPL ${C.num(t.json.close)}). Add your key for other tickers.`]
      : [false, k2.twelve ? "reachable, but your key was refused or is over its limit." : "reachable, but the demo key didn't answer."];
    const xr = x.reach ? C.parseFx(x.json, "USD")[0] : null;
    const ag = a.reach && a.json && a.json["Global Quote"] && Number.isFinite(+a.json["Global Quote"]["05. price"]) ? +a.json["Global Quote"]["05. price"] : null;
    const aMsg = a.reach && a.json && (a.json.Information || a.json.Note);
    const aText = !a.reach ? [false, "this browser couldn't reach it."] : ag !== null ? [true, k2.alpha ? `working, IBM last close ${C.num(ag)}.` : `reachable with the public demo key (IBM ${C.num(ag)}). Add your key for other exchanges.`]
      : aMsg ? [false, "reachable, but today's free limit is used up or the key isn't valid."] : [false, k2.alpha ? "reachable, but your key was refused." : "reachable, but the demo key didn't answer."];
    put(checkOut, line("Finnhub", ...fText), line("Twelve Data", ...tText), line("Alpha Vantage", ...aText), line("Frankfurter", Boolean(xr), xr ? `working, 1 USD = ${C.num(xr.rate)} INR.` : "this browser couldn't reach it."));
    checkBtn.disabled = false;
  }}, "Check connections");
  main.append(panel("Data keys", h("p", {class: "small"}, "DeskHawk has no server. Your keys stay in this browser and each one goes only to its own provider (Finnhub, Twelve Data or Alpha Vantage), with each request you make. Prices and news come straight from them to you, under your own free account with each provider."), form),
    panel("Connections", h("p", {class: "small muted"}, "Checks that this browser can reach each data provider and that your keys work. Uses one call each."), checkBtn, checkOut),
    panel("Alerts", h("p", {class: "small muted"}, "Alerts are checked while DeskHawk is open, each time prices refresh (about every 30 seconds)."), notifyBtn),
    panel("Your data", h("div", {class: "actions"}, dl, wipe), h("p", {class: "small"}, h("a", {href: "./privacy.html"}, "Privacy"), " · ", h("a", {href: "./terms.html"}, "Terms"), ` · DeskHawk ${C.VERSION}`)));
}

// ---------- Help ----------
async function viewHelp() {
  const cmds = [["AAPL", "Open a ticker (o overview, c chart, n news, f filings)"], ["AAPL c", "Go straight to the chart"], ["find apple", "Search for a ticker by name"],
    ["add AAPL MSFT", "Add to your watchlist"], ["rm AAPL", "Remove from your watchlist"], ["alert AAPL above 200", "Alert when the price crosses a level"], ["alert rm AAPL", "Remove that ticker's alerts"],
    ["RELIANCE.BSE", "A stock on another exchange: .BSE India, .LON London, .DEX Germany, .TRT Toronto, .SHH Shanghai, .SHZ Shenzhen"],
    ["btc/usd", "A crypto pair (also eth/usd, sol/inr and so on)"], ["world", "Countries, commodities, crypto and local exchanges"],
    ["fx usd inr", "A currency pair with a 12-month chart"], ["mkt, watch, news, earn, fx, keys", "Open a screen"], ["$EARN", "A leading $ always means a ticker, even if it spells a command"]];
  const keys = [["/", "Jump to the command bar"], ["1 to 7", "Markets, World, Watchlist, News, Earnings, Currencies, Settings"], ["r", "Refresh now"], ["j / k or ↓ / ↑", "Move through a list"],
    ["Enter", "Open the selected row"], ["x", "Remove the selected watchlist row"], ["a", "Add or remove the open ticker from your watchlist"], ["← / →", "Move along a chart"], ["[ / ]", "Shorter or longer chart range"], ["m", "Average line on or off"], ["Esc", "Leave the command bar"], ["?", "This help"]];
  const tbl = list => h("table", {class: "tbl"}, h("tbody", {}, list.map(([a, b]) => h("tr", {}, h("td", {}, h("kbd", {}, a)), h("td", {}, b)))));
  main.append(h("div", {class: "grid2"}, panel("Commands", tbl(cmds)), panel("Keys", tbl(keys))),
    panel("What DeskHawk is", h("p", {class: "small"}, "A fast, free market screen that runs in your browser: US quotes, world markets, crypto, commodities, a watchlist with alerts, charts, company numbers, news, earnings dates and currencies. It has no server, no account and no tracking. Data comes from the providers' free plans, with your own keys, so it can be delayed and US-focused. It isn't investment advice.")));
}

// ---------- Frame: demo banner, clock, refresh loop ----------
function showDemo() { $("#demo").hidden = !A.isDemo(); }
$("#demoKeys").addEventListener("click", () => go({kind: "view", view: "settings"}));
function tick() {
  const s = C.usSession();
  const label = {open: "US market open", pre: "US pre-market", post: "US after-hours", closed: "US market closed"}[s];
  const ny = new Date().toLocaleTimeString("en-US", {timeZone: "America/New_York", hour: "2-digit", minute: "2-digit"});
  const here = new Date().toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"});
  $("#clock").textContent = `New York ${ny} · You ${here}`;
  const st = $("#session"); st.textContent = label; st.className = "sess " + s;
}
tick(); setInterval(tick, 20000);
setInterval(() => {
  if (document.visibilityState === "visible" && current.refresh) current.refresh();
  checkAlerts();                                     // on every page, and in a background tab as often as the browser lets it
}, 30000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && current.refresh) current.refresh(); });
showDemo();
render(C.parseHash(location.hash));

if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
