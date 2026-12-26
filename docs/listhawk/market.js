// ListHawk marketplace screens: Browse, one listing, Messages, sign-up, your account and the owner's review queue.
// Everything shown here goes in with textContent, so nothing in a listing or message can run as code.
import {KINDS, kindOf, priceLabel, kindTags, reminder, goodDate, CATEGORIES, SAFE_TIPS, categoryOf, formatPrice, safetyCheck} from "./core.js?b=080";
import {Market, googleButton, loadPaddle} from "./api.js?b=080";
import {$, h, toast, ago, download, twoTap, once, choices} from "./ui.js?b=080";
import {inPlayApp} from "./inapp.js?b=080";
import {rentalCard} from "./rental.js?b=080";

const REASONS = [["scam", "Looks like a scam"], ["prohibited", "Something that isn't allowed"], ["offensive", "Rude, hateful or threatening"],
  ["sexual", "Sexual content or nudity"], ["private_info", "Shares someone's private details or photos"], ["spam", "Spam or a repeat post"], ["other", "Something else"]];
const RULES_SHORT = [
  "Be 18 or older, and post only things you own and may sell.",
  "No weapons, drugs, wildlife, medicines, fakes, adult services, stolen goods, or anything illegal in India or where you are.",
  "Be honest about the item and the price. No scams, spam or repeat posts.",
  "Be polite. No threats, hate, or other people's private details or photos.",
  "Breaking the rules can get a listing removed or an account closed, and illegal posts may be reported to the authorities.",
];

let M = null, app = null, me = null, demo = false, plans = null;
const fee = i => i.local || (plans.currency === "INR" ? "₹" + i.inr.toLocaleString("en-IN") : "$" + (i.usd % 1 ? i.usd.toFixed(2) : i.usd)); // Paddle charges the same
// Elsewhere Paddle converts the dollar price, so its answer replaces the dollars on the buttons.
async function localPrices(redraw) {
  const p = plans; if (!p || !p.local || p.asked || demo || !p.items.length) return;
  p.asked = true;
  try {
    const P = await loadPaddle(p.env, p.token), r = await P.PricePreview({items: p.items.map(i => ({priceId: i.priceId, quantity: 1}))});
    for (const l of r.data.details.lineItems) { const i = p.items.find(x => x.priceId === l.price.id); if (i) i.local = l.formattedTotals.subtotal.replace(/\.00$/, ""); }
    if (plans === p) redraw();
  } catch { p.asked = false; /* the dollar price stays, and checkout still shows the right one */ }
}
// In the Google Play app nothing is for sale, so it gets no price list. Pro bought on the website still works there.
const getPlans = async () => { const p = await M.plans(); return inPlayApp ? {...p, items: []} : p; };
const item = kind => plans && plans.items.find(i => i.kind === kind);
const DONE = {sell: "Sold", rent: "Rented", want: "Found"};
const who = (kind, role) => kind === "rent" ? (role === "selling" ? "Renter" : "Owner") : kind === "want" ? (role === "selling" ? "Can help" : "Needs it") : role === "selling" ? "Buyer" : "Seller";
const localDay = (t = Date.now()) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
let browseState = {kind: "", city: "", q: "", cat: "", next: null};
let currentThread = null, pollTimer = null, afterProfile = null;

export async function initMarket(ctx) {
  app = ctx; // {go, back, persist, state, addToShortlist, onSignedChange}
  let cfg = {};
  // The pretend marketplace is only for testing on a developer's own machine. The live site is always the real one.
  demo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has("demo");
  if (demo) {
    const {demoFetch} = await import("./demo.js?b=080");
    M = new Market({apiBase: "https://demo.invalid", googleClientId: "demo.apps.googleusercontent.com", grievanceName: "Demo", grievanceEmail: "demo@example.invalid"}, demoFetch);
    M.setToken = t => { M.token = t || ""; }; M.token = "";
    document.querySelector("main").prepend(h("div", {cls: "card note small", role: "note"},
      h("b", {text: "Demo marketplace. "}), "Sample listings that live only in this page. Nothing you post or send leaves your phone, and it's gone when you reload. ",
      h("a", {href: location.pathname, text: "Leave the demo"})));
  } else {
    try { cfg = await (await fetch("config.json", {cache: "no-store"})).json(); } catch { cfg = {}; }
    M = new Market(cfg);
  }
  $("mkOff").hidden = M.on; $("bForm").hidden = !M.on;
  $("postBtn").hidden = $("sellNote").hidden = !M.on; app.renderPhotos();
  if (!M.on) $("moreShare").open = true;
  for (const ul of document.querySelectorAll(".safe-tips")) ul.replaceChildren(...SAFE_TIPS.map(t => h("li", {text: t})));
  $("pRules").replaceChildren(h("b", {text: "The ListHawk rules, in short"}), h("ul", {cls: "tips"}, RULES_SHORT.map(t => h("li", {text: t}))));
  setupBrowse(); setupThread(); setupProfile();
  for (const b of ["signInTop", "signInBrowse"]) $(b).addEventListener("click", () => { app.go("mine"); scrollTo(0, 0); });
  $("signOutTop").addEventListener("click", signOutNow);
  updateTop();
  if (M.on) { try { plans = await getPlans(); } catch { plans = null; } }
  if (M.on && M.signedIn) { try { await loadMe(); } catch { /* offline: try later */ } }
  if (M.on) checkUnread();
  return M;
}
export const liveListing = async id => { const {listing} = await M.listing(id); if (!listing.mine) { const e = new Error("That isn't your listing."); e.status = 404; throw e; } return listing; };
export const dropMedia = path => M.removeMedia(path);
export const mediaUrl = path => M.photoUrl(path);
export const marketOn = () => !!(M && M.on);
// Google sign-in is set up before the server: the app can already check a Google sign-in, then says what opens next.
const googleOnly = () => !!M && !M.on && !demo && M.googleOn;
let googleChecked = null; // {email} after a Google sign-in check on this page; never saved
export function updateTop() { if (!M) return; $("signOutTop").hidden = !(M.on && M.signedIn); $("signInBrowse").hidden = $("signInTop").hidden = googleOnly() ? !!googleChecked : (!M.on || M.signedIn); }

