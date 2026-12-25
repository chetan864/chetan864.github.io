// Personal-data masking for ListHawk, copied from LearnHawk's pii.js (same formats and check digits as AnswerHawk's pii.py).
// ListHawk adds US and Canada style phone numbers, since many classifieds sites are in North America.
// Numbers with check digits are masked only when the check digits are right.

const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],
  [5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],
  [4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];

export function verhoeff(d) {
  let c = 0;
  [...d].reverse().forEach((ch, i) => { c = VD[c][VP[i % 8][+ch]]; });
  return c === 0;
}
export function luhn(d) {
  let total = 0, alt = false;
  for (const ch of [...d].reverse()) { let n = +ch; if (alt) n = n > 4 ? n * 2 - 9 : n * 2; total += n; alt = !alt; }
  return total % 10 === 0;
}
export function ibanOk(s) {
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
const NRIC_W = [2, 7, 6, 5, 4, 3, 2];
const NRIC_T = {S: [0, "JZIHGFEDCBA"], T: [4, "JZIHGFEDCBA"], F: [0, "XWUTRQPNMLK"], G: [4, "XWUTRQPNMLK"]};
function nricOk(s) {
  s = s.toUpperCase();
  if (s[0] === "M") return true;
  const [off, table] = NRIC_T[s[0]];
  let total = off;
  for (let i = 0; i < 7; i++) total += +s[i + 1] * NRIC_W[i];
  return table[total % 11] === s[8];
}
const NINO_BAD = new Set(["BG", "GB", "KN", "NK", "NT", "TN", "ZZ"]);
const ninoOk = s => !NINO_BAD.has(s.replace(/\s/g, "").toUpperCase().slice(0, 2));
const digits = f => s => f(s.replace(/\D/g, ""));
const D = String.raw`(?<![\w-])`, E = String.raw`(?![\w-])`;

export const KINDS = [
  ["EMAIL", String.raw`\b[A-Za-z0-9._%+-]{2,64}\s?[(\[{]\s?at\s?[)\]}]\s?[A-Za-z0-9-]{2,}\s?(?:\.|[(\[{]?\s?dot\s?[)\]}]?)\s?[A-Za-z]{2,}\b|\b[A-Za-z0-9._%+-]{2,64} at (?:gmail|yahoo|outlook|hotmail|rediffmail|icloud|proton|protonmail) ?(?:\.| dot ) ?[A-Za-z]{2,}\b`, "i", null],
  ["PHONE", String.raw`\b(?:https?://)?(?:wa\.me|t\.me|telegram\.me|api\.whatsapp\.com/send\?phone=)/?\+?[\w]{4,32}`, "i", null],
  ["EMAIL", String.raw`(?<![\w.+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b`, "", null],
  ["UPI", String.raw`(?<![\w.+-])[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z]{1,30}(?![\w.@-])`, "", null],
  ["PAN", String.raw`\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b`, "", null],
  ["EMIRATES_ID", D + String.raw`784-?\d{4}-?\d{7}-?\d` + E, "", null],
  ["NRIC", String.raw`\b[STFGM]\d{7}[A-Z]\b`, "i", nricOk],
  ["NINO", String.raw`\b(?![DFIQUV])[A-Z](?![DFIOQUV])[A-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b`, "", ninoOk],
  ["CARD", D + String.raw`(?:\d[ -]?){12,18}\d` + E, "", digits(d => d.length >= 13 && d.length <= 19 && luhn(d))],
  ["AADHAAR", D + String.raw`[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}` + E, "", digits(d => d.length === 12 && verhoeff(d))],
  ["SSN", String.raw`(?<!\d)(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?!\d)`, "", null],
  ["IBAN", String.raw`\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b`, "", ibanOk],
  // ten digits that start like an Indian mobile number, however they are broken up: 98765.43210, 9 8 7 6 5 4 3 2 1 0
  ["PHONE", String.raw`(?<![\w+]|\d[ .,_-])(?:\+?91[ .,_-]{0,2}|0)?[6-9](?:[ .,_-]?\d){9}(?![ .,_-]?\d)`, "", null],
  ["PHONE", String.raw`(?<![\w+])(?:\+91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)|(?<![\w+])(?:\+971[ -]?|0)5\d[ -]?\d{3}[ -]?\d{4}(?!\d)|(?<!\w)\+\d{1,3}[ -]?\(?\d{1,4}\)?(?:[ -]?\d{2,4}){2,4}(?!\d)|(?<![\w+(])(?:1[ .-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[ .-]?\d{3}[ .-]?\d{4}(?!\d)`, "", null],
].map(([label, p, f, check]) => ({label, rx: new RegExp(p, "g" + f), check}));

// Hindi, Arabic and full-width digits as 0-9, and special spaces as a space, one for one, so places in the text stay the same.
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xff10];
export function plain(text) {
  return text.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ").replace(/[\u0660-\u0d6f\uff10-\uff19]/g, c => {
    const n = c.charCodeAt(0), z = ZEROS.find(z => n >= z && n < z + 10);
    return z === undefined ? c : String(n - z);
  });
}

