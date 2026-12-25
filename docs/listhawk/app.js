// ListHawk page logic. All text is put on the page with textContent, never as HTML,
// so a pasted, shared or posted listing can't run code here.
import {guessCategory, paymentsFor, KINDS, AFTER, SOON, kindOf, priceLabel, kindTags, VERSION, CATEGORIES, CONDITIONS, PAYMENTS, CURRENCIES, STATUSES, SAFE_TIPS, categoryOf, formatPrice,
  buildListing, listingText, quality, safetyCheck, parsePasted, safeLink, encodeShare, decodeShare, newId, hide} from "./core.js?b=070";
import {load, save, sync, deleteAll, exportJson} from "./store.js?b=070";
import {$, h, toast, copy, download, twoTap, once, choices, shrinkPhoto, shrinkVideo, canShrinkVideo} from "./ui.js?b=070";
import {initMarket, marketOn, liveListing, saveEdit, dropMedia, mediaUrl, updateTop, openShop, renderBrowse, renderInbox, renderAccount, openThread, openListing, postDraft, stopPolling, signOutLocal} from "./market.js?b=070";

let state = load();
const persist = () => { if (!save(state)) toast("Couldn't save. Your browser may be blocking storage."); };
// ListHawk open in two tabs: show here what the other one just saved.
window.addEventListener("storage", e => { if (e.key !== "listhawk.v1" || !e.newValue || !sync(state)) return; if (current === "mine") renderMine(); if (current === "watch") renderWatch(); });

// ---------- Screens ----------
const TABS = ["browse", "sell", "inbox", "mine"];
const VIEWS = {browse: "tab-browse", sell: "tab-sell", inbox: "tab-inbox", watch: "tab-watch", mine: "tab-mine", safe: "tab-safe",
  listing: "view-listing", thread: "view-thread", profile: "view-profile", share: "view-share", shop: "view-shop"};