function signOutNow() {
  M.signOut(); me = null; currentThread = null;
  app.onSignedChange(); app.go("mine"); scrollTo(0, 0); toast("Signed out.");
}
function maskEmail(e) { const [u, d] = String(e).split("@"); return d ? `${u.slice(0, 1)}•••@${d}` : ""; }
function readGoogleToken(credential) {
  try {
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(credential.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))));
    if (p.aud !== M.clientId || !["accounts.google.com", "https://accounts.google.com"].includes(p.iss) || p.exp * 1000 < Date.now()) return null;
    return p;
  } catch { return null; }
}
function googleCheckCard(card) {
  if (googleChecked) {
    card.replaceChildren(h("h2", {text: "Google sign-in works"}),
      h("p", {text: `Google confirmed you as ${maskEmail(googleChecked.email) || "a Google account user"}. ListHawk didn't save anything.`}),
      h("p", {cls: "muted small", text: "Posting on ListHawk and messages open once the ListHawk server is set up. Until then you can write listings, copy them to any site, and share them as links."}));
    return;
  }
  const g = h("div", {cls: "gbtn"});
  card.replaceChildren(h("h2", {text: "Your ListHawk account"}),
    h("p", {cls: "small", text: "Sign in with Google to check that sign-in works. Posting on ListHawk and messages open once the ListHawk server is set up."}), g,
    h("p", {cls: "muted small", text: "ListHawk keeps only a scrambled id from your Google account, never your email, name or photo."}));
  googleButton(g, M.clientId, credential => {
    const p = readGoogleToken(credential);
    if (!p) { toast("Google sign-in didn't work. Try again."); return; }
    googleChecked = {email: p.email_verified ? p.email : ""};
    toast("Google sign-in works.");
    updateTop(); googleCheckCard(card);
  }).catch(e => { g.textContent = e.message; });
}

async function loadMe() {
  me = await M.refreshMe();
  if (me && me.user && me.user.city && !browseState.city) browseState.city = me.user.city;
  return me;
}

// ---------- sign-in with Google ----------
function signInBox(after, why) {
  const done = async d => {
    await loadMe();
    app.onSignedChange();
    if (d.needsProfile || (me && me.rulesDue)) { afterProfile = after; showProfile(); }
    else { toast("Signed in."); after && after(); }
  };
  const onCredential = async credential => { try { await done(await M.signIn(credential)); } catch (e) { toast(e.message); } };
  const box = h("div", {cls: "signin"}, h("p", {cls: "small", text: why || "Sign in to post and send messages."}));
  {
    const g = h("div", {cls: "gbtn"});
    box.append(g);
    if (demo) g.append(h("button", {type: "button", cls: "btn ghost", on: {click: () => onCredential("demo")}}, "Sign in with Google (demo)"));
    else googleButton(g, M.clientId, onCredential).catch(e => { g.textContent = e.message; });
  }
  box.append(h("p", {cls: "muted small", text: "ListHawk keeps only a scrambled id from your Google account, never your email, name or photo."}));
  return box;
}

async function needAccount(after, why, container) {
  if (!M.on) return false;
  if (M.signedIn && !me) { try { await loadMe(); } catch (e) { toast(e.message); return false; } }
  if (M.signedIn && me && !me.needsProfile && !me.rulesDue) return true;
  if (M.signedIn && me && (me.needsProfile || me.rulesDue)) { afterProfile = after; showProfile(); return false; }
  if (container) { container.replaceChildren(signInBox(after, why)); container.scrollIntoView({behavior: "smooth", block: "center"}); }
  else { app.go("inbox"); $("inboxAuth").replaceChildren(signInBox(after, why)); }
  return false;
}

function setupProfile() {
  $("pSave").addEventListener("click", async () => {
    const first = !me || me.needsProfile;
    if (!$("pAgree").checked) return toast("Please read and accept the rules first.");
    if (first && !$("pAdult").checked) return toast("ListHawk is for people aged 18 and over.");
    try {
      await M.saveProfile({nickname: $("pNick").value, city: $("pCity").value, adult: $("pAdult").checked, rulesOk: true});
      await loadMe(); app.onSignedChange();
      toast(first ? "You're all set." : "Thanks. You can post and message again.");
      const next = afterProfile; afterProfile = null;
      if (next) next(); else app.go("browse");
    } catch (e) { toast(e.message); }
  });
  $("pCancel").addEventListener("click", () => { afterProfile = null; app.back(); });
}
function showProfile() {
  const first = !me || me.needsProfile;
  $("prof-h").textContent = first ? "Welcome to ListHawk" : "A quick reminder of the rules";
  $("pNick").value = me && me.user ? me.user.nickname : "";
  $("pCity").value = me && me.user ? me.user.city : app.state.settings.city || "";
  $("pAdult").checked = false; $("pAgree").checked = false;
  $("pAdult").closest("label").hidden = !first;
  app.go("profile");
}

// ---------- Browse ----------
function setupBrowse() {
  const cats = [{id: "", label: "All", icon: "✨"}, ...CATEGORIES];
  const draw = () => choices($("bCats"), cats, browseState.cat, id => { browseState.cat = id; draw(); search(); });
  draw();
  const kinds = [{id: "", label: "Everything"}, {id: "sell", label: "Buy"}, {id: "rent", label: "Rent"}, {id: "want", label: "Wanted"}];
  const drawKinds = () => choices($("bKinds"), kinds, browseState.kind, id => { browseState.kind = id; drawKinds(); search(); });
  drawKinds();
  $("bForm").addEventListener("submit", e => { e.preventDefault(); search(); });
  $("bCity").addEventListener("change", () => { if ($("bCity").value.trim() !== browseState.city) search(); });
  $("needBtn").addEventListener("click", () => {
    const open = $("findMore").hidden;
    $("findMore").hidden = !open; $("needBtn").setAttribute("aria-expanded", String(open));
    if (open) { $("bQ").focus(); return; }
    // Closing it clears the search, so Home shows the newest items again.
    if (browseState.q || browseState.cat || browseState.kind) { $("bQ").value = ""; browseState.cat = browseState.kind = ""; draw(); drawKinds(); search(); }
  });
  $("bMore").addEventListener("click", () => search(true));
}

export function renderBrowse() {
  if (!M || !M.on) return;
  if (!$("bCity").value) $("bCity").value = browseState.city || app.state.settings.city || "";
  search();
}
let searchRun = 0; // only the latest search may fill the list

