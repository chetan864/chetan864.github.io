// QueueHawk server (Cloudflare Worker + D1).
// A customer scans a QR code, types a name and gets a token. Staff call the next person, and mark them completed or not found.
//   * names are kept for the day only: the hourly job deletes each day's tokens after midnight at that place;
//   * an email address is never stored with a token. It is used once, to send the copy the customer asked for;
//   * one SQL statement both picks and claims the next person, so two staff can't call the same one;
//   * nothing is sent to any AI model. If that ever changes, it must pass the Hawk prompt-injection guard first.

export const DAY = 86400000;
export const FREE = {perDay: 30, queues: 1, staff: 2};      // staff counts the owner
export const PRO = {perDay: 1000, queues: 5, staff: 10};
export const PLANS = {month: {usd: 9.99, inr: 928, price: "pri_01mar1magkq1tm8devk7t32nkk", days: 31}, year: {usd: 99, inr: 9194, price: "pri_01mar1pbzjzccpam9n1cga8vn9", days: 366}};
const CLIENT_ID = "515574244705-b6mcjm9l94vfh5kbv5n8vfdqucpcuusj.apps.googleusercontent.com"; // Google sign-in for the Hawk apps. Public, like the price ids.
export const MAILS_PER_DAY = 70;                            // the sender's own daily limit is 100, shared with other mail
const SESSION_DAYS = 30, GRACE = 2 * DAY, JOINS_PER_10_MIN = 30;

const clip = (s, n) => (typeof s === "string" ? s : "").replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const enc = new TextEncoder();
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
const bytes = n => crypto.getRandomValues(new Uint8Array(n));
export const newId = () => Array.from(bytes(12), x => x.toString(16).padStart(2, "0")).join("");
const newCode = () => Array.from(bytes(8), x => "23456789abcdefghjkmnpqrstuvwxyz"[x % 31]).join("");
const isEmail = e => /^[^\s@,;<>"]{1,64}@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/.test(e) && e.length <= 120;
const label = t => t.prefix + "-" + String(t.num).padStart(2, "0");

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };

// ---------- Google sign-in check (same checks as ListHawk's server) ----------
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
let jwksCache = {at: 0, keys: null};
async function googleKeys(fetchFn, now) {
  if (jwksCache.keys && now - jwksCache.at < 3600_000) return jwksCache.keys;
  const r = await fetchFn(JWKS_URL);
  if (!r.ok) throw new Error("could not load Google's keys");
  jwksCache = {at: now, keys: (await r.json()).keys};
  return jwksCache.keys;
}
export async function verifyGoogleToken(token, clientId, {fetchFn = fetch, now = Date.now()} = {}) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("not a token");
  const header = JSON.parse(new TextDecoder().decode(unb64u(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(unb64u(parts[1])));
  if (header.alg !== "RS256") throw new Error("wrong algorithm");
  const jwk = (await googleKeys(fetchFn, now)).find(k => k.kid === header.kid);
  if (!jwk) throw new Error("unknown key");
  const key = await crypto.subtle.importKey("jwk", {kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true},
    {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"}, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64u(parts[2]), enc.encode(parts[0] + "." + parts[1]));
  if (!ok) throw new Error("bad signature");
  if (!ISSUERS.has(claims.iss)) throw new Error("wrong issuer");
  if (claims.aud !== clientId) throw new Error("token is for another app");
  const t = Math.floor(now / 1000);
  if (!(claims.exp > t) || !(claims.iat <= t + 300)) throw new Error("token expired");
  if (!claims.sub) throw new Error("no account id");
  return {sub: String(claims.sub), email: claims.email_verified === true ? String(claims.email || "").toLowerCase() : ""};
}

async function hmac(secret, text) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}
export async function userIdFor(sub, salt) {
  return "u_" + Array.from((await hmac(salt, "google:" + sub)).slice(0, 16), x => x.toString(16).padStart(2, "0")).join("");
}
export async function makeSession(payload, secret) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  return body + "." + b64u(await hmac(secret, body));
}
export async function readSession(token, secret, now = Date.now()) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const want = b64u(await hmac(secret, body));
  if (want.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64u(body)));
    return p && p.exp > now && typeof p.u === "string" ? p : null;
  } catch { return null; }
}

