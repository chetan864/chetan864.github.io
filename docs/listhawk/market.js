// ListHawk marketplace screens: Browse, one listing, Messages, sign-up, your account and the owner's review queue.
// Everything shown here goes in with textContent, so nothing in a listing or message can run as code.
import {CATEGORIES, SAFE_TIPS, categoryOf, formatPrice, safetyCheck} from "./core.js?b=020";
import {Market, googleButton} from "./api.js?b=020";
import {$, h, toast, ago, download, twoTap} from "./ui.js?b=020";

const REASONS = [["scam", "Looks like a scam"], ["prohibited", "Something that isn't allowed"], ["offensive", "Rude, hateful or threatening"],
  ["sexual", "Sexual content or nudity"], ["private_info", "Shares someone's private details or photos"], ["spam", "Spam or a repeat post"], ["other", "Something else"]];
const RULES_SHORT = [
  "Be 18 or older, and post only things you own and may sell.",
  "No weapons, drugs, wildlife, medicines, fakes, adult services, stolen goods or anything illegal in India.",
  "Be honest about the item and the price. No scams, spam or repeat posts.",
  "Be polite. No threats, hate, or other people's private details or photos.",
  "Breaking the rules can get a listing removed or an account closed, and illegal posts may be reported to the authorities.",
];

let M = null, app = null, me = null, demo = false;
let browseState = {city: "", q: "", cat: "", next: null};
let currentThread = null, pollTimer = null, afterProfile = null;

export async function initMarket(ctx) {
  app = ctx; // {go, back, persist, state, addToShortlist, onSignedChange}
  let cfg = {};
  demo = new URLSearchParams(location.search).has("demo");
  if (demo) {
    const {demoFetch} = await import("./demo.js?b=020");
    M = new Market({apiBase: "https://demo.invalid", googleClientId: "demo.apps.googleusercontent.com", phoneSignIn: true, grievanceName: "Demo", grievanceEmail: "demo@example.invalid"}, demoFetch);
    M.setToken = t => { M.token = t || ""; }; M.token = "";
    document.querySelector("main").prepend(h("div", {cls: "card note small", role: "note"},
      h("b", {text: "Demo marketplace. "}), "Sample listings that live only in this page. Nothing you post or send leaves your phone, and it's gone when you reload. ",
      h("a", {href: location.pathname, text: "Leave the demo"})));
  } else {
    try { cfg = await (await fetch("config.json", {cache: "no-store"})).json(); } catch { cfg = {}; }
    M = new Market(cfg);
  }
  $("mkOff").hidden = M.on; $("bForm").hidden = !M.on;
  $("postBtn").hidden = !M.on;
  if (M.on) $("sellNote").textContent = "Post it on ListHawk, or copy the text for any other site. ListHawk never posts to other sites for you.";
  for (const ul of document.querySelectorAll(".safe-tips")) ul.replaceChildren(...SAFE_TIPS.map(t => h("li", {text: t})));
  $("pRules").replaceChildren(h("b", {text: "The ListHawk rules, in short"}), h("ul", {cls: "tips"}, RULES_SHORT.map(t => h("li", {text: t}))));
  setupBrowse(); setupThread(); setupProfile();
  $("signInTop").addEventListener("click", () => app.go("mine"));
  updateTop();
  if (M.on && M.signedIn) { try { await loadMe(); } catch { /* offline: try later */ } }
  if (M.on) checkUnread();
  return M;
}
export const marketOn = () => !!(M && M.on);
export function updateTop() { if (M) $("signInTop").hidden = !M.on || M.signedIn; }

async function loadMe() {
  me = await M.refreshMe();
  if (me && me.user && me.user.city && !browseState.city) browseState.city = me.user.city;
  return me;
}