async function search(more = false) {
  const city = $("bCity").value.trim(), run = ++searchRun;
  if (city !== app.state.settings.city) { app.state.settings.city = city; app.persist(); }
  browseState = {...browseState, city, q: $("bQ").value.trim()};
  if (!more) { browseState.next = null; $("bMore").hidden = true; if (!$("bList").childElementCount) $("bList").replaceChildren(h("p", {cls: "muted pad", text: "Looking…"})); }
  const picky = browseState.q || browseState.cat || browseState.kind;
  $("listH").textContent = picky ? "Results" : "Newest";
  try {
    const r = await M.browse({city, q: browseState.q, cat: browseState.cat, kind: browseState.kind, before: more ? browseState.next : null});
    if (run !== searchRun) return;
    const card = l => resultCard(l, !city), cards = r.listings.map(card);
    const feat = !more && r.featured && r.featured.length ? [h("div", {cls: "featured-strip"},
      h("p", {cls: "small muted", text: "Featured · sellers paid to show these first"}), ...r.featured.map(card))] : [];
    if (more) $("bList").append(...cards);
    else if (cards.length || feat.length) $("bList").replaceChildren(...feat, ...cards);
    else {
      const q = browseState.q;
      const none = h("div", {cls: "empty card"}, h("span", {"aria-hidden": "true", text: "🔎"}), h("p", {text: `Nothing ${picky ? "like that " : ""}${city ? "in " + city + " " : ""}yet.`}),
        h("button", {type: "button", cls: "btn", on: {click: () => (picky ? app.startNew("want", q) : app.startNew("sell"))}}, picky ? "Ask for it" : "Be the first to post"));
      // An empty city shouldn't look like an empty app: show what's new elsewhere.
      let other = []; if (city && !picky) { try { other = (await M.browse({city: "", q: "", cat: "", kind: "", before: null})).listings.slice(0, 10); } catch { /* just leave it out */ } }
      if (run !== searchRun) return;
      $("bList").replaceChildren(none, ...(other.length ? [h("h2", {cls: "pad", text: "New in other cities"}), ...other.map(l => resultCard(l, true))] : []));
    }
    browseState.next = r.next; $("bMore").hidden = !r.next;
  } catch (e) { if (run === searchRun && !city && e.status === 400) $("bList").replaceChildren(h("div", {cls: "empty"}, h("span", {"aria-hidden": "true", text: "📍"}), "Type your city above to see what's near you."));
    else if (run === searchRun) $("bList").replaceChildren(h("div", {cls: "empty", text: e.message})); }
}

function resultCard(l, showCity = false) {
  const cat = categoryOf(l.category);
  const price = priceLabel(l), tags = kindTags(l), first = M.photoUrl((l.photos || [])[0] || "");
  return h("button", {type: "button", cls: "result", on: {click: () => openListing(l.id, l)}},
    first ? h("img", {cls: "thumb", src: first, alt: "", loading: "lazy"}) : h("span", {cls: "ico", "aria-hidden": "true", text: cat.icon}),
    h("span", {}, h("b", {text: l.title}), price ? h("span", {cls: "price", text: price}) : null,
      h("span", {cls: "sub", text: [l.area, showCity ? l.city : "", ago(l.created)].filter(Boolean).join(" · ")}),
      tags.length || l.featured || (l.seller && l.seller.pro) ? h("span", {cls: "chips-row"}, tags.map(t => h("span", {cls: "tag kind", text: t})),
        l.featured ? h("span", {cls: "tag paid", text: "Featured"}) : null,
        l.seller && l.seller.pro ? h("span", {cls: "tag pro", text: "Pro seller"}) : null) : null));
}

// ---------- A Pro seller's shop ----------
export async function openShop(id) {
  app.go("shop", id);
  $("shopHead").replaceChildren(h("p", {cls: "muted", text: "Loading…"})); $("shopList").replaceChildren();
  try {
    const d = await M.shop(id);
    $("shopHead").replaceChildren(h("h1", {text: `${d.shop.nickname}'s listings`}),
      h("p", {cls: "muted small"}, h("span", {cls: "tag pro", text: "Pro seller"}), ` ${d.shop.city ? d.shop.city + " · " : ""}on ListHawk since ${new Date(d.shop.since).toLocaleDateString()}`),
      h("button", {type: "button", cls: "btn ghost", on: {click: () => copyShop(id)}}, "Copy this shop's link"));
    $("shopList").replaceChildren(...(d.listings.length ? d.listings.map(l => resultCard(l)) : [h("div", {cls: "empty", text: "Nothing here right now."})]));
  } catch (e) { $("shopHead").replaceChildren(h("div", {cls: "empty", text: e.message})); }
}
const shopLink = id => `${location.origin}${location.pathname}${demo ? "?demo=1" : ""}#shop=${id}`;
async function copyShop(id) {
  try { await navigator.clipboard.writeText(shopLink(id)); toast("Shop link copied."); } catch { toast(shopLink(id)); }
}

// A video is loaded only when someone taps Play, to save their data.
let playing = "";
function videoBox(path) {
  const box = h("div", {cls: "video"});
  box.append(h("button", {type: "button", cls: "btn ghost", on: {click: async e => {
    e.target.disabled = true; e.target.textContent = "Loading…";
    try {
      const url = URL.createObjectURL(await M.video(path));
      if (playing) URL.revokeObjectURL(playing); playing = url;
      const v = h("video", {src: url, controls: true, playsinline: true, "aria-label": "Video of the item"}); v.muted = true;
      box.replaceChildren(v); v.play().catch(() => {});
    } catch (err) { toast(err.message); e.target.disabled = false; e.target.textContent = "▶ Play the video"; }
  }}}, "▶ Play the video"));
  return box;
}

// ---------- One listing ----------
export async function openListing(id, preview) {
  app.go("listing", id);
  if (preview) drawListing(preview);
  else $("lvCard").replaceChildren(h("p", {cls: "muted", text: "Loading…"}));
  try { drawListing((await M.listing(id)).listing); }
  catch (e) { $("lvCard").replaceChildren(h("div", {cls: "empty card", text: e.message})); $("lvActions").replaceChildren(); $("lvFlags").replaceChildren(); }
}