const BASE_TITLE = document.title;
let current = "sell", lastTab = "sell";
// Each screen is a step in the browser's history, so the phone's Back button goes back one screen instead of leaving the app.
let popping = false;
function go(name, id = "") {
  const st = {v: name, id, n: ((history.state && history.state.n) || 0) + 1};
  if (!popping) {
    if (!history.state || !history.state.v) history.replaceState({...st, n: 0}, "");
    else if (history.state.v !== name || history.state.id !== id) history.pushState(st, "", location.pathname + location.search);
  }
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
const back = () => { if (history.state && history.state.n > 0) history.back(); else go(lastTab); };
window.addEventListener("popstate", e => {
  const s = e.state;
  if (!s || !s.v || /^#(listing|shop|l)=/.test(location.hash)) return; // a pasted link: hashchange opens it
  popping = true;
  try {
    if (s.v === "listing" && s.id && marketOn()) openListing(s.id);
    else if (s.v === "thread" && s.id && marketOn()) openThread(s.id);
    else if (s.v === "shop" && s.id && marketOn()) openShop(s.id);
    else go(["profile", "thread", "listing", "shop"].includes(s.v) ? lastTab : s.v);
  } finally { popping = false; }
});
for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => {
  if (location.hash) history.replaceState(history.state, "", location.pathname + location.search);
  go(b.dataset.tab);
});
for (const b of document.querySelectorAll("[data-back]")) b.addEventListener("click", back);
for (const b of document.querySelectorAll("[data-open]")) b.addEventListener("click", () => go(b.dataset.open));

// ---------- Listing card (preview, shared link, marketplace) ----------
function listingCard(l, opts = {}) {
  const cat = categoryOf(l.category);
  const {body} = buildListing(l, opts);
  const price = priceLabel(l), want = kindOf(l) === "want";
  const tags = [...kindTags(l), cat.label];
  if (!want && l.condition && !["housing", "services", "jobs"].includes(l.category)) tags.push(l.condition);
  if (price && price !== "Free" && l.offers) tags.push("Open to offers");
  if (!want) tags.push(l.ships ? "Can ship" : "Pickup only");
  const title = opts.showContact ? String(l.title || "") : hide(l.title);
  return h("article", {cls: "listing"},
    h("div", {cls: "lh"}, h("div", {cls: "ico", "aria-hidden": "true", text: cat.icon}),
      h("div", {}, h("h3", {text: title.trim() || "Untitled listing"}), price ? h("div", {cls: "price", text: price}) : null)),
    (opts.photos || []).length ? h("div", {cls: "photos"}, opts.photos.map((src, i) => h("img", {src, alt: `Photo ${i + 1} of ${title.trim() || "the item"}`, loading: "lazy"}))) : null,
    opts.video || null,
    h("div", {cls: "meta"}, tags.map(t => h("span", {cls: "tag", text: t}))),
    h("div", {cls: "body", text: body}));
}

// ---------- Sell ----------
const blank = () => ({id: null, remoteId: null, editing: null, category: "other", catPicked: false, title: "", price: "", currency: state.settings.currency, offers: true,
  condition: "", city: state.settings.city || "", area: "", details: "", payments: ["Cash"], ships: false, showContact: false,
  kind: "sell", rates: {}, after: "", soon: ""});
let draft = {...blank(), ...(state.draft || {})};
// A draft from before the short form: keep the category it had, unless nothing was written yet.
if (state.draft && state.draft.catPicked === undefined) { draft.catPicked = !!String(draft.title).trim(); if (!draft.catPicked) draft.category = "other"; }
let video = null, videoRun = 0, videoBusy = false; // videoRun: a video still being made small is dropped if you move on to another listing
let live = null;                                  // the photos and video already up, while you edit a posted listing
let photos = []; // for the listing being written; they stay in this page and go up only when you post

function fillSelect(sel, values, current) {
  sel.replaceChildren(...values.map(v => h("option", {value: v, text: v})));
  sel.value = current;
}
const radioChips = (box, values, current, onPick, cls) => choices(box, values.map(v => (typeof v === "string" ? {id: v, label: v} : v)), current, onPick, cls);
const KIND_NOTE = {sell: "", rent: "Someone uses it for a while and pays you rent. ListHawk only helps you find each other: you agree on the terms and the payment yourselves.",
  want: "Ask for something you need, and people who have it can answer."};
function renderPhotos() {
  $("photoRow").hidden = !marketOn() || draft.kind === "want";
  const up = (live && live.photos) || [];
  $("photoAdd").hidden = up.length + photos.length >= 3;
  const takeOff = path => async e => { await once(e.currentTarget, async () => { try { await dropMedia(path); live = {...live, photos: live.photos.filter(x => x !== path)}; syncSell(); } catch (err) { toast(err.message); } }); };
  $("photoList").replaceChildren(...up.map((p, i) => h("div", {cls: "ph"}, h("img", {src: mediaUrl(p), alt: `Photo ${i + 1}, already up`}),
    h("button", {type: "button", "aria-label": `Delete photo ${i + 1}`, on: {click: takeOff(p)}}, "✕"))), ...photos.map((src, i) => h("div", {cls: "ph"}, h("img", {src, alt: `Photo ${i + 1}`}),
    h("button", {type: "button", "aria-label": `Remove photo ${i + 1}`, on: {click: () => { photos.splice(i, 1); syncSell(); }}}, "✕"))));
}
const dropVideo = () => { videoRun++; videoBusy = false; if (video) URL.revokeObjectURL(video.url); video = null; };
function renderVideo() {
  $("videoRow").hidden = !marketOn() || draft.kind !== "rent" || !canShrinkVideo();
  $("videoAdd").hidden = !!video || videoBusy || !!(live && live.video);
  if (videoBusy) return;
  if (live && live.video) {
    $("videoBox").replaceChildren(h("p", {cls: "small", text: "Your video is up."}), h("button", {type: "button", cls: "btn text", on: {click: e => once(e.currentTarget, async () => {
      try { await dropMedia(live.video); live = {...live, video: ""}; syncSell(); } catch (err) { toast(err.message); } })}}, "Delete the video"));
    return;
  }
  $("videoBox").replaceChildren(...(video ? [h("video", {src: video.url, poster: video.poster, controls: true, playsinline: true, "aria-label": "Your video"}),
    h("button", {type: "button", cls: "btn text", on: {click: () => { dropVideo(); syncSell(); }}}, "Remove the video")] : []));
}
$("fVideo").addEventListener("change", async () => {
  const f = $("fVideo").files[0]; $("fVideo").value = "";
  if (!f || videoBusy) return;
  const run = ++videoRun;
  videoBusy = true; $("videoAdd").hidden = true;
  const line = h("p", {cls: "small", role: "status", text: "Making it small. Keep this page open."}), bar = h("b"); $("videoBox").replaceChildren(line, h("div", {cls: "meter"}, bar));
  let made = null;
  try { made = await shrinkVideo(f, p => { bar.style.width = Math.round(p * 100) + "%"; }); } catch (e) { if (run === videoRun) toast(e.message); }
  if (run !== videoRun) { if (made) URL.revokeObjectURL(made.url); return; }
  video = made; videoBusy = false; syncSell();
});
$("fPhoto").addEventListener("change", async () => {
  const files = [...$("fPhoto").files]; $("fPhoto").value = "";
  const room = 3 - photos.length - ((live && live.photos) || []).length;
  if (files.length > room) toast("A listing has up to 3 photos.");
  for (const f of files.slice(0, Math.max(0, room))) { try { photos.push(await shrinkPhoto(f)); } catch (e) { toast(e.message); } }
  syncSell();
});
function renderSellControls() {
  const opts = xs => xs.map(x => ({id: x[0], label: x[1]}));
  $("kindRow").hidden = !!draft.editing;
  radioChips($("kindChips"), KINDS, draft.kind, v => { draft.kind = v; if (v === "rent" && draft.category === "free") draft.category = "other"; syncSell(); }, "cat");
  radioChips($("afterChips"), opts(AFTER), draft.after, v => { draft.after = draft.after === v ? "" : v; syncSell(); });
  radioChips($("soonChips"), opts(SOON), draft.soon, v => { draft.soon = v; syncSell(); });
  renderPhotos(); renderVideo();
  radioChips($("catGrid"), draft.kind === "sell" ? CATEGORIES : CATEGORIES.filter(c => c.id !== "free"), draft.category, v => { draft.category = v; draft.catPicked = true; syncSell(); });
  radioChips($("condChips"), CONDITIONS, draft.condition, v => { draft.condition = draft.condition === v ? "" : v; syncSell(); });
  $("payChips").replaceChildren(...paymentsFor(draft.currency).map(p => h("button", {type: "button", cls: "chip", "aria-pressed": String(draft.payments.includes(p)),
    on: {click: () => { draft.payments = draft.payments.includes(p) ? draft.payments.filter(x => x !== p) : [...draft.payments, p]; syncSell(); }}}, p)));
}
function writeForm() {
  fillSelect($("fCurrency"), CURRENCIES, draft.currency);
  $("fTitle").value = draft.title; $("fPrice").value = draft.price; $("fOffers").checked = draft.offers; $("fCity").value = draft.city || "";
  for (const [k, id] of [["day", "fDay"], ["month", "fMonth"], ["year", "fYear"]]) $(id).value = draft.rates?.[k] ?? "";
  $("fArea").value = draft.area; $("fDetails").value = draft.details; $("fShips").checked = draft.ships; $("fShow").checked = draft.showContact;
}
function readForm() {
  draft.title = $("fTitle").value; draft.price = $("fPrice").value; draft.currency = $("fCurrency").value; draft.city = $("fCity").value;
  draft.rates = {day: $("fDay").value, month: $("fMonth").value, year: $("fYear").value};
  draft.offers = $("fOffers").checked; draft.area = $("fArea").value; draft.details = $("fDetails").value;
  draft.ships = $("fShips").checked; draft.showContact = $("fShow").checked;
}
function syncSell() {
  if (!draft.catPicked) draft.category = guessCategory(draft.title); // the category follows the name until someone picks one
  renderSellControls();
  const kind = kindOf(draft), rent = kind === "rent", want = kind === "want";
  if (want && draft.category === "free") draft.category = "other";
  $("kindNote").textContent = KIND_NOTE[kind]; $("kindNote").hidden = !KIND_NOTE[kind];
  $("rentRow").hidden = $("rentHint").hidden = $("afterRow").hidden = !rent; $("fPrice").hidden = rent;
  $("priceLabel").textContent = rent ? "Rent" : want ? "What you can pay" : "Price";
  $("payRow").hidden = $("shipRow").hidden = want;
  $("fTitle").placeholder = want ? "e.g. A drill for one weekend" : rent ? "e.g. Bosch drill with bits" : "e.g. Wooden study desk, 120 x 60 cm";
  $("fDetails").placeholder = want ? "What do you need it for, from when, and for how long?" : rent ? "How old is it? Any marks or faults? What comes with it?" : "How old is it? Any marks or faults? Why are you selling?";
  $("condRow").hidden = want || ["housing", "services", "jobs"].includes(draft.category);
  $("priceRow").hidden = draft.category === "free" && kind === "sell";
  $("showWarn").hidden = !draft.showContact;
  $("showWarn").textContent = marketOn() ? "Only in text you copy or share yourself. On ListHawk they always stay hidden." : "Your contact details will be visible to anyone who reads the listing.";
  $("detCount").textContent = draft.details.length ? `${draft.details.length}/1500` : "";
  const q = quality(draft);
  $("qBar").style.width = q.score + "%";
  $("qLabel").textContent = q.score >= 80 ? "Looks great" : q.score >= 50 ? "Almost there" : "Getting started";
  $("qTips").replaceChildren(...q.tips.slice(0, 3).map(t => h("li", {text: t})));
  $("preview").replaceChildren(listingCard(draft, {showContact: draft.showContact, photos: want ? [] : [...((live && live.photos) || []).map(mediaUrl), ...photos]}));
  $("saveBtn").textContent = draft.id ? "Update my draft" : "Save as a draft";
  $("postBtn").textContent = draft.editing ? "Save changes" : "Post";
  $("sell-h").textContent = draft.editing ? "Change your listing" : "Post something";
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
  saveLocal(); toast("Saved. It's under Me, in Drafts.");
});
async function editPosted(id, local = {}) {
  try {
    const l = await liveListing(id);
    draft = {...blank(), id: local.id || null, remoteId: id, editing: id, title: l.title, details: l.details, price: l.price == null || l.kind === "rent" ? "" : String(l.price), currency: l.currency, category: l.category, catPicked: true,
      condition: l.condition, city: l.city, area: l.area, payments: l.payments, offers: l.offers, ships: l.ships, kind: l.kind, rates: l.rates, after: l.after, soon: l.soon};
    photos = []; dropVideo(); live = {photos: l.photos || [], video: l.video || ""};
  } catch (e) {
    if (e.status !== 404) { toast(e.message); return; }
    draft = {...blank(), ...local, remoteId: null, editing: null}; photos = []; dropVideo(); live = null; toast("That listing isn't up any more. You can post it again.");
  }
  writeForm(); syncSell(); $("moreFields").open = !!draft.editing; go("sell");
}
$("postBtn").addEventListener("click", () => once($("postBtn"), async () => {
  readForm();
  if (draft.title.trim().length < 4) { toast("Say what it is first."); $("fTitle").focus(); return; }
  if (kindOf(draft) === "rent" && !Object.values(draft.rates).some(v => Number(v) > 0)) { toast("Add the rent: a day, a month or a year."); $("fDay").focus(); return; }
  if (kindOf(draft) === "sell" && !["free", "services", "jobs"].includes(draft.category) && draft.price === "") { toast("Add a price. For free things, type 0."); $("fPrice").focus(); return; }
  if (draft.city) { state.settings.city = draft.city; persist(); }
  if (videoBusy) { toast("The video is still being made small. Wait a few seconds."); return; }
  const pics = kindOf(draft) === "want" ? [] : [...photos], clip = kindOf(draft) === "rent" && video ? video.data : "";
  if (draft.editing) {
    if (await saveEdit({...draft}, pics, clip)) { photos = []; dropVideo(); live = null; const id = draft.editing; draft.editing = null; if (draft.id) saveLocal({remoteId: id}); draft = blank(); writeForm(); syncSell(); $("moreFields").open = false; go("mine"); }
    return;
  }
  await postDraft({...draft}, kindOf(draft) === "want" ? [] : [...photos], kindOf(draft) === "rent" && video ? video.data : "", remoteId => { photos = []; dropVideo(); live = null; saveLocal({remoteId}); draft = blank(); writeForm(); syncSell(); $("moreFields").open = $("moreShare").open = false; $("postAuth").replaceChildren(); go("mine"); });
}));
$("newBtn").addEventListener("click", () => { draft = blank(); photos = []; dropVideo(); live = null; writeForm(); syncSell(); $("moreFields").open = false; $("postAuth").replaceChildren(); });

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
  toast(check.level === "high" ? "Added. Careful: it shows scam signs." : "Saved.");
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
const DONE_WORD = {sell: "Sold", rent: "Rented", want: "Found"};
let postedIds = null; // what is up on ListHawk now, so a posted item isn't listed twice; null while signed out or not known yet
function renderMine() {
  renderAccount();
  $("savedBtn").textContent = state.watch.length ? `⭐ Saved (${state.watch.length})` : "⭐ Saved";
  fillSelect($("setCur"), CURRENCIES, state.settings.currency);
  $("setKeep").value = String(state.settings.retention);
  renderDrafts();
}
function renderDrafts() {
  const list = state.listings.filter(x => !x.remoteId || (postedIds && !postedIds.has(x.remoteId)));
  $("draftsH").hidden = !list.length;
  if (!list.length) $("mineList").replaceChildren();
  else {
    $("mineList").replaceChildren(...list.map(x => {
      const cat = categoryOf(x.category);
      const price = priceLabel(x);
      const sold = x.status === "Sold";
      return h("div", {cls: "item" + (sold ? " status-done" : "")},
        h("div", {cls: "between"}, h("h3", {}, `${cat.icon} `, x.showContact ? x.title : hide(x.title)), h("span", {cls: "badge", text: sold ? DONE_WORD[kindOf(x)] : "Draft"})),
        price ? h("div", {cls: "price", text: price}) : null,
        h("div", {cls: "tools"},
          h("button", {type: "button", on: {click: () => { if (x.remoteId && marketOn()) { editPosted(x.remoteId, x); return; } draft = {...blank(), ...x, editing: null}; photos = []; dropVideo(); live = null; writeForm(); syncSell(); go("sell"); }}}, "Edit"),
          h("button", {type: "button", on: {click: async () => toast(await copy(listingText(x, {showContact: x.showContact})) ? "Copied." : "Couldn't copy.")}}, "Copy text"),
          h("button", {type: "button", on: {click: () => { x.status = sold ? "Active" : "Sold"; x.updatedAt = Date.now(); persist(); renderDrafts(); }}}, sold ? "Mark active" : `Mark ${DONE_WORD[kindOf(x)].toLowerCase()}`),
          h("button", {type: "button", cls: "del", on: {click: () => { state.listings = state.listings.filter(y => y.id !== x.id); if (draft.id === x.id) draft.id = null; persist(); renderDrafts(); toast("Deleted from this phone."); }}}, "Delete")));
    }));
  }
}
$("setCur").addEventListener("change", () => { state.settings.currency = $("setCur").value; state.settings.currencyPicked = true; persist(); toast("Saved."); });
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
$("haveBtn").addEventListener("click", () => { if (draft.kind === "want" || draft.editing) { $("newBtn").click(); draft.kind = "sell"; syncSell(); } go("sell"); });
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
initMarket({go, startNew: (kind, title = "") => { $("newBtn").click(); draft.kind = kind; draft.title = title; writeForm(); syncSell(); go("sell"); }, setPosted: ids => { postedIds = ids && new Set(ids); renderDrafts(); }, editPosted, renderPhotos: () => { renderPhotos(); renderVideo(); }, back, persist, get state() { return state; }, listingCard, addToShortlist: x => { addToShortlist(x); },
  onSignedChange: () => { updateTop(); if (current === "mine") renderMine(); }}).finally(async () => {
  if (draft.editing) { if (marketOn()) { try { const l = await liveListing(draft.editing); live = {photos: l.photos || [], video: l.video || ""}; } catch { draft.editing = null; } syncSell(); } }
  if (!openFromLink()) go(marketOn() ? "browse" : "sell");
});
