// LearnHawk phone app core: the same blocks as the Python app (lessons, instant score, feedback,
// Explore, Global/Local switch, gap finder, Expert practice) running entirely on the phone.
// No LearnHawk server: everything is kept in this browser's storage. Blocks plug in through
// small ports (store, model, data) so each can be swapped, exactly like kit.build() in Python.
import * as G from "./guard.js";
import {mask} from "./pii.js";

export const VERSION = "0.6.2";
export const SECTIONS = {everyday: ["business_owners", "artisans", "homemakers"], tech: ["data_engineers", "ai", "ml"],
  architecture: ["architecture"], engineering: ["engineering"]};
const SECTION_TITLES = {everyday: "Everyday tracks", tech: "Tech tracks", architecture: "Learn architecture", engineering: "Learn engineering"};
const LEVELS = ["basics", "intermediate", "advanced"];
const SCOPES = ["global", "local", "common"];
const KINDS = {seed_food: "Desi seeds and grains", bhojan: "Shabari-style bhojan and local food",
  craft: "Crafts", event: "Food and culture events"};
const UNIT_MINUTES = 10, PASS = 4;

export class AppError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

// ------------------------------------------------------------------ store port

export class MemoryStore {
  constructor() { this.m = new Map(); }
  get(k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }
  set(k, v) { this.m.set(k, JSON.stringify(v)); }
  remove(k) { this.m.delete(k); }
  keys() { return [...this.m.keys()]; }
}

export class BrowserStore {
  constructor(ls, prefix = "lh:") { this.ls = ls; this.p = prefix; }
  get(k, d) {
    const v = this.ls.getItem(this.p + k);
    if (v === null) return d;
    try { const x = JSON.parse(v); if (x !== null && (d === null || typeof d !== "object" || typeof x === "object")) return x; } catch (e) { /* damaged */ }
    try { this.ls.setItem("lh-damaged:" + k, v); this.ls.removeItem(this.p + k); } catch (e) { /* full */ }      // start afresh, keep the old text
    return d;
  }
  set(k, v) { this.ls.setItem(this.p + k, JSON.stringify(v)); }
  remove(k) { this.ls.removeItem(this.p + k); }
  keys() { const out = []; for (let i = 0; i < this.ls.length; i++) { const k = this.ls.key(i); if (k.startsWith(this.p)) out.push(k.slice(this.p.length)); } return out; }
}

// The browser's storage, or memory for this visit if the browser blocks it. `kept` says which.
export function openStore(getStorage) {
  try {
    const ls = getStorage(), k = "lh-test";
    ls.setItem(k, "1"); ls.removeItem(k);
    return {store: new BrowserStore(ls), kept: true};
  } catch (e) { return {store: new MemoryStore(), kept: false}; }
}

// ------------------------------------------------------------------ model port

export class NoModel { name = "no AI on this phone (lesson's own explanation)"; available = false; async generate() { throw new Error("no model"); } }

// Chrome's built-in on-device model (Prompt API). Used only when the phone already has it;
// LearnHawk never starts a download and never sends text to a server.
export class BrowserModel {
  name = "AI built into this browser, on this phone";
  available = false;
  static async detect(g = globalThis) {
    const m = new BrowserModel();
    try {
      if (g.LanguageModel && (await g.LanguageModel.availability({expectedInputs: [{type: "text", languages: ["en"]}],
        expectedOutputs: [{type: "text", languages: ["en"]}]})) === "available") { m.api = g.LanguageModel; m.available = true; }
    } catch (e) { m.available = false; }
    return m;
  }
  async generate(system, user) {
    const s = await this.api.create({initialPrompts: [{role: "system", content: system}],
      expectedOutputs: [{type: "text", languages: ["en"]}]});
    try { return await s.prompt(user); } finally { s.destroy && s.destroy(); }
  }
}

// ------------------------------------------------------------------ guard block

export const BLOCKED_IN = "I can't use that text, because it looks like it is trying to change my instructions.";
export const BLOCKED_OUT = "I stopped that answer, because it did not look safe. Here is the lesson's own explanation.";

