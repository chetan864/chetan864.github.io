// ListHawk core: pure functions with no page access, so they can be tested on their own.
// Nothing here reads, copies or posts to any classifieds site. It only works on text the user types or pastes.
import {mask} from "./pii.js?b=080";

export const VERSION = "0.8.0";

export const CATEGORIES = [
  {id: "furniture", label: "Furniture", icon: "🛋️"},
  {id: "electronics", label: "Electronics", icon: "📱"},
  {id: "vehicles", label: "Bikes & cars", icon: "🚲"},
  {id: "home", label: "Home & kitchen", icon: "🍳"},
  {id: "clothes", label: "Clothes", icon: "👕"},
  {id: "kids", label: "Kids & baby", icon: "🧸"},
  {id: "books", label: "Books & hobbies", icon: "📚"},
  {id: "tools", label: "Tools & machines", icon: "🛠️"},
  {id: "housing", label: "Rooms & rentals", icon: "🔑"},
  {id: "services", label: "Services", icon: "🧰"},
  {id: "jobs", label: "Jobs & gigs", icon: "💼"},
  {id: "free", label: "Free stuff", icon: "🎁"},
  {id: "other", label: "Other", icon: "📦"},
];
export const CONDITIONS = ["New", "Unused", "Like new", "Small marks", "Good", "Heavily used", "Fair", "For parts"];
// Selling, renting out, or asking for something. ListHawk only connects people: rent, deposit and terms are agreed between them.
export const KINDS = [{id: "sell", label: "Sell", icon: "🏷️"}, {id: "rent", label: "Rent out", icon: "🔁"}, {id: "want", label: "I need this", icon: "🙋"}];
export const RATES = [["day", "a day"], ["month", "a month"], ["year", "a year"]];
export const AFTER = [["back", "I want it back at the end"], ["buy", "You can buy it at the end"], ["keep", "You can keep it for free at the end"]];
export const SOON = [["", "No hurry"], ["week", "This week"], ["now", "As soon as possible"]];
const pick = (list, v) => (list.find(x => x[0] === v) || [""])[0];
const say = (list, v) => (list.find(x => x[0] === v) || ["", ""])[1];
export const kindOf = l => (KINDS.some(k => k.id === (l && l.kind)) ? l.kind : "sell");

// Only real, positive amounts count as a rate.
export function cleanRates(r) {
  const out = {};
  for (const [k] of RATES) { const n = Number(r && r[k]); if (r && r[k] !== "" && r[k] != null && Number.isFinite(n) && n > 0 && n <= 1e9) out[k] = n; }
  return out;
}
export function priceLabel(l) {
  if (kindOf(l) === "rent") {
    const r = cleanRates(l.rates);
    return RATES.filter(([k]) => r[k]).map(([k, t]) => `${formatPrice(r[k], l.currency)} ${t}`).join(" · ");
  }
  const p = formatPrice(l.price, l.currency, l.category);
  return kindOf(l) === "want" && p ? (p === "Free" ? "Hoping for free" : `Budget ${p}`) : p;
}
export function kindTags(l) {
  const k = kindOf(l), out = [];
  if (k === "rent") out.push("For rent"); if (k === "want") out.push("Wanted");
  if (k === "rent" && l.after) out.push({back: "Return at the end", buy: "Can buy at the end", keep: "Keep it at the end"}[l.after] || "");
  if (l.soon) out.push(l.soon === "now" ? "Urgent" : "This week");
  return out.filter(Boolean);
}
export const PAYMENTS = ["Cash", "UPI", "Card in person", "Bank app in person"];
// Picks a category from the name, so nobody has to. Whole words only; the first match wins.
const GUESS = [["housing", "flat apartment room rooms pg hostel 1bhk 2bhk 3bhk"], ["kids", "toy toys pram stroller crib cradle baby kids"], ["vehicles", "cycle bicycle bike motorbike scooter car activa bullet helmet tyre tyres"],
  ["electronics", "phone iphone laptop macbook tv television camera lens headphones earphones monitor printer tablet ipad speaker console playstation xbox router charger projector computer"],
  ["furniture", "desk table chair sofa couch bed mattress wardrobe cupboard shelf bookshelf almirah stool dresser"],
  ["tools", "drill grinder saw ladder generator tiller mower pump welder hammer tools toolbox compressor mixer-machine sprayer"],
  ["books", "book books novel guitar violin keyboard drums tent cricket bat racket football chess"],
  ["clothes", "shirt dress saree sari lehenga jacket coat shoes sneakers jeans suit kurta sherwani handbag"],
  ["home", "fridge refrigerator washing cooker mixer grinder-mixer microwave oven kettle fan cooler heater lamp curtains utensils vacuum purifier"]]
  .map(([id, words]) => [id, new Set(words.split(" "))]);