// ---------- sign-in: Google, or a code texted to an Indian mobile number ----------
function signInBox(after, why) {
  const done = async d => {
    await loadMe();
    app.onSignedChange();
    if (d.needsProfile || (me && me.rulesDue)) { afterProfile = after; showProfile(); }
    else { toast("Signed in."); after && after(); }
  };
  const onCredential = async credential => { try { await done(await M.signIn(credential)); } catch (e) { toast(e.message); } };
  const box = h("div", {cls: "signin"}, h("p", {cls: "small", text: why || "Sign in to post and send messages."}));
  if (M.googleOn) {
    const g = h("div", {cls: "gbtn"});
    box.append(g);
    if (demo) g.append(h("button", {type: "button", cls: "btn ghost", on: {click: () => onCredential("demo")}}, "Sign in with Google (demo)"));
    else googleButton(g, M.clientId, onCredential).catch(e => { g.textContent = e.message; });
  }
  if (M.phoneOn) {
    if (M.googleOn) box.append(h("p", {cls: "or", text: "or use your mobile number"}));
    const phone = h("input", {type: "tel", inputmode: "tel", autocomplete: "tel-national", maxlength: "14", placeholder: "10-digit mobile number", "aria-label": "Mobile number"});
    const code = h("input", {type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6", placeholder: "6-digit code", "aria-label": "Code from the text"});
    const codeRow = h("div", {hidden: true}, h("label", {text: "Code from the text"}), code,
      h("button", {type: "button", cls: "btn", on: {click: async () => {
        try { await done(await M.phoneVerify(phone.value, code.value)); } catch (e) { toast(e.message); }
      }}}, "Sign in"));
    const note = h("p", {cls: "hint"});
    const send = h("button", {type: "button", cls: "btn ghost", on: {click: async () => {
      try {
        const r = await M.phoneStart(phone.value);
        codeRow.hidden = false; send.textContent = "Send a new code";
        note.textContent = `We texted a code to ${r.to}. It works for 10 minutes.` + (r.demoCode ? ` Demo code: ${r.demoCode}.` : "");
        code.focus();
      } catch (e) { toast(e.message); }
    }}}, "Text me a code");
    box.append(h("div", {cls: "phone-row"}, h("span", {cls: "cc", text: "+91"}), phone), send, note, codeRow);
  }
  box.append(h("p", {cls: "muted small", text: "ListHawk keeps only a scrambled id from your Google account or number, never your email, name, photo or phone number."}));
  return box;
}

async function needAccount(after, why, container) {
  if (!M.on) return false;
  if (M.signedIn && !me) { try { await loadMe(); } catch (e) { toast(e.message); return false; } }
  if (M.signedIn && me && !me.needsProfile && !me.rulesDue) return true;
  if (M.signedIn && me && (me.needsProfile || me.rulesDue)) { afterProfile = after; showProfile(); return false; }
  if (container) container.replaceChildren(signInBox(after, why));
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
  const draw = () => $("bCats").replaceChildren(...cats.map(c => h("button", {type: "button", cls: "chip", role: "radio",
    "aria-checked": String(browseState.cat === c.id), on: {click: () => { browseState.cat = c.id; draw(); search(); }}}, `${c.icon} ${c.label}`)));
  draw();
  $("bForm").addEventListener("submit", e => { e.preventDefault(); search(); });
  $("bMore").addEventListener("click", () => search(true));
}

export function renderBrowse() {
  if (!M || !M.on) return;
  if (!$("bCity").value) $("bCity").value = browseState.city || app.state.settings.city || "";
  if ($("bCity").value && !$("bList").childElementCount) search();
  else if (!$("bCity").value) $("bList").replaceChildren(h("div", {cls: "empty"}, h("span", {"aria-hidden": "true", text: "📍"}), "Type your city to see what's for sale near you."));
}

async function search(more = false) {
  const city = $("bCity").value.trim();
  if (!city) { toast("Type your city first."); $("bCity").focus(); return; }
  if (city !== app.state.settings.city) { app.state.settings.city = city; app.persist(); }
  browseState = {...browseState, city, q: $("bQ").value.trim()};
  if (!more) { browseState.next = null; $("bList").replaceChildren(h("p", {cls: "muted pad", text: "Looking…"})); }
  try {
    const r = await M.browse({city, q: browseState.q, cat: browseState.cat, before: more ? browseState.next : null});
    const cards = r.listings.map(resultCard);
    if (more) $("bList").append(...cards);
    else $("bList").replaceChildren(...(cards.length ? cards : [h("div", {cls: "empty"}, h("span", {"aria-hidden": "true", text: "🔎"}),
      `Nothing ${browseState.q ? "matching that " : ""}in ${city} yet. Try another word, or be the first to post on the Sell tab.`)]));
    browseState.next = r.next; $("bMore").hidden = !r.next;
  } catch (e) { $("bList").replaceChildren(h("div", {cls: "empty", text: e.message})); }
}

function resultCard(l) {
  const cat = categoryOf(l.category);
  const price = formatPrice(l.price, l.currency, l.category);
  return h("button", {type: "button", cls: "result", on: {click: () => openListing(l.id, l)}},
    h("span", {cls: "ico", "aria-hidden": "true", text: cat.icon}),
    h("span", {}, h("b", {text: l.title}), price ? h("span", {cls: "price", text: price}) : null,
      h("span", {cls: "sub", text: [l.area, ago(l.created)].filter(Boolean).join(" · ")})));
}

// ---------- One listing ----------
export async function openListing(id, preview) {
  app.go("listing");
  if (preview) drawListing(preview);
  else $("lvCard").replaceChildren(h("p", {cls: "muted", text: "Loading…"}));
  try { drawListing((await M.listing(id)).listing); }
  catch (e) { $("lvCard").replaceChildren(h("div", {cls: "empty card", text: e.message})); $("lvActions").replaceChildren(); $("lvFlags").replaceChildren(); }
}

function drawListing(l) {
  $("lvCard").replaceChildren(app.listingCard({...l, showContact: true}, {showContact: true}),
    h("p", {cls: "muted small pad", text: `Posted by ${l.seller.nickname} · ${ago(l.created)}${l.status === "sold" ? " · Sold" : ""}`}));
  const check = safetyCheck(`${l.title}\n${l.details}`, {});
  $("lvFlags").replaceChildren(...(check.flags.filter(f => f.level !== "low").length ? [h("div", {cls: "risk " + check.level},
    h("h2", {text: check.level === "high" ? "Be very careful with this one" : "A few things to check"}),
    check.flags.filter(f => f.level !== "low").map(f => h("div", {cls: "flag"}, h("b", {text: f.label}), h("span", {cls: "small", text: f.why}))))] : []));
  const acts = $("lvActions");
  if (l.mine) { acts.replaceChildren(h("p", {text: "This is your listing. Manage it under Mine."}), h("button", {type: "button", cls: "btn ghost", on: {click: () => app.go("mine")}}, "Go to Mine")); return; }
  const ta = h("textarea", {rows: "3", maxlength: "1000", "aria-label": "Message to the seller"});
  ta.value = "Hi, is this still available?";
  const area = h("div");
  const text = ta.value;
  const doSend = async () => {
    try { const r = await M.startThread(l.id, ta.value || text); toast("Sent. Replies show up in Messages."); openThread(r.threadId); }
    catch (e) { toast(e.message); }
  };
  const send = h("button", {type: "button", cls: "btn", on: {click: async () => {
    if (!(await needAccount(doSend, "Sign in to message the seller.", area))) return;
    doSend();
  }}}, "Message the seller");
  const save = h("button", {type: "button", cls: "btn ghost", on: {click: () => {
    app.addToShortlist({title: l.title, price: l.price == null ? "" : String(l.price), currency: l.currency,
      link: `${location.origin}${location.pathname}#listing=${l.id}`, notes: l.area ? `Pickup: ${l.area}, ${l.city}` : l.city});
    toast("Saved to your shortlist.");
  }}}, "Save to shortlist");
  const reportBox = h("div");
  const report = h("button", {type: "button", cls: "btn text", on: {click: () => reportForm(reportBox, "listing", l.id)}}, "Report this listing");
  acts.replaceChildren(l.status === "sold" ? h("p", {cls: "muted", text: "The seller marked this as sold."}) : h("div", {},
    h("label", {text: "Your message"}), ta, h("p", {cls: "hint", text: "Phone numbers and emails are hidden, for both of you."}), send, area), save, report, reportBox);
}

async function reportForm(box, type, id) {
  if (!(await needAccount(null, "Sign in to report. It helps us stop people abusing reports.", box))) return;
  const sel = h("select", {"aria-label": "Reason"}, REASONS.map(([v, t]) => h("option", {value: v, text: t})));
  const note = h("textarea", {rows: "2", maxlength: "300", placeholder: "Anything that helps us check (optional)"});
  box.replaceChildren(h("div", {cls: "report-form"}, h("label", {text: "What's wrong?"}), sel, note,
    h("button", {type: "button", cls: "btn", on: {click: async () => {
      try { const r = await M.report(type, id, sel.value, note.value); box.replaceChildren(h("p", {cls: "small", text: `${r.message} Reference: ${r.ref}.`})); }
      catch (e) { toast(e.message); }
    }}}, "Send report")));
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
      h("span", {}, h("b", {text: t.title}), h("span", {cls: "sub", text: `${t.role === "selling" ? "Buyer" : "Seller"}: ${t.with} · ${ago(t.updated)}`}),
        h("span", {cls: "sub", text: (t.lastFromMe ? "You: " : "") + t.last.slice(0, 80)})))) :
      [h("div", {cls: "empty"}, h("span", {"aria-hidden": "true", text: "💬"}), "No messages yet. Message a seller from any listing.")]));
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
  $("tSend").addEventListener("click", async () => {
    if (!currentThread) return;
    const text = $("tMsg").value.trim();
    if (!text) return;
    try { drawThread(await M.send(currentThread.id, text)); $("tMsg").value = ""; }
    catch (e) { toast(e.message); }
  });
  $("tOpen").addEventListener("click", () => currentThread && openListing(currentThread.listingId));
  twoTap($("tBlock"), "Block", "Tap again to block", async () => {
    if (!currentThread) return;
    try { await M.block(currentThread.otherId); toast(`${currentThread.with} can't message you any more.`); stopPolling(); app.go("inbox"); }
    catch (e) { toast(e.message); }
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkUnread(); });
}

