// One test per edge case found by Jhon Doe, our AI test agent (Dec 2026), for the apps that run in the browser.
// Run with:  node --test tests/web/*.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as LC from "../../docs/listhawk/core.js";
import * as LS from "../../docs/listhawk/store.js";
import * as D from "../../docs/deskhawk/core.js";
import * as DA from "../../docs/deskhawk/api.js";
import * as L from "../../docs/learnhawk/app/core.js";

const app = new URL("../../docs/", import.meta.url);
const json = f => JSON.parse(readFileSync(new URL("learnhawk/app/data/" + f, app), "utf8"));
class Box { constructor() { this.m = new Map(); } get length() { return this.m.size; } key(i) { return [...this.m.keys()][i]; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }

// ---------- ListHawk
test("two tabs keep each other's listings", async () => {
  const box = globalThis.localStorage = new Box();
  const other = await import("../../docs/listhawk/store.js?tab=2");
  const a = LS.load();
  a.listings.push({id: "old", title: "old"}, {id: "gone", title: "x"}); a.watch.push({id: "w1"}); assert.ok(LS.save(a));
  const b = other.load();
  b.listings.unshift({id: "two", title: "From tab two"}); b.listings = b.listings.filter(x => x.id !== "gone"); b.watch.push({id: "w2"}); other.save(b);
  a.listings.unshift({id: "one", title: "From tab one"}); LS.save(a);
  assert.deepEqual(LS.load().listings.map(x => x.id).sort(), ["old", "one", "two"]);
  assert.deepEqual(LS.load().watch.map(x => x.id).sort(), ["w1", "w2"]);
  assert.ok(other.sync(b)); assert.equal(b.listings.length, 3); assert.ok(!other.sync(b));
  assert.ok(box.length);
});

test("phone numbers and emails are hidden however they are written", () => {
  for (const t of ["98765.43210", "98765,43210", "9 8 7 6 5 4 3 2 1 0", "9876-543-210", "98765_43210", "९८७६५४३२१०", "wa.me/919876543210", "t.me/asha_rao",
    "asha (at) gmail.com", "asha at gmail dot com", "2345\u00a06789\u00a00107", "+91 98765 43210"]) {
    const s = LC.hide("Call " + t + " today");
    assert.match(s, /hidden\]/, t); assert.ok(!s.includes(t), s); assert.match(s, /^Call .* today$/);
  }
  for (const t of ["Price 12,000, size 120 x 60 x 75", "Used 2 years, 3 owners, 45000 km", "Meet at the station at 5", "Model 2019 2020 2021"]) assert.equal(LC.hide(t), t);
});

test("Indian scripts and emoji keep their joiners", () => {
  for (const t of ["क्\u200dष अच्छा है", "\u{1F468}\u200d\u{1F469}\u200d\u{1F467} sofa", "അവന്\u200d നല്ലത്"]) {
    assert.equal(LC.hide(t), t); assert.ok(!LC.safetyCheck(t).flags.some(f => f.id === "hidden"));
  }
  assert.ok(LC.safetyCheck("send o\u200dtp").flags.some(f => f.id === "hidden"));
});

test("lakh, k and /- prices", () => {
  for (const [t, p] of [["Sofa ₹1.5 lakh", "150000"], ["Bike Rs 85k", "85000"], ["$1.2k tv", "1200"], ["Rs 500 off! now Rs 4500", "4500"], ["Table 12,000/-", "12000"],
    ["Car 2.5L", "250000"], ["Desk ₹1,20,000", "120000"], ["Chair $45.50", "45.50"], ["900 rs lamp", "900"], ["Rs 500 kettle", "500"], ["Rs 2000 large box", "2000"]])
    assert.equal(LC.parsePasted(t).price, p, t);
});

test("common Indian scams are flagged, honest text isn't", () => {
  for (const t of ["I am in the army, posted at Pune, my driver will bring it after payment", "Please pay 500 token by GPay to hold it", "Send me the O T P you received", "ओटीपी भेजो"])
    assert.notEqual(LC.safetyCheck(t).level, "low", t);
  for (const t of ["Crypto book for sale, like new", "Army green jacket, good condition", "Wooden table, pick up any evening"]) assert.equal(LC.safetyCheck(t).level, "low", t);
});

