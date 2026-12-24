// ListHawk page logic. All text is put on the page with textContent, never as HTML,
// so a pasted, shared or posted listing can't run code here.
import {VERSION, CATEGORIES, CONDITIONS, PAYMENTS, CURRENCIES, STATUSES, SAFE_TIPS, categoryOf, formatPrice,
  buildListing, listingText, quality, safetyCheck, parsePasted, safeLink, encodeShare, decodeShare, newId, hide} from "./core.js?b=031";
import {load, save, sync, deleteAll, exportJson} from "./store.js?b=031";
import {$, h, toast, copy, download, twoTap} from "./ui.js?b=020";
import {initMarket, marketOn, updateTop, openShop, renderBrowse, renderInbox, renderAccount, openListing, postDraft, stopPolling, signOutLocal} from "./market.js?b=031";

let state = load();
const persist = () => { if (!save(state)) toast("Couldn't save. Your browser may be blocking storage."); };
// ListHawk open in two tabs: show here what the other one just saved.
window.addEventListener("storage", e => { if (e.key !== "listhawk.v1" || !e.newValue || !sync(state)) return; if (current === "mine") renderMine(); if (current === "watch") renderWatch(); });

// ---------- Screens ----------
const TABS = ["browse", "sell", "inbox", "watch", "mine"];
const VIEWS = {browse: "tab-browse", sell: "tab-sell", inbox: "tab-inbox", watch: "tab-watch", mine: "tab-mine", safe: "tab-safe",
  listing: "view-listing", thread: "view-thread", profile: "view-profile", share: "view-share", shop: "view-shop"};
