// QueueHawk server (Cloudflare Worker + D1).
// A customer scans a QR code, types a name and gets a token. Staff call the next person, and mark them completed or not found.
//   * names and phone numbers are kept for the day only: the hourly job deletes each day's tokens after midnight at that place,
//     and keeps nameless counts for the owner's report;
//   * an email address is never stored with a token. It is used once, to send the copy the customer asked for;
//   * one SQL statement both picks and claims the next person, so two staff can't call the same one;
//   * nothing is sent to any AI model. If that ever changes, it must pass the Hawk prompt-injection guard first.

export const DAY = 86400000;
export const FREE = {perDay: 30, queues: 1, staff: 2, days: 7, pro: false};      // staff counts the owner; days is how far back reports go
export const PRO = {perDay: 1000, queues: 5, staff: 10, days: 90, pro: true};    // pro: appointments and the API
export const PLANS = {month: {usd: 3.99, inr: 371, price: "pri_01mar1magkq1tm8devk7t32nkk", days: 31}, year: {usd: 39, inr: 3622, price: "pri_01mar1pbzjzccpam9n1cga8vn9", days: 366}};
const CLIENT_ID = "515574244705-b6mcjm9l94vfh5kbv5n8vfdqucpcuusj.apps.googleusercontent.com"; // Google sign-in for the Hawk apps. Public, like the price ids.
export const MAILS_PER_DAY = 70;                            // the sender's own daily limit is 100, shared with other mail
const SESSION_DAYS = 30, GRACE = 2 * DAY, JOINS_PER_10_MIN = 30;
export const API = {keys: 3, perMinute: 60, perDay: 5000};  // the free Cloudflare plan is shared by every place, so each one has a share
const BOOK_DAYS = 14, EARLY = 15 * 60000;                   // how far ahead people book, and how early they can check in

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
const clocks = new Map();
function clock(tz, t) {
  if (!clocks.has(tz)) clocks.set(tz, new Intl.DateTimeFormat("en-CA", {timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"}));
  return Object.fromEntries(clocks.get(tz).formatToParts(t).map(x => [x.type, x.value]));
}
export const dayAfter = (day, n = 1) => new Date(Date.parse(day + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
// The moment when a clock at the place shows this day and minute.
export function momentAt(tz, day, min) {
  const want = Date.parse(day + "T00:00:00Z") + min * 60000; let t = want;
  for (let i = 0; i < 3; i++) { const p = clock(tz, t); t += want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second); }
  return t;
}
export function dayAt(tz, now) {
  const p = clock(tz, now), day = `${p.year}-${p.month}-${p.day}`;
  return {day, ends: momentAt(tz, dayAfter(day), 0), min: +p.hour * 60 + +p.minute};
}
const goodDay = d => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d));
const goodTz = tz => { try { new Intl.DateTimeFormat("en", {timeZone: tz}); return typeof tz === "string" && tz.length < 60; } catch { return false; } };
const isPro = (p, now) => p.pro_until > now;
const planOf = (p, now) => (isPro(p, now) ? PRO : FREE);
const selling = env => !!env.PADDLE_WEBHOOK_SECRET;            // without it nobody's payment could be confirmed

// Counts something and says whether it is still under the limit.
async function under(db, k, max, ends) {
  const r = await one(db, "INSERT INTO hits (k, n, ends) VALUES (?,1,?) ON CONFLICT (k) DO UPDATE SET n = n + 1 RETURNING n", k, ends);
  return r.n <= max;
}

// A phone number as WhatsApp wants it: digits only, with the country code. "" when none was typed, null when it can't be right.
export function phoneOf(text, cc) {
  const t = clip(text, 30); if (!t) return "";
  if (!/^[+0-9 ().-]+$/.test(t)) return null;
  let d = t.replace(/\D/g, "");
  if (t.startsWith("+")) { /* complete */ } else if (d.startsWith("00")) d = d.slice(2); else if (cc) d = (cc.length + 10 === d.length && d.startsWith(cc) ? "" : cc) + d.replace(/^0+/, ""); else return null;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

// How long the people ahead will take, from today's own pace. Always a range, because it's a guess.
export function estimate(ahead, pace) {
  if (!ahead || !pace) return null;
  const total = ahead * pace, to = Math.max(5, Math.ceil(total * 1.25 / 5) * 5);
  return {from: Math.min(Math.floor(total * 0.8 / 5) * 5, to - 5), to};
}

// Times an owner offers for one queue: {on, days: [1..5], from, to, step, per}; minutes of the day, 0 = Sunday.
const readBook = q => { try { const b = JSON.parse(q.book || "null"); return b && Array.isArray(b.days) ? b : null; } catch { return null; } };
function cleanBook(b) {
  b = asObject(b); const n = k => Number.isInteger(b[k]) ? b[k] : -1, days = [...new Set(Array.isArray(b.days) ? b.days : [])].filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (!days.length) fail(400, "Choose at least one day.");
  if (n("from") < 0 || n("to") > 1440 || n("to") - n("from") < 5) fail(400, "The closing time must be after the opening time.");
  if (n("step") < 5 || n("step") > 240) fail(400, "Each appointment must be 5 to 240 minutes long.");
  if (n("per") < 1 || n("per") > 20) fail(400, "Take 1 to 20 people at each time.");
  return {on: !!b.on, days, from: b.from, to: b.to, step: b.step, per: b.per};
}
const timesOf = b => { const out = []; for (let t = b.from; t + b.step <= b.to; t += b.step) out.push(t); return out; };
const hhmm = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

// Messages out: tells the owner's own software when something happens. Signed, so it can check the message is from us.
const hookOk = u => { try { const x = new URL(u); return u.length <= 300 && x.protocol === "https:" && !x.username && !x.password && !x.port && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(x.hostname) && !/(^|\.)(localhost|local|internal|lan|home)$/i.test(x.hostname) && !/^(queue|list)hawk-api\./i.test(x.hostname); } catch { return false; } };
async function sendHook(deps, url, secret, data, now) {
  const text = JSON.stringify(data), t = Math.floor(now / 1000), sig = Array.from(await hmac(secret, t + "." + text), x => x.toString(16).padStart(2, "0")).join("");
  const r = await (deps.fetch || fetch)(url, {method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000), headers: {"Content-Type": "application/json", "QueueHawk-Signature": `t=${t},v1=${sig}`}, body: text});
  return r.status;
}
const sha = async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))), x => x.toString(16).padStart(2, "0")).join("");
const perMinute = new Map();                                 // API calls in this minute, counted in memory