function drawListing(l) {
  $("lvCard").replaceChildren(...[app.listingCard({...l, showContact: true}, {showContact: true, video: l.video ? videoBox(l.video) : null, photos: (l.photos || []).map(p => M.photoUrl(p)).filter(Boolean)}),
    h("p", {cls: "muted small pad"}, l.featured ? h("span", {cls: "tag paid", text: "Featured"}) : null, l.featured ? " " : null,
      l.seller.pro ? h("span", {cls: "tag pro", text: "Pro seller"}) : null, l.seller.pro ? " " : null,
      `Posted by ${l.seller.nickname} · ${ago(l.created)}${l.status === "sold" ? " · " + DONE[kindOf(l)] : ""}`),
    l.seller.shop ? h("button", {type: "button", cls: "btn text", on: {click: () => openShop(l.seller.shop)}}, `See all from ${l.seller.nickname}`) : null].filter(Boolean));
  const check = safetyCheck(`${l.title}\n${l.details}`, {rent: kindOf(l) === "rent"});
  $("lvFlags").replaceChildren(...(check.flags.filter(f => f.level !== "low").length ? [h("div", {cls: "risk " + check.level},
    h("h2", {text: check.level === "high" ? "Be very careful with this one" : "A few things to check"}),
    check.flags.filter(f => f.level !== "low").map(f => h("div", {cls: "flag"}, h("b", {text: f.label}), h("span", {cls: "small", text: f.why}))))] : []));
  const acts = $("lvActions");
  if (l.mine) { acts.replaceChildren(h("p", {text: "This is your listing. Manage it under Me."}), h("button", {type: "button", cls: "btn ghost", on: {click: () => app.go("mine")}}, "Go to my items")); return; }
  const ta = h("textarea", {rows: "3", maxlength: "1000", "aria-label": "Your message"});
  const kind = kindOf(l);
  ta.value = kind === "want" ? "Hi, I have this. Do you still need it?" : kind === "rent" ? "Hi, is this free to rent? I need it from … until …" : "Hi, is this still available?";
  const area = h("div");
  const text = ta.value;
  const doSend = async () => {
    try { const r = await M.startThread(l.id, ta.value || text); toast("Sent. Replies show up in Messages."); openThread(r.threadId); }
    catch (e) { toast(e.message); }
  };
  const send = h("button", {type: "button", cls: "btn", on: {click: () => once(send, async () => {
    if (!(await needAccount(doSend, "Sign in to send your message.", area))) return;
    await doSend();
  })}}, kind === "want" ? "Offer mine" : kind === "rent" ? "Ask to rent it" : "Message the seller");
  const save = h("button", {type: "button", cls: "btn ghost", on: {click: () => {
    app.addToShortlist({title: l.title, price: kind === "rent" || l.price == null ? "" : String(l.price), currency: l.currency,
      link: `${location.origin}${location.pathname}#listing=${l.id}`, notes: (kind === "rent" ? `Rent: ${priceLabel(l)}\n` : "") + (l.area ? `Pickup: ${l.area}, ${l.city}` : l.city)});
    toast("Saved. It's under Me, in Saved.");
  }}}, "⭐ Save for later");
  const reportBox = h("div");
  const report = h("button", {type: "button", cls: "btn text", on: {click: () => reportForm(reportBox, "listing", l.id)}}, "Report this listing");
  acts.replaceChildren(l.status === "sold" ? h("p", {cls: "muted", text: kind === "rent" ? "Someone is renting this now." : kind === "want" ? "They found what they needed." : "The seller marked this as sold."}) : h("div", {},
    h("label", {text: "Your message"}), ta, h("p", {cls: "hint", text: "Phone numbers and emails are hidden, for both of you."}), send, area), save, report, reportBox);
}

async function reportForm(box, type, id) {
  if (!(await needAccount(null, "Sign in to report. It helps us stop people abusing reports.", box))) return;
  const sel = h("select", {"aria-label": "Reason"}, REASONS.map(([v, t]) => h("option", {value: v, text: t})));
  const note = h("textarea", {rows: "2", maxlength: "300", placeholder: "Anything that helps us check (optional)"});
  box.replaceChildren(h("div", {cls: "report-form"}, h("label", {text: "What's wrong?"}), sel, note,
    h("button", {type: "button", cls: "btn", on: {click: ev => once(ev.currentTarget, async () => {
      try { const r = await M.report(type, id, sel.value, note.value); box.replaceChildren(h("p", {cls: "small", text: `${r.message} Reference: ${r.ref}.`})); }
      catch (e) { toast(e.message); }
    })}}, "Send report")));
}

// ---------- Messages ----------
export async function renderInbox() {
  if (!M || !M.on) {
    $("inboxAuth").replaceChildren(h("p", {text: "Messages open with the shared marketplace, soon."}));
    $("threadList").replaceChildren(); $("inboxRefresh").hidden = true; return;
  }
  if (!M.signedIn) { $("inboxAuth").replaceChildren(signInBox(() => app.go("inbox"))); $("threadList").replaceChildren(); $("inboxRefresh").hidden = true; return; }
  $("inboxAuth").replaceChildren(); $("inboxRefresh").hidden = false;
  try {
    const {threads} = await M.threads();
    try { localStorage.setItem("listhawk.inboxSeen", String(Date.now())); } catch { /* blocked */ }
    $("inboxDot").hidden = true;
    $("threadList").replaceChildren(...(threads.length ? threads.map(t => h("button", {type: "button", cls: "result", on: {click: () => openThread(t.id)}},
      h("span", {cls: "ico", "aria-hidden": "true", text: t.role === "selling" ? "🏷️" : "🛍️"}),
      h("span", {}, h("b", {text: t.title}), h("span", {cls: "sub", text: `${who(t.kind, t.role)}: ${t.with} · ${ago(t.updated)}`}),
        h("span", {cls: "sub", text: (t.lastFromMe ? "You: " : "") + t.last.slice(0, 80)})))) :
      [h("div", {cls: "empty"}, h("span", {"aria-hidden": "true", text: "💬"}), "No messages yet. Write to someone from any listing.")]));
  } catch (e) { $("threadList").replaceChildren(h("div", {cls: "empty", text: e.message})); }
}

async function checkUnread() {
  if (!M.signedIn) return;
  try {
    const seen = Number(localStorage.getItem("listhawk.inboxSeen") || 0);
    const {threads} = await M.threads();
    $("inboxDot").hidden = !threads.some(t => !t.lastFromMe && t.updated > seen);
  } catch { /* offline */ }
}

function setupThread() {
  $("inboxRefresh").addEventListener("click", renderInbox);
  $("tSend").addEventListener("click", () => once($("tSend"), async () => {
    if (!currentThread) return;
    const text = $("tMsg").value.trim();
    if (!text) return;
    try { drawThread(await M.send(currentThread.id, text)); $("tMsg").value = ""; }
    catch (e) { toast(e.message); }
  }));
  $("tOpen").addEventListener("click", () => currentThread && openListing(currentThread.listingId));
  twoTap($("tBlock"), "Block", "Tap again to block", async () => {
    if (!currentThread) return;
    try { await M.block(currentThread.otherId); toast(`${currentThread.with} can't message you any more.`); stopPolling(); app.go("inbox"); }
    catch (e) { toast(e.message); }
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkUnread(); });
}