const BASE_TITLE = document.title;
let current = "sell", lastTab = "sell";
function go(name) {
  if (current === "thread" && name !== "thread") stopPolling();
  if (TABS.includes(name)) lastTab = name;
  else if (TABS.includes(current)) lastTab = current;
  current = name;
  for (const [k, id] of Object.entries(VIEWS)) $(id).hidden = k !== name;
  for (const b of document.querySelectorAll(".tabs button")) {
    if (b.dataset.tab === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  if (name !== "share" && name !== "listing") document.title = BASE_TITLE;
  if (name === "browse") renderBrowse();
  if (name === "inbox") renderInbox();
  if (name === "watch") renderWatch();
  if (name === "mine") renderMine();
  window.scrollTo(0, 0);
}
const back = () => go(lastTab);
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => {
  if (location.hash) history.replaceState(null, "", location.pathname);
  go(b.dataset.tab);
});
for (const b of document.querySelectorAll("[data-back]")) b.addEventListener("click", back);
for (const b of document.querySelectorAll("[data-open]")) b.addEventListener("click", () => go(b.dataset.open));

// ---------- Listing card (preview, shared link, marketplace) ----------
function listingCard(l, opts = {}) {
  const cat = categoryOf(l.category);
  const {body} = buildListing(l, opts);
  const price = formatPrice(l.price, l.currency, l.category);
  const tags = [cat.label];
  if (l.condition && !["housing", "services", "jobs"].includes(l.category)) tags.push(l.condition);
  if (price && price !== "Free" && l.offers) tags.push("Open to offers");
  tags.push(l.ships ? "Can ship" : "Pickup only");
  const title = opts.showContact ? String(l.title || "") : hide(l.title);
  return h("article", {cls: "listing"},
    h("div", {cls: "lh"}, h("div", {cls: "ico", "aria-hidden": "true", text: cat.icon}),
      h("div", {}, h("h3", {text: title.trim() || "Untitled listing"}), price ? h("div", {cls: "price", text: price}) : null)),
    h("div", {cls: "meta"}, tags.map(t => h("span", {cls: "tag", text: t}))),
    h("div", {cls: "body", text: body}));
}

// ---------- Sell ----------
const blank = () => ({id: null, remoteId: null, category: "furniture", title: "", price: "", currency: state.settings.currency, offers: true,
  condition: "", city: state.settings.city || "", area: "", details: "", payments: ["Cash"], ships: false, showContact: false});
let draft = {...blank(), ...(state.draft || {})};

function fillSelect(sel, values, current) {
  sel.replaceChildren(...values.map(v => h("option", {value: v, text: v})));
  sel.value = current;
}
function radioChips(container, values, current, onPick, cls = "chip") {
  container.replaceChildren(...values.map(v => {
    const val = typeof v === "string" ? v : v.id;
    const b = h("button", {type: "button", cls, role: "radio", "aria-checked": String(val === current), on: {click: () => onPick(val)}});
    if (typeof v === "string") b.textContent = v; else b.append(h("span", {"aria-hidden": "true", text: v.icon}), v.label);
    return b;
  }));
}
function renderSellControls() {
  radioChips($("catGrid"), CATEGORIES, draft.category, v => { draft.category = v; syncSell(); }, "cat");
  radioChips($("condChips"), CONDITIONS, draft.condition, v => { draft.condition = draft.condition === v ? "" : v; syncSell(); });
  $("payChips").replaceChildren(...PAYMENTS.map(p => h("button", {type: "button", cls: "chip", "aria-pressed": String(draft.payments.includes(p)),
    on: {click: () => { draft.payments = draft.payments.includes(p) ? draft.payments.filter(x => x !== p) : [...draft.payments, p]; syncSell(); }}}, p)));
}
function writeForm() {
  fillSelect($("fCurrency"), CURRENCIES, draft.currency);
  $("fTitle").value = draft.title; $("fPrice").value = draft.price; $("fOffers").checked = draft.offers; $("fCity").value = draft.city || "";
  $("fArea").value = draft.area; $("fDetails").value = draft.details; $("fShips").checked = draft.ships; $("fShow").checked = draft.showContact;
}
function readForm() {
  draft.title = $("fTitle").value; draft.price = $("fPrice").value; draft.currency = $("fCurrency").value; draft.city = $("fCity").value;
  draft.offers = $("fOffers").checked; draft.area = $("fArea").value; draft.details = $("fDetails").value;
  draft.ships = $("fShips").checked; draft.showContact = $("fShow").checked;
}
function syncSell() {
  renderSellControls();
  $("condRow").hidden = ["housing", "services", "jobs"].includes(draft.category);
  $("priceRow").hidden = draft.category === "free";
  $("showWarn").hidden = !draft.showContact;
  $("detCount").textContent = draft.details.length ? `${draft.details.length}/1500` : "";
  const q = quality(draft);
  $("qBar").style.width = q.score + "%";
  $("qLabel").textContent = q.score >= 80 ? "Looks great" : q.score >= 50 ? "Almost there" : "Getting started";
  $("qTips").replaceChildren(...q.tips.slice(0, 3).map(t => h("li", {text: t})));
  $("preview").replaceChildren(listingCard(draft, {showContact: draft.showContact}));
  $("saveBtn").textContent = draft.id ? "Update my saved copy" : "Save to my listings";
  $("postBtn").textContent = draft.remoteId ? "Post again as a new listing" : "Post on ListHawk";
  state.draft = draft; persist();
}
$("sellForm").addEventListener("input", () => { readForm(); syncSell(); });
$("sellForm").addEventListener("submit", e => e.preventDefault());

$("copyBtn").addEventListener("click", async () => {
  toast(await copy(listingText(draft, {showContact: draft.showContact})) ? "Copied. Paste it into the site's posting form." : "Couldn't copy. Select the preview text instead.");
});
$("shareBtn").addEventListener("click", async () => {
  const url = `${location.origin}${location.pathname}#l=${encodeShare(draft, {showContact: draft.showContact})}`;
  const title = buildListing(draft, {showContact: draft.showContact}).title;
  if (navigator.share) {
    try { await navigator.share({title, url}); return; } catch (e) { if (e && e.name === "AbortError") return; }
  }
  toast(await copy(url) ? "Link copied. Anyone with it sees this listing." : "Couldn't copy the link.");
});
function saveLocal(extra = {}) {
  const now = Date.now();
  Object.assign(draft, extra);
  const item = {...draft, status: "Active", updatedAt: now};
  if (draft.id) state.listings = state.listings.map(x => x.id === draft.id ? {...item, createdAt: x.createdAt} : x);
  else { item.id = newId(); item.createdAt = now; state.listings.unshift(item); draft.id = item.id; }
  persist(); syncSell();
}
$("saveBtn").addEventListener("click", () => {
  if (!draft.title.trim()) { toast("Add a title first."); $("fTitle").focus(); return; }
  saveLocal(); toast("Saved in My listings.");
});
$("postBtn").addEventListener("click", () => {
  readForm();
  if (draft.title.trim().length < 4) { toast("Add a title first."); go("sell"); $("fTitle").focus(); return; }
  if (draft.city) { state.settings.city = draft.city; persist(); }
  postDraft({...draft}, remoteId => { saveLocal({remoteId}); go("mine"); });
});
$("newBtn").addEventListener("click", () => { draft = blank(); writeForm(); syncSell(); $("fTitle").focus(); });

// ---------- Shortlist ----------
$("wPaste").addEventListener("input", () => {
  const p = parsePasted($("wPaste").value);
  if (p.title && !$("wTitle").value) $("wTitle").value = p.title;
  if (p.price && !$("wPrice").value) $("wPrice").value = p.price;
});
function addToShortlist({title, price = "", usual = "", currency, link = "", notes = "", keep = false, paste = ""}) {
  const check = safetyCheck(`${title}\n${notes}\n${paste}`, {price, usual});
  const now = Date.now();
  state.watch.unshift({id: newId(), title: keep ? title : hide(title), price, usual, currency: currency || state.settings.currency, link,
    notes: keep ? notes : hide(notes), risk: check.level, flags: check.flags.map(f => f.label), status: "Interested", createdAt: now, updatedAt: now});
  persist();
  return check;
}
$("wSave").addEventListener("click", () => {
  const title = $("wTitle").value.trim();
  if (!title) { toast("Say what it is first."); $("wTitle").focus(); return; }
  const rawLink = $("wLink").value.trim();
  const link = safeLink(rawLink);
  if (rawLink && !link) { toast("That link doesn't look like a web address."); $("wLink").focus(); return; }
  const paste = $("wPaste").value.trim();
  const check = addToShortlist({title, price: $("wPrice").value, usual: $("wUsual").value, currency: parsePasted(paste).currency,
    link, notes: $("wNotes").value.trim(), keep: $("wKeep").checked, paste});
  for (const id of ["wPaste", "wTitle", "wPrice", "wUsual", "wLink", "wNotes"]) $(id).value = "";
  $("addWatch").open = false; renderWatch();
  toast(check.level === "high" ? "Added. Careful: it shows scam signs." : "Added to your shortlist.");
});
$("wSort").addEventListener("change", renderWatch);

function riskDot(level, flag) {
  const words = flag ? {high: "Serious", medium: "Check", low: "Minor"} : {high: "Risky", medium: "Check", low: "OK"};
  return h("span", {cls: "dot " + level, text: words[level]});
}
function renderWatch() {
  const sort = $("wSort").value;
  const items = [...state.watch];
  const num = x => (x.price === "" || x.price == null ? Infinity : Number(x.price));
  const numHigh = x => (x.price === "" || x.price == null ? -Infinity : Number(x.price));
  if (sort === "low") items.sort((a, b) => num(a) - num(b));
  if (sort === "high") items.sort((a, b) => numHigh(b) - numHigh(a));
  $("watchCount").textContent = items.length ? `${items.length} saved` : "";
  if (!items.length) {
    $("watchList").replaceChildren(h("div", {cls: "empty"}, h("span", {"aria-hidden": "true", text: "⭐"}), "Nothing here yet. Add something you're thinking of buying."));
    return;
  }
  const ownPrefix = `${location.origin}${location.pathname}#listing=`;
  $("watchList").replaceChildren(...items.map(x => {
    const price = formatPrice(x.price, x.currency);
    const done = x.status === "Bought" || x.status === "Passed";
    const own = x.link && x.link.startsWith(ownPrefix);
    const chips = h("div", {cls: "chips", role: "radiogroup", "aria-label": "Status"}, STATUSES.map(s => h("button", {type: "button", cls: "chip", role: "radio",
      "aria-checked": String(x.status === s), on: {click: () => { x.status = s; x.updatedAt = Date.now(); persist(); renderWatch(); }}}, s)));
    const tools = h("div", {cls: "tools"},
      own ? h("button", {type: "button", on: {click: () => openListing(x.link.slice(ownPrefix.length))}}, "Open listing")
        : x.link ? h("a", {href: x.link, target: "_blank", rel: "noopener noreferrer"}, "Open listing ↗") : null,
      h("button", {type: "button", on: {click: () => { $("sText").value = `${x.title}\n${x.notes}`; $("sPrice").value = x.price; $("sUsual").value = x.usual || ""; go("safe"); runCheck(); }}}, "Check safety"),
      h("button", {type: "button", cls: "del", on: {click: () => { state.watch = state.watch.filter(y => y.id !== x.id); persist(); renderWatch(); toast("Removed."); }}}, "Remove"));
    return h("div", {cls: "item" + (done ? " status-done" : "")},
      h("div", {cls: "between"}, h("h3", {text: x.title}), riskDot(x.risk || "low")),
      price ? h("div", {cls: "price", text: price + (x.usual ? `  ·  usual ${formatPrice(x.usual, x.currency)}` : "")}) : null,
      x.flags && x.flags.length ? h("div", {cls: "small muted", text: "Watch out: " + x.flags.slice(0, 3).join(", ").toLowerCase()}) : null,
      x.notes ? h("div", {cls: "notes", text: x.notes}) : null,
      chips, tools);
  }));
}

// ---------- Safety check ----------
function runCheck() {
  const text = $("sText").value;
  if (!text.trim()) { toast("Paste a listing or a message first."); $("sText").focus(); return; }
  const r = safetyCheck(text, {price: $("sPrice").value, usual: $("sUsual").value});
  const head = r.level === "high" ? "Looks risky" : r.level === "medium" ? "Be careful" : "No common scam signs";
  const lead = r.level === "high" ? "This has signs that often come with scams. Don't pay or share anything until you've met and seen the item."
    : r.level === "medium" ? "A few things to check before you go ahead."
    : "Nothing common stood out. That isn't a guarantee, so still meet in person and see the item first.";
  $("sResult").replaceChildren(h("div", {cls: "risk " + r.level},
    h("h2", {text: head}), h("p", {text: lead}),
    r.flags.map(f => h("div", {cls: "flag"}, h("b", {}, f.label, riskDot(f.level, true)), h("span", {cls: "small", text: f.why})))));
  $("sResult").scrollIntoView({behavior: "smooth", block: "start"});
}
$("sCheck").addEventListener("click", runCheck);
$("sClear").addEventListener("click", () => { for (const id of ["sText", "sPrice", "sUsual"]) $(id).value = ""; $("sResult").replaceChildren(); });

// ---------- Mine ----------
function renderMine() {
  renderAccount();
  if (!state.listings.length) {
    $("mineList").replaceChildren(h("div", {cls: "empty card"}, h("span", {"aria-hidden": "true", text: "📦"}), "No saved listings on this phone yet. Write one on the Sell tab."));
  } else {
    $("mineList").replaceChildren(...state.listings.map(x => {
      const cat = categoryOf(x.category);
      const price = formatPrice(x.price, x.currency, x.category);
      const sold = x.status === "Sold";
      return h("div", {cls: "item" + (sold ? " status-done" : "")},
        h("div", {cls: "between"}, h("h3", {}, `${cat.icon} `, x.showContact ? x.title : hide(x.title)), h("span", {cls: "badge", text: sold ? "Sold" : x.remoteId ? "Posted" : "Draft"})),
        price ? h("div", {cls: "price", text: price}) : null,
        h("div", {cls: "tools"},
          h("button", {type: "button", on: {click: () => { draft = {...blank(), ...x}; writeForm(); syncSell(); go("sell"); }}}, "Edit"),
          h("button", {type: "button", on: {click: async () => toast(await copy(listingText(x, {showContact: x.showContact})) ? "Copied." : "Couldn't copy.")}}, "Copy text"),
          h("button", {type: "button", on: {click: () => { x.status = sold ? "Active" : "Sold"; x.updatedAt = Date.now(); persist(); renderMine(); }}}, sold ? "Mark active" : "Mark sold"),
          h("button", {type: "button", cls: "del", on: {click: () => { state.listings = state.listings.filter(y => y.id !== x.id); if (draft.id === x.id) draft.id = null; persist(); renderMine(); toast("Deleted from this phone."); }}}, "Delete")));
    }));
  }
  fillSelect($("setCur"), CURRENCIES, state.settings.currency);
  $("setKeep").value = String(state.settings.retention);
}
$("setCur").addEventListener("change", () => { state.settings.currency = $("setCur").value; persist(); toast("Saved."); });
$("setKeep").addEventListener("change", () => { state.settings.retention = Number($("setKeep").value); persist(); toast("Saved."); });
$("exportBtn").addEventListener("click", () => download("listhawk-data.json", exportJson(state)));
twoTap($("wipeBtn"), "Delete everything on this phone", "Tap again to delete everything", async () => {
  const wasOn = marketOn();
  signOutLocal();
  await deleteAll();
  state = load(); draft = blank();
  writeForm(); syncSell(); renderMine();
  toast(wasOn ? "Everything on this phone is deleted, and you're signed out. Your ListHawk account stays until you delete it." : "Everything is deleted from this phone.");
});

// ---------- Links: a shared listing (#l=) or a marketplace listing (#listing=) ----------
function openFromLink() {
  const mk = location.hash.match(/^#listing=([a-f0-9]{24})$/);
  if (mk && marketOn()) { openListing(mk[1]); return true; }
  const sh = location.hash.match(/^#shop=(s_[a-f0-9]{16})$/);
  if (sh && marketOn()) { openShop(sh[1]); return true; }
  const m = location.hash.match(/^#l=([A-Za-z0-9_-]+)$/);
  if (!m) return false;
  const l = decodeShare(m[1]);
  if (!l) { toast("That listing link is broken."); return false; }
  go("share");
  $("shareCard").replaceChildren(listingCard(l, {showContact: false}));
  document.title = `${l.title || "Listing"} · ListHawk`;
  return true;
}
$("shareMakeOwn").addEventListener("click", () => { history.replaceState(null, "", location.pathname); go("sell"); });
window.addEventListener("hashchange", () => { if (!openFromLink()) go(marketOn() ? "browse" : "sell"); });

// ---------- Install and offline ----------
let installEvt;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; $("installBtn").hidden = false; });
$("installBtn").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("installBtn").hidden = true; });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------- Start ----------
$("ver").textContent = VERSION;
$("safeTips").replaceChildren(...SAFE_TIPS.map(t => h("li", {text: t})));
$("shareTips").replaceChildren(...SAFE_TIPS.map(t => h("li", {text: t})));
writeForm(); syncSell();
initMarket({go, back, persist, get state() { return state; }, listingCard, addToShortlist: x => { addToShortlist(x); },
  onSignedChange: () => { updateTop(); if (current === "mine") renderMine(); }}).finally(() => {
  if (!openFromLink()) go(marketOn() ? "browse" : "sell");
});