// Secrets: taken from the Worker's settings if set there, otherwise made once and kept in the database.
let secretCache = null;
export async function secrets(env) {
  if (env.SESSION_SECRET && env.ID_SALT) return {session: env.SESSION_SECRET, salt: env.ID_SALT};
  if (secretCache) return secretCache;
  const rand = () => { const a = new Uint8Array(32); crypto.getRandomValues(a); return b64u(a); };
  for (const k of ["session_secret", "id_salt"]) {
    await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").bind(k, rand()).run();
  }
  const get = async k => (await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(k).first()).value;
  secretCache = {session: env.SESSION_SECRET || await get("session_secret"), salt: env.ID_SALT || await get("id_salt")};
  return secretCache;
}

// Checks Paddle's signature: header "ts=...;h1=...", HMAC-SHA256 of "ts:body" with the notification secret.
export async function verifyPaddle(raw, header, secret, now = Date.now()) {
  const parts = String(header || "").split(";").map(p => p.split("="));
  const ts = (parts.find(p => p[0] === "ts") || [])[1];
  const sigs = parts.filter(p => p[0] === "h1").map(p => p[1] || "");
  if (!ts || !sigs.length || Math.abs(now / 1000 - Number(ts)) > 300) return false;
  const want = Array.from(await hmac(secret, ts + ":" + raw), x => x.toString(16).padStart(2, "0")).join("");
  return sigs.some(sig => {
    if (sig.length !== want.length) return false;
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
    return !diff;
  });
}


// ---------- small helpers ----------
const one = (db, sql, ...a) => db.prepare(sql).bind(...a).first();
const all = async (db, sql, ...a) => (await db.prepare(sql).bind(...a).all()).results || [];
const run = async (db, sql, ...a) => (await db.prepare(sql).bind(...a).run()).meta.changes;

// The date at a place, and when its day ends. Tokens restart each day, in the place's own time zone.
export function dayAt(tz, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"})
    .formatToParts(now).map(x => [x.type, x.value]));
  return {day: `${p.year}-${p.month}-${p.day}`, ends: now + DAY - ((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000};
}
const goodTz = tz => { try { new Intl.DateTimeFormat("en", {timeZone: tz}); return typeof tz === "string" && tz.length < 60; } catch { return false; } };
const isPro = (p, now) => p.pro_until > now;
const planOf = (p, now) => (isPro(p, now) ? PRO : FREE);
const selling = env => !!env.PADDLE_WEBHOOK_SECRET;            // without it nobody's payment could be confirmed

// Counts something and says whether it is still under the limit.
async function under(db, k, max, ends) {
  const r = await one(db, "INSERT INTO hits (k, n, ends) VALUES (?,1,?) ON CONFLICT (k) DO UPDATE SET n = n + 1 RETURNING n", k, ends);
  return r.n <= max;
}

// Email copy. The message waits here under a random one-time id. The mail script gets only that id, fetches the message
// from this server and sends it, so nobody else can use the script to send anything.
async function mailCopy(env, deps, to, t, place, now) {
  if (!(await under(env.DB, "mail:" + new Date(now).toISOString().slice(0, 10), MAILS_PER_DAY, now + 2 * DAY))) return;
  const id = newId() + newId();
  const link = (env.ALLOWED_ORIGIN || "https://chetan864.github.io") + "/queuehawk/token.html#" + t.id;
  await run(env.DB, "INSERT INTO mails (id, body, at) VALUES (?,?,?)", id, JSON.stringify({to, subject: `Your token ${label(t)} at ${place.name}`,
    text: `Your token is ${label(t)} at ${place.name}.\n\nSee how many people are ahead of you:\n${link}\n\nThis token is for today only. You got this email because this address was typed when joining the queue. If that wasn't you, ignore it.\n\nSent by QueueHawk`}), now);
  try { await (deps.fetch || fetch)(env.MAIL_URL, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({id})}); } catch { /* the token page still works without it */ }
}

const asObject = b => (b && typeof b === "object" && !Array.isArray(b) ? b : {});