export async function openThread(id) {
  app.go("thread", id); shown = "";
  $("msgList").replaceChildren(h("p", {cls: "muted", text: "Loading…"}));
  try { drawThread(await M.thread(id)); } catch (e) { $("msgList").replaceChildren(h("div", {cls: "empty", text: e.message})); return; }
  stopPolling();
  pollTimer = setInterval(async () => {
    if (document.visibilityState !== "visible" || !currentThread) return;
    try { drawThread(await M.thread(currentThread.id)); } catch { /* try next time */ }
  }, 20000);
}
export function stopPolling() { clearInterval(pollTimer); pollTimer = null; }

function drawThread(d) {
  currentThread = d.thread;
  $("tTitle").textContent = d.thread.title;
  $("tWith").textContent = `${who(d.thread.kind, d.thread.role)}: ${d.thread.with}`;
  drawThreadTools(d.thread);
  drawRental(d);
  const box = $("msgList");
  // Redraw only when something changed, and never while someone is filling in a report.
  const now = d.thread.id + "|" + d.messages.map(m => m.id + (m.hidden ? "h" : "")).join();
  if (now === shown && box.childElementCount) return;
  if (box.querySelector(".report-form") && shown.startsWith(d.thread.id)) return;
  shown = now;
  const atEnd = box.childElementCount === 0 || window.innerHeight + window.scrollY >= document.body.scrollHeight - 80;
  box.replaceChildren(...d.messages.map(m => {
    const flags = !m.mine && !m.hidden ? safetyCheck(m.body).flags.filter(f => f.level === "high") : [];
    const repBox = h("div");
    return h("div", {cls: "bubble " + (m.mine ? "me" : "them") + (m.hidden ? " hid" : "")}, m.body,
      flags.length ? h("div", {cls: "warnline", text: "⚠ " + flags.map(f => f.label).join(", ")}) : null,
      h("div", {cls: "meta"}, h("span", {text: ago(m.created)}),
        !m.mine && !m.hidden ? h("button", {type: "button", on: {click: () => reportForm(repBox, "message", m.id)}}, "Report") : null), repBox);
  }));
  if (atEnd) window.scrollTo(0, document.body.scrollHeight);
}

// The handover and return record of a rental. Redrawn only when the record itself changes, so nobody loses what they are typing.
let rentalFor = "";
function drawRental(d) {
  const box = $("rentalBox"), r = d.rental;
  if (d.thread.kind !== "rent") { box.replaceChildren(); rentalFor = ""; return; }
  const key = [d.thread.id, r ? r.id + r.rev + r.otherGone + r.steps.map(s => (s.hidden ? "h" : "") + s.photos.length) : "", d.thread.with].join("|");
  if (key === rentalFor && box.childElementCount) return;
  if (rentalFor.startsWith(d.thread.id + "|") && box.querySelector(".report-form")) return;
  rentalFor = key;
  box.replaceChildren(rentalCard(d, {M, myName: me && me.user ? me.user.nickname : "", report: (el, id) => reportForm(el, "rental", id),
    act: async body => { const id = d.thread.id; try { const n = await M.rentalStep(id, {...body, rev: r ? r.rev : undefined}); if (currentThread && currentThread.id === id) drawThread(n); }
      catch (e) { if (e.status === 409) { try { const n = await M.thread(id); if (currentThread && currentThread.id === id) drawThread(n); } catch { /* the next refresh shows it */ } } throw e; } }}));
}

// Two free helpers under a conversation: give the other person your number if you want to, and a reminder for the day the rent ends.
let toolsFor = "", shown = "";
function drawThreadTools(t) {
  const key = `${t.id}|${t.canShare}`;
  if (toolsFor === key && $("threadTools").childElementCount) return; // don't wipe what someone is typing when messages refresh
  toolsFor = key;
  const parts = [];
  if (t.canShare) {
    const box = h("details", {cls: "card"}, h("summary", {text: "Share my phone number"}));
    const inp = h("input", {type: "tel", inputmode: "tel", maxlength: "20", autocomplete: "tel", "aria-label": "My phone number", placeholder: "Your phone number"});
    const btn = h("button", {type: "button", cls: "btn"});
    twoTap(btn, `Send it to ${t.with}`, "Tap again to send your number", async () => {
      try { drawThread(await M.sharePhone(t.id, inp.value)); inp.value = ""; box.open = false; toast("Your number is sent."); } catch (e) { toast(e.message); }
    });
    box.append(h("p", {cls: "muted small", text: `Only ${t.with} sees it, and you can't take it back. Share it when you're ready to fix the details yourselves.`}), inp, h("div", {cls: "actions"}, btn));
    parts.push(box);
  }
  if (t.kind === "rent") {
    const links = h("div", {cls: "actions"});
    const inp = h("input", {type: "date", min: localDay(), "aria-label": "The day the rent ends"});
    const mine = t.role === "selling";
    inp.addEventListener("change", () => {
      if (!goodDate(inp.value)) { links.replaceChildren(); return; }
      const r = reminder(t.title, inp.value, mine);
      links.replaceChildren(
        h("a", {cls: "btn", href: r.google, target: "_blank", rel: "noopener noreferrer"}, "Add to Google Calendar"),
        h("button", {type: "button", cls: "btn ghost", on: {click: () => { download("rent-ends.ics", r.ics, "text/calendar"); toast("Open the file to add it to your calendar."); }}}, "Add to my phone's calendar"),
        h("a", {cls: "btn ghost", href: r.whatsapp, target: "_blank", rel: "noopener noreferrer"}, "Write a WhatsApp reminder"));
    });
    parts.push(h("details", {cls: "card"}, h("summary", {text: "Remind me when the rent ends"}),
      h("p", {cls: "muted small", text: "Pick the day you two agreed on. The reminder goes into your own calendar, free. WhatsApp opens with the words ready, and you choose who gets it."}), inp, links));
  }
  $("threadTools").replaceChildren(...parts);
}

