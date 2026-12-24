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

export function mask(text) {
  if (!text) return [text || "", 0];
  const found = matches(plain(text));
  let out = "", last = 0;
  for (const [a, b, k] of found) { out += text.slice(last, a) + `[${k.label}]`; last = b; }
  return [out + text.slice(last), found.length];
}