export function guessCategory(title) {
  const words = String(title || "").toLowerCase().split(/[^a-z0-9]+/);
  for (const [id, set] of GUESS) if (words.some(w => set.has(w))) return id;
  return "other";
}
// Ways to pay that make sense for the listing's currency: UPI works only in India.
export const paymentsFor = currency => (currency === "INR" ? PAYMENTS : PAYMENTS.filter(p => p !== "UPI"));
export const CURRENCIES = ["INR", "USD", "CAD", "GBP", "EUR", "AED", "AUD", "SGD", "NZD", "CHF", "JPY", "MYR", "PHP", "IDR", "THB", "BDT", "LKR", "NPR", "PKR", "SAR", "QAR", "KWD", "OMR", "ZAR", "NGN", "KES", "EGP", "TRY", "BRL", "MXN", "SEK", "NOK", "DKK", "PLN"];
export const STATUSES = ["Interested", "Messaged", "Seeing it", "Bought", "Passed"];
const DONE = new Set(["Bought", "Passed", "Sold"]);
const NO_CONDITION = new Set(["housing", "services", "jobs"]);

// Invisible characters. The two joiners belong in Indian scripts, Arabic and family emoji, so they count only between Latin letters
// or digits, where they are used to slip words past filters.
const HIDDEN = /[\u200B\u2060\uFEFF]|(?<=[A-Za-z0-9])[\u200C\u200D]+(?=[A-Za-z0-9])/g;

const catById = id => CATEGORIES.find(c => c.id === id) || CATEGORIES[CATEGORIES.length - 1];
export const categoryOf = catById;

export function defaultCurrency(lang, zone) {
  const l = String(lang || "").toLowerCase();
  if (/^Asia\/(Kolkata|Calcutta)$/.test(zone || "")) return "INR"; // many phones in India are set to US English
  if (l.endsWith("-in") || l === "hi" || l === "te" || l === "ta" || l === "kn" || l === "mr") return "INR";
  if (l.endsWith("-ca")) return "CAD";
  if (l.endsWith("-gb")) return "GBP";
  if (l.endsWith("-au")) return "AUD";
  if (l.endsWith("-sg")) return "SGD";
  if (l.endsWith("-ae")) return "AED";
  if (/-(de|fr|es|it|nl|ie|pt|at|be|fi)$/.test(l)) return "EUR";
  return "USD";
}

export function formatPrice(amount, currency, category) {
  const n = Number(amount);
  if (category === "free" || (amount !== "" && amount != null && n === 0)) return "Free";
  if (amount === "" || amount == null || !Number.isFinite(n) || n < 0) return "";
  const cur = CURRENCIES.includes(currency) ? currency : "USD";
  const locale = cur === "INR" ? "en-IN" : "en-US";
  return new Intl.NumberFormat(locale, {style: "currency", currency: cur, maximumFractionDigits: n % 1 ? 2 : 0}).format(n);
}

// Mask personal details unless the seller chose to show them.
export function hide(text) { return clean(text, false); }