async function route(req, env, ctx, deps) {
  const path = new URL(req.url).pathname.replace(/\/+$/, "") || "/", method = req.method, db = env.DB, now = deps.now ? deps.now() : Date.now();
  const body = method === "POST" || method === "PATCH" || method === "DELETE" ? asObject(await req.json().catch(() => ({}))) : {};
  let m;
  if (path === "/health") return {ok: true};

  // ----- prices, for everyone -----
  if (path === "/plans" && method === "GET") {
    const on = selling(env), india = (req.headers.get("CF-IPCountry") || req.cf?.country) === "IN";
    return {on, currency: india ? "INR" : "USD", free: FREE, pro: PRO, plans: Object.entries(PLANS).map(([k, p]) => ({kind: k, usd: p.usd, inr: p.inr, priceId: p.price}))};
  }

  // ----- customers: no sign-in -----
  const queueOf = async code => {
    const q = await one(db, `SELECT q.*, p.name AS place, p.tz, p.open, p.pro_until, p.owner,
      (SELECT COUNT(*) FROM queues o WHERE o.place_id = q.place_id AND (o.created < q.created OR (o.created = q.created AND o.prefix < q.prefix))) AS rank
      FROM queues q JOIN places p ON p.id = q.place_id WHERE q.id = ?`, code);
    if (!q) fail(404, "This QR code isn't in use any more. Please ask at the counter.");
    q.live = !!q.open && q.rank < planOf(q, now).queues;
    return q;
  };
  const lineLength = (q, day) => one(db, "SELECT COUNT(*) AS n FROM tokens WHERE queue_id = ? AND day = ? AND status = 'waiting'", q.id, day);
  // One statement gives the number, checks the day's limit and saves the token, so two people can't get the same number.
  const addToken = async (q, name, device) => {
    const {day, ends} = dayAt(q.tz, now), id = newId(), max = planOf(q, now).perDay;
    for (let i = 0; i < 4; i++) {
      try {
        const n = await run(db, `INSERT INTO tokens (id, queue_id, place_id, day, num, pos, name, device, status, created, changed, purge_at)
          SELECT ?1, ?2, ?3, ?4, n, n, ?5, ?6, 'waiting', ?7, ?7, ?8 FROM (SELECT COALESCE(MAX(num), 0) + 1 AS n FROM tokens WHERE queue_id = ?2 AND day = ?4)
          WHERE (SELECT COUNT(*) FROM tokens WHERE place_id = ?3 AND day = ?4) < ?9`, id, q.id, q.place_id, day, name, device, now, ends, max);
        if (!n) fail(409, device ? "Today's tokens are finished. Please ask at the counter." : `Today's ${max} tokens are used up.` + (isPro(q, now) ? "" : " QueueHawk Pro gives you " + PRO.perDay + " a day."));
        return {...(await one(db, "SELECT * FROM tokens WHERE id = ?", id)), prefix: q.prefix};
      } catch (e) {
        if (e instanceof HttpError) throw e;
        if (device) { const had = await one(db, "SELECT * FROM tokens WHERE queue_id = ? AND day = ? AND device = ? AND status IN ('waiting','called')", q.id, day, device); if (had) return {...had, prefix: q.prefix, had: true}; }
      }
    }
    fail(503, "The queue is busy. Please try again.");
  };

  if ((m = path.match(/^\/q\/([a-z0-9]{8})$/)) && method === "GET") {
    const q = await queueOf(m[1]);
    return {place: q.place, queue: q.name, open: q.live, waiting: (await lineLength(q, dayAt(q.tz, now).day)).n, mail: !!env.MAIL_URL};
  }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/join$/)) && method === "POST") {
    const q = await queueOf(m[1]);
    if (!q.live) fail(409, "This queue isn't taking tokens right now. Please ask at the counter.");
    const name = clip(body.name, 40), email = clip(body.email, 120).toLowerCase(), device = clip(body.device, 64);
    if (!name) fail(400, "Type your name.");
    if (email && !isEmail(email)) fail(400, "Check the email address, or leave it empty.");
    if (!/^[A-Za-z0-9-]{16,64}$/.test(device)) fail(400, "Reload the page and try again.");
    const ip = b64u((await hmac((await secrets(env)).salt, "ip:" + (req.headers.get("CF-Connecting-IP") || ""))).slice(0, 12)), slot = Math.floor(now / 600000);
    if (!(await under(db, `join:${ip}:${slot}`, JOINS_PER_10_MIN, now + 1200000))) fail(429, "Too many tokens from here in a short time. Please ask at the counter.");
    const t = await addToken(q, name, device);
    if (email && env.MAIL_URL && !t.had) ctx.waitUntil(mailCopy(env, deps, email, t, {name: q.place}, now));
    return {id: t.id, token: label(t), had: !!t.had};
  }
  if ((m = path.match(/^\/t\/([a-f0-9]{24})$/)) && method === "GET") {
    const t = await one(db, "SELECT t.*, q.prefix, q.name AS queue, p.name AS place, p.tz FROM tokens t JOIN queues q ON q.id = t.queue_id JOIN places p ON p.id = t.place_id WHERE t.id = ?", m[1]);
    if (!t || t.purge_at <= now) fail(404, "This token has ended. Tokens last for one day.");
    const ahead = t.status === "waiting" ? (await one(db, "SELECT COUNT(*) AS n FROM tokens WHERE queue_id = ? AND day = ? AND status = 'waiting' AND (pos < ? OR (pos = ? AND num < ?))", t.queue_id, t.day, t.pos, t.pos, t.num)).n : 0;
    const serving = await all(db, "SELECT num FROM tokens WHERE queue_id = ? AND day = ? AND status = 'called' ORDER BY changed DESC LIMIT 5", t.queue_id, t.day);
    return {token: label(t), name: t.name, status: t.status, ahead, serving: serving.map(s => label({prefix: t.prefix, num: s.num})), place: t.place, queue: t.queue, code: t.queue_id};
  }
  if ((m = path.match(/^\/t\/([a-f0-9]{24})\/leave$/)) && method === "POST") {
    await run(db, "UPDATE tokens SET status = 'left', name = '', changed = ? WHERE id = ? AND status IN ('waiting','missed')", now, m[1]);
    return {ok: true};
  }

  // ----- staff: Google sign-in -----
  const sec = await secrets(env);
  if (path === "/auth/google" && method === "POST") {
    let c;
    try { c = await (deps.verify || verifyGoogleToken)(body.credential, env.GOOGLE_CLIENT_ID || CLIENT_ID, {now}); } catch { fail(401, "Google sign-in didn't work. Try again."); }
    if (!c.email) fail(401, "This Google account has no confirmed email address.");
    const u = await userIdFor(c.sub, sec.salt);
    await run(db, "INSERT INTO users (id, email, created, last_seen) VALUES (?,?,?,?) ON CONFLICT (id) DO UPDATE SET email = excluded.email, last_seen = excluded.last_seen", u, c.email, now, now);
    return {token: await makeSession({u, exp: now + SESSION_DAYS * DAY}, sec.session)};
  }
  const session = await readSession((req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, ""), sec.session, now);
  const me = session && await one(db, "SELECT * FROM users WHERE id = ?", session.u);
  if (!me) fail(401, "Sign in with Google first.");
  const admin = String(env.ADMIN_EMAILS || "chetan.vs9202@gmail.com").toLowerCase().split(",").map(s => s.trim()).includes(me.email);

  // The owner, or someone whose email the owner added. Extra staff stop having access when Pro ends.
  const placeFor = async (id, ownerOnly) => {
    const p = await one(db, "SELECT * FROM places WHERE id = ?", id);
    if (p && p.owner === me.id) return p;
    const s = p && !ownerOnly && await one(db, "SELECT (SELECT COUNT(*) FROM staff o WHERE o.place_id = s.place_id AND (o.created < s.created OR (o.created = s.created AND o.email < s.email))) AS rank FROM staff s WHERE s.place_id = ? AND s.email = ?", id, me.email);
    if (!s) fail(403, ownerOnly ? "Only the owner can change this." : "You don't have access to this place.");
    if (s.rank >= planOf(p, now).staff - 1) fail(403, "This place's plan has no room for this staff account. Please ask the owner.");
    return p;
  };
  const describe = async p => {
    const mine = p.owner === me.id, plan = planOf(p, now);
    return {id: p.id, name: p.name, open: !!p.open, owner: mine, pro: isPro(p, now), proUntil: isPro(p, now) ? p.pro_until : 0, limits: plan,
      queues: (await all(db, "SELECT id, name, prefix FROM queues WHERE place_id = ? ORDER BY created, prefix", p.id)).map((q, i) => ({...q, over: i >= plan.queues})),
      staff: mine ? (await all(db, "SELECT email FROM staff WHERE place_id = ? ORDER BY created, email", p.id)).map(s => s.email) : undefined};
  };

  if (path === "/me" && method === "GET") {
    const rows = await all(db, "SELECT * FROM places WHERE owner = ? OR id IN (SELECT place_id FROM staff WHERE email = ?) ORDER BY owner = ? DESC, name", me.id, me.email, me.id);
    return {email: me.email, places: await Promise.all(rows.map(describe)), selling: selling(env), alerts: admin ? await all(db, "SELECT id, at, detail FROM alerts ORDER BY at DESC LIMIT 20") : undefined};
  }
  if (path === "/me" && method === "DELETE") {
    const p = await one(db, "SELECT * FROM places WHERE owner = ?", me.id);
    if (p) await dropPlace(p);
    await run(db, "DELETE FROM staff WHERE email = ?", me.email); await run(db, "DELETE FROM users WHERE id = ?", me.id);
    return {ok: true};
  }
  async function dropPlace(p) {
    if (await one(db, "SELECT 1 AS x FROM subs WHERE place_id = ? AND status = 'active' AND ends > ?", p.id, now)) fail(409, "Cancel QueueHawk Pro first, from the link in Paddle's email. Then you can delete this, so you aren't charged again.");
    for (const t of ["tokens", "queues", "staff"]) await run(db, `DELETE FROM ${t} WHERE place_id = ?`, p.id);
    await run(db, "DELETE FROM places WHERE id = ?", p.id);
  }
  if ((m = path.match(/^\/alerts\/([a-f0-9]{24})$/)) && method === "DELETE") { if (!admin) fail(403, "Owner only."); await run(db, "DELETE FROM alerts WHERE id = ?", m[1]); return {ok: true}; }

  if (path === "/places" && method === "POST") {
    const name = clip(body.name, 60);
    if (!name) fail(400, "Type the name of your place.");
    const tz = goodTz(body.tz) ? body.tz : "UTC", id = newId();
    const n = await run(db, "INSERT INTO places (id, owner, name, tz, open, created, last_used) SELECT ?,?,?,?,1,?,? WHERE NOT EXISTS (SELECT 1 FROM places WHERE owner = ?)", id, me.id, name, tz, now, now, me.id);
    if (!n) fail(409, "You already have a place. Rename it in Settings.");
    await run(db, "INSERT INTO queues (id, place_id, name, prefix, created) VALUES (?,?,?,'A',?)", newCode(), id, clip(body.queue, 40) || "Front desk", now);
    return describe(await one(db, "SELECT * FROM places WHERE id = ?", id));
  }
  if ((m = path.match(/^\/places\/([a-f0-9]{24})$/)) && method === "PATCH") {
    const only = Object.keys(body).every(k => k === "open");           // any staff member can pause the queue
    const p = await placeFor(m[1], !only);
    if ("open" in body) await run(db, "UPDATE places SET open = ? WHERE id = ?", body.open ? 1 : 0, p.id);
    if ("name" in body) { const name = clip(body.name, 60); if (!name) fail(400, "Type the name of your place."); await run(db, "UPDATE places SET name = ? WHERE id = ?", name, p.id); }
    return describe(await one(db, "SELECT * FROM places WHERE id = ?", p.id));
  }
  if ((m = path.match(/^\/places\/([a-f0-9]{24})\/queues$/)) && method === "POST") {
    const p = await placeFor(m[1], true), name = clip(body.name, 40), used = (await all(db, "SELECT prefix FROM queues WHERE place_id = ?", p.id)).map(q => q.prefix), max = planOf(p, now).queues;
    if (!name) fail(400, "Type a name for the queue.");
    if (used.length >= max) fail(409, isPro(p, now) ? `You can have up to ${max} queues.` : `The free plan has 1 queue. QueueHawk Pro gives you ${PRO.queues}.`);
    await run(db, "INSERT INTO queues (id, place_id, name, prefix, created) VALUES (?,?,?,?,?)", newCode(), p.id, name, [..."ABCDEFGHJK"].find(x => !used.includes(x)), now);
    return describe(p);
  }
  if ((m = path.match(/^\/places\/([a-f0-9]{24})\/staff$/)) && (method === "POST" || method === "DELETE")) {
    const p = await placeFor(m[1], true), email = clip(body.email, 120).toLowerCase(), max = planOf(p, now).staff;
    if (!isEmail(email)) fail(400, "Check the email address.");
    if (method === "DELETE") await run(db, "DELETE FROM staff WHERE place_id = ? AND email = ?", p.id, email);
    else {
      if (email === me.email) fail(400, "That's you. You already have access.");
      const n = await run(db, "INSERT OR IGNORE INTO staff (place_id, email, created) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM staff WHERE place_id = ?) < ?", p.id, email, now, p.id, max - 1);
      if (!n && !(await one(db, "SELECT 1 AS x FROM staff WHERE place_id = ? AND email = ?", p.id, email))) fail(409, isPro(p, now) ? `You can have up to ${max} people, with you.` : `The free plan is for ${FREE.staff} people, with you. QueueHawk Pro is for ${PRO.staff}.`);
    }
    return describe(p);
  }
  if ((m = path.match(/^\/places\/([a-f0-9]{24})\/checkout$/)) && method === "POST") {
    const p = await placeFor(m[1], true), plan = Object.hasOwn(PLANS, String(body.plan)) && PLANS[body.plan];
    if (!selling(env) || !plan) fail(409, "QueueHawk Pro isn't on sale yet.");
    if (await one(db, "SELECT 1 AS x FROM subs WHERE place_id = ? AND status = 'active' AND ends > ?", p.id, now)) fail(409, "You already have QueueHawk Pro.");
    return {priceId: plan.price, customData: {app: "queuehawk", place: p.id}};
  }

  // ----- serving a queue -----
  const mine = async code => { const q = await queueOf(code); await placeFor(q.place_id); return q; };
  const board = async q => {
    const {day} = dayAt(q.tz, now);
    const rows = await all(db, `SELECT id, num, name, status, by_user, changed FROM tokens WHERE queue_id = ? AND day = ? AND status IN ('called','missed') OR id IN (SELECT id FROM tokens WHERE queue_id = ? AND day = ? AND status = 'done' ORDER BY changed DESC LIMIT 5) ORDER BY changed DESC`, q.id, day, q.id, day);
    const waiting = await all(db, "SELECT id, num, name FROM tokens WHERE queue_id = ? AND day = ? AND status = 'waiting' ORDER BY pos, num LIMIT 50", q.id, day);
    const n = await one(db, "SELECT COUNT(*) AS today, SUM(queue_id = ? AND status = 'waiting') AS waiting, SUM(queue_id = ? AND status = 'done') AS done FROM tokens WHERE place_id = ? AND day = ?", q.id, q.id, q.place_id, day);
    const show = r => ({id: r.id, token: label({prefix: q.prefix, num: r.num}), name: r.name}), of = s => rows.filter(r => r.status === s);
    return {queue: {id: q.id, name: q.name}, open: !!q.open, current: of("called").filter(r => r.by_user === me.id).map(show)[0] || null, others: of("called").filter(r => r.by_user !== me.id).map(show),
      waiting: waiting.map(show), missed: of("missed").map(show), done: of("done").map(show), counts: {waiting: n.waiting || 0, done: n.done || 0, today: n.today || 0, limit: planOf(q, now).perDay}};
  };
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/board$/)) && method === "GET") return board(await mine(m[1]));
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/next$/)) && method === "POST") {
    const q = await mine(m[1]), {day} = dayAt(q.tz, now);
    if (body.token) {
      if (!["done", "missed"].includes(body.result)) fail(400, "Choose Completed or Not found.");
      // A second tap, or a second screen, finds nothing left to mark, so it doesn't skip a person.
      if (!(await run(db, "UPDATE tokens SET status = ?, changed = ? WHERE id = ? AND queue_id = ? AND by_user = ? AND status = 'called'", body.result, now, String(body.token), q.id, me.id))) return board(q);
    }
    if (body.stop) return board(q);                                      // finish this person and take a break
    await run(db, `UPDATE tokens SET status = 'called', by_user = ?1, changed = ?2 WHERE id = (SELECT id FROM tokens WHERE queue_id = ?3 AND day = ?4 AND status = 'waiting' ORDER BY pos, num LIMIT 1)
      AND status = 'waiting' AND NOT EXISTS (SELECT 1 FROM tokens WHERE queue_id = ?3 AND day = ?4 AND status = 'called' AND by_user = ?1)`, me.id, now, q.id, day);
    await run(db, "UPDATE places SET last_used = ? WHERE id = ? AND last_used < ?", now, q.place_id, now - DAY / 2);
    return board(q);
  }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/add$/)) && method === "POST") {
    const q = await mine(m[1]), name = clip(body.name, 40);
    if (!name) fail(400, "Type the customer's name.");
    const t = await addToken(q, name, null);
    return {...(await board(q)), added: label(t)};
  }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/(back|finish)\/([a-f0-9]{24})$/)) && method === "POST") {
    const q = await mine(m[1]), {day} = dayAt(q.tz, now);
    if (m[2] === "back") {                                                // they're back, or it was a wrong tap: first in line again
      try { await run(db, "UPDATE tokens SET status = 'waiting', by_user = NULL, changed = ?1, pos = (SELECT COALESCE(MIN(pos), 1) - 1 FROM tokens WHERE queue_id = ?2 AND day = ?3 AND status = 'waiting') WHERE id = ?4 AND queue_id = ?2 AND day = ?3 AND status IN ('missed','done','called')", now, q.id, day, m[3]); }
      catch { fail(409, "This person already has a newer token."); }
    } else await run(db, "UPDATE tokens SET status = 'done', changed = ? WHERE id = ? AND queue_id = ? AND status = 'called'", now, m[3], q.id);
    return board(q);
  }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})$/)) && (method === "PATCH" || method === "DELETE")) {
    const q = await queueOf(m[1]), p = await placeFor(q.place_id, true);
    if (method === "PATCH") { const name = clip(body.name, 40); if (!name) fail(400, "Type a name for the queue."); await run(db, "UPDATE queues SET name = ? WHERE id = ?", name, q.id); }
    else {
      if ((await one(db, "SELECT COUNT(*) AS n FROM queues WHERE place_id = ?", p.id)).n < 2) fail(409, "A place needs at least one queue.");
      await run(db, "DELETE FROM tokens WHERE queue_id = ?", q.id); await run(db, "DELETE FROM queues WHERE id = ?", q.id);
    }
    return describe(p);
  }
  fail(404, "Not found.");
}