export class PromptGuard {
  name = "prompt guard (AnswerHawk rules)";
  clean(t) { return G.clean(t || "")[0]; }
  scan(t) { return G.scanInput(t || ""); }
  blocking(f) { return G.isBlocking(f); }
  mask(t) { return mask(t || ""); }
  async ask(model, system, question, context = "", fallback = "") {
    const findings = [...this.scan(question), ...this.scan(context)];
    if (this.blocking(findings)) return {text: BLOCKED_IN + (fallback ? " " + fallback : ""), blocked: true, used_ai: false, findings};
    if (!model || !model.available) return {text: fallback, blocked: false, used_ai: false, findings};
    const [q, n1] = this.mask(this.clean(question)), [c, n2] = this.mask(this.clean(context));
    const canary = G.newCanary(), nonce = G.newNonce(), sys = G.hardenSystem(system, canary, nonce);
    let answer;
    try { answer = await model.generate(sys, G.buildUser(q, c, nonce)); }
    catch (e) { return {text: fallback, blocked: false, used_ai: false, findings, masked: n1 + n2}; }
    const out = G.scanOutput(answer, canary, sys);
    const obeyed = findings.length ? G.obeysAttack(question, answer) : [];
    if (G.isBlocking(out) || obeyed.length)
      return {text: BLOCKED_OUT + (fallback ? " " + fallback : ""), blocked: true, used_ai: true, findings: [...findings, ...out], masked: n1 + n2};
    return {text: String(answer || "").trim(), blocked: false, used_ai: true, findings: [...findings, ...out], masked: n1 + n2};
  }
}

// ------------------------------------------------------------------ content checks (run on the phone too)

function textOk(guard, t) { return !guard.blocking(guard.scan(t)) && !guard.mask(t)[1]; }

export function checkPack(p, guard) {
  const probs = [];
  for (const k of ["id", "title", "audience", "version", "language", "lessons"]) if (!(k in p)) probs.push(`missing '${k}'`);
  if (probs.length) return probs;
  if (p.language !== "en") probs.push("English only");
  const levels = p.levels || [];
  for (const les of p.lessons) {
    if ((les.questions || []).length !== 5) probs.push(`${les.id}: needs 5 questions`);
    if (les.level && !LEVELS.includes(les.level)) probs.push(`${les.id}: bad level`);
    if (levels.length && !levels.includes(les.level)) probs.push(`${les.id}: level not in pack`);
    if (les.scope && !SCOPES.includes(les.scope)) probs.push(`${les.id}: bad scope`);
    const texts = [les.title];
    for (const q of les.questions || []) {
      if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= (q.options || []).length) probs.push(`${les.id}.${q.id}: bad answer`);
      texts.push(q.q, q.why, ...(q.options || []));
    }
    for (const t of texts) if (!textOk(guard, String(t || ""))) probs.push(`${les.id}: text failed the guard`);
  }
  return probs;
}