// ---------- Mine: account, posted listings, owner's queue ----------
export async function renderAccount() {
  const card = $("acctCard"), top = $("meCard");
  card.replaceChildren();
  if (googleOnly()) { top.hidden = false; $("mkMine").replaceChildren(); $("adminCard").replaceChildren(); $("proCard").replaceChildren(); googleCheckCard(top); return; }
  if (!M || !M.on) { top.hidden = true; $("mkMine").replaceChildren(); $("adminCard").replaceChildren(); return; }
  top.hidden = false;
  if (!plans) { try { plans = await getPlans(); } catch { /* offline: try next time */ } }
  if (!M.signedIn) { $("proCard").replaceChildren(); app.setPosted(null); top.replaceChildren(h("h2", {text: "Sign in to ListHawk"}), signInBox(() => app.go("mine"), "To post, message people and see your items.")); $("mkMine").replaceChildren(); $("adminCard").replaceChildren(); return; }
  if (!me) { try { await loadMe(); } catch (e) { top.replaceChildren(h("p", {text: e.message})); return; } }
  if (!me || me.needsProfile) { $("mkMine").replaceChildren(); top.replaceChildren(h("h2", {text: "Finish your profile"}), h("button", {type: "button", cls: "btn", on: {click: showProfile}}, "Finish profile")); return; }
  const exportBtn = h("button", {type: "button", cls: "btn ghost", on: {click: async () => {
    try { download("listhawk-account.json", JSON.stringify(await M.exportData(), null, 2)); } catch (e) { toast(e.message); } }}}, "Download my ListHawk data");
  const delBtn = h("button", {type: "button", cls: "btn danger"});
  twoTap(delBtn, "Delete my ListHawk account", "Tap again: delete my account and posts", async () => {
    try { const r = await M.deleteAccount(); M.signOut(); me = null; app.onSignedChange(); renderAccount(); toast(r.proCancelled === false ? "Deleted. Paddle didn't answer, so we'll cancel your Pro within a day." : "Your account, listings and messages are deleted."); }
    catch (e) { toast(e.message); }
  });
  top.replaceChildren(h("div", {cls: "between"}, h("span", {}, "Signed in as ", h("b", {text: me.user.nickname})), h("button", {type: "button", cls: "mini", on: {click: signOutNow}}, "Sign out")));
  card.replaceChildren(h("h2", {text: "Your account"}), h("p", {cls: "muted small", text: me.user.city ? `City: ${me.user.city}` : ""}),
    h("div", {cls: "actions"},
      h("button", {type: "button", cls: "btn ghost", on: {click: showProfile}}, "Edit name and city"),
      exportBtn,
      delBtn),
    h("p", {cls: "muted small", text: "Deleting your account removes your listings and messages at once. A small record (a scrambled id, your nickname and dates) stays 180 days because India's IT Rules ask for it."
      + (me.plan && me.plan.pro ? " It also cancels ListHawk Pro." : "")}));
  renderBlocked(card);
  renderMyPosted();
  if (me.admin) renderQueue(); else $("adminCard").replaceChildren();
}

async function renderBlocked(card) {
  let list; try { list = (await M.blocked()).blocked; } catch { return; }
  card.querySelector(".blocked")?.remove();
  if (!list.length) return;
  card.append(h("details", {cls: "blocked"}, h("summary", {text: `People you blocked (${list.length})`}), list.map(b => h("div", {cls: "between"}, h("span", {text: b.nickname}),
    h("button", {type: "button", cls: "mini", on: {click: ev => once(ev.currentTarget, async () => { try { await M.unblock(b.id); toast(`${b.nickname} is unblocked.`); renderBlocked(card); } catch (e) { toast(e.message); } })}}, "Unblock")))));
}

// ---------- Paid options ----------
let postedCount = 0;
function renderPro() {
  const box = $("proCard");
  const plan = me && me.plan;
  if (!plans || !plans.on || !plan || !(plan.pro || postedCount)) { box.replaceChildren(); return; } // offered once you have something posted
  if (plan.pro) {
    box.replaceChildren(h("div", {cls: "card pro-card"},
      h("h2", {}, h("span", {cls: "tag pro", text: "Pro"}), " ListHawk Pro"),
      h("p", {text: `Active until ${new Date(plan.proUntil).toLocaleDateString()}. ${plan.boostsLeft} of ${plans.proBoosts} free boosts left this month.`}),
      h("div", {cls: "actions"},
        plan.shop ? h("button", {type: "button", cls: "btn ghost", on: {click: () => openShop(plan.shop)}}, "Open my shop page") : null,
        plan.shop ? h("button", {type: "button", cls: "btn ghost", on: {click: () => copyShop(plan.shop)}}, "Copy my shop link") : null,
        inPlayApp ? null : h("button", {type: "button", cls: "btn text", on: {click: manageBilling}}, "Manage or cancel Pro"))));
    return;
  }
  const m = item("pro_month"), y = item("pro_year");
  if (!m && !y) { box.replaceChildren(); return; }
  box.replaceChildren(h("div", {cls: "card pro-card"},
    h("h2", {text: "Sell more with ListHawk Pro"}),
    h("ul", {cls: "tips"},
      h("li", {text: `Show up to ${plans.proActive} listings at once (free accounts: ${plans.freeActive})`}),
      h("li", {text: `${plans.proBoosts} free boosts to the top every month`}),
      h("li", {text: "A Pro seller badge, and your own shop page to share"}),
      h("li", {text: "See how many people viewed and messaged about each listing"})),
    h("div", {cls: "actions"},
      m ? h("button", {type: "button", cls: "btn", on: {click: () => buy("pro_month")}}, `${fee(m)} a month + tax`) : null,
      y ? h("button", {type: "button", cls: "btn ghost", on: {click: () => buy("pro_year")}}, `${fee(y)} a year + tax (save 17%)`) : null),
    h("p", {cls: "muted small", text: "Prices don't include tax. Paddle adds GST, VAT or sales tax for your country and shows the total before you pay. Your card may be charged in your own currency. Paddle handles the payment and sends the receipt. Cancel any time; Pro stays until the end of the period you paid for."})));
  localPrices(renderPro);
}

