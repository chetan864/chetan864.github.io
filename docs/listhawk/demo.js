// ListHawk demo mode (?demo=1): a pretend marketplace that lives in this page only, so you can try
// Browse, posting and Messages before the real server is set up. Nothing is saved or sent anywhere.
import {hide} from "./core.js?b=020";

const DAY = 86400000;
const now = () => Date.now();
let seq = 0;
const id = () => (++seq).toString(16).padStart(24, "0");
const users = {u_you: {nickname: "", city: "Hyderabad"}, u_asha: {nickname: "Asha", city: "Hyderabad"}, u_ravi: {nickname: "Ravi", city: "Hyderabad"}};
const sample = [
  ["u_asha", "Study desk, 120 x 60 cm", "Solid wood, two drawers, four years old. Small scratch on the top.", 2500, "furniture", "Good", "Kondapur"],
  ["u_ravi", "Hero Sprint cycle, 26 inch", "Barely used, new tyres last month. Lock included.", 3200, "vehicles", "Like new", "Gachibowli"],
  ["u_asha", "Prestige pressure cooker, 5 L", "Works well, new gasket.", 600, "home", "Good", "Madhapur"],
  ["u_ravi", "Room for rent near Hitech City", "Single room in a shared flat, 2 minutes to the metro. Working professionals only.", 9000, "housing", "", "Hitech City"],
  ["u_asha", "Kids' story books, set of 20", "English and Telugu, ages 4 to 8.", 0, "free", "", "Kondapur"],
];
const listings = sample.map(([u, t, d, p, c, cond, area], i) => ({id: id(), user_id: u, title: t, details: d, price: p, currency: "INR", category: c,
  condition: cond, city: "Hyderabad", area, payments: ["Cash", "UPI"], offers: true, ships: false, status: "active",
  created: now() - (i + 1) * 3 * 3600_000, expires: now() + 25 * DAY}));
const threads = [], messages = [];
let signedIn = false, profiled = false;

const pub = l => ({...l, seller: {nickname: users[l.user_id].nickname || "You", since: now() - 40 * DAY}, mine: l.user_id === "u_you"});
const ok = d => new Response(JSON.stringify(d), {status: 200});
const err = (s, m) => new Response(JSON.stringify({error: m}), {status: s});

export async function demoFetch(url, opts = {}) {
  const u = new URL(url);
  const p = u.pathname, m = opts.method || "GET";
  const b = opts.body ? JSON.parse(opts.body) : {};
  await new Promise(r => setTimeout(r, 150));
  if (p === "/auth/phone/start") {
    const d = String(b.phone || "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
    if (!/^[6-9]\d{9}$/.test(d)) return err(400, "Type a 10-digit Indian mobile number.");
    return ok({sent: true, to: "+91 ••••• " + d.slice(-3), demoCode: "123456"});
  }
  if (p === "/auth/phone/verify") {
    if (String(b.code) !== "123456") return err(400, "That code isn't right. In the demo it's 123456.");
    signedIn = true; return ok({token: "demo", needsProfile: !profiled, admin: false});
  }
  if (p === "/auth/google") { signedIn = true; return ok({token: "demo", needsProfile: !profiled, admin: false}); }
  if (p === "/me" && m === "GET") return ok({user: profiled ? {...users.u_you, since: now()} : null, needsProfile: !profiled, admin: false, rulesDue: false});
  if (p === "/me" && m === "POST") {
    if (!profiled && b.adult !== true) return err(400, "ListHawk is for people aged 18 and over.");
    users.u_you.nickname = String(b.nickname || users.u_you.nickname || "You").slice(0, 24); users.u_you.city = b.city || users.u_you.city; profiled = true;
    return ok({user: users.u_you});
  }
  if (p === "/me" && m === "DELETE") { profiled = false; signedIn = false; for (let i = listings.length - 1; i >= 0; i--) if (listings[i].user_id === "u_you") listings.splice(i, 1); return ok({deleted: true}); }
  if (p === "/me/export") return ok({app: "ListHawk (demo)", profile: users.u_you, listings: listings.filter(l => l.user_id === "u_you")});
  if (p === "/listings" && m === "GET") {
    const city = (u.searchParams.get("city") || "").toLowerCase(), q = (u.searchParams.get("q") || "").toLowerCase(), cat = u.searchParams.get("cat");
    const rows = listings.filter(l => l.status === "active" && l.city.toLowerCase() === city && (!cat || l.category === cat)
      && (!q || (l.title + " " + l.details).toLowerCase().includes(q))).sort((a, b2) => b2.created - a.created);
    return ok({listings: rows.map(pub), next: null});
  }
  if (p === "/listings" && m === "POST") {
    if (!signedIn) return err(401, "Sign in first.");
    const l = {id: id(), user_id: "u_you", title: hide(b.title), details: hide(b.details), price: b.price === "" ? null : Number(b.price), currency: b.currency,
      category: b.category, condition: b.condition, city: b.city, area: hide(b.area), payments: b.payments, offers: !!b.offers, ships: !!b.ships,
      status: "active", created: now(), expires: now() + 30 * DAY};
    listings.unshift(l); return ok({id: l.id, listing: pub(l)});
  }
  if (p === "/my/listings") return ok({listings: listings.filter(l => l.user_id === "u_you").map(pub)});
  let mm = p.match(/^\/listings\/(\w+)$/);
  if (mm) {
    const l = listings.find(x => x.id === mm[1]);
    if (!l) return err(404, "This listing isn't available any more.");
    if (m === "GET") return ok({listing: pub(l)});
    if (m === "DELETE") { listings.splice(listings.indexOf(l), 1); return ok({deleted: true}); }
    if (b.status) l.status = b.status;
    if (b.renew) { l.status = "active"; l.expires = now() + 30 * DAY; }
    return ok({ok: true});
  }
  const add = (t, from, body) => { messages.push({id: id(), thread_id: t.id, from, body: hide(body), created: now()}); t.updated = now(); };
  const view = t => ok({thread: {id: t.id, listingId: t.listing_id, title: t.title, role: t.role, with: t.with, otherId: "u_other"},
    messages: messages.filter(x => x.thread_id === t.id).map(x => ({id: x.id, mine: x.from === "me", body: x.body, hidden: false, created: x.created}))});
  if (p === "/threads" && m === "POST") {
    const l = listings.find(x => x.id === b.listingId);
    let t = threads.find(x => x.listing_id === l.id);
    if (!t) { t = {id: id(), listing_id: l.id, title: l.title, role: "buying", with: users[l.user_id].nickname, updated: now()}; threads.unshift(t); }
    add(t, "me", b.body);
    setTimeout(() => add(t, "them", "Yes, it's available. I can show it this Saturday morning near the metro station."), 4000);
    return ok({threadId: t.id});
  }
  if (p === "/threads") return ok({threads: threads.map(t => { const last = messages.filter(x => x.thread_id === t.id).pop();
    return {id: t.id, listingId: t.listing_id, title: t.title, role: t.role, with: t.with, last: last ? last.body : "", lastFromMe: last && last.from === "me", updated: t.updated}; })});
  mm = p.match(/^\/threads\/(\w+)$/);
  if (mm) { const t = threads.find(x => x.id === mm[1]); if (!t) return err(404, "Conversation not found."); if (m === "POST") add(t, "me", b.body); return view(t); }
  if (p === "/reports") return ok({ref: "DEMO1234", hidden: false, message: "Thanks. Your report is in, and the ListHawk owner checks reports within 7 days. (Demo: nothing was sent.)"});
  if (p === "/blocks") return ok({blocked: true});
  return err(404, "Not in the demo.");
}