export async function openThread(id) {
  app.go("thread");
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
  $("tWith").textContent = `${d.thread.role === "selling" ? "Buyer" : "Seller"}: ${d.thread.with}`;
  const box = $("msgList");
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

// ---------- Mine: account, posted listings, owner's queue ----------
export async function renderAccount() {
  const card = $("acctCard");
  if (!M || !M.on) { card.hidden = true; $("mkMine").replaceChildren(); $("adminCard").replaceChildren(); $("draftsH").hidden = true; return; }
  card.hidden = false; $("draftsH").hidden = false;
  if (!M.signedIn) { card.replaceChildren(h("h2", {text: "Your ListHawk account"}), signInBox(() => app.go("mine"), "Sign in to post on ListHawk and see your listings and messages.")); $("mkMine").replaceChildren(); $("adminCard").replaceChildren(); return; }
  if (!me) { try { await loadMe(); } catch (e) { card.replaceChildren(h("p", {text: e.message})); return; } }
  if (!me || me.needsProfile) { card.replaceChildren(h("h2", {text: "Finish your profile"}), h("button", {type: "button", cls: "btn", on: {click: showProfile}}, "Finish profile")); return; }
  const exportBtn = h("button", {type: "button", cls: "btn ghost", on: {click: async () => {
    try { download("listhawk-account.json", JSON.stringify(await M.exportData(), null, 2)); } catch (e) { toast(e.message); } }}}, "Download my ListHawk data");
  const delBtn = h("button", {type: "button", cls: "btn danger"});
  twoTap(delBtn, "Delete my ListHawk account", "Tap again: delete my account and posts", async () => {
    try { await M.deleteAccount(); M.signOut(); me = null; app.onSignedChange(); renderAccount(); toast("Your account, listings and messages are deleted."); }
    catch (e) { toast(e.message); }
  });
  card.replaceChildren(h("h2", {text: `Signed in as ${me.user.nickname}`}), h("p", {cls: "muted small", text: me.user.city ? `City: ${me.user.city}` : ""}),
    h("div", {cls: "actions"},
      h("button", {type: "button", cls: "btn ghost", on: {click: showProfile}}, "Edit name and city"),
      exportBtn,
      h("button", {type: "button", cls: "btn text", on: {click: () => { M.signOut(); me = null; app.onSignedChange(); renderAccount(); toast("Signed out."); }}}, "Sign out"),
      delBtn),
    h("p", {cls: "muted small", text: "Deleting your account removes your listings and messages at once. A small record (a scrambled id, your nickname and dates) stays 180 days because India's IT Rules ask for it."}));
  renderMyPosted();
  if (me.admin) renderQueue(); else $("adminCard").replaceChildren();
}

async function renderMyPosted() {
  const box = $("mkMine");
  try {
    const {listings} = await M.myListings();
    if (!listings.length) { box.replaceChildren(h("div", {cls: "empty card"}, h("span", {"aria-hidden": "true", text: "🏷️"}), "Nothing posted on ListHawk yet. Write a listing on the Sell tab and tap Post on ListHawk.")); return; }
    box.replaceChildren(...listings.map(l => {
      const price = formatPrice(l.price, l.currency, l.category);
      const label = {active: "On ListHawk", sold: "Sold", hidden: "Being checked", expired: "Ended"}[l.status] || l.status;
      const daysLeft = Math.ceil((l.expires - Date.now()) / 86400000);
      const del = h("button", {type: "button", cls: "del"});
      twoTap(del, "Delete", "Tap again", async () => { try { await M.remove(l.id); toast("Deleted from ListHawk."); renderMyPosted(); } catch (e) { toast(e.message); } });
      const act = async change => { try { await M.update(l.id, change); renderMyPosted(); } catch (e) { toast(e.message); } };
      return h("div", {cls: "item"},
        h("div", {cls: "between"}, h("h3", {}, `${categoryOf(l.category).icon} ${l.title}`), h("span", {cls: "badge", text: label})),
        price ? h("div", {cls: "price", text: price}) : null,
        h("div", {cls: "small muted", text: l.status === "active" ? `Ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"} · ${l.city}` : l.city}),
        h("div", {cls: "tools"},
          l.status === "active" ? h("button", {type: "button", on: {click: () => openListing(l.id, l)}}, "View") : null,
          l.status === "active" ? h("button", {type: "button", on: {click: () => act({status: "sold"})}}, "Mark sold") : null,
          l.status === "sold" ? h("button", {type: "button", on: {click: () => act({status: "active"})}}, "Mark for sale") : null,
          (l.status === "expired" || (l.status === "active" && daysLeft <= 5)) ? h("button", {type: "button", on: {click: () => act({renew: true})}}, "Renew 30 days") : null,
          del));
    }));
  } catch (e) { box.replaceChildren(h("div", {cls: "empty", text: e.message})); }
}

async function renderQueue() {
  const card = $("adminCard");
  try {
    const {items} = await M.queue();
    const rows = items.map(it => {
      const overdue = Date.now() > it.due;
      const act = async action => { try { await M.act(it.type, it.id, action, ""); toast("Done."); renderQueue(); } catch (e) { toast(e.message); } };
      return h("div", {cls: "queue-item"},
        h("b", {text: `${it.type} · ${REASONS.find(r => r[0] === it.reason)?.[1] || it.reason} · ${it.reports} report${it.reports > 1 ? "s" : ""}`}),
        h("div", {cls: "small " + (overdue ? "warnline" : "muted"), text: `First reported ${ago(it.first)}. Decide by ${new Date(it.due).toLocaleDateString()}. Now: ${it.status}.`}),
        h("pre", {text: it.preview}), it.notes ? h("div", {cls: "small muted", text: "Notes: " + it.notes}) : null,
        h("div", {cls: "tools"},
          h("button", {type: "button", cls: "del", on: {click: () => act("remove")}}, "Remove"),
          h("button", {type: "button", on: {click: () => act("dismiss")}}, "Keep it up"),
          h("button", {type: "button", cls: "del", on: {click: () => act("ban")}}, "Remove and close account")));
    });
    card.replaceChildren(h("div", {cls: "card"}, h("h2", {text: "Reports to review"}),
      h("p", {cls: "muted small", text: "India's IT Rules ask for a decision within 7 days. Sexual content and other people's private details are hidden as soon as they're reported."}),
      ...(rows.length ? rows : [h("p", {text: "Nothing to review."})])));
  } catch (e) { card.replaceChildren(h("div", {cls: "card", text: e.message})); }
}

// ---------- posting from the Sell tab ----------
export async function postDraft(draft, onPosted) {
  const ok = await needAccount(() => postDraft(draft, onPosted), "Sign in to post your listing on ListHawk.");
  if (!ok) return;
  if (!String(draft.city || "").trim()) { toast("Add your city so nearby buyers find it."); $("fCity").focus(); return; }
  try {
    const r = await M.post({title: draft.title, details: draft.details, price: draft.price, currency: draft.currency, category: draft.category,
      condition: draft.condition, city: draft.city, area: draft.area, payments: draft.payments, offers: draft.offers, ships: draft.ships});
    toast("Posted. It's live on ListHawk for 30 days.");
    onPosted(r.id);
  } catch (e) { toast(e.message); }
}

export function signOutLocal() { if (M) M.signOut(); me = null; }