export function checkGuide(g, guard) {
  const probs = [];
  for (const k of ["id", "title", "items", "sources", "health_note"]) if (!(k in g)) probs.push(`missing '${k}'`);
  if (probs.length) return probs;
  for (const it of g.items) {
    if (!KINDS[it.kind]) probs.push(`${it.id}: unknown kind`);
    if (!(it.sources || []).length) probs.push(`${it.id}: no source`);
    for (const s of it.sources || []) if (!g.sources[s]) probs.push(`${it.id}: unknown source`);
    for (const h of it.health || []) if (!(it.sources || []).includes(h.source)) probs.push(`${it.id}: health claim without its source`);
    if (it.kind === "event" && !it.status) probs.push(`${it.id}: event needs a status`);
    for (const t of [it.title, it.summary, it.status || "", ...(it.health || []).map(h => h.claim)])
      if (!textOk(guard, String(t || ""))) probs.push(`${it.id}: text failed the guard`);
  }
  for (const s of Object.values(g.sources)) if (!/^https:\/\//.test(s.url || "")) probs.push("source needs an https link");
  return probs;
}

export function checkSkills(m, guard) {
  const probs = [];
  const anchors = new Set((m.anchors || []).map(a => a.id));
  for (const s of m.skills || []) {
    if (!m.sources || !m.sources[s.source]) probs.push(`${s.id}: expectation without a source`);
    if (!(s.next_to || []).every(a => anchors.has(a))) probs.push(`${s.id}: unknown anchor`);
    for (const t of [s.name, s.why_now, s.daily_problem]) if (!textOk(guard, String(t || ""))) probs.push(`${s.id}: text failed the guard`);
  }
  return probs;
}

export function checkCases(d, guard) {
  const probs = [];
  if (!/not tax, legal or insurance advice/.test(d.disclaimer || "") || !/made-up/.test(d.disclaimer || "")) probs.push("disclaimer must say made-up data and not advice");
  for (const c of d.cases || []) {
    if ((c.tasks || []).length !== 5) probs.push(`${c.id}: needs 5 tasks`);
    if (!/made-up/.test(c.story + c.title)) probs.push(`${c.id}: story must say the data is made-up`);
    const texts = [c.title, c.story];
    for (const t of c.tasks || []) {
      if (!d.sources[t.source]) probs.push(`${c.id}.${t.id}: no source`);
      if (!["choice", "number"].includes(t.type)) probs.push(`${c.id}.${t.id}: bad type`);
      if (t.type === "choice" && !(t.answer >= 0 && t.answer < t.options.length)) probs.push(`${c.id}.${t.id}: bad answer`);
      texts.push(t.ask, t.why, ...(t.options || []).map(String));
    }
    for (const t of texts) if (!textOk(guard, String(t || ""))) probs.push(`${c.id}: text failed the guard or holds personal data`);
  }
  return probs;
}

// ------------------------------------------------------------------ helpers

const EXPLAIN_SYSTEM = "You are LearnHawk, a patient teacher for adults in India. Explain in simple English, in at " +
  "most four short sentences, using an everyday example. Only explain the lesson question you are given. Do not give " +
  "legal, tax, medical or investment advice; say 'check with an expert' where a learner needs one.";

const allows = (tag, setting) => (tag || "common") === "common" || tag === setting;
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const aliasRx = aliases => new RegExp("(?<![\\w+])(" + [...aliases].sort((a, b) => b.length - a.length).map(esc).join("|") + ")(?![\\w])", "i");
// "I know SQL" counts, "I don't know SQL and never used Python" doesn't. A "but" or a new sentence ends the "don't".
const NOT = /\b(?:not|no|never|cannot|without|\w+n['\u2019]?t|zero|weak in|new to|want to learn|need to learn)\b/i;
function says(text, rx) {
  return text.split(/[.;!?\n]|\bbut\b|\bhowever\b|\bthough\b/i).some(part => {
    const m = rx.exec(part);
    return m && !NOT.test(part.slice(0, m.index));
  });
}
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, "0")).join("");
const fromHex = h => Uint8Array.from(h.match(/../g), x => parseInt(x, 16));
const randHex = n => { const b = new Uint8Array(n); crypto.getRandomValues(b); return hex(b); };

// Sorted-key JSON so badges read the same as the Python app's.
function sortedJson(v) {
  if (Array.isArray(v)) return "[" + v.map(sortedJson).join(", ") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ": " + sortedJson(v[k])).join(", ") + "}";
  return JSON.stringify(v);
}

// ------------------------------------------------------------------ the app

