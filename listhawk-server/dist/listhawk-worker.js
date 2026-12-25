// ListHawk server, bundled into one file to paste into the Cloudflare dashboard. Built from listhawk-server/worker.js.

// docs/listhawk/pii.js
var VD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
];
var VP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
];
function verhoeff(d) {
  let c = 0;
  [...d].reverse().forEach((ch, i) => {
    c = VD[c][VP[i % 8][+ch]];
  });
  return c === 0;
}
function luhn(d) {
  let total = 0, alt = false;
  for (const ch of [...d].reverse()) {
    let n = +ch;
    if (alt) n = n > 4 ? n * 2 - 9 : n * 2;
    total += n;
    alt = !alt;
  }
  return total % 10 === 0;
}
function ibanOk(s) {
  s = s.replace(/\s/g, "").toUpperCase();
  if (s.length < 15 || s.length > 34) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let r = 0;
  for (const c of moved) {
    const v = parseInt(c, 36);
    if (Number.isNaN(v)) return false;
    for (const d of String(v)) r = (r * 10 + +d) % 97;
  }
  return r === 1;
}
var NRIC_W = [2, 7, 6, 5, 4, 3, 2];
var NRIC_T = { S: [0, "JZIHGFEDCBA"], T: [4, "JZIHGFEDCBA"], F: [0, "XWUTRQPNMLK"], G: [4, "XWUTRQPNMLK"] };
function nricOk(s) {
  s = s.toUpperCase();
  if (s[0] === "M") return true;
  const [off, table] = NRIC_T[s[0]];
  let total = off;
  for (let i = 0; i < 7; i++) total += +s[i + 1] * NRIC_W[i];
  return table[total % 11] === s[8];
}
var NINO_BAD = /* @__PURE__ */ new Set(["BG", "GB", "KN", "NK", "NT", "TN", "ZZ"]);
var ninoOk = (s) => !NINO_BAD.has(s.replace(/\s/g, "").toUpperCase().slice(0, 2));
var digits = (f) => (s) => f(s.replace(/\D/g, ""));
var D = String.raw`(?<![\w-])`;
var E = String.raw`(?![\w-])`;
var KINDS = [
  ["EMAIL", String.raw`\b[A-Za-z0-9._%+-]{2,64}\s?[(\[{]\s?at\s?[)\]}]\s?[A-Za-z0-9-]{2,}\s?(?:\.|[(\[{]?\s?dot\s?[)\]}]?)\s?[A-Za-z]{2,}\b|\b[A-Za-z0-9._%+-]{2,64} at (?:gmail|yahoo|outlook|hotmail|rediffmail|icloud|proton|protonmail) ?(?:\.| dot ) ?[A-Za-z]{2,}\b`, "i", null],
  ["PHONE", String.raw`\b(?:https?://)?(?:wa\.me|t\.me|telegram\.me|api\.whatsapp\.com/send\?phone=)/?\+?[\w]{4,32}`, "i", null],
  ["EMAIL", String.raw`(?<![\w.+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b`, "", null],
  ["UPI", String.raw`(?<![\w.+-])[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z]{1,30}(?![\w.@-])`, "", null],
  ["PAN", String.raw`\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b`, "", null],
  ["EMIRATES_ID", D + String.raw`784-?\d{4}-?\d{7}-?\d` + E, "", null],
  ["NRIC", String.raw`\b[STFGM]\d{7}[A-Z]\b`, "i", nricOk],
  ["NINO", String.raw`\b(?![DFIQUV])[A-Z](?![DFIOQUV])[A-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b`, "", ninoOk],
  ["CARD", D + String.raw`(?:\d[ -]?){12,18}\d` + E, "", digits((d) => d.length >= 13 && d.length <= 19 && luhn(d))],
  ["AADHAAR", D + String.raw`[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}` + E, "", digits((d) => d.length === 12 && verhoeff(d))],
  ["SSN", String.raw`(?<!\d)(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?!\d)`, "", null],
  ["IBAN", String.raw`\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b`, "", ibanOk],
  // ten digits that start like an Indian mobile number, however they are broken up: 98765.43210, 9 8 7 6 5 4 3 2 1 0
  ["PHONE", String.raw`(?<![\w+]|\d[ .,_-])(?:\+?91[ .,_-]{0,2}|0)?[6-9](?:[ .,_-]?\d){9}(?![ .,_-]?\d)`, "", null],
  ["PHONE", String.raw`(?<![\w+])(?:\+91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)|(?<![\w+])(?:\+971[ -]?|0)5\d[ -]?\d{3}[ -]?\d{4}(?!\d)|(?<!\w)\+\d{1,3}[ -]?\(?\d{1,4}\)?(?:[ -]?\d{2,4}){2,4}(?!\d)|(?<![\w+(])(?:1[ .-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[ .-]?\d{3}[ .-]?\d{4}(?!\d)`, "", null]
].map(([label, p, f, check]) => ({ label, rx: new RegExp(p, "g" + f), check }));
var ZEROS = [1632, 1776, 2406, 2534, 2662, 2790, 2918, 3046, 3174, 3302, 3430, 65296];
function plain(text) {
  return text.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ").replace(/[\u0660-\u0d6f\uff10-\uff19]/g, (c) => {
    const n = c.charCodeAt(0), z = ZEROS.find((z2) => n >= z2 && n < z2 + 10);
    return z === void 0 ? c : String(n - z);
  });
}
function matches(text) {
  const taken = [];
  for (const k of KINDS) {
    for (const m of text.matchAll(k.rx)) {
      if (k.check && !k.check(m[0])) continue;
      const a = m.index, b = a + m[0].length;
      if (taken.some(([x, y]) => a < y && x < b)) continue;
      taken.push([a, b, k]);
    }
  }
  return taken.sort((p, q) => p[0] - q[0]);
}
function mask(text) {
  if (!text) return [text || "", 0];
  const found = matches(plain(text));
  let out = "", last = 0;
  for (const [a, b, k] of found) {
    out += text.slice(last, a) + `[${k.label}]`;
    last = b;
  }
  return [out + text.slice(last), found.length];
}

