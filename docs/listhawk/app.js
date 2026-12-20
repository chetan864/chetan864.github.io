// ListHawk page logic. All text is put on the page with textContent, never as HTML,
// so a pasted or shared listing can't run code here.
import {VERSION, CATEGORIES, CONDITIONS, PAYMENTS, CURRENCIES, STATUSES, SAFE_TIPS, categoryOf, formatPrice,
  buildListing, listingText, quality, safetyCheck, parsePasted, safeLink, encodeShare, decodeShare, newId, mask} from "./core.js";
import {load, save, deleteAll, exportJson} from "./store.js";

const $ = id => document.getElementById(id);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === "text") el.textContent = v;
    else if (k === "cls") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

let state = load();
const persist = () => { if (!save(state)) toast("Couldn't save. Your browser may be blocking storage."); };

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  const ta = h("textarea", {readonly: true, cls: "sr"}); ta.value = text; document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove(); return ok;
}

// ---------- Tabs ----------
const TABS = ["sell", "watch", "safe", "mine"];
const BASE_TITLE = document.title;
function showTab(name) {
  $("view-share").hidden = true;
  document.title = BASE_TITLE;
  for (const t of TABS) $("tab-" + t).hidden = t !== name;
  for (const b of document.querySelectorAll(".tabs button")) {
    if (b.dataset.tab === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  if (name === "watch") renderWatch();
  if (name === "mine") renderMine();
  window.scrollTo(0, 0);
}
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => {
  if (location.hash) history.replaceState(null, "", location.pathname);
  showTab(b.dataset.tab);
});

// ---------- Listing card (used in preview, shared view) ----------
function listingCard(l, opts = {}) {
  const cat = categoryOf(l.category);
  const {body} = buildListing(l, opts);
  const price = formatPrice(l.price, l.currency, l.category);
  const tags = [cat.label];
  if (l.condition && !["housing", "services", "jobs"].includes(l.category)) tags.push(l.condition);
  if (price && price !== "Free" && l.offers) tags.push("Open to offers");
  tags.push(l.ships ? "Can ship" : "Pickup only");
  const title = opts.showContact ? String(l.title || "") : mask(String(l.title || ""))[0];
  return h("article", {cls: "listing"},
    h("div", {cls: "lh"}, h("div", {cls: "ico", "aria-hidden": "true", text: cat.icon}),
      h("div", {}, h("h3", {text: title.trim() || "Untitled listing"}), price ? h("div", {cls: "price", text: price}) : null)),
    h("div", {cls: "meta"}, tags.map(t => h("span", {cls: "tag", text: t}))),
    h("div", {cls: "body", text: body}));
}

// ---------- Sell ----------
const blank = () => ({id: null, category: "furniture", title: "", price: "", currency: state.settings.currency, offers: true,
  condition: "", area: "", details: "", payments: ["Cash"], ships: false, showContact: false});
let draft = {...blank(), ...(state.draft || {})};

function fillSelect(sel, values, current) {
  sel.replaceChildren(...values.map(v => h("option", {value: v, text: v})));
  sel.value = current;
}

function radioChips(container, values, current, onPick, cls = "chip") {
  container.replaceChildren(...values.map(v => {
    const val = typeof v === "string" ? v : v.id;
    const b = h("button", {type: "button", cls, role: "radio", "aria-checked": String(val === current),
      on: {click: () => onPick(val)}});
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
  $("fTitle").value = draft.title; $("fPrice").value = draft.price; $("fOffers").checked = draft.offers;
  $("fArea").value = draft.area; $("fDetails").value = draft.details; $("fShips").checked = draft.ships; $("fShow").checked = draft.showContact;
}

function readForm() {
  draft.title = $("fTitle").value; draft.price = $("fPrice").value; draft.currency = $("fCurrency").value;
  draft.offers = $("fOffers").checked; draft.area = $("fArea").value; draft.details = $("fDetails").value;
  draft.ships = $("fShips").checked; draft.showContact = $("fShow").checked;
}

function syncSell() {
  renderSellControls();
  const noCond = ["housing", "services", "jobs"].includes(draft.category);
  $("condRow").hidden = noCond;
  $("priceRow").hidden = draft.category === "free";
  $("showWarn").hidden = !draft.showContact;
  $("detCount").textContent = draft.details.length ? `${draft.details.length}/1500` : "";
  const q = quality(draft);
  $("qBar").style.width = q.score + "%";
  $("qLabel").textContent = q.score >= 80 ? "Looks great" : q.score >= 50 ? "Almost there" : "Getting started";
  $("qTips").replaceChildren(...q.tips.slice(0, 3).map(t => h("li", {text: t})));
  $("preview").replaceChildren(listingCard(draft, {showContact: draft.showContact}));
  $("saveBtn").textContent = draft.id ? "Update my listing" : "Save to my listings";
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

$("saveBtn").addEventListener("click", () => {
  if (!draft.title.trim()) { toast("Add a title first."); $("fTitle").focus(); return; }
  const now = Date.now();
  const item = {...draft, status: "Active", updatedAt: now};
  if (draft.id) state.listings = state.listings.map(x => x.id === draft.id ? {...item, createdAt: x.createdAt} : x);
  else { item.id = newId(); item.createdAt = now; state.listings.unshift(item); draft.id = item.id; }
  persist(); syncSell(); toast("Saved in My listings.");
});

$("newBtn").addEventListener("click", () => { draft = blank(); writeForm(); syncSell(); $("fTitle").focus(); });

// ---------- Shortlist ----------
$("wPaste").addEventListener("input", () => {
  const p = parsePasted($("wPaste").value);
  if (p.title && !$("wTitle").value) $("wTitle").value = p.title;
  if (p.price && !$("wPrice").value) $("wPrice").value = p.price;
});

$("wSave").addEventListener("click", () => {
  const title = $("wTitle").value.trim();
  if (!title) { toast("Say what it is first."); $("wTitle").focus(); return; }
  const rawLink = $("wLink").value.trim();
  const link = safeLink(rawLink);
  if (rawLink && !link) { toast("That link doesn't look like a web address."); $("wLink").focus(); return; }
  const keep = $("wKeep").checked;
  const notes = $("wNotes").value.trim();
  const paste = $("wPaste").value.trim();
  const check = safetyCheck(`${title}\n${notes}\n${paste}`, {price: $("wPrice").value, usual: $("wUsual").value});
  const now = Date.now();
  state.watch.unshift({id: newId(), title: keep ? title : mask(title)[0], price: $("wPrice").value, usual: $("wUsual").value,
    currency: parsePasted(paste).currency || state.settings.currency, link, notes: keep ? notes : mask(notes)[0],
    risk: check.level, flags: check.flags.map(f => f.label), status: "Interested", createdAt: now, updatedAt: now});
  persist();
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
  if (sort === "low") items.sort((a, b) => num(a) - num(b));
  const numHigh = x => (x.price === "" || x.price == null ? -Infinity : Number(x.price));
  if (sort === "high") items.sort((a, b) => numHigh(b) - numHigh(a));
  $("watchCount").textContent = items.length ? `${items.length} saved` : "";
  if (!items.length) {
    $("watchList").replaceChildren(h("div", {cls: "empty"}, h("span", {"aria-hidden": "true", text: "⭐"}), "Nothing here yet. Add something you're thinking of buying."));
    return;
  }
  $("watchList").replaceChildren(...items.map(x => {
    const price = formatPrice(x.price, x.currency);
    const done = x.status === "Bought" || x.status === "Passed";
    const chips = h("div", {cls: "chips", role: "radiogroup", "aria-label": "Status"}, STATUSES.map(s => h("button", {type: "button", cls: "chip", role: "radio",
      "aria-checked": String(x.status === s), on: {click: () => { x.status = s; x.updatedAt = Date.now(); persist(); renderWatch(); }}}, s)));
    const tools = h("div", {cls: "tools"},
      x.link ? h("a", {href: x.link, target: "_blank", rel: "noopener noreferrer"}, "Open listing ↗") : null,
      h("button", {type: "button", on: {click: () => { $("sText").value = `${x.title}\n${x.notes}`; $("sPrice").value = x.price; $("sUsual").value = x.usual || ""; showTab("safe"); runCheck(); }}}, "Check safety"),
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
  if (!state.listings.length) {
    $("mineList").replaceChildren(h("div", {cls: "empty card"}, h("span", {"aria-hidden": "true", text: "📦"}), "No saved listings yet. Write one on the Sell tab."));
  } else {
    $("mineList").replaceChildren(...state.listings.map(x => {
      const cat = categoryOf(x.category);
      const price = formatPrice(x.price, x.currency, x.category);
      const sold = x.status === "Sold";
      return h("div", {cls: "item" + (sold ? " status-done" : "")},
        h("div", {cls: "between"}, h("h3", {}, `${cat.icon} `, x.showContact ? x.title : mask(x.title)[0]), h("span", {cls: "badge", text: sold ? "Sold" : "Active"})),
        price ? h("div", {cls: "price", text: price}) : null,
        h("div", {cls: "tools"},
          h("button", {type: "button", on: {click: () => { draft = {...blank(), ...x}; writeForm(); syncSell(); showTab("sell"); }}}, "Edit"),
          h("button", {type: "button", on: {click: async () => toast(await copy(listingText(x, {showContact: x.showContact})) ? "Copied." : "Couldn't copy.")}}, "Copy text"),
          h("button", {type: "button", on: {click: () => { x.status = sold ? "Active" : "Sold"; x.updatedAt = Date.now(); persist(); renderMine(); }}}, sold ? "Mark active" : "Mark sold"),
          h("button", {type: "button", cls: "del", on: {click: () => { state.listings = state.listings.filter(y => y.id !== x.id); if (draft.id === x.id) draft.id = null; persist(); renderMine(); toast("Deleted."); }}}, "Delete")));
    }));
  }
  fillSelect($("setCur"), CURRENCIES, state.settings.currency);
  $("setKeep").value = String(state.settings.retention);
}

$("setCur").addEventListener("change", () => { state.settings.currency = $("setCur").value; persist(); toast("Saved."); });
$("setKeep").addEventListener("change", () => { state.settings.retention = Number($("setKeep").value); persist(); toast("Saved."); });

$("exportBtn").addEventListener("click", () => {
  const blob = new Blob([exportJson(state)], {type: "application/json"});
  const a = h("a", {href: URL.createObjectURL(blob), download: "listhawk-data.json"});
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// Two taps so a single slip doesn't wipe everything.
let armTimer;
$("wipeBtn").addEventListener("click", async () => {
  const b = $("wipeBtn");
  if (!b.classList.contains("armed")) {
    b.classList.add("armed"); b.textContent = "Tap again to delete everything";
    clearTimeout(armTimer); armTimer = setTimeout(() => { b.classList.remove("armed"); b.textContent = "Delete everything"; }, 5000);
    return;
  }
  clearTimeout(armTimer);
  await deleteAll();
  state = load(); draft = blank();
  b.classList.remove("armed"); b.textContent = "Delete everything";
  writeForm(); syncSell(); renderMine(); toast("Everything is deleted from this phone.");
});

// ---------- Shared listing view ----------
function openShared() {
  const m = location.hash.match(/^#l=([A-Za-z0-9_-]+)$/);
  if (!m) return false;
  const l = decodeShare(m[1]);
  if (!l) { toast("That listing link is broken."); return false; }
  for (const t of TABS) $("tab-" + t).hidden = true;
  $("view-share").hidden = false;
  for (const b of document.querySelectorAll(".tabs button")) b.removeAttribute("aria-current");
  // The link already carries masked text; mask again in case someone made it by hand.
  $("shareCard").replaceChildren(listingCard(l, {showContact: false}));
  document.title = `${l.title || "Listing"} · ListHawk`;
  return true;
}
$("shareMakeOwn").addEventListener("click", () => { history.replaceState(null, "", location.pathname); showTab("sell"); });
window.addEventListener("hashchange", () => { if (!openShared()) showTab("sell"); });

// ---------- Install and offline ----------
let installEvt;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; $("installBtn").hidden = false; });
$("installBtn").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("installBtn").hidden = true; });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

// ---------- Start ----------
$("ver").textContent = VERSION;
const tipList = SAFE_TIPS.map(t => h("li", {text: t}));
$("safeTips").replaceChildren(...tipList);
$("shareTips").replaceChildren(...SAFE_TIPS.map(t => h("li", {text: t})));
writeForm(); syncSell();
if (!openShared()) showTab("sell");