// ---------- payments ----------
// Pro lasts until the end of the period paid for, plus two days in case a renewal is slow.
export async function handlePaddle(env, ev, now) {
  const db = env.DB, d = ev.data || {}, at = Date.parse(ev.occurred_at) || now, type = String(ev.event_type || "");
  const mark = async (sub, set, ...a) => { await run(db, `UPDATE subs SET ${set} WHERE id = ?`, ...a, sub.id); await run(db, "UPDATE places SET pro_until = (SELECT COALESCE(MAX(ends), 0) FROM subs WHERE place_id = ?1) WHERE id = ?1", sub.place_id); };
  if (type === "transaction.completed") {
    const plan = Object.values(PLANS).find(p => (d.items || []).some(i => i.price?.id === p.price));
    if (!plan) return "not ours";
    const id = d.subscription_id || d.id, had = await one(db, "SELECT * FROM subs WHERE id = ?", id);
    const place = had?.place_id || clip(d.custom_data?.place, 24);
    if (!(await one(db, "SELECT 1 AS x FROM places WHERE id = ?", place))) {
      await run(db, "INSERT INTO alerts (id, at, detail) VALUES (?,?,?)", newId(), now, `Paid, but the place is gone. Cancel and refund it in Paddle: ${clip(d.id, 60)}`);
      return "no place";
    }
    if (had && had.status === "refunded" && at <= had.at) return "refunded already";
    const ends = (Date.parse(d.billing_period?.ends_at) || at + plan.days * DAY) + GRACE;
    await run(db, "INSERT OR IGNORE INTO subs (id, place_id, status, ends, at) VALUES (?,?,'active',?,?)", id, place, ends, at);
    await mark({id, place_id: place}, "ends = MAX(ends, ?), status = CASE WHEN status = 'refunded' THEN 'active' ELSE status END", ends);
    return "pro";
  }
  const sub = await one(db, "SELECT * FROM subs WHERE id = ?", String((type.startsWith("subscription.") ? d.id : d.subscription_id || d.transaction_id) || ""));
  if (!sub) return "nothing to do";
  if (type === "subscription.canceled") { await mark(sub, "status = 'ending', ends = MIN(ends, ?)", Date.parse(d.canceled_at) || at); return "ended"; }
  if (type === "subscription.updated" && at >= sub.at && sub.status !== "refunded") { await mark(sub, "status = ?, at = ?", d.scheduled_change?.action === "cancel" ? "ending" : "active", at); return "updated"; }
  if (/^adjustment\.(created|updated)$/.test(type) && ["refund", "chargeback"].includes(d.action) && d.status === "approved" && d.type !== "partial") { await mark(sub, "status = 'refunded', ends = MIN(ends, ?), at = ?", at, at); return "refunded"; }
  return "nothing to do";
}