function clean(text, showContact) {
  const t = String(text || "").replace(HIDDEN, "").trim();
  if (showContact) return t;
  // Friendlier words than the raw labels, because buyers read this text.
  return mask(t)[0].replace(/\[(PHONE|EMAIL|UPI)\]/g, (_, k) => `[${k === "UPI" ? "UPI ID" : k.toLowerCase()} hidden]`)
    .replace(/\[(CARD|AADHAAR|PAN|SSN|IBAN|NRIC|NINO|EMIRATES_ID)\]/g, "[number hidden]");
}

export function buildListing(l, opts = {}) {
  const show = !!opts.showContact;
  const kind = kindOf(l), price = priceLabel(l);
  const title = clean(l.title, show) || "Untitled listing";
  const lines = [];
  const details = clean(l.details, show);
  if (details) lines.push(details, "");
  if (price && kind === "want") lines.push(price);
  else if (price) lines.push(`${kind === "rent" ? "Rent" : "Price"}: ${price}${price !== "Free" && l.offers ? " (open to offers)" : price !== "Free" ? " (firm)" : ""}`);
  if (kind === "rent" && l.after) lines.push(`After the rent: ${say(AFTER, l.after)}`);
  if (l.soon) lines.push(`${kind === "want" ? "Needed" : kind === "rent" ? "Wants to rent it out" : "Wants to sell"}: ${say(SOON, l.soon).toLowerCase()}`);
  if (kind !== "want" && l.condition && !NO_CONDITION.has(l.category)) lines.push(`Condition: ${l.condition}`);
  const place = [clean(l.area, show), clean(l.city, show)].filter(Boolean);
  const area = place.join(", ");
  if (area) lines.push(`${l.category === "housing" || l.category === "jobs" || l.category === "services" || kind === "want" ? "Area" : "Pickup"}: ${area}`);
  const pays = (kind === "want" ? [] : l.payments || []).filter(p => paymentsFor(l.currency).includes(p));
  if (pays.length) lines.push(`Payment: ${pays.join(", ")}, when we meet`);
  if (kind !== "want") lines.push(l.ships ? "Shipping: possible, ask me" : "Local pickup only, no shipping");
  if (kind === "rent") lines.push("Deposit, dates and terms: we agree on them together, directly.");
  lines.push("", "Reply through this site's messages. I'm happy to meet in a busy public place.");
  return {title: (kind === "want" ? "Wanted: " : kind === "rent" ? "For rent: " : "") + (price ? `${title} · ${price}` : title), body: lines.join("\n").trim()};
}

export function listingText(l, opts) {
  const {title, body} = buildListing(l, opts);
  return `${title}\n\n${body}`;
}