// listhawk-server/worker.js
var LIMITS = { title: 90, details: 1500, area: 60, city: 40, nickname: 24, message: 1e3, note: 300 };
var DAY = 864e5;
var LISTING_DAYS = 30;
var THREAD_DAYS = 90;
var RULES_DAYS = 90;
var TOMBSTONE_DAYS = 180;
var LOG_DAYS = 365;
var INACTIVE_DAYS = 365;
var SESSION_DAYS = 14;
var RATE = { listing: 10, thread: 30, message: 150, report: 30, photo: 40, video: 5, contact: 10 };
var PURCHASE_DAYS = 3 * 365;
var FREE_ACTIVE = 5;
var PRO_ACTIVE = 50;
var PRO_BOOSTS = 4;
var PAID = {
  boost: { label: "Boost to top", inr: 49, env: "PADDLE_PRICE_BOOST", listing: true },
  feature7: { label: "Featured for 7 days", inr: 99, env: "PADDLE_PRICE_FEATURE7", listing: true, days: 7 },
  feature30: { label: "Featured for 30 days", inr: 249, env: "PADDLE_PRICE_FEATURE30", listing: true, days: 30 },
  rent90: { label: "Rent listing for 90 days", inr: 99, env: "PADDLE_PRICE_RENT90", listing: true, keep: 90 },
  rent365: { label: "Rent listing for a year", inr: 299, env: "PADDLE_PRICE_RENT365", listing: true, keep: 365 },
  pro_month: { label: "ListHawk Pro, monthly", inr: 299, env: "PADDLE_PRICE_PRO_MONTH", pro: true },
  pro_year: { label: "ListHawk Pro, yearly", inr: 2999, env: "PADDLE_PRICE_PRO_YEAR", pro: true }
};
var paidOn = (env) => !!(env.PADDLE_WEBHOOK_SECRET && env.PADDLE_CLIENT_TOKEN && Object.values(PAID).every((p) => env[p.env]));
var isPro = (u, now) => !!u && u.pro_until > now;
var purchaseKey = (sec) => sec.session + ":purchase";
var CATEGORIES = ["furniture", "electronics", "vehicles", "home", "clothes", "kids", "books", "tools", "housing", "services", "jobs", "free", "other"];
var CONDITIONS = ["", "New", "Unused", "Like new", "Small marks", "Good", "Heavily used", "Fair", "For parts"];
var KINDS2 = ["sell", "rent", "want"];
var AFTER = ["", "back", "buy", "keep"];
var SOON = ["", "week", "now"];
var MAX_PHOTOS = 3;
var VIDEO_CHARS = 17e5;
var MEDIA_ROOM = 4e8;
var VIDEO_ROOM = 25e7;
var PHOTO_BYTES = 22e4;
var PAYMENTS = ["Cash", "UPI", "Card in person", "Bank app in person"];
var CURRENCIES = ["INR", "USD", "CAD", "GBP", "EUR", "AED", "AUD", "SGD"];
var REASONS = ["scam", "prohibited", "offensive", "sexual", "private_info", "spam", "other"];
var FAST_HIDE = /* @__PURE__ */ new Set(["sexual", "private_info"]);
var HIDE_AFTER = 3;
var PROHIBITED = [
  [/(?<!\b(?:glue|heat|hot air|nail|spray|staple|paint|massage|grease|caulk|caulking|sealant|soldering|solder|price|label|foam|water) )\bguns?\b|\b(pistols?|rifles?|revolvers?|ammo|ammunition|bullets?|cartridges?|air ?soft gun|explosives?|grenades?)\b/i, "weapons and ammunition"],
  [/\b(ganja|charas|weed|marijuana|cannabis|cocaine|heroin|mdma|ecstasy|lsd|meth|opium|brown sugar|psychotropic)\b/i, "drugs"],
  [/\b(ivory|tiger (skin|claw|nail)|leopard skin|rhino horn|pangolin|star tortoise|turtle shell|elephant tusk|deer antler|parrots? for sale)\b/i, "protected wildlife"],
  [/\b(kidneys?|liver|organs?) (for sale|donor wanted|available)\b|\b(sell|buy) (my |a )?(kidney|organ)\b/i, "human organs"],
  [/\b(escort|call girl|massage with happy ending|adult services|sex work)\b/i, "adult services"],
  [/\b(replica|first copy|fake (id|aadhaar|pan|passport|licen[cs]e|certificate|degree|notes?|currency))\b/i, "fakes and forged documents"],
  [/\b(prescription (drugs?|medicines?)|schedule h|tramadol|codeine syrup|alprazolam|steroid injections?)\b/i, "prescription medicines"],
  [/\b(activated sim|pre-?activated sim|otp service|bank accounts? for sale|upi ids? for sale)\b/i, "accounts, SIM cards and OTP services"]
];
function prohibited(text) {
  for (const [rx, what] of PROHIBITED) if (rx.test(text)) return what;
  return "";
}
function hideContacts(text) {
  return mask(String(text || "").replace(/[\u200B-\u200D\u2060\uFEFF]/g, ""))[0].replace(/\[(PHONE|EMAIL|UPI)\]/g, (_, k) => `[${k === "UPI" ? "UPI ID" : k.toLowerCase()} hidden]`).replace(/\[(CARD|AADHAAR|PAN|SSN|IBAN|NRIC|NINO|EMIRATES_ID)\]/g, "[number hidden]");
}
var clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, n);
var cityKey = (c) => clip(c, LIMITS.city).toLowerCase().replace(/\s+/g, " ");
var enc = new TextEncoder();
var b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), (c) => c.charCodeAt(0));
function newId() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => x.toString(16).padStart(2, "0")).join("");
}
var HttpError = class extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
};
var fail = (status, msg) => {
  throw new HttpError(status, msg);
};
var ISSUERS = /* @__PURE__ */ new Set(["accounts.google.com", "https://accounts.google.com"]);
var JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
var jwksCache = { at: 0, keys: null };
async function googleKeys(fetchFn, now) {
  if (jwksCache.keys && now - jwksCache.at < 36e5) return jwksCache.keys;
  const r = await fetchFn(JWKS_URL);
  if (!r.ok) throw new Error("could not load Google's keys");
  jwksCache = { at: now, keys: (await r.json()).keys };
  return jwksCache.keys;
}
async function verifyGoogleToken(token, clientId, { fetchFn = fetch, now = Date.now() } = {}) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("not a token");
  const header = JSON.parse(new TextDecoder().decode(unb64u(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(unb64u(parts[1])));
  if (header.alg !== "RS256") throw new Error("wrong algorithm");
  const jwk = (await googleKeys(fetchFn, now)).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("unknown key");
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64u(parts[2]), enc.encode(parts[0] + "." + parts[1]));
  if (!ok) throw new Error("bad signature");
  if (!ISSUERS.has(claims.iss)) throw new Error("wrong issuer");
  if (claims.aud !== clientId) throw new Error("token is for another app");
  const t = Math.floor(now / 1e3);
  if (!(claims.exp > t) || !(claims.iat <= t + 300)) throw new Error("token expired");
  if (!claims.sub) throw new Error("no account id");
  return { sub: String(claims.sub), email: claims.email_verified === true ? String(claims.email || "").toLowerCase() : "" };
}
async function hmac(secret, text) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}
async function userIdFor(sub, salt) {
  return "u_" + Array.from((await hmac(salt, "google:" + sub)).slice(0, 16), (x) => x.toString(16).padStart(2, "0")).join("");
}
async function makeSession(payload, secret) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  return body + "." + b64u(await hmac(secret, body));
}
async function readSession(token, secret, now = Date.now()) {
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
  } catch {
    return null;
  }
}
var secretCache = null;
async function secrets(env) {
  if (env.SESSION_SECRET && env.ID_SALT) return { session: env.SESSION_SECRET, salt: env.ID_SALT };
  if (secretCache) return secretCache;
  const rand = () => {
    const a = new Uint8Array(32);
    crypto.getRandomValues(a);
    return b64u(a);
  };
  for (const k of ["session_secret", "id_salt"]) {
    await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").bind(k, rand()).run();
  }
  const get = async (k) => (await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(k).first()).value;
  secretCache = { session: env.SESSION_SECRET || await get("session_secret"), salt: env.ID_SALT || await get("id_salt") };
  return secretCache;
}
var one = (db, sql, ...a) => db.prepare(sql).bind(...a).first();
var all = async (db, sql, ...a) => (await db.prepare(sql).bind(...a).all()).results || [];
var run = (db, sql, ...a) => db.prepare(sql).bind(...a).run();
async function log(db, actor, action, type, id, detail = "", now = Date.now()) {
  await run(
    db,
    "INSERT INTO modlog (id, at, actor, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?,?)",
    newId(),
    now,
    actor,
    action,
    type,
    id,
    clip(detail, 300)
  );
}
async function countSince(db, sql, uid, since) {
  return (await one(db, sql, uid, since))?.n || 0;
}
function publicListing(r, viewer, now = Date.now()) {
  const pro = (r.user_pro_until || 0) > now;
  const mine = !!viewer && viewer === r.user_id;
  const out = {
    id: r.id,
    title: r.title,
    details: r.details,
    price: r.price,
    currency: r.currency,
    category: r.category,
    condition: r.condition,
    city: r.city,
    area: r.area,
    payments: JSON.parse(r.payments || "[]"),
    offers: !!r.offers,
    ships: !!r.ships,
    kind: r.kind || "sell",
    rates: JSON.parse(r.rates || "{}"),
    after: r.after_rent || "",
    soon: r.soon || "",
    photos: r.photo_ids ? String(r.photo_ids).split(",").map((p) => "/photos/" + p) : [],
    video: r.video_id ? "/videos/" + r.video_id : "",
    status: r.status,
    created: r.created,
    expires: r.expires,
    featured: (r.featured_until || 0) > now,
    featuredUntil: (r.featured_until || 0) > now ? r.featured_until : null,
    movedUp: r.sort_at && r.sort_at > r.created ? r.sort_at : null,
    seller: { nickname: r.nickname || "Seller", since: r.user_created || null, pro, shop: pro && r.user_shop ? r.user_shop : null },
    mine
  };
  if (mine && pro) out.stats = { views: r.views || 0, chats: r.chats || 0 };
  return out;
}
var SELLER_COLS = "(SELECT GROUP_CONCAT(id) FROM (SELECT id FROM photos WHERE listing_id = l.id ORDER BY pos)) AS photo_ids, (SELECT id FROM videos WHERE listing_id = l.id) AS video_id, u.nickname, u.created AS user_created, u.pro_until AS user_pro_until, u.shop_id AS user_shop";
function cleanListing(b) {
  const title = clip(b.title, LIMITS.title);
  if (title.length < 4) fail(400, "Add a title of at least 4 letters.");
  const details = clip(b.details, LIMITS.details);
  const city = clip(b.city, LIMITS.city);
  if (city.length < 2) fail(400, "Add your city so nearby buyers find it.");
  const category = CATEGORIES.includes(b.category) ? b.category : fail(400, "Pick a category.");
  let price = null;
  if (b.price !== "" && b.price != null) {
    price = Number(b.price);
    if (!Number.isFinite(price) || price < 0 || price > 1e9) fail(400, "That price doesn't look right.");
  }
  const kind = KINDS2.includes(b.kind) ? b.kind : "sell";
  const rates = {};
  if (kind === "rent") {
    for (const k of ["day", "month", "year"]) {
      const v = b.rates && b.rates[k];
      if (v === "" || v == null) continue;
      if (!Number.isFinite(Number(v)) || Number(v) <= 0 || Number(v) > 1e9) fail(400, "That rent doesn't look right.");
      rates[k] = Number(v);
    }
    if (!Object.keys(rates).length) fail(400, "Add the rent for a day, a month or a year.");
    if (category === "free") fail(400, "Pick another category for something you rent out.");
    price = rates.day ?? rates.month ?? rates.year;
  }
  const what = prohibited(`${title}
${details}`);
  if (what) fail(422, `ListHawk doesn't allow listings for ${what}. See the rules.`);
  return {
    title: hideContacts(title),
    details: hideContacts(details),
    area: hideContacts(clip(b.area, LIMITS.area)),
    city,
    city_key: cityKey(city),
    category,
    price: category === "free" ? 0 : price,
    currency: CURRENCIES.includes(b.currency) ? b.currency : "INR",
    condition: CONDITIONS.includes(b.condition) ? b.condition : "",
    payments: JSON.stringify((Array.isArray(b.payments) ? b.payments : []).filter((p) => PAYMENTS.includes(p))),
    offers: b.offers ? 1 : 0,
    ships: b.ships ? 1 : 0,
    kind,
    rates: JSON.stringify(rates),
    after_rent: kind === "rent" && AFTER.includes(b.after) ? b.after : "",
    soon: SOON.includes(b.soon) ? b.soon : ""
  };
}
async function route(req, env, ctx, deps) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method;
  const db = env.DB;
  const now = deps.now ? deps.now() : Date.now();
  const sec = await secrets(env);
  const body = method === "POST" || method === "PATCH" ? await req.json().catch(() => ({})) : {};
  const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const session = auth ? await readSession(auth, sec.session, now) : null;
  const me = session ? await one(db, "SELECT * FROM users WHERE id = ?", session.u) : null;
  const needUser = () => {
    if (!session) fail(401, "Sign in with Google first.");
    if (!me) fail(403, "Finish your profile first.");
    if (me.banned) fail(403, "This account can't post or message any more. Contact the grievance officer if you think that's wrong.");
    return me;
  };
  const needRules = (u) => {
    if (now - u.rules_ok > RULES_DAYS * DAY) fail(403, "Please read and accept the ListHawk rules again.");
  };
  const needAdmin = () => {
    if (!session || !session.a) fail(403, "Only the ListHawk owner can do this.");
  };
  const needRoom = async (u) => {
    const pro = isPro(u, now);
    const n = (await one(db, "SELECT COUNT(*) AS n FROM listings WHERE user_id = ? AND status = 'active' AND expires > ?", u.id, now)).n;
    if (n >= (pro ? PRO_ACTIVE : FREE_ACTIVE)) fail(409, pro ? `ListHawk Pro shows up to ${PRO_ACTIVE} listings at once. Mark one as sold first.` : `A free account shows up to ${FREE_ACTIVE} listings at once. Mark one as sold first` + (paidOn(env) ? `, or get ListHawk Pro to show up to ${PRO_ACTIVE}.` : "."));
  };
  if (me && now - me.last_seen > 6 * 36e5) await run(db, "UPDATE users SET last_seen = ? WHERE id = ?", now, me.id);
  if (path === "/health") return { ok: true };
  if (path === "/auth/google" && method === "POST") {
    let claims;
    try {
      claims = await (deps.verify || verifyGoogleToken)(body.credential, env.GOOGLE_CLIENT_ID, { now });
    } catch {
      fail(401, "Google sign-in didn't work. Try again.");
    }
    const uid = await userIdFor(claims.sub, sec.salt);
    const admins = String(env.ADMIN_EMAILS || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
    const admin = !!claims.email && admins.includes(claims.email);
    const user = await one(db, "SELECT * FROM users WHERE id = ?", uid);
    if (user && user.banned) fail(403, "This account can't use ListHawk any more. Contact the grievance officer if you think that's wrong.");
    const token = await makeSession({ u: uid, a: admin, exp: now + SESSION_DAYS * DAY }, sec.session);
    return { token, admin, needsProfile: !user, user: user ? { nickname: user.nickname, city: user.city } : null };
  }
  if (path === "/me" && method === "GET") {
    if (!session) fail(401, "Sign in with Google first.");
    return {
      user: me ? { nickname: me.nickname, city: me.city, since: me.created } : null,
      admin: !!session.a,
      needsProfile: !me,
      rulesDue: !!me && now - me.rules_ok > RULES_DAYS * DAY,
      plan: me ? planOf(me, now) : null
    };
  }
  if (path === "/me" && method === "POST") {
    if (!session) fail(401, "Sign in with Google first.");
    const nickname = clip(body.nickname, LIMITS.nickname);
    const city = clip(body.city, LIMITS.city);
    if (!me) {
      if (body.adult !== true) fail(400, "ListHawk is for people aged 18 and over.");
      if (body.rulesOk !== true) fail(400, "Please accept the rules to continue.");
      if (!/^[\p{L}\p{N} ._-]{2,24}$/u.test(nickname)) fail(400, "Pick a nickname of 2 to 24 letters or numbers.");
      if (hideContacts(nickname) !== nickname) fail(400, "Don't put a phone number or email in your nickname.");
      await run(
        db,
        "INSERT INTO users (id, nickname, city, created, last_seen, rules_ok) VALUES (?,?,?,?,?,?)",
        session.u,
        nickname,
        city,
        now,
        now,
        now
      );
    } else {
      if (nickname && !/^[\p{L}\p{N} ._-]{2,24}$/u.test(nickname)) fail(400, "Pick a nickname of 2 to 24 letters or numbers.");
      if (nickname && hideContacts(nickname) !== nickname) fail(400, "Don't put a phone number or email in your nickname.");
      await run(
        db,
        "UPDATE users SET nickname = ?, city = ?, rules_ok = ? WHERE id = ?",
        nickname || me.nickname,
        body.city == null ? me.city : city,
        body.rulesOk === true ? now : me.rules_ok,
        me.id
      );
    }
    const u = await one(db, "SELECT * FROM users WHERE id = ?", session.u);
    return { user: { nickname: u.nickname, city: u.city, since: u.created }, rulesDue: now - u.rules_ok > RULES_DAYS * DAY };
  }
  if (path === "/me" && method === "DELETE") {
    if (!session) fail(401, "Sign in with Google first.");
    if (me) {
      if (isPro(me, now) && me.pro_sub) await paddleApi(
        env,
        deps,
        "POST",
        `/subscriptions/${encodeURIComponent(me.pro_sub)}/cancel`,
        { effective_from: "immediately" }
      ).catch(() => log(db, me.id, "cancel_failed", "user", me.id, "Pro not cancelled on delete", now));
      await deleteAccount(db, me, now);
    }
    return { deleted: true };
  }
  if (path === "/me/export" && method === "GET") {
    const u = needUser();
    const threads = await all(db, "SELECT * FROM threads WHERE buyer_id = ? OR seller_id = ?", u.id, u.id);
    const msgs = await all(db, "SELECT thread_id, body, created FROM messages WHERE sender_id = ? ORDER BY created", u.id);
    return {
      app: "ListHawk",
      exported: new Date(now).toISOString(),
      profile: { nickname: u.nickname, city: u.city, since: u.created, rulesAccepted: u.rules_ok },
      listings: await all(db, "SELECT * FROM listings WHERE user_id = ?", u.id),
      conversations: threads.map((t) => ({ listing: t.listing_title, role: t.buyer_id === u.id ? "buyer" : "seller", started: t.created })),
      messagesYouSent: msgs,
      blocked: (await all(db, "SELECT created FROM blocks WHERE blocker_id = ?", u.id)).length,
      reportsYouMade: await all(db, "SELECT target_type, reason, created, status FROM reports WHERE reporter_id = ?", u.id),
      plan: planOf(u, now),
      payments: await all(db, "SELECT kind, listing_id, created, applied FROM purchases WHERE user_id = ?", u.id)
    };
  }
  if (path === "/listings" && method === "GET") {
    const city = cityKey(url.searchParams.get("city"));
    if (!city) fail(400, "Pick a city.");
    const q = clip(url.searchParams.get("q"), 60).toLowerCase();
    const cat = url.searchParams.get("cat") || "";
    const kind = url.searchParams.get("kind") || "";
    const first = !url.searchParams.get("before");
    const before = Number(url.searchParams.get("before")) || now + 1;
    let sql = `SELECT l.*, ${SELLER_COLS} FROM listings l JOIN users u ON u.id = l.user_id
      WHERE l.city_key = ? AND l.status = 'active' AND l.expires > ? AND u.banned = 0`;
    const args = [city, now];
    if (KINDS2.includes(kind)) {
      sql += " AND l.kind = ?";
      args.push(kind);
    }
    if (CATEGORIES.includes(cat)) {
      sql += " AND l.category = ?";
      args.push(cat);
    }
    if (q) {
      for (const w of q.split(/\s+/).filter(Boolean).slice(0, 5)) {
        sql += " AND (lower(l.title) LIKE ? ESCAPE '\\' OR lower(l.details) LIKE ? ESCAPE '\\')";
        const like = "%" + w.replace(/[\\%_]/g, (m2) => "\\" + m2) + "%";
        args.push(like, like);
      }
    }
    if (me) {
      sql += " AND l.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)";
      args.push(me.id);
    }
    const featured = first ? await all(db, sql + " AND l.featured_until > ? ORDER BY random() LIMIT 3", ...args, now) : [];
    const rows = await all(db, sql + " AND l.sort_at < ? ORDER BY l.sort_at DESC LIMIT 30", ...args, before);
    return {
      featured: featured.map((r) => publicListing(r, me && me.id, now)),
      listings: rows.map((r) => publicListing(r, me && me.id, now)),
      next: rows.length === 30 ? rows[rows.length - 1].sort_at : null
    };
  }
  if (path === "/my/listings" && method === "GET") {
    const u = needUser();
    const rows = await all(db, `SELECT l.*, ${SELLER_COLS}, (SELECT COUNT(*) FROM threads t WHERE t.listing_id = l.id) AS chats
      FROM listings l JOIN users u ON u.id = l.user_id WHERE l.user_id = ? AND l.status != 'removed' ORDER BY l.created DESC`, u.id);
    return { listings: rows.map((r) => publicListing(r, u.id, now)) };
  }
  if (path === "/listings" && method === "POST") {
    const u = needUser();
    needRules(u);
    const n = await countSince(db, "SELECT COUNT(*) AS n FROM listings WHERE user_id = ? AND created > ?", u.id, now - DAY);
    if (n >= RATE.listing) fail(429, "That's 10 new listings today. Try again tomorrow.");
    await needRoom(u);
    const L = cleanListing(body);
    const id = newId();
    await run(
      db,
      `INSERT INTO listings (id, user_id, title, details, price, currency, category, condition, city, city_key, area,
      payments, offers, ships, kind, rates, after_rent, soon, status, created, updated, expires, sort_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?,?,?)`,
      id,
      u.id,
      L.title,
      L.details,
      L.price,
      L.currency,
      L.category,
      L.condition,
      L.city,
      L.city_key,
      L.area,
      L.payments,
      L.offers,
      L.ships,
      L.kind,
      L.rates,
      L.after_rent,
      L.soon,
      now,
      now,
      now + LISTING_DAYS * DAY,
      now
    );
    return { id, listing: publicListing({
      ...L,
      id,
      user_id: u.id,
      status: "active",
      created: now,
      expires: now + LISTING_DAYS * DAY,
      sort_at: now,
      nickname: u.nickname,
      user_created: u.created,
      user_pro_until: u.pro_until,
      user_shop: u.shop_id
    }, u.id, now) };
  }
  let m = path.match(/^\/listings\/([a-f0-9]{24})\/photos$/);
  if (m && method === "POST") {
    const u = needUser();
    needRules(u);
    const r = await one(db, "SELECT * FROM listings WHERE id = ? AND user_id = ? AND status = 'active'", m[1], u.id);
    if (!r) fail(404, "Listing not found.");
    if ((await one(db, "SELECT COUNT(*) AS n FROM photos WHERE listing_id = ?", r.id)).n >= MAX_PHOTOS) fail(409, `A listing has up to ${MAX_PHOTOS} photos.`);
    if (await countSince(db, "SELECT COUNT(*) AS n FROM photos WHERE user_id = ? AND created > ?", u.id, now - DAY) >= RATE.photo) fail(429, "That's a lot of photos today. Try again tomorrow.");
    const data = typeof body.jpeg === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(body.jpeg) && body.jpeg.length % 4 === 0 ? body.jpeg : fail(400, "That photo can't be read.");
    if (data.length > PHOTO_BYTES * 4 / 3 + 4) fail(413, "That photo is too big.");
    if (!data.startsWith("/9j/")) fail(400, "That photo can't be read.");
    if (await mediaSize(db) > MEDIA_ROOM) fail(507, "ListHawk has no room for more photos right now. Your listing is up without it.");
    const pid = newId();
    await run(db, "INSERT INTO photos (id, listing_id, user_id, pos, size, data, created) VALUES (?,?,?,?,?,?,?)", pid, r.id, u.id, now, data.length, data, now);
    return { photo: "/photos/" + pid };
  }
  m = path.match(/^\/listings\/([a-f0-9]{24})\/video$/);
  if (m && method === "POST") {
    const u = needUser();
    needRules(u);
    const r = await one(db, "SELECT * FROM listings WHERE id = ? AND user_id = ? AND status = 'active'", m[1], u.id);
    if (!r) fail(404, "Listing not found.");
    if (r.kind !== "rent") fail(400, "Videos are for things you rent out.");
    if (await one(db, "SELECT 1 AS x FROM videos WHERE listing_id = ?", r.id)) fail(409, "A listing has one video.");
    if (await countSince(db, "SELECT COUNT(*) AS n FROM videos WHERE user_id = ? AND created > ?", u.id, now - DAY) >= RATE.video) fail(429, "That's a lot of videos today. Try again tomorrow.");
    const data = typeof body.data === "string" ? body.data : "";
    if (data.length > VIDEO_CHARS) fail(413, "That video is too big.");
    if (data.length < 64 || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail(400, "That video can't be read.");
    const type = atob(data.slice(0, 16)).slice(4, 8) === "ftyp" ? "video/mp4" : data.startsWith("GkXfo") ? "video/webm" : fail(400, "That video can't be read.");
    if (await mediaSize(db) > VIDEO_ROOM) fail(507, "ListHawk has no room for more videos right now. Your listing is up without it.");
    const vid = newId();
    await run(db, "INSERT INTO videos (id, listing_id, user_id, type, size, data, created) VALUES (?,?,?,?,?,?,?)", vid, r.id, u.id, type, data.length, data, now);
    return { video: "/videos/" + vid };
  }
  m = path.match(/^\/videos\/([a-f0-9]{24})$/);
  if (m && method === "GET") {
    const r = await one(db, `SELECT v.type, v.data, l.status, l.user_id, u.banned FROM videos v JOIN listings l ON l.id = v.listing_id JOIN users u ON u.id = l.user_id WHERE v.id = ?`, m[1]);
    const showing = r && !r.banned && ["active", "sold"].includes(r.status);
    if (!r || !(showing || session && session.a || me && me.id === r.user_id)) fail(404, "This video isn't available any more.");
    return { type: r.type, data: r.data };
  }
  m = path.match(/^\/listings\/([a-f0-9]{24})$/);
  if (m && method === "GET") {
    const r = await one(db, `SELECT l.*, ${SELLER_COLS}, u.banned, (SELECT COUNT(*) FROM threads t WHERE t.listing_id = l.id) AS chats
      FROM listings l JOIN users u ON u.id = l.user_id WHERE l.id = ?`, m[1]);
    const mine = r && me && r.user_id === me.id;
    if (!r || !mine && (r.status !== "active" && r.status !== "sold" || r.banned || r.expires < now)) fail(404, "This listing isn't available any more.");
    if (!mine && r.status === "active") await run(db, "UPDATE listings SET views = views + 1 WHERE id = ?", r.id);
    return { listing: publicListing(r, me && me.id, now) };
  }
  if (m && (method === "PATCH" || method === "DELETE")) {
    const u = needUser();
    const r = await one(db, "SELECT * FROM listings WHERE id = ?", m[1]);
    if (!r || r.user_id !== u.id || r.status === "removed") fail(404, "Listing not found.");
    if (method === "DELETE") {
      await run(db, "DELETE FROM listings WHERE id = ?", r.id);
      await run(db, "DELETE FROM photos WHERE listing_id = ?", r.id);
      await run(db, "DELETE FROM videos WHERE listing_id = ?", r.id);
      return { deleted: true };
    }
    if (r.status === "hidden") fail(409, "This listing is being checked after a report. You'll be able to change it once that's done.");
    let status = r.status, expires = r.expires;
    if (body.status === "sold" || body.status === "active") status = body.status;
    if (body.renew) {
      needRules(u);
      if (r.kind === "rent" && paidOn(env) && !isPro(u, now)) fail(402, "The first 30 days are free. Pick how long to keep it up for rent.");
      status = "active";
      expires = now + LISTING_DAYS * DAY;
    }
    if (status === "active" && expires < now) fail(409, "This listing ended. Renew it to show it again.");
    if (status === "active" && !(r.status === "active" && r.expires > now)) await needRoom(u);
    const L = body.title != null ? cleanListing({ ...r, payments: JSON.parse(r.payments), rates: JSON.parse(r.rates || "{}"), after: r.after_rent, ...body }) : null;
    if (L) await run(
      db,
      `UPDATE listings SET title=?, details=?, price=?, currency=?, category=?, condition=?, city=?, city_key=?, area=?,
      payments=?, offers=?, ships=?, kind=?, rates=?, after_rent=?, soon=?, status=?, expires=?, updated=? WHERE id = ?`,
      L.title,
      L.details,
      L.price,
      L.currency,
      L.category,
      L.condition,
      L.city,
      L.city_key,
      L.area,
      L.payments,
      L.offers,
      L.ships,
      L.kind,
      L.rates,
      L.after_rent,
      L.soon,
      status,
      expires,
      now,
      r.id
    );
    else await run(db, "UPDATE listings SET status = ?, expires = ?, updated = ? WHERE id = ?", status, expires, now, r.id);
    return { ok: true, status, expires };
  }
  if (path === "/threads" && method === "POST") {
    const u = needUser();
    needRules(u);
    const L = await one(db, "SELECT * FROM listings WHERE id = ?", String(body.listingId || ""));
    if (!L || L.status !== "active" || L.expires < now) fail(404, "This listing isn't available any more.");
    if (L.user_id === u.id) fail(400, "That's your own listing.");
    if (await one(db, "SELECT 1 AS x FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)", L.user_id, u.id, u.id, L.user_id))
      fail(403, "You can't message this seller.");
    let t = await one(db, "SELECT * FROM threads WHERE listing_id = ? AND buyer_id = ?", L.id, u.id);
    if (!t) {
      const n = await countSince(db, "SELECT COUNT(*) AS n FROM threads WHERE buyer_id = ? AND created > ?", u.id, now - DAY);
      if (n >= RATE.thread) fail(429, "You've started a lot of conversations today. Try again tomorrow.");
      t = { id: newId() };
      await run(
        db,
        "INSERT INTO threads (id, listing_id, listing_title, listing_kind, buyer_id, seller_id, created, updated) VALUES (?,?,?,?,?,?,?,?)",
        t.id,
        L.id,
        L.title,
        L.kind,
        u.id,
        L.user_id,
        now,
        now
      );
    }
    await addMessage(db, t.id, u, body.body, now);
    return { threadId: t.id };
  }
  if (path === "/threads" && method === "GET") {
    const u = needUser();
    const rows = await all(db, `SELECT t.*, (SELECT body FROM messages WHERE thread_id = t.id AND hidden = 0 ORDER BY created DESC LIMIT 1) AS last,
      (SELECT sender_id FROM messages WHERE thread_id = t.id ORDER BY created DESC LIMIT 1) AS last_sender,
      CASE WHEN t.buyer_id = ? THEN s.nickname ELSE b.nickname END AS other
      FROM threads t LEFT JOIN users b ON b.id = t.buyer_id LEFT JOIN users s ON s.id = t.seller_id
      WHERE (t.buyer_id = ? OR t.seller_id = ?)
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = CASE WHEN t.buyer_id = ? THEN t.seller_id ELSE t.buyer_id END)
      ORDER BY t.updated DESC LIMIT 100`, u.id, u.id, u.id, u.id, u.id);
    return { threads: rows.map((t) => ({
      id: t.id,
      listingId: t.listing_id,
      title: t.listing_title,
      kind: t.listing_kind,
      role: t.buyer_id === u.id ? "buying" : "selling",
      with: t.other || "Deleted account",
      last: t.last || "",
      lastFromMe: t.last_sender === u.id,
      updated: t.updated
    })) };
  }
  m = path.match(/^\/threads\/([a-f0-9]{24})$/);
  if (m) {
    const u = needUser();
    const t = await one(db, "SELECT * FROM threads WHERE id = ?", m[1]);
    if (!t || t.buyer_id !== u.id && t.seller_id !== u.id) fail(404, "Conversation not found.");
    const otherId = t.buyer_id === u.id ? t.seller_id : t.buyer_id;
    if (method === "POST") {
      needRules(u);
      if (await one(db, "SELECT 1 AS x FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)", otherId, u.id, u.id, otherId))
        fail(403, "You can't send messages in this conversation.");
      if (body.phone != null) await sharePhone(db, t, u, body.phone, now);
      else await addMessage(db, t.id, u, body.body, now);
    }
    const other = await one(db, "SELECT nickname FROM users WHERE id = ?", otherId);
    const msgs = await all(db, "SELECT id, sender_id, body, created, hidden FROM messages WHERE thread_id = ? ORDER BY created LIMIT 500", t.id);
    return {
      thread: {
        id: t.id,
        listingId: t.listing_id,
        title: t.listing_title,
        kind: t.listing_kind,
        role: t.buyer_id === u.id ? "buying" : "selling",
        canShare: new Set(msgs.map((x) => x.sender_id)).size > 1,
        with: other ? other.nickname : "Deleted account",
        otherId
      },
      messages: msgs.map((x) => ({
        id: x.id,
        mine: x.sender_id === u.id,
        body: x.hidden ? "This message is hidden while a report is checked." : x.body,
        hidden: !!x.hidden,
        created: x.created
      }))
    };
  }
  if (path === "/reports" && method === "POST") {
    const u = needUser();
    const type = ["listing", "message", "user"].includes(body.type) ? body.type : fail(400, "Report what?");
    const reason = REASONS.includes(body.reason) ? body.reason : fail(400, "Pick a reason.");
    const id = String(body.id || "");
    const n = await countSince(db, "SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created > ?", u.id, now - DAY);
    if (n >= RATE.report) fail(429, "That's a lot of reports today. The grievance officer's contact is on the Grievance page.");
    if (type === "listing" && !await one(db, "SELECT 1 AS x FROM listings WHERE id = ?", id)) fail(404, "Listing not found.");
    if (type === "message") {
      const msg = await one(db, `SELECT m.id FROM messages m JOIN threads t ON t.id = m.thread_id WHERE m.id = ? AND (t.buyer_id = ? OR t.seller_id = ?)`, id, u.id, u.id);
      if (!msg) fail(404, "Message not found.");
    }
    if (type === "user" && !await one(db, "SELECT 1 AS x FROM users WHERE id = ?", id)) fail(404, "Account not found.");
    const ref = newId();
    const res = await run(
      db,
      `INSERT OR IGNORE INTO reports (id, target_type, target_id, reporter_id, reason, note, created) VALUES (?,?,?,?,?,?,?)`,
      ref,
      type,
      id,
      u.id,
      reason,
      clip(body.note, LIMITS.note),
      now
    );
    const added = !res.meta || res.meta.changes !== 0;
    let hidden = false;
    if (added) {
      const open = (await one(db, "SELECT COUNT(DISTINCT reporter_id) AS n FROM reports WHERE target_type = ? AND target_id = ? AND status = 'open'", type, id)).n;
      if (FAST_HIDE.has(reason) || open >= HIDE_AFTER) {
        if (type === "listing") await run(db, "UPDATE listings SET status = 'hidden', updated = ? WHERE id = ? AND status IN ('active','sold')", now, id);
        if (type === "message") await run(db, "UPDATE messages SET hidden = 1 WHERE id = ?", id);
        hidden = type !== "user";
        if (hidden) await log(db, "system", "auto-hide", type, id, reason, now);
      }
    }
    return {
      ref: ref.slice(0, 8).toUpperCase(),
      hidden,
      message: "Thanks. Your report is in, and the ListHawk owner checks reports within 7 days." + (hidden ? " It's hidden while we check." : "")
    };
  }
  if (path === "/blocks" && method === "POST") {
    const u = needUser();
    const id = String(body.userId || "");
    if (!id || id === u.id) fail(400, "Block whom?");
    await run(db, "INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created) VALUES (?,?,?)", u.id, id, now);
    return { blocked: true };
  }
  m = path.match(/^\/blocks\/(u_[a-f0-9]{32})$/);
  if (m && method === "DELETE") {
    const u = needUser();
    await run(db, "DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?", u.id, m[1]);
    return { unblocked: true };
  }
  if (path === "/plans" && method === "GET") {
    const on = paidOn(env);
    return {
      on,
      env: env.PADDLE_ENV === "sandbox" ? "sandbox" : "production",
      token: on ? env.PADDLE_CLIENT_TOKEN : "",
      freeActive: FREE_ACTIVE,
      proActive: PRO_ACTIVE,
      proBoosts: PRO_BOOSTS,
      items: Object.entries(PAID).map(([kind, p]) => ({ kind, label: p.label, inr: p.inr, listing: !!p.listing, pro: !!p.pro, keep: p.keep || 0 }))
    };
  }
  if (path === "/checkout" && method === "POST") {
    const u = needUser();
    needRules(u);
    if (!paidOn(env)) fail(503, "Paid options aren't switched on yet.");
    const kind = Object.hasOwn(PAID, body.kind) ? body.kind : fail(400, "Pick what to buy.");
    let listingId = "";
    if (PAID[kind].listing) {
      const l = await one(db, "SELECT * FROM listings WHERE id = ? AND user_id = ?", String(body.listingId || ""), u.id);
      if (PAID[kind].keep) {
        if (!l || l.kind !== "rent" || !["active", "expired"].includes(l.status)) fail(409, "Only something you rent out can be kept up this way.");
      } else if (!l || l.status !== "active" || l.expires < now) fail(409, "Only a listing that's showing now can be boosted or featured.");
      if (kind === "boost" && l.sort_at > now - 36e5) fail(409, "This listing moved to the top less than an hour ago.");
      listingId = l.id;
    } else if (isPro(u, now) && u.pro_sub) fail(409, "You already have ListHawk Pro.");
    const t = await makeSession({ u: u.id, k: kind, l: listingId, exp: now + DAY }, purchaseKey(sec));
    return { priceId: env[PAID[kind].env], customData: { t } };
  }
  m = path.match(/^\/listings\/([a-f0-9]{24})\/boost$/);
  if (m && method === "POST") {
    const u = needUser();
    needRules(u);
    if (!isPro(u, now)) fail(403, "Free boosts come with ListHawk Pro.");
    const fresh = now - u.boost_period > 30 * DAY;
    const used = fresh ? 0 : u.boosts_used;
    if (used >= PRO_BOOSTS) fail(409, `You've used your ${PRO_BOOSTS} Pro boosts for this month.`);
    const l = await one(db, "SELECT * FROM listings WHERE id = ? AND user_id = ?", m[1], u.id);
    if (!l || l.status !== "active" || l.expires < now) fail(409, "Only a listing that's showing now can be boosted.");
    if (l.sort_at > now - 36e5) fail(409, "This listing moved to the top less than an hour ago.");
    await run(db, "UPDATE listings SET sort_at = ? WHERE id = ?", now, l.id);
    await run(db, "UPDATE users SET boosts_used = ?, boost_period = ? WHERE id = ?", used + 1, fresh ? now : u.boost_period, u.id);
    return { ok: true, boostsLeft: PRO_BOOSTS - used - 1 };
  }
  if (path === "/me/billing" && method === "POST") {
    const u = needUser();
    if (!u.paddle_customer || !env.PADDLE_API_KEY) fail(409, "Use the link in your Paddle receipt email to manage or cancel Pro.");
    const d = await paddleApi(
      env,
      deps,
      "POST",
      `/customers/${encodeURIComponent(u.paddle_customer)}/portal-sessions`,
      u.pro_sub ? { subscription_ids: [u.pro_sub] } : {}
    ).catch(() => fail(502, "Paddle didn't answer. Use the link in your receipt email."));
    const link = d?.data?.urls?.general?.overview;
    if (!/^https:\/\/[a-z0-9.-]+\.paddle\.com\//.test(link || "")) fail(502, "Paddle didn't answer. Use the link in your receipt email.");
    return { url: link };
  }
  m = path.match(/^\/shops\/(s_[a-f0-9]{16})$/);
  if (m && method === "GET") {
    const s = await one(db, "SELECT * FROM users WHERE shop_id = ? AND banned = 0 AND pro_until > ?", m[1], now);
    if (!s) fail(404, "This shop isn't open any more.");
    const rows = await all(db, `SELECT l.*, ${SELLER_COLS} FROM listings l JOIN users u ON u.id = l.user_id
      WHERE l.user_id = ? AND l.status = 'active' AND l.expires > ? ORDER BY l.sort_at DESC LIMIT 50`, s.id, now);
    return { shop: { nickname: s.nickname, city: s.city, since: s.created }, listings: rows.map((r) => publicListing(r, me && me.id, now)) };
  }
  if (path === "/admin/queue" && method === "GET") {
    needAdmin();
    const rows = await all(db, `SELECT r.target_type, r.target_id, r.reason, COUNT(*) AS n, MIN(r.created) AS first,
      GROUP_CONCAT(r.note, ' | ') AS notes FROM reports r WHERE r.status = 'open' GROUP BY r.target_type, r.target_id ORDER BY first LIMIT 100`);
    const items = [];
    for (const r of rows) {
      let preview = "", status = "", photos = [], video = "";
      if (r.target_type === "listing") {
        const l = await one(db, "SELECT title, details, status, city FROM listings WHERE id = ?", r.target_id);
        preview = l ? `${l.title} (${l.city})
${l.details}` : "(deleted)";
        status = l ? l.status : "deleted";
        photos = (await all(db, "SELECT data FROM photos WHERE listing_id = ? ORDER BY pos", r.target_id)).map((x) => "data:image/jpeg;base64," + x.data);
        video = (await one(db, "SELECT id FROM videos WHERE listing_id = ?", r.target_id))?.id || "";
      }
      if (r.target_type === "message") {
        const x = await one(db, "SELECT body, hidden FROM messages WHERE id = ?", r.target_id);
        preview = x ? x.body : "(deleted)";
        status = x ? x.hidden ? "hidden" : "visible" : "deleted";
      }
      if (r.target_type === "user") {
        const x = await one(db, "SELECT nickname, banned FROM users WHERE id = ?", r.target_id);
        preview = x ? x.nickname : "(deleted)";
        status = x ? x.banned ? "banned" : "active" : "deleted";
      }
      items.push({
        type: r.target_type,
        id: r.target_id,
        reason: r.reason,
        reports: r.n,
        first: r.first,
        due: r.first + 7 * DAY,
        notes: r.notes || "",
        preview: preview.slice(0, 600),
        status,
        photos,
        video: video ? "/videos/" + video : ""
      });
    }
    return { items };
  }
  if (path === "/admin/act" && method === "POST") {
    needAdmin();
    const type = ["listing", "message", "user"].includes(body.type) ? body.type : fail(400, "Act on what?");
    const id = String(body.id || "");
    const action = ["remove", "restore", "dismiss", "ban"].includes(body.action) ? body.action : fail(400, "Pick an action.");
    const note = clip(body.note, LIMITS.note);
    if (action === "remove") {
      if (type === "listing") await run(db, "UPDATE listings SET status = 'removed', updated = ? WHERE id = ?", now, id);
      if (type === "message") await run(db, "UPDATE messages SET hidden = 1 WHERE id = ?", id);
    }
    if (action === "restore" || action === "dismiss") {
      if (type === "listing") await run(db, "UPDATE listings SET status = 'active', updated = ? WHERE id = ? AND status = 'hidden'", now, id);
      if (type === "message") await run(db, "UPDATE messages SET hidden = 0 WHERE id = ?", id);
    }
    if (action === "ban") {
      const uid = type === "user" ? id : type === "listing" ? (await one(db, "SELECT user_id FROM listings WHERE id = ?", id))?.user_id : (await one(db, "SELECT sender_id FROM messages WHERE id = ?", id))?.sender_id;
      if (!uid) fail(404, "Account not found.");
      await run(db, "UPDATE users SET banned = 1 WHERE id = ?", uid);
      await run(db, "UPDATE listings SET status = 'removed', updated = ? WHERE user_id = ? AND status IN ('active','sold','hidden')", now, uid);
      if (type === "listing") await run(db, "UPDATE listings SET status = 'removed' WHERE id = ?", id);
      if (type === "message") await run(db, "UPDATE messages SET hidden = 1 WHERE id = ?", id);
    }
    await run(
      db,
      "UPDATE reports SET status = ?, resolved = ? WHERE target_type = ? AND target_id = ? AND status = 'open'",
      action === "dismiss" || action === "restore" ? "dismissed" : "actioned",
      now,
      type,
      id
    );
    await log(db, session.u, action, type, id, note, now);
    return { ok: true };
  }
  fail(404, "Not found.");
}
var mediaSize = async (db) => (await one(db, "SELECT (SELECT COALESCE(SUM(size), 0) FROM photos) + (SELECT COALESCE(SUM(size), 0) FROM videos) AS n")).n;
async function sharePhone(db, t, u, phone, now) {
  const n = String(phone).replace(/[ ().-]/g, "");
  if (!/^\+?\d{8,15}$/.test(n)) fail(400, "Type your phone number, with the country code if it isn't Indian.");
  const wrote = await one(db, "SELECT COUNT(DISTINCT sender_id) AS n FROM messages WHERE thread_id = ?", t.id);
  if (wrote.n < 2) fail(409, "You can share your number once you've both written.");
  if (await countSince(db, "SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? AND created > ? AND phone = 1", u.id, now - DAY) >= RATE.contact) fail(429, "You've shared your number a lot today. Try again tomorrow.");
  await run(db, "INSERT INTO messages (id, thread_id, sender_id, body, created, phone) VALUES (?,?,?,?,?,1)", newId(), t.id, u.id, `My phone number: ${n}`, now);
  await run(db, "UPDATE threads SET updated = ? WHERE id = ?", now, t.id);
}
async function addMessage(db, threadId, u, text, now) {
  const body = hideContacts(clip(text, LIMITS.message));
  if (!body) fail(400, "Write a message first.");
  const n = await countSince(db, "SELECT COUNT(*) AS n FROM messages WHERE sender_id = ? AND created > ?", u.id, now - DAY);
  if (n >= RATE.message) fail(429, "That's a lot of messages today. Try again tomorrow.");
  await run(db, "INSERT INTO messages (id, thread_id, sender_id, body, created) VALUES (?,?,?,?,?)", newId(), threadId, u.id, body, now);
  await run(db, "UPDATE threads SET updated = ? WHERE id = ?", now, threadId);
}
function planOf(u, now) {
  const fresh = now - u.boost_period > 30 * DAY;
  const pro = isPro(u, now);
  return {
    pro,
    proUntil: pro ? u.pro_until : null,
    shop: pro && u.shop_id ? u.shop_id : null,
    boostsLeft: pro ? PRO_BOOSTS - (fresh ? 0 : u.boosts_used) : 0,
    canManage: !!u.paddle_customer
  };
}
function paddleBase(env) {
  return env.PADDLE_ENV === "sandbox" ? "https://sandbox-api.paddle.com" : "https://api.paddle.com";
}
async function paddleApi(env, deps, method, path, body) {
  if (!env.PADDLE_API_KEY) throw new Error("no api key");
  const r = await (deps.fetch || fetch)(paddleBase(env) + path, { method, headers: {
    "Authorization": "Bearer " + env.PADDLE_API_KEY,
    "Content-Type": "application/json"
  }, body: body ? JSON.stringify(body) : void 0 });
  if (!r.ok) throw new Error("paddle " + r.status);
  return r.json();
}
async function verifyPaddle(raw, header, secret, now = Date.now()) {
  const parts = String(header || "").split(";").map((p) => p.split("="));
  const ts = (parts.find((p) => p[0] === "ts") || [])[1];
  const sigs = parts.filter((p) => p[0] === "h1").map((p) => p[1] || "");
  if (!ts || !sigs.length || Math.abs(now / 1e3 - Number(ts)) > 300) return false;
  const want = Array.from(await hmac(secret, ts + ":" + raw), (x) => x.toString(16).padStart(2, "0")).join("");
  return sigs.some((sig) => {
    if (sig.length !== want.length) return false;
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
    return !diff;
  });
}
async function handlePaddle(db, env, sec, ev, now) {
  const d = ev && ev.data || {};
  const type = String(ev && ev.event_type || "");
  if (type === "transaction.completed") {
    if (await one(db, "SELECT id FROM purchases WHERE id = ?", String(d.id))) return "duplicate";
    const t = await readSession(d.custom_data && d.custom_data.t, purchaseKey(sec), now - 7 * DAY);
    const renewal = !t && d.subscription_id ? await one(db, "SELECT * FROM users WHERE pro_sub = ?", String(d.subscription_id)) : null;
    if (!t && !renewal) {
      await log(db, "paddle", "unmatched_payment", "payment", String(d.id), "no ListHawk token", now);
      return "unmatched";
    }
    const prices = (d.items || []).map((i) => i && i.price && i.price.id);
    const kind = t ? t.k : prices.includes(env.PADDLE_PRICE_PRO_YEAR) ? "pro_year" : "pro_month";
    const P = PAID[kind];
    if (!P || t && !prices.includes(env[P.env]) || !t && !prices.some((id) => id === env.PADDLE_PRICE_PRO_MONTH || id === env.PADDLE_PRICE_PRO_YEAR)) {
      await log(db, "paddle", "price_mismatch", "payment", String(d.id), kind, now);
      return "mismatch";
    }
    const uid = t ? t.u : renewal.id;
    const u = await one(db, "SELECT * FROM users WHERE id = ?", uid);
    let applied = 0;
    if (u && P.listing) {
      const l = await one(db, "SELECT * FROM listings WHERE id = ? AND user_id = ?", t.l, uid);
      if (l && P.keep && l.kind === "rent" && ["active", "expired"].includes(l.status)) {
        await run(db, "UPDATE listings SET status = 'active', expires = ?, updated = ? WHERE id = ?", Math.max(l.expires, now) + P.keep * DAY, now, l.id);
        applied = 1;
      } else if (l && !P.keep && l.status === "active" && l.expires > now) {
        if (P.days) await run(db, "UPDATE listings SET featured_until = ?, sort_at = ? WHERE id = ?", Math.max(l.featured_until, now) + P.days * DAY, now, l.id);
        else await run(db, "UPDATE listings SET sort_at = ? WHERE id = ?", now, l.id);
        applied = 1;
      }
    }
    if (u && P.pro) {
      const ends = Date.parse(d.billing_period && d.billing_period.ends_at) || now + (kind === "pro_year" ? 366 : 31) * DAY;
      const shop = u.shop_id || "s_" + newId().slice(0, 16);
      await run(
        db,
        "UPDATE users SET pro_until = ?, pro_sub = ?, paddle_customer = ?, shop_id = ? WHERE id = ?",
        Math.max(u.pro_until, ends + DAY),
        String(d.subscription_id || u.pro_sub || ""),
        String(d.customer_id || u.paddle_customer || ""),
        shop,
        u.id
      );
      applied = 1;
    }
    await run(
      db,
      "INSERT INTO purchases (id, user_id, kind, listing_id, created, applied) VALUES (?,?,?,?,?,?)",
      String(d.id),
      u ? uid : "deleted",
      kind,
      t ? t.l : "",
      now,
      applied
    );
    if (!applied) await log(db, "paddle", "paid_not_applied", "payment", String(d.id), "refund in Paddle", now);
    return applied ? "applied" : "not_applied";
  }
  if (type.startsWith("subscription.")) {
    const u = await one(db, "SELECT * FROM users WHERE pro_sub = ?", String(d.id));
    if (!u) return "unknown_subscription";
    const status = String(d.status || "");
    if (status === "canceled" || status === "paused") await run(db, "UPDATE users SET pro_until = ? WHERE id = ?", Math.min(u.pro_until, now), u.id);
    else if (status === "active" || status === "trialing" || status === "past_due") {
      const ends = Date.parse(d.current_billing_period && d.current_billing_period.ends_at);
      if (ends) await run(db, "UPDATE users SET pro_until = ? WHERE id = ?", ends + (status === "past_due" ? 3 : 1) * DAY, u.id);
    }
    return "subscription_" + status;
  }
  return "ignored";
}
async function deleteAccount(db, u, now) {
  await run(db, "INSERT OR REPLACE INTO tombstones (user_id, nickname, created, deleted) VALUES (?,?,?,?)", u.id, u.nickname, u.created, now);
  await run(db, "DELETE FROM listings WHERE user_id = ? AND status != 'removed'", u.id);
  await run(db, "DELETE FROM videos WHERE user_id = ? AND listing_id NOT IN (SELECT id FROM listings)", u.id);
  await run(db, "DELETE FROM photos WHERE user_id = ? AND listing_id NOT IN (SELECT id FROM listings)", u.id);
  await run(db, "DELETE FROM messages WHERE thread_id IN (SELECT id FROM threads WHERE buyer_id = ? OR seller_id = ?)", u.id, u.id);
  await run(db, "DELETE FROM threads WHERE buyer_id = ? OR seller_id = ?", u.id, u.id);
  await run(db, "DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?", u.id, u.id);
  await run(db, "UPDATE reports SET reporter_id = 'deleted' WHERE reporter_id = ?", u.id);
  await run(db, "UPDATE purchases SET user_id = 'deleted' WHERE user_id = ?", u.id);
  await run(db, "DELETE FROM users WHERE id = ?", u.id);
}
async function purge(db, now = Date.now()) {
  await run(db, "UPDATE listings SET status = 'expired', updated = ? WHERE status IN ('active','sold') AND expires < ?", now, now);
  await run(db, "DELETE FROM listings WHERE status = 'expired' AND updated < ?", now - 7 * DAY);
  await run(db, "DELETE FROM listings WHERE status = 'removed' AND updated < ?", now - TOMBSTONE_DAYS * DAY);
  await run(db, "DELETE FROM photos WHERE listing_id NOT IN (SELECT id FROM listings)");
  await run(db, "DELETE FROM videos WHERE listing_id NOT IN (SELECT id FROM listings)");
  await run(db, "DELETE FROM messages WHERE thread_id IN (SELECT id FROM threads WHERE updated < ?)", now - THREAD_DAYS * DAY);
  await run(db, "DELETE FROM threads WHERE updated < ?", now - THREAD_DAYS * DAY);
  await run(db, "DELETE FROM reports WHERE status != 'open' AND resolved < ?", now - TOMBSTONE_DAYS * DAY);
  await run(db, "DELETE FROM modlog WHERE at < ?", now - LOG_DAYS * DAY);
  await run(db, "DELETE FROM tombstones WHERE deleted < ?", now - TOMBSTONE_DAYS * DAY);
  await run(db, "DELETE FROM purchases WHERE created < ?", now - PURCHASE_DAYS * DAY);
  const idle = await all(db, `SELECT * FROM users WHERE last_seen < ? AND banned = 0
    AND NOT EXISTS (SELECT 1 FROM listings WHERE user_id = users.id AND status IN ('active','sold','hidden'))`, now - INACTIVE_DAYS * DAY);
  for (const u of idle) await deleteAccount(db, u, now);
  return { idleDeleted: idle.length };
}
function respond(data, status, cors) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...cors ? { "Access-Control-Allow-Origin": cors, "Vary": "Origin" } : {}
  } });
}
async function photo(id, env) {
  const r = env.DB && await one(env.DB, `SELECT p.data FROM photos p JOIN listings l ON l.id = p.listing_id JOIN users u ON u.id = l.user_id
    WHERE p.id = ? AND u.banned = 0 AND l.status IN ('active', 'sold')`, id);
  if (!r) return respond({ error: "Not found." }, 404, "");
  const bin = atob(r.data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: {
    "Content-Type": "image/jpeg",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=300",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Referrer-Policy": "no-referrer"
  } });
}
async function paddleWebhook(req, env, deps) {
  if (!env.PADDLE_WEBHOOK_SECRET || !env.DB) return respond({ error: "Not set up." }, 503, "");
  if (Number(req.headers.get("Content-Length") || 0) > 262144) return respond({ error: "Too big." }, 413, "");
  const raw = await req.text();
  const now = deps.now ? deps.now() : Date.now();
  if (!await verifyPaddle(raw, req.headers.get("Paddle-Signature"), env.PADDLE_WEBHOOK_SECRET, now)) return respond({ error: "Bad signature." }, 401, "");
  let ev;
  try {
    ev = JSON.parse(raw);
  } catch {
    return respond({ error: "Bad body." }, 400, "");
  }
  try {
    return respond({ ok: true, result: await handlePaddle(env.DB, env, await secrets(env), ev, now) }, 200, "");
  } catch {
    return respond({ error: "Try again." }, 500, "");
  }
}
var worker_default = {
  async fetch(req, env, ctx, deps = {}) {
    const origin = req.headers.get("Origin") || "";
    const allowed = env.ALLOWED_ORIGIN || "https://chetan864.github.io";
    const cors = origin === allowed ? allowed : "";
    if (req.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors ? {
      "Access-Control-Allow-Origin": cors,
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin"
    } : {} });
    if (new URL(req.url).pathname === "/paddle/webhook" && req.method === "POST") return paddleWebhook(req, env, deps);
    const ph = req.method === "GET" && new URL(req.url).pathname.match(/^\/photos\/([a-f0-9]{24})$/);
    if (ph) return photo(ph[1], env);
    if (!cors && origin) return respond({ error: "ListHawk only." }, 403, "");
    if (!env.GOOGLE_CLIENT_ID || !env.DB) return respond({ error: "The server isn't set up yet." }, 503, cors);
    const most = req.method === "POST" && /\/video$/.test(new URL(req.url).pathname) ? VIDEO_CHARS + 1e3 : req.method === "POST" && /\/photos$/.test(new URL(req.url).pathname) ? PHOTO_BYTES * 4 / 3 + 1e3 : 16384;
    if (Number(req.headers.get("Content-Length") || 0) > most) return respond({ error: "Too big." }, 413, cors);
    try {
      return respond(await route(req, env, ctx, deps), 200, cors);
    } catch (e) {
      if (e instanceof HttpError) return respond({ error: e.message }, e.status, cors);
      return respond({ error: "Something went wrong. Try again." }, 500, cors);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(purge(env.DB));
  }
};
export {
  AFTER,
  CATEGORIES,
  CONDITIONS,
  CURRENCIES,
  DAY,
  FREE_ACTIVE,
  INACTIVE_DAYS,
  KINDS2 as KINDS,
  LIMITS,
  LISTING_DAYS,
  LOG_DAYS,
  MAX_PHOTOS,
  MEDIA_ROOM,
  PAID,
  PAYMENTS,
  PHOTO_BYTES,
  PRO_ACTIVE,
  PRO_BOOSTS,
  PURCHASE_DAYS,
  RATE,
  REASONS,
  RULES_DAYS,
  SESSION_DAYS,
  SOON,
  THREAD_DAYS,
  TOMBSTONE_DAYS,
  VIDEO_CHARS,
  VIDEO_ROOM,
  cityKey,
  worker_default as default,
  deleteAccount,
  handlePaddle,
  hideContacts,
  makeSession,
  newId,
  paidOn,
  planOf,
  prohibited,
  purge,
  readSession,
  secrets,
  userIdFor,
  verifyGoogleToken,
  verifyPaddle
};
