import test from "node:test"; import assert from "node:assert/strict";
import {world, PAY} from "./world.mjs"; import {purge, dayAt, DAY, PLANS} from "../worker.js";
const eq = assert.equal;

test("customer joins, waits, is called and completed", async () => {
  const w = world(), {tok, q} = await w.open();
  const a = await w.join(q, "Ravi"), b = await w.join(q, "Meena"); eq(a.token, "A-01"); eq(b.token, "A-02");
  let t = await w.call("", "GET", "/t/" + b.id); eq(t.ahead, 1); eq(t.place, "Dr Rao Clinic");
  let s = await w.call(tok, "POST", `/q/${q}/next`, {}); eq(s.current.token, "A-01"); eq(s.current.name, "Ravi");
  t = await w.call("", "GET", "/t/" + b.id); eq(t.ahead, 0); assert.deepEqual(t.serving, ["A-01"]);
  eq((await w.call("", "GET", "/t/" + a.id)).status, "called");
  s = await w.call(tok, "POST", `/q/${q}/next`, {token: a.id, result: "done"}); eq(s.current.token, "A-02"); eq(s.counts.done, 1);
});
test("not found, then they're back: next in line, not lost", async () => {
  const w = world(), {tok, q} = await w.open(), p = []; for (const n of ["R", "M", "S"]) p.push(await w.join(q, n));
  await w.call(tok, "POST", `/q/${q}/next`, {});
  let s = await w.call(tok, "POST", `/q/${q}/next`, {token: p[0].id, result: "missed"}); eq(s.missed[0].token, "A-01"); eq((await w.call("", "GET", "/t/" + p[0].id)).status, "missed");
  s = await w.call(tok, "POST", `/q/${q}/back/${p[0].id}`, {}); eq(s.waiting[0].token, "A-01"); eq(s.missed.length, 0);
  s = await w.call(tok, "POST", `/q/${q}/next`, {token: p[1].id, result: "done"}); eq(s.current.token, "A-01");
});
test("a double tap doesn't skip anyone", async () => {
  const w = world(), {tok, q} = await w.open(), a = await w.join(q, "A"); await w.join(q, "B"); await w.join(q, "C");
  await w.call(tok, "POST", `/q/${q}/next`, {});
  await Promise.all([1, 2, 3].map(() => w.call(tok, "POST", `/q/${q}/next`, {token: a.id, result: "done"})));
  const s = await w.call(tok, "GET", `/q/${q}/board`); eq(s.current.token, "A-02"); eq(s.counts.waiting, 1); eq(s.others.length, 0);
});
test("two staff pressing at the same moment never get the same person", async () => {
  const w = world(PAY), {tok, p, q} = await w.open(), t2 = await w.staff("ben");
  await w.call(tok, "POST", `/places/${p.id}/staff`, {email: "Ben@Example.com"});
  for (let i = 0; i < 20; i++) await w.join(q, "P" + i);
  const cur = {}, seen = [];
  for (let i = 0; i < 10; i++) {
    const r = await Promise.all([tok, t2].map(t => w.call(t, "POST", `/q/${q}/next`, cur[t] ? {token: cur[t], result: "done"} : {})));
    r.forEach((s, k) => { cur[[tok, t2][k]] = s.current.id; seen.push(s.current.token); });
  }
  eq(new Set(seen).size, 20);
});
test("many people joining at once all get different numbers", async () => {
  const w = world(), {q} = await w.open(); const r = await Promise.all(Array.from({length: 25}, (_, i) => w.join(q, "P" + i)));
  eq(new Set(r.map(x => x.token)).size, 25);
});
test("one active token per phone; a new one after being served", async () => {
  const w = world(), {tok, q} = await w.open(), d = "device-same-phone-1";
  const r = await Promise.all([w.join(q, "Ravi", d), w.join(q, "Ravi", d), w.join(q, "Ravi", d)]); eq(new Set(r.map(x => x.id)).size, 1); assert(r.some(x => x.had));
  await w.call(tok, "POST", `/q/${q}/next`, {}); await w.call(tok, "POST", `/q/${q}/next`, {token: r[0].id, result: "done"}); assert.notEqual((await w.join(q, "Ravi", d)).id, r[0].id);
});
test("staff add someone without a phone; leaving the queue", async () => {
  const w = world(), {tok, q} = await w.open(); eq((await w.call(tok, "POST", `/q/${q}/add`, {name: "Lakshmi"})).added, "A-01"); eq((await w.call(tok, "POST", `/q/${q}/add`, {name: "Gopal"})).added, "A-02");
  const a = await w.join(q, "X"); await w.call("", "POST", `/t/${a.id}/leave`, {}); eq((await w.call(tok, "GET", `/q/${q}/board`)).waiting.length, 2); eq((await w.join(q, "Y")).token, "A-04");
});
test("a new day starts at 01 in the place's own time zone, and yesterday is deleted", async () => {
  const w = world(), {tok, q} = await w.open(); w.now = Date.UTC(2026, 11, 26, 18, 29); const a = await w.join(q, "Late"); eq(a.token, "A-01");
  w.now += 2 * 60000; eq((await w.join(q, "New day")).token, "A-01"); eq((await w.call("", "GET", "/t/" + a.id)).code, 404);
  await purge(w.env.DB, w.now); eq(w.raw.prepare("SELECT COUNT(*) n FROM tokens WHERE name = 'Late'").get().n, 0); eq((await w.call(tok, "GET", `/q/${q}/board`)).waiting.length, 1);
  assert.deepEqual(dayAt("Asia/Kolkata", Date.UTC(2026, 11, 26, 18, 30)), {day: "2026-12-27", ends: Date.UTC(2026, 11, 27, 18, 30)});
});
test("free plan: 30 a day, one queue, two people. Pro lifts it, and ending Pro brings it back", async () => {
  const w = world(PAY), {tok, p, q} = await w.open(); for (let i = 0; i < 30; i++) { w.ip = "2.2.2." + i; eq((await w.join(q, "P")).code, 200); }
  eq((await w.join(q, "31")).code, 409); eq((await w.call(tok, "POST", `/places/${p.id}/queues`, {name: "Billing"})).code, 409);
  eq((await w.call(tok, "POST", `/places/${p.id}/staff`, {email: "ben@example.com"})).code, 200); eq((await w.call(tok, "POST", `/places/${p.id}/staff`, {email: "c@example.com"})).code, 409);
  const co = await w.call(tok, "POST", `/places/${p.id}/checkout`, {plan: "month"}); eq(co.priceId, PLANS.month.price);
  const paid = {id: "txn_1", subscription_id: "sub_1", custom_data: co.customData, items: [{price: {id: PLANS.month.price}, quantity: 1}], billing_period: {ends_at: new Date(w.now + 31 * DAY).toISOString()}};
  eq((await w.event("transaction.completed", paid)).result, "pro"); eq((await w.event("transaction.completed", paid)).result, "pro");
  let me = await w.call(tok, "GET", "/me"); eq(me.places[0].pro, true); eq((await w.join(q, "31")).code, 200); eq((await w.call(tok, "POST", `/places/${p.id}/checkout`, {plan: "year"})).code, 409);
  const two = await w.call(tok, "POST", `/places/${p.id}/queues`, {name: "Billing"}); eq(two.queues[1].prefix, "B"); const b = two.queues[1].id; eq((await w.join(b, "Z")).token, "B-01");
  await w.call(tok, "POST", `/places/${p.id}/staff`, {email: "cara@example.com"}); const cara = await w.staff("cara"); eq((await w.call(cara, "GET", `/q/${q}/board`)).code, 200);
  eq((await w.call(tok, "DELETE", "/me")).code, 409);
  await w.event("subscription.updated", {id: "sub_1", scheduled_change: {action: "cancel"}}); w.now += 34 * DAY;
  const t2 = await w.staff("asha"); me = await w.call(t2, "GET", "/me"); eq(me.places[0].pro, false); eq(me.places[0].queues[1].over, true); eq((await w.join(b, "Z")).code, 409);
  eq((await w.call(await w.staff("cara"), "GET", `/q/${q}/board`)).code, 403); eq((await w.call(await w.staff("ben"), "GET", `/q/${q}/board`)).code, 200);
  eq((await w.call(t2, "DELETE", "/me")).code, 200); eq(w.raw.prepare("SELECT (SELECT COUNT(*) FROM tokens) + (SELECT COUNT(*) FROM places) + (SELECT COUNT(*) FROM staff) n").get().n, 0);
});
test("payments: bad signature, other apps' payments, refunds, gone place", async () => {
  const w = world(PAY), {tok, p} = await w.open(), items = [{price: {id: PLANS.year.price}}], custom_data = {place: p.id};
  eq((await w.event("transaction.completed", {id: "t", items, custom_data}, {secret: "wrong"})).code, 401); eq((await w.event("transaction.completed", {id: "t", items: [{price: {id: "pri_other"}}], custom_data})).result, "not ours");
  await w.event("transaction.completed", {id: "t1", subscription_id: "s1", items, custom_data}); eq((await w.call(tok, "GET", "/me")).places[0].pro, true);
  await w.event("adjustment.updated", {action: "refund", status: "approved", type: "partial", subscription_id: "s1"}); eq((await w.call(tok, "GET", "/me")).places[0].pro, true);
  const paidAt = w.now; w.now += 1000; await w.event("adjustment.updated", {action: "refund", status: "approved", type: "full", subscription_id: "s1"}); eq((await w.call(tok, "GET", "/me")).places[0].pro, false);
  eq((await w.event("transaction.completed", {id: "t1", subscription_id: "s1", items, custom_data}, {at: paidAt})).result, "refunded already"); eq((await w.call(tok, "GET", "/me")).places[0].pro, false);
  eq((await w.event("transaction.completed", {id: "t9", subscription_id: "s9", items, custom_data: {place: "gone"}})).result, "no place"); eq(w.raw.prepare("SELECT COUNT(*) n FROM alerts").get().n, 1);
});
test("strangers can't serve, change or read a queue", async () => {
  const w = world(), {tok, p, q} = await w.open(), x = await w.staff("mallory"), a = await w.join(q, "Ravi");
  for (const [m, path, b] of [["GET", `/q/${q}/board`], ["POST", `/q/${q}/next`, {}], ["POST", `/q/${q}/add`, {name: "x"}], ["POST", `/q/${q}/back/${a.id}`, {}], ["PATCH", `/places/${p.id}`, {open: false}], ["POST", `/places/${p.id}/staff`, {email: "mallory@example.com"}], ["DELETE", `/q/${q}`]]) { eq((await w.call(x, m, path, b)).code, 403, path); eq((await w.call("", m, path, b)).code, 401, path); }
  await w.call(tok, "POST", `/places/${p.id}/staff`, {email: "ben@example.com"}); const ben = await w.staff("ben");
  eq((await w.call(ben, "PATCH", `/places/${p.id}`, {open: false})).open, false); eq((await w.join(q, "Z")).code, 409); eq((await w.call(ben, "PATCH", `/places/${p.id}`, {name: "Hacked"})).code, 403); eq((await w.call(ben, "POST", `/places/${p.id}/staff`, {email: "z@example.com"})).code, 403);
  eq((await w.call("", "GET", "/plans", null, {Origin: "https://evil.example"})).code, 403);
});
test("email copy: sent once, collected once, never kept with the token, never with the typed name", async () => {
  const w = world({MAIL_URL: "https://script.test/x"}), {q} = await w.open(); eq((await w.call("", "GET", "/q/" + q)).mail, true);
  const r = await w.join(q, "Buy pills www.spam.test", undefined, "Ravi@Mail.com"); await Promise.all(w.jobs); eq(w.mails.length, 1);
  const m = await w.call("", "GET", "/mail/" + w.mails[0]); eq(m.to, "ravi@mail.com"); assert(m.text.includes(r.token) && m.text.includes("token.html#" + r.id) && !m.text.includes("spam")); eq((await w.call("", "GET", "/mail/" + w.mails[0])).code, 404);
  assert(!JSON.stringify(w.raw.prepare("SELECT * FROM tokens").all()).includes("mail.com")); eq((await w.join(q, "B", undefined, "not an email")).code, 400);
});
test("bad input is refused, and one address can't take every token", async () => {
  const w = world(), {q} = await w.open(); eq((await w.join(q, "   ")).code, 400); eq((await w.join(q, "A", "short")).code, 400); eq((await w.join("zzzzzzzz", "A")).code, 404); eq((await w.call("", "POST", `/q/${q}/join`, null)).code, 400);
  const w2 = world(PAY), o = await w2.open(); await w2.event("transaction.completed", {id: "t", subscription_id: "s", items: [{price: {id: PLANS.month.price}}], custom_data: {place: o.p.id}});
  let last; for (let i = 0; i < 31; i++) last = await w2.join(o.q, "P"); eq(last.code, 429);
});
test("prices: rupees are the converted dollars", async () => {
  const w = world(PAY), i = await w.call("", "GET", "/plans", null, {"CF-IPCountry": "IN"}); eq(i.currency, "INR"); assert.deepEqual(i.plans.map(p => [p.usd, p.inr]), [[3.99, 371], [39, 3622]]); for (const p of i.plans) eq(Math.round(p.usd * 92.87), p.inr);
  eq((await w.call("", "GET", "/plans", null, {"CF-IPCountry": "US"})).currency, "USD"); eq((await world().call("", "GET", "/plans")).on, false);
});