// A plain score with the tips that would raise it.
export function quality(l) {
  const tips = [];
  let score = 0;
  const title = String(l.title || "").trim();
  const details = String(l.details || "").trim();
  if (title.length >= 12 && title.length <= 80) score += 20; else tips.push(title.length < 12 ? "Add the brand, model or size to the title." : "Shorten the title to under 80 characters.");
  if (title && title === title.toUpperCase() && /[A-Z]/.test(title)) { score -= 10; tips.push("Avoid ALL CAPS. It reads as shouting."); }
  const kind = kindOf(l);
  if (kind === "rent" ? Object.keys(cleanRates(l.rates)).length : l.category === "free" || (l.price !== "" && l.price != null)) score += 20;
  else tips.push(kind === "rent" ? "Add the rent for a day, a month or a year." : kind === "want" ? "Say what you can pay. You get better answers." : "Add a price. Listings with a price get more replies.");
  if (kind === "want" || NO_CONDITION.has(l.category) || l.condition) score += 10; else tips.push("Pick the condition.");
  if (details.length >= 80) score += 25; else tips.push("Write a few more lines: age, size, any marks or faults.");
  if (l.category === "furniture" && !/\d+\s*((cm|in|inch|inches|ft|feet|x)\b|")/i.test(`${title} ${details}`)) tips.push("Add measurements, people ask for them first.");
  if (String(l.area || "").trim() || String(l.city || "").trim()) score += 15; else tips.push("Add your city and neighbourhood, never your full address.");
  if (kind === "want" || (l.payments || []).length) score += 10; else tips.push("Say how you take payment.");
  const [, found] = mask(`${title}\n${details}\n${l.area || ""}`);
  if (found && !l.showContact) tips.push("Your phone, email or ID numbers will be hidden in the text.");
  return {score: Math.max(0, Math.min(100, score)), tips};
}

// Scam and safety signs, checked on this device. Each rule says why it matters in plain words.
const RULES = [
  ["code", "high", /\b(o[ .-]?t[ .-]?p|one[- ]?time (pass)?code|verification code|verify code|google voice|\d[- ]?digit code|code (that )?(i|we) (just )?sent|send (me )?the code)\b/i,
    "Asks for a code sent to your phone", "Sharing a code that was texted to you lets someone take over your number or accounts. Never share it."],
  ["giftcard", "high", /\b(gift ?cards?|itunes card|steam card|google play card|amazon card)\b/i,
    "Wants gift cards", "No honest buyer or seller pays with gift cards. Money sent this way can't be traced or returned."],
  ["wire", "high", /\b(wire transfer|western union|moneygram)\b|\b(pay|paid|payment|send|transfer|accept|deposit)\w*\b.{0,40}\b(bitcoin|btc|crypto|usdt|ethereum)\b|\b(bitcoin|btc|crypto|usdt|ethereum)\b.{0,20}\b(payment|only|accepted|wallet|transfer)\b/i,
    "Wants a wire or crypto payment", "Wires and crypto can't be reversed, so scammers ask for them."],
  ["overpay", "high", /\b((cashier'?s|certified) che(ck|que)|money order|over ?pa(y|id|yment)|send (you|u) (extra|more)|refund (me )?the (difference|extra|balance))\b/i,
    "Overpayment or a cheque trick", "Fake cheques bounce days later, after you've sent back the 'extra' money."],
  ["away", "high", /\b((i'?m|i am|currently) (out of (town|the country|state)|overseas|abroad|deployed|on a ship|offshore|travell?ing)|my (agent|mover|shipper|courier) (will|can)|courier (will|to) (pick|collect))\b/i,
    "Seller or buyer can't meet in person", "Someone who is 'away' and sends a courier or agent is a classic scam setup."],
  ["army", "high", /\b(army|military|crpf|bsf|cisf|air ?force|navy|jawan|fauji)\b[^]{0,120}\b(post(ed|ing)|transfer(red)?|pay(ment)?|advance|courier|driver|deliver)/i,
    "Says they're in the army and will send it", "Posing as a posted soldier who sends the item after you pay is one of the most common scams in India."],
  ["afterpay", "medium", /\b(after|once) (the |your |full |advance )?(payment|you pay|paying|paid)\b[^]{0,60}|\b(driver|courier|delivery boy|transport)\b[^]{0,60}\bafter (the )?payment\b/i,
    "Will send it only after you pay", "Once the money has gone, nothing makes them send the item. See it first, then pay."],
  ["codehi", "high", /(ओ\s?टी\s?पी|ओटीपी)|\botp\b.{0,30}\b(bhej|bata|share kar)/i,
    "Asks for a code sent to your phone", "Sharing a code that was texted to you lets someone take over your number or accounts. Never share it."],
  ["upi", "high", /\b(scan (this|the|my) qr|qr( code)? to (receive|get)|collect request|(enter|type) (your )?(upi )?pin to (receive|get))\b/i,
    "Asks you to scan a QR or enter your PIN to get paid", "You never need to scan a QR code or enter your UPI PIN to receive money. Doing it sends money out."],
  ["idinfo", "high", /\b((send|share|give)( me)? (a )?(copy of |photo of )?(your )?(id|aadhaar|ssn|social security|pan( card)?|passport|bank (details|login)|card (number|details)))\b/i,
    "Asks for your ID or bank details", "A buyer or seller never needs your ID, bank login or card number."],
  ["escrow", "high", /\b(escrow|paypal (will )?(hold|protect)|shipping insurance|clearance fee|customs fee|release fee)\b/i,
    "Mentions escrow or extra fees", "Fake escrow services and surprise 'fees' are a common way to take money."],
  ["rental", "high", /\b((can'?t|cannot|unable to) show (you )?(the )?(place|apartment|room|house|flat)|keys? (will be )?(mailed|sent|couriered)|drive by but (don'?t|do not))\b/i,
    "Rental you can't see first", "If you can't see the place in person before paying, assume it isn't theirs to rent."],
  ["payfirst", "medium", /\b(deposit|advance|pay (first|before|upfront|in advance)|token (amount|money|advance)|\d+ (rs )?(as )?token|token (of )?(₹|rs\.? ?)?\d+|booking amount|hold it for (you|me))\b/i,
    "Wants money before you see it", "Paying before you've seen the item or the room is the most common way people lose money."],
  ["payfirsthi", "medium", /(एडवांस|अग्रिम|पहले पैसे|टोकन)|\b(pehle|pahle) (paise|payment)\b/i,
    "Wants money before you see it", "Paying before you've seen the item or the room is the most common way people lose money."],
  ["links", "medium", /(https?:\/\/\S+|\bwww\.\S+|\bbit\.ly\b|\btinyurl\b|\bt\.co\/)/i,
    "Has a link", "Links in messages can lead to fake payment or sign-in pages. Type the site's address yourself instead."],
  ["offsite", "medium", /\b((text|whatsapp|email|call|telegram|signal) me (at|on)|contact me (at|on)|reach me (at|on))\b/i,
    "Pushes you off the site quickly", "Moving the chat off the site right away removes the site's protection and records."],
  ["ai", "medium", /\b(ignore (all |any )?(previous|prior|above|earlier) instructions|system prompt|you are (now )?an? (ai|assistant|chatbot)|as an ai)\b/i,
    "Hidden instructions for AI tools", "Text aimed at AI assistants is a sign the message was written to trick tools or people."],
  ["urgent", "low", /\b(urgent(ly)?|asap|today only|first come|leaving (the country|tomorrow)|must go today|act fast)\b/i,
    "Rushes you", "Pressure to decide fast keeps you from checking. A real deal can wait an hour."],
];

export const SAFE_TIPS = [
  "Meet in a busy public place in daylight, or bring someone along.",
  "See and test the item before any money moves.",
  "Pay or get paid in person. Never share a code sent to your phone.",
  "For a room or flat, see it in person and check the owner's papers first.",
];

export function safetyCheck(text, opts = {}) {
  const raw = String(text || "");
  const flags = [];
  // A deposit is normal for something you rent, so it isn't a warning sign there. Paying before you see it still is.
  const read = opts.rent ? raw.replace(/\b(refundable |security )?deposit\b/gi, "").replace(/[ \t]+/g, " ") : raw;
  for (const [id, level, rx, label, why] of RULES) if (rx.test(id === "payfirst" ? read : raw)) flags.push({id, level, label, why});
  if (raw.search(HIDDEN) >= 0 && !flags.some(f => f.id === "ai"))
    flags.push({id: "hidden", level: "medium", label: "Hidden characters", why: "The text has invisible characters, often used to slip past filters."});
  const [, contacts] = mask(raw);
  if (contacts && !flags.some(f => f.id === "offsite"))
    flags.push({id: "contact", level: "low", label: "Has contact details", why: "Fine if you asked for it. Don't share your own until you've met or spoken through the site."});
  const price = Number(opts.price), usual = Number(opts.usual);
  if (price > 0 && usual > 0 && price < usual * 0.5)
    flags.push({id: "cheap", level: "medium", label: "Price far below usual", why: "Under half the usual price is the bait in many scams."});
  const order = {high: 0, medium: 1, low: 2};
  flags.sort((a, b) => order[a.level] - order[b.level]);
  const highs = flags.filter(f => f.level === "high").length;
  const mediums = flags.filter(f => f.level === "medium").length;
  const level = highs || mediums >= 2 ? "high" : mediums || flags.length >= 2 ? "medium" : "low";
  return {level, flags};
}

// Quick read of a pasted listing: first line as title, first price-looking number as price.
export function parsePasted(text) {
  const t = String(text || "").replace(/\r/g, "").trim();
  const firstLine = (t.split("\n").find(x => x.trim()) || "").trim().slice(0, 120);
  let price = "", sym = "";
  // 1.5 lakh, 85k, 2.5L, 1.2 cr. A number followed by "off" is a discount, not the price.
  const AMOUNT = String.raw`(\d[\d,]*(?:\.\d+)?)(?:\s?(lakhs?|lacs?|l|crores?|cr|k)(?![a-z]))?(?!\d)(?!\s?(?:/-)?\s?(?:off|discount|cashback)\b)`;
  const tries = [[new RegExp(String.raw`(₹|\brs\.?|\binr|\$|\busd|£|€|\baed)\s?` + AMOUNT, "i"), 1, 2, 3],
    [new RegExp(AMOUNT + String.raw`\s?(₹|rs\b|inr\b|\$|usd\b|£|€|aed\b)`, "i"), 3, 1, 2],
    [new RegExp(String.raw`(?<![\w.,])(\d[\d,]*)\s?/-`), 0, 1, 0],
    [new RegExp(String.raw`(?<![\w.,])(\d+(?:\.\d+)?)\s?(lakhs?|lacs?|l|crores?|cr)(?![a-z])`, "i"), 0, 1, 2]];
  for (const [rx, s, n, u] of tries) {
    const m = t.match(rx);
    if (!m) continue;
    const unit = (u && m[u] || "").toLowerCase(), times = !unit ? 1 : unit === "k" ? 1e3 : unit[0] === "l" ? 1e5 : 1e7;
    price = times === 1 ? m[n].replace(/,/g, "") : String(Math.round(Number(m[n].replace(/,/g, "")) * times));
    sym = s ? m[s] : "rs";
    break;
  }
  sym = sym.toLowerCase();
  const currency = /₹|rs|inr/.test(sym) ? "INR" : /£/.test(sym) ? "GBP" : /€/.test(sym) ? "EUR" : /aed/.test(sym) ? "AED" : sym ? "USD" : "";
  return {title: firstLine, price, currency};
}

export function safeLink(url) {
  const u = String(url || "").trim();
  if (!u) return "";
  try {
    const p = new URL(u);
    if (p.protocol !== "https:" && p.protocol !== "http:") return "";
    if (p.username || p.password) return "";
    return p.href;
  } catch { return ""; }
}

// Share links carry the listing inside the link itself. Nothing is uploaded anywhere.
const LIMITS = {t: 90, d: 1500, a: 60, y: 40};
function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s) {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b + "===".slice((b.length + 3) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

export function encodeShare(l, opts = {}) {
  const show = !!opts.showContact;
  const o = {
    v: 1,
    t: clean(l.title, show).slice(0, LIMITS.t),
    d: clean(l.details, show).slice(0, LIMITS.d),
    a: clean(l.area, show).slice(0, LIMITS.a),
    y: clean(l.city, show).slice(0, LIMITS.y),
    p: l.price === "" || l.price == null ? "" : Number(l.price),
    c: CURRENCIES.includes(l.currency) ? l.currency : "USD",
    k: catById(l.category).id,
    n: CONDITIONS.includes(l.condition) ? l.condition : "",
    o: l.offers ? 1 : 0,
    s: l.ships ? 1 : 0,
    m: (l.payments || []).filter(p => PAYMENTS.includes(p)),
    ...(kindOf(l) !== "sell" ? {w: kindOf(l)} : {}),
    ...(kindOf(l) === "rent" ? {r: cleanRates(l.rates), f: pick(AFTER, l.after)} : {}),
    ...(l.soon ? {u: pick(SOON, l.soon)} : {}),
  };
  return b64urlEncode(JSON.stringify(o));
}

export function decodeShare(code) {
  if (typeof code !== "string" || code.length > 6000 || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
  let o;
  try { o = JSON.parse(b64urlDecode(code)); } catch { return null; }
  if (!o || typeof o !== "object" || o.v !== 1) return null;
  const str = (x, n) => (typeof x === "string" ? x : "").replace(HIDDEN, "").slice(0, n);
  const price = typeof o.p === "number" && Number.isFinite(o.p) && o.p >= 0 && o.p < 1e10 ? o.p : "";
  return {
    title: str(o.t, LIMITS.t), details: str(o.d, LIMITS.d), area: str(o.a, LIMITS.a), city: str(o.y, LIMITS.y), price,
    currency: CURRENCIES.includes(o.c) ? o.c : "USD",
    category: catById(o.k).id,
    condition: CONDITIONS.includes(o.n) ? o.n : "",
    offers: o.o === 1, ships: o.s === 1,
    payments: Array.isArray(o.m) ? o.m.filter(p => PAYMENTS.includes(p)) : [],
    kind: kindOf({kind: o.w}), rates: cleanRates(o.r), after: pick(AFTER, o.f), soon: pick(SOON, o.u),
  };
}

// Free reminders: a calendar entry the person saves in their own calendar, or a WhatsApp message they send themselves.
const ymd = d => String(d).replace(/-/g, "");
const nextDay = d => new Date(Date.parse(d + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
export const goodDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d + "T00:00:00Z")) && new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
export function reminder(title, date, mine) {
  const what = String(title || "the item").replace(/[\r\n]+/g, " ").slice(0, 90);
  const text = mine ? `Rent ends: get back ${what}` : `Rent ends: return ${what}`;
  const esc = s => s.replace(/([\\;,])/g, "\\$1");
  const day = new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", {day: "numeric", month: "long", year: "numeric", timeZone: "UTC"});
  return {
    google: "https://calendar.google.com/calendar/render?" + new URLSearchParams({action: "TEMPLATE", text, dates: `${ymd(date)}/${ymd(nextDay(date))}`, details: "Set from ListHawk. The terms are the ones you two agreed on."}),
    whatsapp: "https://wa.me/?text=" + encodeURIComponent(`Hi, a reminder about ${what}. The rent ends on ${day}. ${mine ? "When can I pick it up?" : "When shall I bring it back?"}`),
    ics: ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ListHawk//EN", "BEGIN:VEVENT", `UID:${newId()}@listhawk`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`,
      `DTSTART;VALUE=DATE:${ymd(date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(date))}`, `SUMMARY:${esc(text)}`,
      ...["-P1D", "PT9H", "P1DT9H"].flatMap(t => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(text)}`, `TRIGGER:${t}`, "END:VALARM"]), "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"),
  };
}

// Auto-delete: finished items (sold, bought, passed) go after the chosen number of days. 0 keeps them.
export function purge(items, days, now = Date.now()) {
  if (!days) return items;
  const cutoff = now - days * 86400000;
  return items.filter(x => !(DONE.has(x.status) && (x.updatedAt || 0) < cutoff));
}

export function newId() {
  const a = new Uint8Array(8);
  (globalThis.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.random() * 256; });
  return [...a].map(b => b.toString(16).padStart(2, "0")).join("");
}

export {mask};
