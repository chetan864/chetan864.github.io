// ListHawk demo mode (?demo=1): a pretend marketplace that lives in this page only, so you can try
// Browse, posting and Messages before the real server is set up. Nothing is saved or sent anywhere.
import {hide} from "./core.js?b=050";

const DAY = 86400000;
const now = () => Date.now();
let seq = 0;
const id = () => (++seq).toString(16).padStart(24, "0");
const users = {u_you: {nickname: "", city: "Hyderabad"}, u_asha: {nickname: "Asha", city: "Hyderabad"}, u_ravi: {nickname: "Ravi", city: "Hyderabad"}};
const sample = [
  ["u_ravi", "Bosch impact drill with 12 bits", "Bought two years ago and used about ten times. Case and bits included.", 150, "tools", "Like new", "Gachibowli", {kind: "rent", rates: {day: 150, month: 1200}, after: "back"}],
  ["u_asha", "Small tiller for a kitchen garden", "Petrol, 5 HP, serviced in October. You need a car or an auto to carry it.", 700, "tools", "Small marks", "Shamshabad", {kind: "rent", rates: {day: 700, month: 9000}, after: "buy", soon: "week"}],
  ["u_ravi", "Wheelchair for two weeks", "For my grandfather's visit, from 3 January.", 1000, "other", "", "Madhapur", {kind: "want", soon: "week"}],
  ["u_asha", "Study desk, 120 x 60 cm", "Solid wood, two drawers, four years old. Small scratch on the top.", 2500, "furniture", "Good", "Kondapur"],
  ["u_ravi", "Hero Sprint cycle, 26 inch", "Barely used, new tyres last month. Lock included.", 3200, "vehicles", "Like new", "Gachibowli"],
  ["u_asha", "Prestige pressure cooker, 5 L", "Works well, new gasket.", 600, "home", "Good", "Madhapur"],
  ["u_ravi", "Room for rent near Hitech City", "Single room in a shared flat, 2 minutes to the metro. Working professionals only.", 9000, "housing", "", "Hitech City"],
  ["u_asha", "Kids' story books, set of 20", "English and Telugu, ages 4 to 8.", 0, "free", "", "Kondapur"],
];
const listings = sample.map(([u, t, d, p, c, cond, area, more], i) => ({id: id(), user_id: u, title: t, details: d, price: p, currency: "INR", category: c,
  condition: cond, city: "Hyderabad", area, payments: ["Cash", "UPI"], offers: true, ships: false, status: "active",
  kind: "sell", rates: {}, after: "", soon: "", photos: [], video: "", ...more,
  created: now() - (i + 1) * 3 * 3600_000, expires: now() + 25 * DAY}));
for (const l of listings) { l.sort_at = l.created; l.featured_until = 0; l.views = 0; }
listings[4].featured_until = now() + 5 * DAY;          // a sample paid Featured listing
users.u_ravi.pro_until = now() + 20 * DAY; users.u_ravi.shop = "s_00000000000000a1";
const threads = [], messages = [], videos = {};
let signedIn = false, profiled = false;
const plan = {pro_until: 0, boosts_used: 0};
const PLANS = {on: true, currency: /^Asia\/(Kolkata|Calcutta)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? "INR" : "USD", env: "sandbox", token: "", freeActive: 5, proActive: 50, proBoosts: 4, items: [
  {kind: "boost", label: "Boost to top", inr: 149, usd: 2.99, listing: true}, {kind: "feature7", label: "Featured for 7 days", inr: 199, usd: 3.99, listing: true},
  {kind: "feature30", label: "Featured for 30 days", inr: 499, usd: 9.99, listing: true}, {kind: "rent90", label: "Rent listing for 90 days", inr: 199, usd: 3.99, listing: true, keep: 90}, {kind: "rent365", label: "Rent listing for a year", inr: 599, usd: 9.99, listing: true, keep: 365}, {kind: "pro_month", label: "ListHawk Pro, monthly", inr: 499, usd: 9.99, pro: true},
  {kind: "pro_year", label: "ListHawk Pro, yearly", inr: 4999, usd: 99, pro: true}]};
users.u_you.pro_until = 0; users.u_you.shop = "s_00000000000000b2";

const pub = l => { const s = users[l.user_id]; const pro = (s.pro_until || 0) > now(); const mine = l.user_id === "u_you";
  return {...l, featured: l.featured_until > now(), featuredUntil: l.featured_until > now() ? l.featured_until : null,
    seller: {nickname: s.nickname || "You", since: now() - 40 * DAY, pro, shop: pro ? s.shop : null}, mine,
    stats: mine && pro ? {views: l.views, chats: threads.filter(t => t.listing_id === l.id).length} : undefined}; };
const planOut = () => { const pro = users.u_you.pro_until > now();
  return {pro, proUntil: pro ? users.u_you.pro_until : null, shop: pro ? users.u_you.shop : null, boostsLeft: pro ? 4 - plan.boosts_used : 0, canManage: false}; };
const ok = d => new Response(JSON.stringify(d), {status: 200});
const err = (s, m) => new Response(JSON.stringify({error: m}), {status: s});