// Counts per queue, day and hour. No names. The same sum is used for today and for the days already closed.
const HOUR = "MIN(23, MAX(0, CAST((created - (purge_at - 86400000)) / 3600000 AS INTEGER)))";
const SUMS = `COUNT(*) AS joined, SUM(status = 'done') AS done, SUM(status = 'missed') AS missed, SUM(status = 'left') AS gone,
  SUM(CASE WHEN called IS NULL THEN 0 ELSE called - created END) AS wait_ms, SUM(called IS NOT NULL) AS wait_n,
  SUM(CASE WHEN status = 'done' AND called IS NOT NULL THEN MIN(changed - called, 3600000) ELSE 0 END) AS serve_ms, SUM(status = 'done' AND called IS NOT NULL) AS serve_n`;
const OWNED = ["tokens", "bookings", "stats", "api_keys", "queues", "staff"];   // everything that goes when a place goes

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
  const url = new URL(req.url), path = url.pathname.replace(/\/+$/, "") || "/", method = req.method, db = env.DB, now = deps.now ? deps.now() : Date.now();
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
    const q = await one(db, `SELECT q.*, p.name AS place, p.tz, p.open, p.pro_until, p.owner, p.phones, p.cc, p.hook_url, p.hook_secret,
      (SELECT COUNT(*) FROM queues o WHERE o.place_id = q.place_id AND (o.created < q.created OR (o.created = q.created AND o.prefix < q.prefix))) AS rank
      FROM queues q JOIN places p ON p.id = q.place_id WHERE q.id = ?`, code);
    if (!q) fail(404, "This QR code isn't in use any more. Please ask at the counter.");
    q.over = q.rank >= planOf(q, now).queues; q.live = !!q.open && !q.over;
    q.times = isPro(q, now) && !q.over && readBook(q)?.on ? readBook(q) : null;       // appointments are part of Pro
    return q;
  };
  const tell = (q, event, t, extra) => {
    if (!q.hook_url || !isPro(q, now)) return;
    ctx.waitUntil(sendHook(deps, q.hook_url, q.hook_secret, {event, at: new Date(now).toISOString(), queue: {id: q.id, name: q.name}, ...(t ? {token: tokenOut(q, t)} : {}), ...extra}, now).catch(() => {}));
  };
  const STATUS = {waiting: "waiting", called: "called", done: "completed", missed: "not_found", left: "left"};
  const pageLink = file => (env.ALLOWED_ORIGIN || "https://chetan864.github.io") + "/queuehawk/" + file;
  const tokenOut = (q, t) => ({id: t.id, token: label({prefix: q.prefix, num: t.num}), name: t.name, status: STATUS[t.status], counter: t.counter || null, appointment: t.appt || null, link: pageLink("token.html#" + t.id)});
  // Minutes per customer now: the last ten served today, or the owner's own figure, shared by the counters at work.
  const paceOf = async (q, day) => {
    const r = await one(db, "SELECT AVG(ms) AS ms, COUNT(*) AS n FROM (SELECT MIN(changed - called, 3600000) AS ms FROM tokens WHERE queue_id = ? AND day = ? AND status = 'done' AND called IS NOT NULL ORDER BY changed DESC LIMIT 10)", q.id, day);
    const each = r.n >= 3 ? Math.max(0.5, r.ms / 60000) : q.mins; if (!each) return 0;
    return each / Math.max(1, (await one(db, "SELECT COUNT(DISTINCT by_user) AS n FROM tokens WHERE queue_id = ? AND day = ? AND called > ? AND by_user NOT LIKE 'ready:%'", q.id, day, now - 1800000)).n);
  };
  const lineLength = (q, day) => one(db, "SELECT COUNT(*) AS n FROM tokens WHERE queue_id = ? AND day = ? AND status = 'waiting'", q.id, day);
  // One statement gives the number, checks the day's limit and saves the token, so two people can't get the same number.
  const addToken = async (q, name, device, {phone = null, appt = null, pos = null, id = newId()} = {}) => {
    const {day, ends} = dayAt(q.tz, now), max = planOf(q, now).perDay;
    for (let i = 0; i < 4; i++) {
      try {
        const n = await run(db, `INSERT INTO tokens (id, queue_id, place_id, day, num, pos, name, device, status, created, changed, purge_at, phone, appt)
          SELECT ?1, ?2, ?3, ?4, n, COALESCE(?12, n), ?5, ?6, 'waiting', ?7, ?7, ?8, ?10, ?11 FROM (SELECT COALESCE(MAX(num), 0) + 1 AS n FROM tokens WHERE queue_id = ?2 AND day = ?4)
          WHERE (SELECT COUNT(*) FROM tokens WHERE place_id = ?3 AND day = ?4) < ?9`, id, q.id, q.place_id, day, name, device, now, ends, max, phone, appt, pos);
        if (!n) fail(409, device ? "Today's tokens are finished. Please ask at the counter." : `Today's ${max} tokens are used up.` + (isPro(q, now) ? "" : " QueueHawk Pro gives you " + PRO.perDay + " a day."));
        const t = {...(await one(db, "SELECT * FROM tokens WHERE id = ?", id)), prefix: q.prefix}; tell(q, "token.created", t); return t;
      } catch (e) {
        if (e instanceof HttpError) throw e;
        if (device) { const had = await one(db, "SELECT * FROM tokens WHERE queue_id = ? AND day = ? AND device = ? AND status IN ('waiting','called')", q.id, day, device); if (had) return {...had, prefix: q.prefix, had: true}; }
      }
    }
    fail(503, "The queue is busy. Please try again.");
  };

  if ((m = path.match(/^\/q\/([a-z0-9]{8})$/)) && method === "GET") {
    const q = await queueOf(m[1]);
    const {day} = dayAt(q.tz, now), {n} = await lineLength(q, day);
    return {place: q.place, queue: q.name, open: q.live, waiting: n, about: estimate(n, n && await paceOf(q, day)), mail: !!env.MAIL_URL, phones: !!q.phones, cc: q.cc, book: !!q.times};
  }
  // The waiting-room screen. Anyone with the QR code can open it, so it has numbers and no names.
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/tv$/)) && method === "GET") {
    const q = await queueOf(m[1]), {day} = dayAt(q.tz, now), qs = (await all(db, "SELECT id, name, prefix FROM queues WHERE place_id = ? ORDER BY created, prefix", q.place_id)).slice(0, planOf(q, now).queues);
    const rows = await all(db, "SELECT queue_id, num, counter, called, status FROM tokens WHERE place_id = ? AND day = ? AND status IN ('called','waiting') ORDER BY pos, num", q.place_id, day);
    return {place: q.place, open: !!q.open, queues: qs.map(x => { const of = s => rows.filter(r => r.queue_id === x.id && r.status === s), wait = of("waiting");
      return {name: x.name, code: x.id, waiting: wait.length, next: wait.slice(0, 5).map(r => label({prefix: x.prefix, num: r.num})), serving: of("called").sort((a, b) => b.called - a.called).slice(0, 8).map(r => ({token: label({prefix: x.prefix, num: r.num}), counter: r.counter, at: r.called}))}; })};
  }
  const phoneFrom = q => { const p = phoneOf(body.phone, q.cc); if (p === null) fail(400, q.cc ? "Check the phone number, or leave it empty." : "Start the phone number with + and the country code, or leave it empty."); return p || null; };
  const visitor = async () => {
    const ip = b64u((await hmac((await secrets(env)).salt, "ip:" + (req.headers.get("CF-Connecting-IP") || ""))).slice(0, 12)), slot = Math.floor(now / 600000);
    if (!(await under(db, `join:${ip}:${slot}`, JOINS_PER_10_MIN, now + 1200000))) fail(429, "Too many tokens from here in a short time. Please ask at the counter.");
  };
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/join$/)) && method === "POST") {
    const q = await queueOf(m[1]);
    if (!q.live) fail(409, "This queue isn't taking tokens right now. Please ask at the counter.");
    const name = clip(body.name, 40), email = clip(body.email, 120).toLowerCase(), device = clip(body.device, 64);
    if (!name) fail(400, "Type your name.");
    if (email && !isEmail(email)) fail(400, "Check the email address, or leave it empty.");
    if (!/^[A-Za-z0-9-]{16,64}$/.test(device)) fail(400, "Reload the page and try again.");
    const phone = q.phones ? phoneFrom(q) : null;
    await visitor();
    const t = await addToken(q, name, device, {phone});
    if (email && env.MAIL_URL && !t.had) ctx.waitUntil(mailCopy(env, deps, email, t, {name: q.place}, now));
    return {id: t.id, token: label(t), had: !!t.had};
  }
  if ((m = path.match(/^\/t\/([a-f0-9]{24})$/)) && method === "GET") {
    const t = await one(db, "SELECT t.*, q.prefix, q.mins, q.name AS queue, p.name AS place, p.tz FROM tokens t JOIN queues q ON q.id = t.queue_id JOIN places p ON p.id = t.place_id WHERE t.id = ?", m[1]);
    if (!t || t.purge_at <= now) fail(404, "This token has ended. Tokens last for one day.");
    const ahead = t.status === "waiting" ? (await one(db, "SELECT COUNT(*) AS n FROM tokens WHERE queue_id = ? AND day = ? AND status = 'waiting' AND (pos < ? OR (pos = ? AND num < ?))", t.queue_id, t.day, t.pos, t.pos, t.num)).n : 0;
    const serving = await all(db, "SELECT num FROM tokens WHERE queue_id = ? AND day = ? AND status = 'called' ORDER BY changed DESC LIMIT 5", t.queue_id, t.day);
    return {token: label(t), name: t.name, status: t.status, ahead, about: estimate(ahead, ahead && await paceOf({id: t.queue_id, mins: t.mins}, t.day)), counter: t.status === "called" ? t.counter : "", appt: t.appt, serving: serving.map(s => label({prefix: t.prefix, num: s.num})), place: t.place, queue: t.queue, code: t.queue_id};
  }
  if ((m = path.match(/^\/t\/([a-f0-9]{24})\/leave$/)) && method === "POST") {
    await leave(m[1]);
    return {ok: true};
  }

  // ----- appointments: no sign-in. A link with a long random id is the person's own way back to their booking -----
  const dayFrom = d => { if (!goodDay(d)) fail(400, "Choose a day."); return d; };
  const freeTimes = async (q, asked) => {
    const b = q.times, today = dayAt(q.tz, now), days = [];
    if (!b) fail(409, "Appointments aren't open here. Please ask at the counter.");
    for (let i = 0; i < BOOK_DAYS; i++) { const d = dayAfter(today.day, i); if (b.days.includes(new Date(d + "T00:00:00Z").getUTCDay()) && (i || timesOf(b).some(t => t > today.min))) days.push(d); }
    const day = days.includes(asked) ? asked : days[0], taken = day ? await all(db, "SELECT min, COUNT(*) AS n FROM bookings WHERE queue_id = ? AND day = ? GROUP BY min", q.id, day) : [];
    return {days, day: day || null, times: day ? timesOf(b).filter(t => day !== today.day || t > today.min).map(t => ({time: hhmm(t), min: t, left: Math.max(0, b.per - (taken.find(x => x.min === t)?.n || 0))})) : []};
  };
  const book = async (q, device) => {
    const min = Number.isInteger(body.min) ? body.min : /^\d\d:\d\d$/.test(body.time) ? +body.time.slice(0, 2) * 60 + +body.time.slice(3) : -1, name = clip(body.name, 40), day = dayFrom(body.day), f = await freeTimes(q, day);
    if (!name) fail(400, device ? "Type your name." : "Type the customer's name.");
    if (f.day !== day || !f.times.some(t => t.min === min)) fail(409, "That time isn't offered. Choose another one.");
    const phone = q.phones || !device ? phoneFrom(q) : null, id = newId();
    const n = await run(db, `INSERT INTO bookings (id, queue_id, place_id, day, min, name, phone, device, created, purge_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
      WHERE (SELECT COUNT(*) FROM bookings WHERE queue_id = ?2 AND day = ?4 AND min = ?5) < ?11 AND (SELECT COUNT(*) FROM bookings WHERE queue_id = ?2 AND device = ?8 AND token_id IS NULL AND purge_at > ?9) < 2`, id, q.id, q.place_id, day, min, name, phone, device, now, momentAt(q.tz, dayAfter(day), 0), q.times.per);
    if (!n) fail(409, (await one(db, "SELECT COUNT(*) AS n FROM bookings WHERE queue_id = ? AND day = ? AND min = ?", q.id, day, min)).n >= q.times.per ? "Someone just took that time. Choose another one." : "You already have two appointments here. Cancel one first.");
    const b = await one(db, "SELECT * FROM bookings WHERE id = ?", id); tell(q, "appointment.created", null, {appointment: bookingOut(b)}); return b;
  };
  const bookingOut = b => ({id: b.id, day: b.day, time: hhmm(b.min), name: b.name, arrived: !!b.token_id, link: pageLink("book.html#" + b.id)});
  // Turns a booking into a token. People with an appointment go before walk-ins, in the order of their times.
  const arrive = async (q, b) => {
    if (b.token_id) return b.token_id;
    const id = newId(); if (!(await run(db, "UPDATE bookings SET token_id = ? WHERE id = ? AND token_id IS NULL", id, b.id))) return (await one(db, "SELECT token_id FROM bookings WHERE id = ?", b.id))?.token_id;
    try { await addToken(q, b.name, null, {phone: b.phone, appt: hhmm(b.min), pos: b.min - 100000, id}); } catch (e) { await run(db, "UPDATE bookings SET token_id = NULL WHERE id = ?", b.id); throw e; }
    return id;
  };
  const unbook = async (q, id) => { const b = await one(db, "DELETE FROM bookings WHERE id = ? AND queue_id = ? AND token_id IS NULL RETURNING *", id, q.id); if (b) tell(q, "appointment.cancelled", null, {appointment: bookingOut(b)}); return !!b; };
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/times$/)) && method === "GET") { const q = await queueOf(m[1]); return {place: q.place, queue: q.name, phones: !!q.phones, cc: q.cc, ...(await freeTimes(q, url.searchParams.get("day")))}; }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/book$/)) && method === "POST") {
    const q = await queueOf(m[1]), device = clip(body.device, 64);
    if (!/^[A-Za-z0-9-]{16,64}$/.test(device)) fail(400, "Reload the page and try again.");
    await visitor(); return {id: (await book(q, device)).id};
  }
  if ((m = path.match(/^\/b\/([a-f0-9]{24})(\/arrive|\/cancel)?$/)) && method === (m[2] ? "POST" : "GET")) {
    const b = await one(db, "SELECT * FROM bookings WHERE id = ? AND purge_at > ?", m[1], now); if (!b) fail(404, "This appointment was cancelled or has passed.");
    const q = await queueOf(b.queue_id), opens = momentAt(q.tz, b.day, b.min) - EARLY;
    if (m[2] === "/cancel") { if (!(await unbook(q, b.id))) fail(409, "You already checked in. Leave the queue from your token page."); return {ok: true}; }
    if (m[2]) { if (now < opens) fail(409, "You can check in from 15 minutes before your time."); return {token: await arrive(q, b)}; }
    return {place: q.place, queue: q.name, code: q.id, day: b.day, time: hhmm(b.min), name: b.name, token: b.token_id, ready: now >= opens};
  }

  // ----- the owner's report -----
  const report = async (placeId, plan, tz, asked) => {
    const days = Math.min(plan.days, Math.max(1, Math.floor(Number(asked)) || 7)), today = dayAt(tz, now).day, from = dayAfter(today, 1 - days);
    const rows = [...(await all(db, "SELECT queue_id, day, hour, joined, done, missed, gone, wait_ms, wait_n, serve_ms, serve_n FROM stats WHERE place_id = ? AND day >= ?", placeId, from)),
      ...(await all(db, `SELECT queue_id, day, ${HOUR} AS hour, ${SUMS} FROM tokens WHERE place_id = ? GROUP BY 1, 2, 3`, placeId))];
    const sum = rs => { const t = k => rs.reduce((a, r) => a + (r[k] || 0), 0), avg = k => (t(k + "_n") ? Math.round(t(k + "_ms") / t(k + "_n") / 6000) / 10 : null); return {tokens: t("joined"), completed: t("done"), not_found: t("missed"), left: t("gone"), wait_minutes: avg("wait"), service_minutes: avg("serve")}; };
    const names = await all(db, "SELECT id, name FROM queues WHERE place_id = ? ORDER BY created, prefix", placeId);
    return {from, to: today, total: sum(rows), days: Array.from({length: days}, (_, i) => dayAfter(from, i)).map(d => ({day: d, ...sum(rows.filter(r => r.day === d))})), hours: Array.from({length: 24}, (_, h) => sum(rows.filter(r => r.hour === h)).tokens), queues: names.map(x => ({id: x.id, name: x.name, ...sum(rows.filter(r => r.queue_id === x.id))}))};
  };

  // ----- the API, for the owner's own software -----
  if (path.startsWith("/v1/")) {
    const key = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (req.headers.get("Origin")) fail(403, "Call the API from your server, not from a web page. A key in a web page can be copied by anyone.");
    const k = /^qhk_[A-Za-z0-9_-]{43}$/.test(key) && await one(db, "SELECT k.id AS key_id, k.last_used, p.* FROM api_keys k JOIN places p ON p.id = k.place_id WHERE k.hash = ?", await sha(key));
    if (!k) fail(401, "This API key isn't right, or it was cancelled.");
    if (!isPro(k, now)) fail(403, "The API is part of QueueHawk Pro.");
    const slot = Math.floor(now / 60000), had = perMinute.get(k.id), count = had?.slot === slot ? had.n + 1 : 1;
    if (perMinute.size > 5000) perMinute.clear();
    perMinute.set(k.id, {slot, n: count});
    if (count > API.perMinute) fail(429, `Up to ${API.perMinute} calls a minute. Wait a minute, then try again.`);
    if (!(await under(db, `api:${k.id}:${new Date(now).toISOString().slice(0, 10)}`, API.perDay, now + 2 * DAY))) fail(429, `Up to ${API.perDay} calls a day. The count starts again at midnight UTC.`);
    if (now - (k.last_used || 0) > 3600000) await run(db, "UPDATE api_keys SET last_used = ? WHERE id = ?", now, k.key_id);
    const own = async code => { const q = await one(db, "SELECT 1 AS x FROM queues WHERE id = ? AND place_id = ?", code, k.id) && await queueOf(code); if (!q) fail(404, "No queue of yours has that id."); return q; };
    const ownToken = async id => { const t = await one(db, "SELECT * FROM tokens WHERE id = ? AND place_id = ? AND purge_at > ?", id, k.id, now); if (!t) fail(404, "No token of yours has that id today."); return [t, await queueOf(t.queue_id)]; };
    const p = path.slice(3);
    if (p === "/queues" && method === "GET") { const {day} = dayAt(k.tz, now); return {queues: await Promise.all((await all(db, "SELECT id, name, prefix FROM queues WHERE place_id = ? ORDER BY created, prefix", k.id)).map(async q => ({id: q.id, name: q.name, prefix: q.prefix, waiting: (await lineLength(q, day)).n, open: !!k.open}))) }; }
    if ((m = p.match(/^\/queues\/([a-z0-9]{8})$/)) && method === "GET") {
      const q = await own(m[1]), {day} = dayAt(q.tz, now), rows = await all(db, "SELECT * FROM tokens WHERE queue_id = ? AND day = ? AND status IN ('waiting','called','missed') ORDER BY pos, num", q.id, day), of = s => rows.filter(r => r.status === s).map(r => tokenOut(q, r));
      return {id: q.id, name: q.name, open: q.live, called: of("called"), waiting: of("waiting"), not_found: of("missed")};
    }
    if ((m = p.match(/^\/queues\/([a-z0-9]{8})\/tokens$/)) && method === "POST") { const q = await own(m[1]), name = clip(body.name, 40); if (!name) fail(400, "Send the customer's name as name."); if (q.over) fail(409, "This queue isn't taking tokens."); return tokenOut(q, await addToken(q, name, null, {phone: phoneFrom(q)})); }
    if ((m = p.match(/^\/queues\/([a-z0-9]{8})\/next$/)) && method === "POST") {
      const q = await own(m[1]), counter = clip(body.counter, 20), who = "api:" + counter, {day} = dayAt(q.tz, now), t = await callNext(q, who, counter);
      if (t) return {called: tokenOut(q, t)};
      const cur = await one(db, "SELECT * FROM tokens WHERE queue_id = ? AND day = ? AND status = 'called' AND by_user = ?", q.id, day, who);
      if (cur) fail(409, `${label({prefix: q.prefix, num: cur.num})} is still at ${counter || "this counter"}. Mark it completed or not-found first.`);
      return {called: null};
    }
    if ((m = p.match(/^\/tokens\/([a-f0-9]{24})$/)) && method === "GET") { const [t, q] = await ownToken(m[1]); return tokenOut(q, t); }
    if ((m = p.match(/^\/tokens\/([a-f0-9]{24})\/(call|completed|not-found|back|leave)$/)) && method === "POST") {
      const [t, q] = await ownToken(m[1]);
      if (m[2] === "call") { if (!(await callOne(q, t.id, clip(body.counter, 20))) && t.status !== "called") fail(409, "Only a waiting token can be called. This one is " + STATUS[t.status].replace("_", " ") + "."); }
      else if (m[2] === "leave") await leave(t.id); else if (m[2] === "back") await putBack(q, t.id); else if (!(await finish(q, t.id, m[2] === "completed" ? "done" : "missed")) && STATUS[t.status] !== m[2].replace("-", "_")) fail(409, "Only a token that has been called can be marked. This one is " + STATUS[t.status].replace("_", " ") + ".");
      return tokenOut(q, (await ownToken(t.id))[0]);
    }
    if ((m = p.match(/^\/queues\/([a-z0-9]{8})\/times$/)) && method === "GET") { const f = await freeTimes(await own(m[1]), url.searchParams.get("day")); return {days: f.days, day: f.day, times: f.times.map(({time, left}) => ({time, left}))}; }
    if ((m = p.match(/^\/queues\/([a-z0-9]{8})\/appointments$/))) {
      const q = await own(m[1]);
      if (method === "GET") return {appointments: (await all(db, "SELECT * FROM bookings WHERE queue_id = ? AND day = ? ORDER BY min, created", q.id, url.searchParams.has("day") ? dayFrom(url.searchParams.get("day")) : dayAt(q.tz, now).day)).map(bookingOut)};
      if (method === "POST") return bookingOut(await book(q, null));
    }
    if ((m = p.match(/^\/appointments\/([a-f0-9]{24})$/)) && method === "DELETE") { const b = await one(db, "SELECT * FROM bookings WHERE id = ? AND place_id = ?", m[1], k.id); if (!b || !(await unbook(await queueOf(b.queue_id), b.id))) fail(404, "No open appointment of yours has that id."); return {ok: true}; }
    if (p === "/report" && method === "GET") return report(k.id, planOf(k, now), k.tz, url.searchParams.get("days"));
    fail(404, "There is no such address in the API.");
  }

  // ----- what staff and the API both do to a token -----
  async function leave(id) { const t = await one(db, "UPDATE tokens SET status = 'left', name = '', phone = NULL, changed = ? WHERE id = ? AND status IN ('waiting','missed') RETURNING *", now, id); if (t) tell(await queueOf(t.queue_id), "token.left", t); }
  async function finish(q, id, status, who) {
    const t = await one(db, "UPDATE tokens SET status = ?1, changed = ?2 WHERE id = ?3 AND queue_id = ?4 AND status = 'called' AND (?5 IS NULL OR by_user = ?5) RETURNING *", status, now, id, q.id, who || null);
    if (t) tell(q, status === "done" ? "token.completed" : "token.not_found", t); return t;
  }
  async function putBack(q, id) {                                        // they're back, or it was a wrong tap: first in line again
    try { const t = await one(db, "UPDATE tokens SET status = 'waiting', by_user = NULL, called = NULL, counter = '', changed = ?1, pos = (SELECT COALESCE(MIN(pos), 1) - 1 FROM tokens WHERE queue_id = ?2 AND day = ?3 AND status = 'waiting') WHERE id = ?4 AND queue_id = ?2 AND day = ?3 AND status IN ('missed','done','called') RETURNING *", now, q.id, dayAt(q.tz, now).day, id); if (t) tell(q, "token.back", t); }
    catch { fail(409, "This person already has a newer token."); }
  }
  // Calls one person out of turn, as at a food stall when their order is ready. Any number can be called this way.
  async function callOne(q, id, counter) {
    const t = await one(db, "UPDATE tokens SET status = 'called', by_user = 'ready:' || id, changed = ?1, called = ?1, counter = ?2 WHERE id = ?3 AND queue_id = ?4 AND day = ?5 AND status = 'waiting' RETURNING *", now, counter, id, q.id, dayAt(q.tz, now).day);
    if (t) tell(q, "token.called", t); return t;
  }
  // Picks and claims the next person in one statement. A counter that still has someone gets nobody new.
  async function callNext(q, who, counter) {
    const {day} = dayAt(q.tz, now);
    const t = await one(db, `UPDATE tokens SET status = 'called', by_user = ?1, changed = ?2, called = ?2, counter = ?5 WHERE id = (SELECT id FROM tokens WHERE queue_id = ?3 AND day = ?4 AND status = 'waiting' ORDER BY pos, num LIMIT 1)
      AND status = 'waiting' AND NOT EXISTS (SELECT 1 FROM tokens WHERE queue_id = ?3 AND day = ?4 AND status = 'called' AND by_user = ?1) RETURNING *`, who, now, q.id, day, counter);
    await run(db, "UPDATE places SET last_used = ? WHERE id = ? AND last_used < ?", now, q.place_id, now - DAY / 2);
    if (t) tell(q, "token.called", t); return t;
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
      phones: !!p.phones, cc: p.cc,
      queues: (await all(db, "SELECT id, name, prefix, mins, book FROM queues WHERE place_id = ? ORDER BY created, prefix", p.id)).map((q, i) => ({...q, book: readBook(q), over: i >= plan.queues})),
      api: mine ? {keys: await all(db, "SELECT id, name, tail, created, last_used AS used FROM api_keys WHERE place_id = ? ORDER BY created", p.id), max: API.keys, hook: p.hook_url || ""} : undefined,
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
    for (const t of OWNED) await run(db, `DELETE FROM ${t} WHERE place_id = ?`, p.id);
    await run(db, "DELETE FROM places WHERE id = ?", p.id);
  }
  if ((m = path.match(/^\/alerts\/([a-f0-9]{24})$/)) && method === "DELETE") { if (!admin) fail(403, "Owner only."); await run(db, "DELETE FROM alerts WHERE id = ?", m[1]); return {ok: true}; }

  if (path === "/places" && method === "POST") {
    const name = clip(body.name, 60);
    if (!name) fail(400, "Type the name of your place.");
    const tz = goodTz(body.tz) ? body.tz : "UTC", id = newId();
    const n = await run(db, "INSERT INTO places (id, owner, name, tz, open, created, last_used, cc) SELECT ?,?,?,?,1,?,?,? WHERE NOT EXISTS (SELECT 1 FROM places WHERE owner = ?)", id, me.id, name, tz, now, now, /^Asia\/(Kolkata|Calcutta)$/.test(tz) ? "91" : "", me.id);
    if (!n) fail(409, "You already have a place. Rename it in Settings.");
    await run(db, "INSERT INTO queues (id, place_id, name, prefix, created) VALUES (?,?,?,'A',?)", newCode(), id, clip(body.queue, 40) || "Front desk", now);
    return describe(await one(db, "SELECT * FROM places WHERE id = ?", id));
  }
  if ((m = path.match(/^\/places\/([a-f0-9]{24})$/)) && method === "PATCH") {
    const only = Object.keys(body).every(k => k === "open");           // any staff member can pause the queue
    const p = await placeFor(m[1], !only);
    if ("open" in body) await run(db, "UPDATE places SET open = ? WHERE id = ?", body.open ? 1 : 0, p.id);
    if ("name" in body) { const name = clip(body.name, 60); if (!name) fail(400, "Type the name of your place."); await run(db, "UPDATE places SET name = ? WHERE id = ?", name, p.id); }
    if ("phones" in body) await run(db, "UPDATE places SET phones = ? WHERE id = ?", body.phones ? 1 : 0, p.id);
    if ("cc" in body) { const cc = clip(body.cc, 6).replace(/^\+/, ""); if (cc && !/^[1-9]\d{0,3}$/.test(cc)) fail(400, "Type the country code only, such as 91."); await run(db, "UPDATE places SET cc = ? WHERE id = ?", cc, p.id); }
    return describe(await one(db, "SELECT * FROM places WHERE id = ?", p.id));
  }
  if ((m = path.match(/^\/places\/([a-f0-9]{24})\/report$/)) && method === "GET") { const p = await placeFor(m[1], true); return report(p.id, planOf(p, now), p.tz, url.searchParams.get("days")); }
  if ((m = path.match(/^\/places\/([a-f0-9]{24})\/keys(?:\/([a-f0-9]{24}))?$/)) && method === (m[2] ? "DELETE" : "POST")) {
    const p = await placeFor(m[1], true); let key;
    if (m[2]) await run(db, "DELETE FROM api_keys WHERE id = ? AND place_id = ?", m[2], p.id);
    else {
      if (!isPro(p, now)) fail(409, "The API is part of QueueHawk Pro.");
      key = "qhk_" + b64u(bytes(32));                                    // shown once; only its fingerprint is kept
      const n = await run(db, "INSERT INTO api_keys (id, place_id, name, hash, tail, created) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM api_keys WHERE place_id = ?) < ?", newId(), p.id, clip(body.name, 40) || "My software", await sha(key), key.slice(-4), now, p.id, API.keys);
      if (!n) fail(409, `You can have up to ${API.keys} keys. Cancel one first.`);
    }
    return {...(await describe(p)), key};
  }
  if ((m = path.match(/^\/places\/([a-f0-9]{24})\/hook$/)) && method === "POST") {
    const p = await placeFor(m[1], true), to = clip(body.url, 400); let secret, answer;
    if (!to) await run(db, "UPDATE places SET hook_url = NULL, hook_secret = NULL WHERE id = ?", p.id);
    else {
      if (!isPro(p, now)) fail(409, "Messages to your software are part of QueueHawk Pro.");
      if (!hookOk(to)) fail(400, "Use a public web address that starts with https://");
      secret = "qhs_" + b64u(bytes(32));
      await run(db, "UPDATE places SET hook_url = ?, hook_secret = ? WHERE id = ?", to, secret, p.id);
      answer = await sendHook(deps, to, secret, {event: "test", at: new Date(now).toISOString()}, now).catch(() => 0);
    }
    return {...(await describe(await one(db, "SELECT * FROM places WHERE id = ?", p.id))), secret, answer};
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
    const rows = await all(db, `SELECT id, num, name, status, by_user, changed, phone, counter, appt FROM tokens WHERE queue_id = ? AND day = ? AND status IN ('called','missed') OR id IN (SELECT id FROM tokens WHERE queue_id = ? AND day = ? AND status = 'done' ORDER BY changed DESC LIMIT 5) ORDER BY changed DESC`, q.id, day, q.id, day);
    const waiting = await all(db, "SELECT id, num, name, phone, appt FROM tokens WHERE queue_id = ? AND day = ? AND status = 'waiting' ORDER BY pos, num LIMIT 50", q.id, day);
    const n = await one(db, "SELECT COUNT(*) AS today, SUM(queue_id = ? AND status = 'waiting') AS waiting, SUM(queue_id = ? AND status = 'done') AS done FROM tokens WHERE place_id = ? AND day = ?", q.id, q.id, q.place_id, day);
    const show = r => ({id: r.id, token: label({prefix: q.prefix, num: r.num}), name: r.name, phone: r.phone || undefined, counter: r.counter || undefined, appt: r.appt || undefined}), of = s => rows.filter(r => r.status === s);
    return {queue: {id: q.id, name: q.name}, open: !!q.open, current: of("called").filter(r => r.by_user === me.id).map(show)[0] || null, others: of("called").filter(r => r.by_user !== me.id).map(show),
      waiting: waiting.map(show), missed: of("missed").map(show), done: of("done").map(show), counts: {waiting: n.waiting || 0, done: n.done || 0, today: n.today || 0, limit: planOf(q, now).perDay}};
  };
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/board$/)) && method === "GET") return board(await mine(m[1]));
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/next$/)) && method === "POST") {
    const q = await mine(m[1]);
    if (body.token) {
      if (!["done", "missed"].includes(body.result)) fail(400, "Choose Completed or Not found.");
      // A second tap, or a second screen, finds nothing left to mark, so it doesn't skip a person.
      if (!(await finish(q, String(body.token), body.result, me.id))) return board(q);
    }
    if (!body.stop) await callNext(q, me.id, clip(body.counter, 20));    // stop: finish this person and take a break
    return board(q);
  }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/bookings(?:\/([a-f0-9]{24})(\/arrive)?)?$/))) {
    const q = await mine(m[1]);
    if (!m[2] && method === "GET") { const day = url.searchParams.has("day") ? dayFrom(url.searchParams.get("day")) : dayAt(q.tz, now).day; return {day, today: dayAt(q.tz, now).day, list: (await all(db, "SELECT * FROM bookings WHERE queue_id = ? AND day = ? ORDER BY min, created", q.id, day)).map(b => ({...bookingOut(b), phone: b.phone || undefined}))}; }
    if (!m[2] && method === "POST") return bookingOut(await book(q, null));
    if (m[2] && !m[3] && method === "DELETE") { if (!(await unbook(q, m[2]))) fail(409, "They already checked in, or it was cancelled."); return {ok: true}; }
    if (m[3] && method === "POST") {
      const b = await one(db, "SELECT * FROM bookings WHERE id = ? AND queue_id = ?", m[2], q.id); if (!b) fail(404, "This appointment was cancelled.");
      if (b.day !== dayAt(q.tz, now).day) fail(409, "This appointment is for another day.");
      await arrive(q, b); return board(q);
    }
  }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/add$/)) && method === "POST") {
    const q = await mine(m[1]), name = clip(body.name, 40);
    if (!name) fail(400, "Type the customer's name.");
    const t = await addToken(q, name, null, {phone: phoneFrom(q)});
    return {...(await board(q)), added: label(t)};
  }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})\/(back|finish|ready)\/([a-f0-9]{24})$/)) && method === "POST") {
    const q = await mine(m[1]);
    if (m[2] === "ready") { await callOne(q, m[3], clip(body.counter, 20)); return board(q); }
    if (m[2] === "back") await putBack(q, m[3]); else await finish(q, m[3], "done");
    return board(q);
  }
  if ((m = path.match(/^\/q\/([a-z0-9]{8})$/)) && (method === "PATCH" || method === "DELETE")) {
    const q = await queueOf(m[1]), p = await placeFor(q.place_id, true);
    if (method === "PATCH") {
      if ("name" in body) { const name = clip(body.name, 40); if (!name) fail(400, "Type a name for the queue."); await run(db, "UPDATE queues SET name = ? WHERE id = ?", name, q.id); }
      if ("mins" in body) { const n = Number(body.mins); if (!(Number.isInteger(n) && n >= 0 && n <= 240)) fail(400, "Type whole minutes, up to 240. Use 0 if you don't know."); await run(db, "UPDATE queues SET mins = ? WHERE id = ?", n, q.id); }
      if ("book" in body) { const b = cleanBook(body.book); if (b.on && !isPro(q, now)) fail(409, "Appointments are part of QueueHawk Pro."); await run(db, "UPDATE queues SET book = ? WHERE id = ?", JSON.stringify(b), q.id); }
    }
    else {
      if ((await one(db, "SELECT COUNT(*) AS n FROM queues WHERE place_id = ?", p.id)).n < 2) fail(409, "A place needs at least one queue.");
      for (const t of ["tokens", "bookings", "stats"]) await run(db, `DELETE FROM ${t} WHERE queue_id = ?`, q.id); await run(db, "DELETE FROM queues WHERE id = ?", q.id);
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

// Every hour: yesterday's tokens become nameless counts and go, and places unused for a year.
export async function purge(db, now = Date.now()) {
  await run(db, `INSERT OR REPLACE INTO stats (queue_id, day, hour, place_id, joined, done, missed, gone, wait_ms, wait_n, serve_ms, serve_n)
    SELECT queue_id, day, ${HOUR}, MAX(place_id), ${SUMS} FROM tokens WHERE purge_at <= ? GROUP BY 1, 2, 3`, now);
  await run(db, "DELETE FROM tokens WHERE purge_at <= ?", now);
  await run(db, "DELETE FROM bookings WHERE purge_at <= ?", now);
  await run(db, "DELETE FROM stats WHERE day < ?", new Date(now - 100 * DAY).toISOString().slice(0, 10));
  await run(db, "DELETE FROM hits WHERE ends <= ?", now);
  await run(db, "DELETE FROM mails WHERE at < ?", now - 3600000);
  const old = await all(db, "SELECT id FROM places WHERE last_used < ? AND pro_until < ? LIMIT 20", now - 365 * DAY, now);
  for (const p of old) { for (const t of OWNED) await run(db, `DELETE FROM ${t} WHERE place_id = ?`, p.id); await run(db, "DELETE FROM places WHERE id = ?", p.id); }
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
