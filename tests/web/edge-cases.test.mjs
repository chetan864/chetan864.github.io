// One test per edge case found by Jhon Doe, our AI test agent (Dec 2026), for the apps that run in the browser.
// Run with:  node --test tests/web/*.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as D from "../../docs/deskhawk/core.js";
import * as DA from "../../docs/deskhawk/api.js";
import * as L from "../../docs/learnhawk/app/core.js";

const app = new URL("../../docs/", import.meta.url);
const json = f => JSON.parse(readFileSync(new URL("learnhawk/app/data/" + f, app), "utf8"));
class Box { constructor() { this.m = new Map(); } get length() { return this.m.size; } key(i) { return [...this.m.keys()][i]; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }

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