export async function demoFetch(url, opts = {}) {
  const u = new URL(url);
  const p = u.pathname, m = opts.method || "GET";
  const b = opts.body ? JSON.parse(opts.body) : {};
  await new Promise(r => setTimeout(r, 150));
  if (p === "/auth/google") { signedIn = true; return ok({token: "demo", needsProfile: !profiled, admin: false}); }
  if (p === "/me" && m === "GET") return ok({user: profiled ? {...users.u_you, since: now()} : null, needsProfile: !profiled, admin: false, rulesDue: false, plan: profiled ? planOut() : null});
  if (p === "/plans") return ok(PLANS);
  if (p === "/checkout") {
    if (!signedIn) return err(401, "Sign in first.");
    if (b.kind.startsWith("pro") && users.u_you.pro_until > now()) return err(409, "You already have ListHawk Pro.");
    return ok({priceId: "demo", customData: {t: "demo"}});
  }
  if (p === "/demo/pay") {
    if (b.kind.startsWith("pro")) { users.u_you.pro_until = now() + (b.kind === "pro_year" ? 365 : 30) * DAY; plan.boosts_used = 0; return ok({ok: true}); }
    const l = listings.find(x => x.id === b.listingId);
    if (l && b.kind.startsWith("rent")) { l.status = "active"; l.expires = Math.max(l.expires, now()) + (b.kind === "rent90" ? 90 : 365) * DAY; }
    else if (l) { l.sort_at = now(); if (b.kind !== "boost") l.featured_until = Math.max(l.featured_until, now()) + (b.kind === "feature7" ? 7 : 30) * DAY; }
    return ok({ok: true});
  }
  if (p === "/me/billing") return err(409, "The demo has no billing page. In the real app this opens Paddle's page to manage or cancel Pro.");
  let sm = p.match(/^\/shops\/(s_\w+)$/);
  if (sm) { const uid = Object.keys(users).find(k => users[k].shop === sm[1] && users[k].pro_until > now());
    if (!uid) return err(404, "This shop isn't open any more.");
    return ok({shop: {nickname: users[uid].nickname || "You", city: users[uid].city, since: now() - 40 * DAY},
      listings: listings.filter(l => l.user_id === uid && l.status === "active").map(pub)}); }
  sm = p.match(/^\/listings\/(\w+)\/boost$/);
  if (sm) { if (!(users.u_you.pro_until > now())) return err(403, "Free boosts come with ListHawk Pro.");
    if (plan.boosts_used >= 4) return err(409, "You've used your 4 Pro boosts for this month.");
    const l = listings.find(x => x.id === sm[1]); l.sort_at = now(); plan.boosts_used++; return ok({ok: true, boostsLeft: 4 - plan.boosts_used}); }
  if (p === "/me" && m === "POST") {
    if (!profiled && b.adult !== true) return err(400, "ListHawk is for people aged 18 and over.");
    users.u_you.nickname = String(b.nickname || users.u_you.nickname || "You").slice(0, 24); users.u_you.city = b.city || users.u_you.city; profiled = true;
    return ok({user: users.u_you});
  }
  if (p === "/me" && m === "DELETE") { profiled = false; signedIn = false; for (let i = listings.length - 1; i >= 0; i--) if (listings[i].user_id === "u_you") listings.splice(i, 1); return ok({deleted: true}); }
  if (p === "/me/export") return ok({app: "ListHawk (demo)", profile: users.u_you, listings: listings.filter(l => l.user_id === "u_you")});
  if (p === "/listings" && m === "GET") {
    const city = (u.searchParams.get("city") || "").toLowerCase(), q = (u.searchParams.get("q") || "").toLowerCase(), cat = u.searchParams.get("cat"), kind = u.searchParams.get("kind");
    const rows = listings.filter(l => l.status === "active" && (!city || l.city.toLowerCase() === city) && (!cat || l.category === cat) && (!kind || l.kind === kind)
      && (!q || (l.title + " " + l.details).toLowerCase().includes(q))).sort((a, b2) => b2.sort_at - a.sort_at);
    const feat = rows.filter(l => l.featured_until > now()).slice(0, 3);
    return ok({featured: feat.map(pub), listings: rows.filter(l => !feat.includes(l)).map(pub), next: null});
  }
  if (p === "/listings" && m === "POST") {
    if (!signedIn) return err(401, "Sign in first.");
    const cap = users.u_you.pro_until > now() ? 50 : 5;
    if (listings.filter(l => l.user_id === "u_you" && l.status === "active").length >= cap)
      return err(409, cap === 5 ? "A free account shows up to 5 listings at once. Mark one as sold first, or get ListHawk Pro to show up to 50." : "ListHawk Pro shows up to 50 listings at once. Mark one as sold first.");
    const rates = {}; for (const k of ["day", "month", "year"]) if (b.kind === "rent" && Number(b.rates?.[k]) > 0) rates[k] = Number(b.rates[k]);
    if (b.kind === "rent" && !Object.keys(rates).length) return err(400, "Add the rent for a day, a month or a year.");
    const l = {id: id(), user_id: "u_you", kind: b.kind || "sell", rates, after: b.after || "", soon: b.soon || "", photos: [], video: "", title: hide(b.title), details: hide(b.details), price: b.price === "" ? null : Number(b.price), currency: b.currency,
      category: b.category, condition: b.condition, city: b.city, area: hide(b.area), payments: b.payments, offers: !!b.offers, ships: !!b.ships,
      status: "active", created: now(), expires: now() + 30 * DAY, sort_at: now(), featured_until: 0, views: 0};
    listings.unshift(l); return ok({id: l.id, listing: pub(l)});
  }
  if (p === "/my/listings") return ok({listings: listings.filter(l => l.user_id === "u_you").map(pub)});
  let mm = p.match(/^\/listings\/(\w+)\/photos$/);
  if (mm) { const l = listings.find(x => x.id === mm[1]); l.photos.push("data:image/jpeg;base64," + b.jpeg); return ok({photo: "demo"}); }
  mm = p.match(/^\/listings\/(\w+)\/video$/);
  if (mm) { const v = id(); videos[v] = b.data; listings.find(x => x.id === mm[1]).video = "/videos/" + v; return ok({video: v}); }
  mm = p.match(/^\/videos\/(\w+)$/);
  if (mm && m === "DELETE") { for (const l of listings) if (l.video === p) l.video = ""; return ok({deleted: true}); }
  if (mm) return ok({type: atob(videos[mm[1]].slice(0, 16)).slice(4, 8) === "ftyp" ? "video/mp4" : "video/webm", data: videos[mm[1]]});
  mm = p.match(/^\/listings\/(\w+)$/);
  if (mm) {
    const l = listings.find(x => x.id === mm[1]);
    if (!l) return err(404, "This listing isn't available any more.");
    if (m === "GET") { if (l.user_id !== "u_you") l.views++; return ok({listing: pub(l)}); }
    if (m === "DELETE") { listings.splice(listings.indexOf(l), 1); return ok({deleted: true}); }
    if (b.title != null) { const rates = {}; for (const k of ["day", "month", "year"]) if (Number(b.rates?.[k]) > 0) rates[k] = Number(b.rates[k]);
      Object.assign(l, {title: hide(b.title), details: hide(b.details), price: b.price === "" ? null : Number(b.price), category: b.category, condition: b.condition, city: b.city, area: hide(b.area), payments: b.payments, offers: !!b.offers, ships: !!b.ships, rates, after: b.after, soon: b.soon}); }
    if (b.status) l.status = b.status;
    if (b.renew) { l.status = "active"; l.expires = now() + 30 * DAY; }
    return ok({ok: true});
  }
  const add = (t, from, body) => { messages.push({id: id(), thread_id: t.id, from, body: hide(body), created: now()}); t.updated = now(); };
  const view = t => ok({thread: {id: t.id, listingId: t.listing_id, title: t.title, kind: t.kind, role: t.role, canShare: messages.some(x => x.thread_id === t.id && x.from !== "me"), with: t.with, otherId: "u_other"},
    messages: messages.filter(x => x.thread_id === t.id).map(x => ({id: x.id, mine: x.from === "me", body: x.body, hidden: false, created: x.created}))});
  if (p === "/threads" && m === "POST") {
    const l = listings.find(x => x.id === b.listingId);
    let t = threads.find(x => x.listing_id === l.id);
    if (!t) { t = {id: id(), listing_id: l.id, title: l.title, kind: l.kind, role: "buying", with: users[l.user_id].nickname, updated: now()}; threads.unshift(t); }
    add(t, "me", b.body);
    setTimeout(() => add(t, "them", l.kind === "want" ? "Yes please. Can I see it tomorrow evening?" : "Yes, it's available. I can show it this Saturday morning near the metro station."), 4000);
    return ok({threadId: t.id});
  }
  if (p === "/threads") return ok({threads: threads.map(t => { const last = messages.filter(x => x.thread_id === t.id).pop();
    return {id: t.id, listingId: t.listing_id, title: t.title, kind: t.kind, role: t.role, with: t.with, last: last ? last.body : "", lastFromMe: last && last.from === "me", updated: t.updated}; })});
  mm = p.match(/^\/threads\/(\w+)$/);
  if (mm) { const t = threads.find(x => x.id === mm[1]); if (!t) return err(404, "Conversation not found."); if (m === "POST") { if (b.phone != null) { if (!/^\+?\d{8,15}$/.test(String(b.phone).replace(/[ ().-]/g, ""))) return err(400, "Type your phone number, with the country code if it isn't Indian."); messages.push({id: id(), thread_id: t.id, from: "me", body: "My phone number: " + b.phone, created: now()}); t.updated = now(); } else add(t, "me", b.body); } return view(t); }
  if (p === "/reports") return ok({ref: "DEMO1234", hidden: false, message: "Thanks. Your report is in, and the ListHawk owner checks reports within 7 days. (Demo: nothing was sent.)"});
  if (p === "/blocks") return ok({blocked: m === "GET" ? [] : true});
  return err(404, "Not in the demo.");
}