async function manageBilling() {
  try {
    const {url} = await M.billing();
    if (/^https:\/\/[a-z0-9.-]+\.paddle\.com\//.test(url)) window.open(url, "_blank", "noopener");
  } catch (e) { toast(e.message); }
}

// Opens Paddle's checkout for one paid option. In the demo nothing is charged: the option is just applied.
let buying = false;
async function buy(kind, listingId) {
  if (buying) return;
  buying = true;
  try {
    const d = await M.checkout(kind, listingId);
    if (demo) { await M.call("POST", "/demo/pay", {kind, listingId}); await afterPaid(true); return; }
    const P = await loadPaddle(plans.env, plans.token, e => { if (e && e.name === "checkout.completed") afterPaid(false); });
    P.Checkout.open({items: [{priceId: d.priceId, quantity: 1}], customData: d.customData,
      settings: {displayMode: "overlay", theme: "light", locale: "en", allowLogout: true}});
  } catch (e) { toast(e.message); }
  finally { setTimeout(() => { buying = false; }, 1500); }
}
async function afterPaid(now) {
  toast(now ? "Done. (Demo: nothing was charged.)" : "Payment done. It shows on ListHawk within a minute.");
  const refresh = async () => { try { await loadMe(); } catch { /* try later */ } renderPro(); renderMyPosted(); };
  if (now) refresh(); else { setTimeout(refresh, 4000); setTimeout(refresh, 15000); }
}

function sellFaster(l, box) {
  if (!box.hidden) { box.hidden = true; return; }
  const plan = me && me.plan;
  const opt = (kind, what) => { const i = item(kind); if (!i) return null;
    return h("button", {type: "button", cls: "opt", on: {click: () => buy(kind, l.id)}}, h("b", {text: `${i.label} · ${fee(i)} + tax`}), h("span", {cls: "small muted", text: what})); };
  const rent = kindOf(l) === "rent" && !(plan && plan.pro), on = l.status === "active";
  box.replaceChildren(...[
    rent && item("rent90") ? opt("rent90", "Adds 90 days to your rent listing. You keep all of the rent.") : null,
    rent && item("rent365") ? opt("rent365", "Adds a year. You keep all of the rent.") : null,
    on && plan && plan.pro && plan.boostsLeft > 0 ? h("button", {type: "button", cls: "opt", on: {click: async () => {
      try { const r = await M.proBoost(l.id); toast(`Moved to the top. ${r.boostsLeft} Pro boosts left this month.`); await loadMe(); renderPro(); renderMyPosted(); }
      catch (e) { toast(e.message); } }}}, h("b", {text: `Use a Pro boost (${plan.boostsLeft} left)`}), h("span", {cls: "small muted", text: "Moves it to the top of the newest listings, free with Pro."})) : null,
    rent && l.status === "sold" ? h("p", {cls: "small", text: "It stays marked as rented. When it's back, tap It's back: show it again."}) : null,
    on && opt("boost", "Moves it to the top of the newest listings in your city, once."),
    on && opt("feature7", "Shown above other listings in your city, marked Featured, for 7 days."),
    on && opt("feature30", "Same, for 30 days."),
    plans.items.length && h("p", {cls: "muted small", text: "Prices don't include tax. Paddle adds GST, VAT or sales tax for your country and shows the total before you pay. Your card may be charged in your own currency. If your listing is removed for breaking the rules, the payment isn't refunded."})].filter(Boolean));
  box.hidden = false;
  localPrices(() => { if (!box.hidden) { box.hidden = true; sellFaster(l, box); } renderPro(); });
}

// Before the first post: only how to start. Paid extras show on an item once it is posted.
function nothingPosted() {
  return h("div", {cls: "card"}, h("p", {text: "Nothing here yet. Posting is free."}),
    h("div", {cls: "actions"}, h("button", {type: "button", cls: "btn", on: {click: () => app.startNew("rent")}}, "Rent something out"),
      h("button", {type: "button", cls: "btn ghost", on: {click: () => app.startNew("sell")}}, "Sell something")));
}
async function renderMyPosted() {
  const box = $("mkMine");
  try {
    const {listings} = await M.myListings();
    postedCount = listings.length; renderPro();
    if (!listings.length) { app.setPosted([]); box.replaceChildren(nothingPosted()); return; }
    app.setPosted(listings.map(l => l.id));
    box.replaceChildren(...listings.map(l => {
      const price = priceLabel(l), kind = kindOf(l), done = DONE[kind];
      const payToKeep = kind === "rent" && !!(item("rent90") || item("rent365")) && !(me && me.plan && me.plan.pro);
      const canBoost = plans && plans.on && (plans.items.length || (me && me.plan && me.plan.pro && me.plan.boostsLeft > 0));
      const freeOver = inPlayApp && kind === "rent" && !!(plans && plans.on) && !(me && me.plan && me.plan.pro); // the free 30 days can't be renewed in the app
      const label = {active: kind === "rent" ? "For rent" : kind === "want" ? "Wanted" : "On ListHawk", sold: done, hidden: "Being checked", expired: "Ended"}[l.status] || l.status;
      const daysLeft = Math.ceil((l.expires - Date.now()) / 86400000);
      const del = h("button", {type: "button", cls: "del"});
      twoTap(del, "Delete", "Tap again", async () => { try { await M.remove(l.id); toast("Deleted from ListHawk."); renderMyPosted(); } catch (e) { toast(e.message); } });
      const act = async change => { try { await M.update(l.id, change); renderMyPosted(); } catch (e) { toast(e.message); } };
      const fasterBox = h("div", {cls: "faster-box", hidden: true});
      return h("div", {cls: "item"},
        h("div", {cls: "between"}, h("h3", {}, `${categoryOf(l.category).icon} ${l.title}`), h("span", {cls: "badge", text: label})),
        price ? h("div", {cls: "price", text: price}) : null,
        h("div", {cls: "small muted", text: l.status === "active" || (l.status === "sold" && kind === "rent" && daysLeft > 0) ? `Ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"} · ${l.city}` : l.city}),
        freeOver && l.expires <= Date.now() ? h("div", {cls: "small", text: "Its free 30 days are over."}) : null,
        l.featured ? h("div", {cls: "small"}, h("span", {cls: "tag paid", text: "Featured"}), ` until ${new Date(l.featuredUntil).toLocaleDateString()}`) : null,
        l.stats ? h("div", {cls: "small muted", text: `👁 ${l.stats.views} view${l.stats.views === 1 ? "" : "s"} · 💬 ${l.stats.chats} chat${l.stats.chats === 1 ? "" : "s"}`}) : null,
        fasterBox,
        h("div", {cls: "tools"},
          l.status !== "hidden" ? h("button", {type: "button", on: {click: ev => once(ev.currentTarget, () => app.editPosted(l.id))}}, "Edit") : null,
          l.status === "active" && canBoost ? h("button", {type: "button", cls: "faster", on: {click: () => sellFaster(l, fasterBox)}}, kind === "rent" && !inPlayApp ? "Keep it up longer" : "Get seen faster") : null,
          l.status === "active" ? h("button", {type: "button", on: {click: () => openListing(l.id, l)}}, "View") : null,
          l.status === "active" ? h("button", {type: "button", on: {click: () => act({status: "sold"})}}, `Mark ${done.toLowerCase()}`) : null,
          l.status === "sold" && !(freeOver && l.expires <= Date.now()) ? h("button", {type: "button", on: {click: () => (l.expires > Date.now() ? act({status: "active"}) : payToKeep ? sellFaster(l, fasterBox) : act({renew: true}))}}, kind === "rent" ? "It's back: show it again" : "Show it again") : null,
          !freeOver && (l.status === "expired" || (l.status === "active" && daysLeft <= 5)) ? h("button", {type: "button", on: {click: () => payToKeep ? sellFaster(l, fasterBox) : act({renew: true})}}, payToKeep ? "Keep it up" : "Renew 30 days") : null,
          del));
    }));
  } catch (e) { box.replaceChildren(h("div", {cls: "empty", text: e.message})); }
}

async function renderQueue() {
  const card = $("adminCard");
  try {
    const {items, alerts = [], paddle = ""} = await M.queue();
    const TODO = {refund_not_applied: "Paid, but the listing or account was gone. Refund it in Paddle.", refund_unmatched: "Paid, but ListHawk can't tell for what. Refund it in Paddle.", refund_wrong_price: "Paid at a price that doesn't match. Check it, and refund it in Paddle.",
      check_quantity: "Paid for more than one at once. Only one was given: refund the rest in Paddle.", cancel_pro: "Paddle didn't cancel this Pro subscription. ListHawk tries again every day; you can also cancel it in Paddle.",
      two_pro: "One person has two Pro subscriptions. Cancel the first in Paddle and refund it.", pro_refunded: "A Pro payment was refunded. Cancel the subscription in Paddle if it should end.", partial_refund: "Partly refunded. Nothing was changed in ListHawk.", chargeback: "The buyer's bank took this payment back."};
    const todo = alerts.map(a => h("div", {cls: "queue-item"}, h("b", {text: TODO[a.kind] || a.kind}), h("div", {cls: "small muted", text: `${a.detail} · ${ago(a.at)}`}),
      h("div", {cls: "tools"}, h("button", {type: "button", on: {click: ev => once(ev.currentTarget, async () => { try { await M.act("alert", a.id, "done", ""); renderQueue(); } catch (e) { toast(e.message); } })}}, "Done"))));
    const rows = items.map(it => {
      const overdue = Date.now() > it.due;
      const act = async action => { try { await M.act(it.type, it.id, action, ""); toast("Done."); renderQueue(); } catch (e) { toast(e.message); } };
      return h("div", {cls: "queue-item"},
        h("b", {text: `${it.type} · ${REASONS.find(r => r[0] === it.reason)?.[1] || it.reason} · ${it.reports} report${it.reports > 1 ? "s" : ""}`}),
        h("div", {cls: "small " + (overdue ? "warnline" : "muted"), text: `First reported ${ago(it.first)}. Decide by ${new Date(it.due).toLocaleDateString()}. Now: ${it.status}.`}),
        h("pre", {text: it.preview}), it.photos && it.photos.length ? h("div", {cls: "photos"}, it.photos.map((p, i) => h("img", {src: M.photoUrl(p), alt: `Photo ${i + 1}`}))) : null, it.video ? videoBox(it.video) : null, it.notes ? h("div", {cls: "small muted", text: "Notes: " + it.notes}) : null,
        h("div", {cls: "tools"},
          h("button", {type: "button", cls: "del", on: {click: () => act("remove")}}, "Remove"),
          h("button", {type: "button", on: {click: () => act("dismiss")}}, "Keep it up"),
          h("button", {type: "button", cls: "del", on: {click: () => act("ban")}}, "Remove and close account")));
    });
    card.replaceChildren(...(todo.length ? [h("div", {cls: "card"}, h("h2", {text: "Payments to look at"}), ...todo)] : []), h("div", {cls: "card"}, h("h2", {text: "Reports to review"}),
      h("p", {cls: "muted small", text: "India's IT Rules ask for a decision within 7 days. Sexual content and other people's private details are hidden as soon as they're reported."}),
      ...(rows.length ? rows : [h("p", {text: "Nothing to review."})]),
      {ok: h("p", {cls: "small muted", text: "Payments: Paddle accepts your key."}), refused: h("p", {cls: "small warnline", text: "Payments: Paddle refuses your key, so closing an account can't stop a Pro subscription. Make a new key in Paddle and save it as PADDLE_API_KEY."})}[paddle] || null));
  } catch (e) { card.replaceChildren(h("div", {cls: "card", text: e.message})); }
}

// ---------- posting from the Sell tab ----------
export async function postDraft(draft, photos, video, onPosted) {
  const ok = await needAccount(() => postDraft(draft, photos, video, onPosted), "One last step: sign in to post it.", $("postAuth"));
  if (!ok) return;
  if (!String(draft.city || "").trim()) { toast("Add your city so nearby buyers find it."); $("fCity").focus(); return; }
  try {
    const r = await M.post({title: draft.title, details: draft.details, price: draft.price, currency: draft.currency, category: draft.category,
      condition: draft.condition, city: draft.city, area: draft.area, payments: draft.payments, offers: draft.offers, ships: draft.ships,
      kind: draft.kind, rates: draft.rates, after: draft.after, soon: draft.soon});
    let failed = 0;
    for (const p of photos) { try { await M.addPhoto(r.id, p.split(",")[1]); } catch { failed++; } }
    let why = failed ? "a photo didn't go up." : "";
    if (video) { try { await M.addVideo(r.id, video); } catch (e) { why = "the video didn't go up: " + e.message; } }
    toast(why ? "Posted, but " + why : "Posted. It's live on ListHawk for 30 days.");
    $("bList").replaceChildren();   // so Browse shows it at once
    onPosted(r.id);
  } catch (e) { toast(e.message); }
}

// Saves changes to a listing that is already up. True when it worked.
export async function saveEdit(draft, photos, video) {
  if (!(await needAccount(null, "Sign in to change your listing."))) return false;
  try {
    await M.update(draft.editing, {title: draft.title, details: draft.details, price: draft.price, currency: draft.currency, category: draft.category, condition: draft.condition, city: draft.city,
      area: draft.area, payments: draft.payments, offers: draft.offers, ships: draft.ships, rates: draft.rates, after: draft.after, soon: draft.soon});
  } catch (e) { toast(e.message); return false; }
  let why = "";
  for (const p of photos) { try { await M.addPhoto(draft.editing, p.split(",")[1]); } catch (e) { why = "a photo didn't go up: " + e.message; } }
  if (video) { try { await M.addVideo(draft.editing, video); } catch (e) { why = "the video didn't go up: " + e.message; } }
  toast(why ? "Saved, but " + why : "Saved. Everyone sees the new version."); $("bList").replaceChildren();
  return true;
}

export function signOutLocal() { if (M) M.signOut(); me = null; }