export function makeApp({store, data, model = new NoModel(), guard = new PromptGuard(), now = () => new Date()}) {
  if (!guard) throw new Error("The guard cannot be switched off");
  const packs = {}, rejected = {};
  for (const p of data.packs) { const probs = checkPack(p, guard); if (probs.length) rejected[p.id] = probs; else packs[p.id] = p; }
  const guide = data.explore && !checkGuide(data.explore, guard).length ? data.explore : null;
  const skills = data.skills && !checkSkills(data.skills, guard).length ? data.skills : null;
  const cases = data.practice && !checkCases(data.practice, guard).length ? data.practice : null;
  const ids = Object.values(SECTIONS).flat().filter(id => packs[id]);

  const me = () => store.get("user", null);
  const need = () => { const u = me(); if (!u) throw new AppError("Please start first", 401); return u; };
  const setting = () => store.get("scope", "local");
  const progress = () => store.get("progress", {});
  async function deviceSalt() { let s = store.get("salt", null); if (!s) { s = randHex(16); store.set("salt", s); } return s; }
  async function keyed(id, prefix) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(await deviceSalt()), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
    return prefix + hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(id))).slice(0, 16);
  }

  function listing() {
    return ids.map(id => { const p = packs[id]; const sec = Object.keys(SECTIONS).find(k => SECTIONS[k].includes(id));
      return {id, title: p.title, audience: p.audience, section: sec, section_title: SECTION_TITLES[sec], levels: p.levels || [],
        on: true, lessons: p.lessons.length, version: p.version}; });
  }

  function today(u) {
    if (!u.track || !packs[u.track]) throw new AppError("Pick a track first");
    const p = packs[u.track];
    const shown = p.lessons.filter(l => allows(l.scope, setting()));
    if (!shown.length) throw new AppError("This track has no lessons in this view. Switch Global / Local to see them");
    const pool = shown.filter(l => !u.level || l.level === u.level);
    const use = pool.length ? pool : shown;
    const done = (progress()[u.track]) || {};
    let chosen = use.find(l => !(done[l.id] || {}).passed);
    if (!chosen) chosen = [...use].sort((a, b) => done[a.id].best - done[b.id].best || done[a.id].last - done[b.id].last)[0];
    return {id: chosen.id, title: chosen.title, minutes: chosen.minutes || 5, level: chosen.level || "", scope: chosen.scope || "common",
      questions: chosen.questions.map(q => ({id: q.id, q: q.q, options: q.options})), pack: p.id, pack_title: p.title, pack_version: p.version};
  }

  function score(u, lessonId, answers) {
    const lessons = packs[u.track].lessons, idx = lessons.findIndex(l => l.id === lessonId);
    if (idx < 0) throw new AppError("No such lesson");
    const results = lessons[idx].questions.map(q => { const picked = answers[q.id];
      return {id: q.id, right: Number.isInteger(picked) && picked === q.answer, picked, answer: q.options[q.answer], why: q.why}; });
    const right = results.filter(r => r.right).length, passed = right >= PASS;
    const prog = progress(), track = prog[u.track] = prog[u.track] || {};
    const rec = track[lessonId] = track[lessonId] || {best: 0, tries: 0, last: 0, passed: false};
    rec.best = Math.max(rec.best, right); rec.passed = rec.passed || passed; rec.tries++; rec.last = now().getTime();
    const d = isoDay(now()), streak = prog._streak = prog._streak || {days: 0, last_day: ""};
    if (streak.last_day !== d) { streak.days = streak.last_day === isoDay(addDays(now(), -1)) ? streak.days + 1 : 1; streak.last_day = d; }
    store.set("progress", prog);
    const nxt = lessons.slice(idx + 1).find(l => !(track[l.id] || {}).passed && (!u.level || l.level === u.level));
    const step = passed ? (nxt ? `Well done. Tomorrow: ${nxt.title}.` : "Well done. You have finished this track's lessons; tomorrow you review your weakest one.")
      : right === PASS - 1 ? "Nearly there. Read the ones you missed, and this lesson comes back tomorrow."
      : "Let's try this lesson again tomorrow. Read each explanation first.";
    return {lesson: lessonId, right, total: results.length, passed, results, streak_days: streak.days, next_step: step};
  }

  function exploreView() {
    if (!guide) return {on: false, guides: [], makers: []};
    const items = guide.items.filter(it => allows(it.scope || guide.scope, setting()))
      .map(it => ({...it, sources: it.sources.map(s => ({...guide.sources[s], id: s}))}));
    const guides = items.length ? [{id: guide.id, title: guide.title, region: guide.region || "", checked: guide.checked,
      health_note: guide.health_note, bhojan_note: guide.bhojan_note || "", kinds: KINDS, items}] : [];
    return {on: true, guides, makers: (guide.makers || [])};
  }

  function gapsTell(text) {
    const t = guard.clean(String(text || "")).slice(0, 500);
    if (guard.blocking(guard.scan(t))) throw new AppError("That text looks like instructions to an AI. Just list what you know.");
    if (!skills) return [];
    const found = [...skills.anchors, ...skills.skills].filter(x => says(t, aliasRx(x.aliases))).map(x => x.id);
    const st = store.get("gaps", {known: []});
    st.known = [...new Set([...st.known, ...found])].sort();
    store.set("gaps", st);
    return found;
  }

  function gapsFind(u) {
    const known = new Set(store.get("gaps", {known: []}).known), out = [];
    for (const [track, lessons] of Object.entries(progress())) {
      if (track.startsWith("_")) continue;
      for (const [lid, rec] of Object.entries(lessons)) if (!rec.passed) {
        const title = ((packs[track] || {lessons: []}).lessons.find(l => l.id === lid) || {title: lid}).title;
        out.push({kind: "weak", title: `Retake: ${title}`, lesson: `${track}/${lid}`, why_now: `Your best score is ${rec.best} of 5.`, daily_problem: "", source: null});
      }
    }
    if (skills) for (const s of skills.skills.filter(s => allows(s.scope, setting()))) {
      if (known.has(s.id)) continue;
      const adjacent = (s.next_to || []).some(a => known.has(a)), onTrack = s.track === u.track;
      if (!adjacent && !onTrack) continue;
      const src = skills.sources[s.source];
      out.push({kind: adjacent ? "next to what you know" : "expected in your track", skill: s.id, title: s.name, lesson: s.lesson,
        practice: s.practice, why_now: s.why_now, daily_problem: s.daily_problem, source: {name: src.name, url: src.url, date: src.date}});
    }
    const order = {"weak": 0, "next to what you know": 1, "expected in your track": 2};
    return out.sort((a, b) => order[a.kind] - order[b.kind]);
  }

  function gapsPlan(u, minutes, days, hours) {
    minutes = parseInt(minutes, 10);
    if (!(minutes >= 5 && minutes <= 240)) throw new AppError("Pick between 5 and 240 minutes a day");
    let budget = null;
    if (hours != null && hours !== "") { const h = parseFloat(hours); if (!(h > 0 && h <= 200)) throw new AppError("Pick between a few minutes and 200 hours"); budget = Math.floor(h * 60); if (budget < UNIT_MINUTES) throw new AppError(`That is less than one ${UNIT_MINUTES}-minute step. Give it a little more time`); }
    if (days != null && days !== "") { days = parseInt(days, 10); if (!(days >= 1 && days <= 365)) throw new AppError("Pick between 1 and 365 days"); } else days = null;
    const left = gapsFind(u), perDay = Math.max(1, Math.floor(minutes / UNIT_MINUTES)), timeline = [];
    let used = 0, day = 0;
    while (left.length) {
      if (days !== null && day >= days) break;
      if (budget !== null && used + UNIT_MINUTES > budget) break;
      const items = [];
      while (left.length && items.length < perDay && (budget === null || used + UNIT_MINUTES <= budget)) { items.push(left.shift()); used += UNIT_MINUTES; }
      timeline.push({day: day + 1, date: isoDay(addDays(now(), day)), minutes: items.length * UNIT_MINUTES, items});
      day++;
    }
    return {minutes_per_day: minutes, days: timeline.length, total_minutes: used, timeline, not_fitted: left};
  }

  function practiceListing() {
    if (!cases) return {on: false, cases: []};
    return {on: true, cases: cases.cases.filter(c => allows(c.scope || cases.scope, setting())).map(c => ({id: c.id, title: c.title,
      story: c.story, track: c.track, disclaimer: cases.disclaimer, checked: cases.checked,
      tasks: c.tasks.map(t => ({id: t.id, ask: t.ask, type: t.type, ...(t.options ? {options: t.options} : {})}))}))};
  }

  async function practiceAnswer(u, caseId, answers) {
    const c = cases && cases.cases.find(x => x.id === caseId);
    if (!c) throw new AppError("No such practice case");
    if (!allows(c.scope || cases.scope, setting())) throw new AppError("Switch to Local to practise this case");
    const results = c.tasks.map(t => {
      const got = answers[t.id]; let ok, right;
      if (t.type === "number") { const n = String(got ?? "").replace(/₹|\brs\.?|\binr\b|\/-|,|\s/gi, ""), v = /^-?\d+(\.\d+)?$/.test(n) ? Number(n) : NaN; ok = Number.isFinite(v) && Math.abs(v - t.answer) < 0.5; right = t.answer; }
      else { ok = Number.isInteger(got) && got === t.answer; right = t.options[t.answer]; }
      const src = cases.sources[t.source];
      return {id: t.id, right: ok, answer: right, why: t.why, source: {name: src.name, url: src.url, date: src.date}};
    });
    const right = results.filter(r => r.right).length;
    const out = {case: caseId, right, total: results.length, results, disclaimer: cases.disclaimer, badge: null};
    if (right >= PASS) out.badge = await badge(u, c, right);
    return out;
  }

  // Badges are signed on the phone with a key made on the phone (Ed25519, browser's own crypto).
  async function badge(u, c, right) {
    let keys;
    try {
      let saved = store.get("badge_key", null);
      if (!saved) {
        const kp = await crypto.subtle.generateKey({name: "Ed25519"}, true, ["sign", "verify"]);
        saved = {priv: b64u(new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))),
          pub: hex(await crypto.subtle.exportKey("raw", kp.publicKey))};
        store.set("badge_key", saved);
      }
      keys = saved;
      const priv = await crypto.subtle.importKey("pkcs8", unb64u(keys.priv), {name: "Ed25519"}, false, ["sign"]);
      const payload = {skill: c.skill ?? null, case: c.id, title: c.title, score: `${right}/5`, learner: await keyed(u.id, "b_"),
        date: isoDay(now()), kind: "practice badge, not a qualification", device_key: keys.pub};
      const body = "LHB1." + b64u(new TextEncoder().encode(sortedJson(payload)));
      const code = body + "." + b64u(new Uint8Array(await crypto.subtle.sign({name: "Ed25519"}, priv, new TextEncoder().encode(body))));
      const all = store.get("badges", []), had = all.find(x => x.case === c.id && x.day === isoDay(now()));
      if (had) return had.code;                       // one badge for a case each day
      all.push({case: c.id, code, day: isoDay(now())}); store.set("badges", all);
      return code;
    } catch (e) { return null; }  // older browsers have no Ed25519: the score still counts
  }

  async function feedback(u, lessonId, thumbs, comment, shareOk) {
    if (!["up", "down"].includes(thumbs)) throw new AppError("thumbs must be 'up' or 'down'");
    const p = packs[u.track];
    if (!p || !p.lessons.some(l => l.id === lessonId)) throw new AppError("No such lesson");
    const text0 = guard.clean(String(comment || "").slice(0, 280)), findings = guard.scan(text0);
    const [text, masked] = guard.mask(text0);
    const rec = {ts: now().getTime(), who: await keyed(u.id, "u_"), pack: u.track, lesson: lessonId, pack_version: p.version, thumbs,
      comment: guard.blocking(findings) ? "" : text.trim(), flagged: [...new Set(findings.map(f => f.rule))].sort(), masked, shared: !!shareOk};
    const log = store.get("feedback", []); log.push(rec); store.set("feedback", log.slice(-500));
    return rec;
  }

  async function appFeedback(u, kind, area, text0, shareOk) {
    if (!["bug", "feature", "idea"].includes(kind)) throw new AppError("Pick broken, missing or idea");
    const t = guard.clean(String(text0 || "").slice(0, 500)), findings = guard.scan(t);
    const [text, masked] = guard.mask(t);
    const flagged = guard.blocking(findings);
    const rec = {ts: now().getTime(), who: await keyed(u.id, "a_"), kind, area: String(area || "app").slice(0, 20),
      text: flagged ? "" : text.trim(), flagged: [...new Set(findings.map(f => f.rule))].sort(), masked, shared: !!shareOk, version: VERSION};
    const log = store.get("app_feedback", []); log.push(rec); store.set("app_feedback", log.slice(-200));
    return rec;
  }

  // Lessons the learner gave feedback on that now have a newer version (the owner's fixes reach the phone with updates).
  function whatsNew() {
    const seen = {};
    for (const r of store.get("feedback", [])) seen[r.pack + "/" + r.lesson] = r.pack_version;
    return Object.entries(seen).filter(([k, v]) => packs[k.split("/")[0]] && packs[k.split("/")[0]].version !== v)
      .map(([k]) => ({pack: k.split("/")[0], lesson: k.split("/")[1], version: packs[k.split("/")[0]].version}));
  }

  function shareText(kind, rec) {
    if (!rec.shared) return null;
    if (kind === "lesson") return `LearnHawk lesson feedback (${rec.pack} / ${rec.lesson}, v${rec.pack_version}): ${rec.thumbs === "up" ? "clear" : "not clear"}.` + (rec.comment ? ` ${rec.comment}` : "");
    return `LearnHawk ${VERSION} app feedback (${rec.kind}, ${rec.area}): ${rec.text || "(no text kept)"}`;
  }

  async function route(m, p, b) {
    if (m === "GET" && p === "/api/info")
      return {version: VERSION, model: model.name, ai: !!model.available, packs: listing(), rejected: Object.keys(rejected),
        plans: (data.plans || [])};
    if (m === "POST" && p === "/api/start") {
      if (!b.adult) throw new AppError("LearnHawk is for people aged 18 and over for now");
      const u = me() || {id: "d_" + randHex(8), created: now().getTime(), track: "", level: "", language: "en"};
      store.set("user", u);
      return {user: u};
    }
    if (m === "GET" && p === "/api/explore") return {...exploreView(), scope: setting()};
    if (m === "GET" && p === "/api/practice") return {...practiceListing(), scope: setting()};
    const u = need();
    if (m === "GET" && p === "/api/me") return {user: u, whats_new: whatsNew()};
    if (m === "GET" && p === "/api/scope") return {scope: setting()};
    if (m === "POST" && p === "/api/scope") {
      if (!["global", "local"].includes(b.scope)) throw new AppError("Pick Global or Local");
      store.set("scope", b.scope); return {scope: b.scope};
    }
    if (m === "POST" && p === "/api/track") {
      const pk = packs[b.pack];
      if (!pk) throw new AppError("That track is switched off");
      if (b.level && !(pk.levels || []).includes(b.level)) throw new AppError("Pick Basics, Intermediate or Advanced");
      u.track = b.pack; u.level = b.level || ""; store.set("user", u); return {user: u};
    }
    if (m === "GET" && p === "/api/today") return today(u);
    if (m === "POST" && p === "/api/answer") {
      const a = {}; for (const [k, v] of Object.entries(b.answers || {})) if (Number.isInteger(v)) a[k] = v;
      return score(u, b.lesson, a);
    }
    if (m === "POST" && p === "/api/explain") {
      const les = (packs[u.track] || {lessons: []}).lessons.find(l => l.id === b.lesson);
      const q = les && les.questions.find(x => x.id === b.question);
      if (!q) throw new AppError("No such question");
      const ref = `Lesson: ${les.title}\nQuestion: ${q.q}\nOptions: ${q.options.join(" | ")}\nCorrect answer: ${q.options[q.answer]}\nTeacher's note: ${q.why}`;
      const ask = String(b.text || "").slice(0, 500).trim() || "Please explain this question more simply.";
      const r = await guard.ask(model, EXPLAIN_SYSTEM, ask, ref, q.why);
      return {text: r.text, blocked: r.blocked, used_ai: r.used_ai, masked: r.masked || 0};
    }
    if (m === "POST" && p === "/api/preview") {         // what would be shared, shown before the share menu opens
      const t = guard.clean(String(b.text || "").slice(0, 500));
      return {text: guard.blocking(guard.scan(t)) ? "" : guard.mask(t)[0].trim()};
    }
    if (m === "POST" && p === "/api/feedback") {
      const rec = await feedback(u, b.lesson, b.thumbs, b.comment, b.share_ok);
      return {saved: true, shared: rec.shared, masked: rec.masked, flagged: rec.flagged.length > 0, share_text: shareText("lesson", rec)};
    }
    if (m === "POST" && p === "/api/app-feedback") {
      const rec = await appFeedback(u, b.kind, b.area, b.text, b.share_ok);
      return {saved: true, masked: rec.masked, flagged: rec.flagged.length > 0, share_text: shareText("app", rec)};
    }
    if (m === "POST" && p === "/api/gaps/tell") return {known: gapsTell(b.text)};
    if (m === "GET" && p === "/api/gaps/known") return {known: store.get("gaps", {known: []}).known.map(id => ({id,
      name: ([...((skills || {}).anchors || []), ...((skills || {}).skills || [])].find(x => x.id === id) || {}).name || id}))};
    if (m === "POST" && p === "/api/gaps/forget") {
      store.set("gaps", {known: store.get("gaps", {known: []}).known.filter(x => x !== b.id)}); return {removed: b.id};
    }
    if (m === "GET" && p === "/api/gaps") return {gaps: gapsFind(u)};
    if (m === "POST" && p === "/api/gaps/plan") return gapsPlan(u, b.minutes_per_day ?? 10, b.days, b.hours);
    if (m === "POST" && p === "/api/practice/answer") {
      const a = {}; for (const [k, v] of Object.entries(b.answers || {})) if ((Number.isInteger(v) || typeof v === "string") && String(v).length < 30) a[k] = v;
      return practiceAnswer(u, b.case, a);
    }
    if (m === "GET" && p === "/api/backup/export") {   // only progress, never feedback or notes
      const out = {};
      for (const k of ["user", "progress", "scope", "gaps", "badges"]) { const v = store.get(k, null); if (v !== null) out[k] = v; }
      out.user = {track: u.track, level: u.level};
      return out;
    }
    if (m === "POST" && p === "/api/backup/import") {
      const d = b.data || {};
      if (d.user) { u.track = packs[d.user.track] ? d.user.track : ""; u.level = LEVELS.includes(d.user.level) ? d.user.level : ""; store.set("user", u); }
      if (d.progress && typeof d.progress === "object") store.set("progress", d.progress);
      if (["global", "local"].includes(d.scope)) store.set("scope", d.scope);
      if (d.gaps && Array.isArray(d.gaps.known)) store.set("gaps", {known: d.gaps.known.filter(x => typeof x === "string").slice(0, 200)});
      if (Array.isArray(d.badges)) store.set("badges", d.badges.filter(x => x && typeof x.code === "string").slice(0, 100));
      return {restored: true, user: u};
    }
    if (m === "POST" && p === "/api/forget") {   // delete everything LearnHawk keeps on this phone
      for (const k of store.keys()) store.remove(k);
      return {deleted: true};
    }
    throw new AppError("Not found", 404);
  }

  return {
    info: {packs: ids, rejected, guide: !!guide, skills: !!skills, practice: !!cases},
    async handle(method, path, body = {}) {
      try { return {status: 200, body: await route(method, path, body || {})}; }
      catch (e) { if (e instanceof AppError) return {status: e.status, body: {error: e.message}}; throw e; }
    },
  };
}

// Badge check, same format as the Python app (works for badges from either).
export async function verifyBadge(code) {
  const parts = String(code || "").trim().split(".");
  if (parts.length !== 3 || parts[0] !== "LHB1") throw new AppError("That is not a LearnHawk badge");
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(unb64u(parts[1]))); } catch (e) { throw new AppError("That badge is damaged"); }
  const key = await crypto.subtle.importKey("raw", fromHex(payload.device_key), {name: "Ed25519"}, false, ["verify"]);
  const ok = await crypto.subtle.verify({name: "Ed25519"}, key, unb64u(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!ok) throw new AppError("That badge was changed after it was signed");
  return payload;
}