// ---------- DeskHawk
test("DeskHawk commands and links", () => {
  assert.equal(D.parseCommand("add " + Array.from({length: 40}, (_, i) => "T" + i).join(" ")).syms.length, 40);
  assert.equal(D.parseCommand("add " + "ABC ".repeat(400)).kind, "error");
  assert.deepEqual(D.parseCommand("add TSLA tsla $TSLA").syms, ["TSLA"]);
  for (const [t, v] of [["1,000", 1000], ["$200", 200], ["₹1,20,000.5", 120000.5]]) assert.equal(D.parseCommand("alert AAPL above " + t).alert.level, v);
  for (const t of ["", "abc", "1.2.3", "-5"]) assert.equal(D.parseCommand("alert AAPL above " + t).kind, "error");
  for (const h of ["#/%", "#/s/%E0%A4%A/chart"]) assert.equal(D.parseHash(h).view, "markets");
  assert.deepEqual(D.parseFx([null, {date: "2026-01-01", quote: "INR", rate: 88}], "USD").length, 1);
  assert.deepEqual(D.parseTwelveSeries({values: [null]}), []);
  DA.setKeys({finnhub: 5}); DA.setKeys(null);
});
test("alerts are checked by the timer, whatever page is open", () => {
  assert.match(readFileSync(new URL("deskhawk/app.js", app), "utf8"), /setInterval\(\(\) => \{[^}]*checkAlerts\(\);[^}]*\}, 30000\)/s);
});

// ---------- LearnHawk
const packs = json("index.json").packs.map(json);
const make = (store = new L.MemoryStore()) => L.makeApp({store, data: {packs, explore: json("explore_vizag.json"), skills: json("skills_2026.json"), practice: json("practice_cases.json")}});
async function started(store) {
  const a = make(store), go = async (m, p, b) => { const r = await a.handle(m, p, b); assert.equal(r.status, 200, JSON.stringify(r)); return r.body; };
  await go("POST", "/api/start", {adult: true}); await go("POST", "/api/track", {pack: "data_engineers"});
  return {a, go};
}
test("every lesson pack passes the checks, and the longest answer is not the clue", () => {
  assert.deepEqual(make().info.rejected, {});
  const qs = packs.flatMap(p => p.lessons.flatMap(l => l.questions));
  const longest = qs.filter(q => q.options[q.answer].length === Math.max(...q.options.map(o => o.length))).length;
  assert.ok(longest / qs.length <= 0.4, `${longest} of ${qs.length}`);
  for (const q of qs) assert.equal(new Set(q.options).size, q.options.length);
});
test("saying you don't know something doesn't count as knowing it", async () => {
  const {go} = await started();
  await go("POST", "/api/gaps/tell", {text: "I don't know SQL and I never used python or LLMs"});
  assert.deepEqual((await go("GET", "/api/gaps/known")).known, []);
  await go("POST", "/api/gaps/tell", {text: "I know Spark, but I don't know LLMs"});
  const k = (await go("GET", "/api/gaps/known")).known;
  assert.equal(k.length, 1);
  await go("POST", "/api/gaps/forget", {id: k[0].id});
  assert.deepEqual((await go("GET", "/api/gaps/known")).known, []);
});
test("damaged or blocked storage doesn't stop the app", async () => {
  const box = new Box(); box.setItem("lh:user", "{bad"); box.setItem("lh:progress", "null");
  await started(new L.BrowserStore(box));
  assert.equal(box.getItem("lh-damaged:user"), "{bad");
  assert.equal(L.openStore(() => { throw new Error("denied"); }).kept, false);
  assert.equal(L.openStore(() => new Box()).kept, true);
});
test("practice numbers, one badge a day, and tiny plans", async () => {
  const {a, go} = await started();
  const c = json("practice_cases.json").cases.find(c => c.tasks.some(t => t.type === "number")), t = c.tasks.find(t => t.type === "number");
  const good = Object.fromEntries(c.tasks.map(t => [t.id, t.type === "number" ? "Rs " + t.answer : t.answer]));
  const right = async v => (await go("POST", "/api/practice/answer", {case: c.id, answers: {...good, [t.id]: v}})).results.find(r => r.id === t.id).right;
  assert.ok(await right(`Rs. ${t.answer}/-`)); assert.ok(!(await right(t.answer + "abc")));
  for (let i = 0; i < 4; i++) await go("POST", "/api/practice/answer", {case: c.id, answers: good});
  assert.ok(((await go("GET", "/api/backup/export")).badges || []).length <= 1);
  const r = await a.handle("POST", "/api/gaps/plan", {minutes_per_day: 20, hours: 0.1});
  assert.equal(r.status, 400); assert.match(r.body.error, /10-minute/);
});