// Numbers written to slip past a filter: words (nine eight, nau aath), circled or emoji digits, a slash, star or line break in the
// middle, or stuck to a word (call98765…). Works on the text as written, so places stay the same.
const WORDS = {zero: 0, oh: 0, shunya: 0, one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, tin: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, panch: 5,
  six: 6, che: 6, chhe: 6, chhah: 6, cheh: 6, seven: 7, saat: 7, sat: 7, eight: 8, aath: 8, ath: 8, nine: 9, nau: 9, no: 9,
  "शून्य": 0, "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8, "नौ": 9};
const TIMES = {double: 2, triple: 3};
const MOBILE = /^(?:91|0091|0)?[6-9]\d{9}$/, LANDLINE = /^0(?:11|22|33|44|40|80|20|79|[1-9]\d{2,3})\d{6,8}$/;
function looseNumbers(raw, text) {
  const groups = []; let times = 1, word = "", at = 0, cur = null;
  const push = (d, a, b, w) => { if (cur && cur.b === a && !w && !cur.w) { cur.d += d; cur.b = b; } else groups.push(cur = {d, a, b, w}); };
  const endWord = i => {
    const k = word.toLowerCase(); word = "";
    if (!k) return;
    if (TIMES[k]) { times = TIMES[k]; if (cur) cur = {...cur, open: 1}; return; }
    if (Object.hasOwn(WORDS, k)) { push(String(WORDS[k]).repeat(times), at, i, true); times = 1; return; }
    times = 1; cur = null; groups.push(null);            // any other word ends the number
  };
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i)), w = ch.length;
    const n = /^[0-9]$/.test(ch) ? ch : /[^\x00-\x7f]/.test(ch) && /^[0-9]$/.test(ch.normalize("NFKC")) ? ch.normalize("NFKC") : "";
    if (/[\uFE0F\u20E3\u200B-\u200D]/.test(ch)) { i += w; continue; }
    if (n) { endWord(i); push(n, i, i + w, false); }
    else if (/[\p{L}\p{M}]/u.test(ch)) { if (!word) at = i; word += ch; }
    else endWord(i);
    i += w;
  }
  endWord(text.length);
  const out = [];
  for (let i = 0; i < groups.length; i++) {
    let d = "";
    for (let j = i; j < groups.length && j < i + 14 && groups[j]; j++) {
      const g = groups[j];
      if (j > i && raw.slice(groups[j - 1].b, g.a).replace(/\b(double|triple)\b/gi, "").replace(/[\uFE0F\u20E3\u200B-\u200D]/g, "").length > 4) break;
      d += g.d;
      if (d.length > 14) break;
      const part = groups.slice(i, j + 1), words = part.some(x => x.w), n = part.length;
      if (!MOBILE.test(d) && !(LANDLINE.test(d) && d.length === 11 && n === 2 && /^[ -]{1,3}$/.test(raw.slice(part[0].b, g.a)))) continue;
      if (n > 2 && !words && !part.every(x => x.d.length <= 2)) continue;         // 650/750/1000 is a list of prices
      if (d.length > 10 && n === 1 && d[0] !== "0" && !d.startsWith("91")) continue;
      const next = groups[j + 1];
      if (next && next.a === g.b) continue;
      out.push([groups[i].a, g.b]); i = j; break;
    }
  }
  return out;
}
const UPI_LOOSE = /[A-Za-z0-9][\w.-]{1,62}\s{0,2}@\s{0,2}(?:ok(?:hdfcbank|icici|axis|sbi)|ybl|ibl|axl|paytm|pt(?:hdfc|axis|sbi|yes)|upi|apl|yapl|rapl|wa(?:axis|hdfcbank|icici|sbi)|fbl|jupiteraxis|barodampay|kotak|axisbank|sbi|icici|hdfcbank|freecharge|superyes|slc|naviaxis)(?![\w@-]|\.\w)/gi;

function matches(text, raw = text) {
  const taken = [];
  const add = (a, b, k) => { if (!taken.some(([x, y]) => a < y && x < b)) taken.push([a, b, k]); };
  for (const k of KINDS) {
    for (const m of text.matchAll(k.rx)) {
      if (k.check && !k.check(m[0])) continue;
      add(m.index, m.index + m[0].length, k);
    }
  }
  for (const m of text.matchAll(UPI_LOOSE)) add(m.index, m.index + m[0].length, {label: "UPI"});
  for (const [a, b] of looseNumbers(raw, text)) add(a, b, {label: "PHONE"});
  return taken.sort((p, q) => p[0] - q[0]);
}

export function mask(text) {
  if (!text) return [text || "", 0];
  const found = matches(plain(text), text);
  let out = "", last = 0;
  for (const [a, b, k] of found) { out += text.slice(last, a) + `[${k.label}]`; last = b; }
  return [out + text.slice(last), found.length];
}