// Every hour: yesterday's tokens go, and places unused for a year.
export async function purge(db, now = Date.now()) {
  await run(db, "DELETE FROM tokens WHERE purge_at <= ?", now);
  await run(db, "DELETE FROM hits WHERE ends <= ?", now);
  await run(db, "DELETE FROM mails WHERE at < ?", now - 3600000);
  const old = await all(db, "SELECT id FROM places WHERE last_used < ? AND pro_until < ? LIMIT 20", now - 365 * DAY, now);
  for (const p of old) { for (const t of ["tokens", "queues", "staff"]) await run(db, `DELETE FROM ${t} WHERE place_id = ?`, p.id); await run(db, "DELETE FROM places WHERE id = ?", p.id); }
  await run(db, "DELETE FROM users WHERE last_seen < ? AND id NOT IN (SELECT owner FROM places) AND email NOT IN (SELECT email FROM staff)", now - 365 * DAY);
}

function respond(data, status, cors) {
  return new Response(JSON.stringify(data), {status, headers: {"Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    ...(cors ? {"Access-Control-Allow-Origin": cors, "Vary": "Origin"} : {})}});
}

export default {
  async fetch(req, env, ctx, deps = {}) {
    const origin = req.headers.get("Origin") || "", allowed = env.ALLOWED_ORIGIN || "https://chetan864.github.io", cors = origin === allowed ? allowed : "";
    const path = new URL(req.url).pathname, now = deps.now ? deps.now() : Date.now();
    if (req.method === "OPTIONS") return new Response(null, {status: cors ? 204 : 403, headers: cors ? {"Access-Control-Allow-Origin": cors, "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE",
      "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400", "Vary": "Origin"} : {}});
    if (!env.DB) return respond({error: "The server isn't set up yet."}, 503, cors);
    if (Number(req.headers.get("Content-Length") || 0) > (path === "/paddle/webhook" ? 262144 : 8192)) return respond({error: "Too big."}, 413, cors);
    try {
      if (path === "/paddle/webhook" && req.method === "POST") {
        if (!env.PADDLE_WEBHOOK_SECRET) return respond({error: "Not set up."}, 503, "");
        const raw = await req.text();
        if (!(await verifyPaddle(raw, req.headers.get("Paddle-Signature"), env.PADDLE_WEBHOOK_SECRET, now))) return respond({error: "Bad signature."}, 401, "");
        return respond({ok: true, result: await handlePaddle(env, JSON.parse(raw), now)}, 200, "");
      }
      const mail = req.method === "GET" && path.match(/^\/mail\/([a-f0-9]{48})$/);          // the mail script collects one message, once
      if (mail) { const r = await one(env.DB, "DELETE FROM mails WHERE id = ? RETURNING body", mail[1]); return respond(r ? JSON.parse(r.body) : {error: "Not found."}, r ? 200 : 404, ""); }
      if (!cors && origin) return respond({error: "QueueHawk only."}, 403, "");
      return respond(await route(req, env, ctx, deps), 200, cors);
    } catch (e) {
      if (e instanceof HttpError) return respond({error: e.message}, e.status, cors);
      return respond({error: "Something went wrong. Try again."}, 500, cors);
    }
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(purge(env.DB, Date.now())); },
};
