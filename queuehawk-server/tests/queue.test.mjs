import test from "node:test"; import assert from "node:assert/strict";
import {world, PAY} from "./world.mjs"; import {purge, dayAt, momentAt, phoneOf, estimate, DAY, PLANS, API} from "../worker.js";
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
  assert.deepEqual(dayAt("Asia/Kolkata", Date.UTC(2026, 11, 26, 18, 30)), {day: "2026-12-27", ends: Date.UTC(2026, 11, 27, 18, 30), min: 0});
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
// ---------- version 2 ----------
test("counters: the customer and the screen see where to go", async () => {
  const w = world(PAY), {tok, p, q} = await w.open(), ben = await w.staff("ben"); await w.call(tok, "POST", `/places/${p.id}/staff`, {email: "ben@example.com"});
  const a = await w.join(q, "Ravi Secret"), b = await w.join(q, "Meena"); await w.join(q, "Third");
  await w.call(tok, "POST", `/q/${q}/next`, {counter: "Counter 1"}); w.now += 1000; await w.call(ben, "POST", `/q/${q}/next`, {counter: "Counter 2"});
  eq((await w.call("", "GET", "/t/" + a.id)).counter, "Counter 1"); eq((await w.call("", "GET", "/t/" + b.id)).counter, "Counter 2");
  const tv = await w.call("", "GET", `/q/${q}/tv`); assert.deepEqual(tv.queues[0].serving.map(s => [s.token, s.counter]), [["A-02", "Counter 2"], ["A-01", "Counter 1"]]); assert.deepEqual(tv.queues[0].next, ["A-03"]); assert(!JSON.stringify(tv).includes("Secret"));
  await w.call(tok, "POST", `/q/${q}/back/${a.id}`, {}); eq((await w.call("", "GET", "/t/" + a.id)).counter, "");
});
test("waiting time: none without a pace, the owner's figure, then today's own pace and two counters", async () => {
  const w = world(), {tok, p, q} = await w.open(); for (let i = 0; i < 9; i++) await w.join(q, "P" + i); const last = await w.join(q, "Last");
  const about = async () => (await w.call("", "GET", "/t/" + last.id)).about;
  eq(await about(), null); await w.call(tok, "PATCH", "/q/" + q, {mins: 10}); assert.deepEqual(await about(), {from: 70, to: 115}); eq((await w.call(tok, "PATCH", "/q/" + q, {mins: -1})).code, 400);
  let s = await w.call(tok, "POST", `/q/${q}/next`, {}); for (let i = 0; i < 3; i++) { w.now += 4 * 60000; s = await w.call(tok, "POST", `/q/${q}/next`, {token: s.current.id, result: "done"}); }
  assert.deepEqual(await about(), {from: 15, to: 25}); await w.call(tok, "POST", `/places/${p.id}/staff`, {email: "ben@example.com"}); await w.call(await w.staff("ben"), "POST", `/q/${q}/next`, {}); assert.deepEqual(await about(), {from: 5, to: 10});
  eq(estimate(0, 5), null); assert.deepEqual(estimate(1, 1), {from: 0, to: 5});
});
test("phone numbers: only when the owner asks, never shown to strangers, gone when the person leaves", async () => {
  const w = world(), {tok, p, q} = await w.open(), join = (phone, d) => w.call("", "POST", `/q/${q}/join`, {name: "R", device: "device-phone-00000" + d, phone});
  await join("98765 43210", 1); eq((await w.call(tok, "GET", `/q/${q}/board`)).waiting[0].phone, undefined);
  await w.call(tok, "PATCH", "/places/" + p.id, {phones: true}); const b = await join("098765-43210", 2); eq((await w.call(tok, "GET", `/q/${q}/board`)).waiting[1].phone, "919876543210"); eq((await join("call me", 3)).code, 400); eq((await join("", 3)).code, 200);
  assert(!JSON.stringify(await w.call("", "GET", "/t/" + b.id)).includes("98765")); await w.call("", "POST", `/t/${b.id}/leave`, {}); eq(w.raw.prepare("SELECT COUNT(*) n FROM tokens WHERE phone IS NOT NULL").get().n, 0);
  assert.deepEqual([["+1 (555) 010-2000", "91"], ["0044 20 7946 0000", ""], ["9876543210", ""], ["919876543210", "91"], ["9123456789", "91"], ["", "91"], ["12", "91"], ["<b>", "91"]].map(a => phoneOf(...a)), ["15550102000", "442079460000", null, "919876543210", "919123456789", "", null, null]);
});
const HOURS = {on: true, days: [0, 1, 2, 3, 4, 5, 6], from: 600, to: 720, step: 30, per: 2};
test("appointments: Pro only, never overbooked, check in on time and go before walk-ins", async () => {
  const w = world(PAY), o = await w.open(); eq((await w.call(o.tok, "PATCH", "/q/" + o.q, {book: HOURS})).code, 409); eq((await w.call("", "GET", `/q/${o.q}/times`)).code, 409);
  w.raw.exec("UPDATE places SET pro_until = 99999999999999"); eq((await w.call(o.tok, "PATCH", "/q/" + o.q, {book: {...HOURS, to: 600}})).code, 400); eq((await w.call(o.tok, "PATCH", "/q/" + o.q, {book: HOURS})).code, 200);
  let f = await w.call("", "GET", `/q/${o.q}/times`); eq(f.day, "2026-12-26"); eq(f.days.length, 14); assert.deepEqual(f.times.map(t => t.time), ["11:00", "11:30"]);   // 10:30 now, so 10:00 and 10:30 are gone
  const bk = (n, min = 660, day = f.day) => w.call("", "POST", `/q/${o.q}/book`, {name: "B" + n, day, min, device: "device-book-00000" + n});
  const rs = await Promise.all([1, 2, 3, 4, 5].map(n => bk(n))); eq(rs.filter(r => r.code === 200).length, 2); eq(rs.filter(r => r.code === 409).length, 3); eq((await bk(9, 615)).code, 409); eq((await bk(9, 660, "2027-03-01")).code, 409); eq((await bk(9, 660, "x")).code, 400);
  const two = rs.filter(r => r.id).map(r => r.id); await w.join(o.q, "Walk-in"); const early = await w.call("", "POST", `/b/${two[0]}/arrive`, {}); eq(early.code, 409); eq((await w.call("", "GET", "/b/" + two[0])).ready, false);
  const later = (await bk(7, 690)).id; w.now += 20 * 60000; const c = await Promise.all([1, 2, 3].map(() => w.call("", "POST", `/b/${two[0]}/arrive`, {}))); eq(new Set(c.map(x => x.token)).size, 1);
  let s = await w.call(o.tok, "POST", `/q/${o.q}/bookings/${later}/arrive`, {}); assert.deepEqual(s.waiting.map(x => x.appt || "walk"), ["11:00", "11:30", "walk"]);
  s = await w.call(o.tok, "POST", `/q/${o.q}/next`, {}); eq(s.current.appt, "11:00"); eq((await w.call("", "POST", `/b/${two[0]}/cancel`, {})).code, 409); eq((await w.call("", "POST", `/b/${two[1]}/cancel`, {})).code, 200); eq((await w.call("", "GET", "/b/" + two[1])).code, 404);
  const d = dayAt("Asia/Kolkata", w.now + DAY).day; eq((await bk(8, 600, d)).code, 200); eq((await bk(8, 630, d)).code, 200); eq((await bk(8, 660, d)).code, 409);
  const l = await w.call(o.tok, "GET", `/q/${o.q}/bookings?day=${d}`); eq(l.list.length, 2); eq((await w.call(await w.staff("mallory"), "GET", `/q/${o.q}/bookings`)).code, 403); eq((await w.call(o.tok, "POST", `/q/${o.q}/bookings/${l.list[0].id}/arrive`, {})).code, 409);
  w.raw.exec("UPDATE places SET pro_until = 0"); eq((await bk(9, 600, d)).code, 409); eq((await w.call("", "GET", "/b/" + l.list[0].id)).code, 200);
  w.now += 3 * DAY; await purge(w.env.DB, w.now); eq(w.raw.prepare("SELECT COUNT(*) n FROM bookings").get().n, 0);
});
test("clocks: daylight saving days start and end at midnight on the wall", () => {
  eq(new Date(momentAt("America/New_York", "2026-03-08", 600)).toISOString(), "2026-03-08T14:00:00.000Z"); eq(new Date(momentAt("America/New_York", "2026-03-08", 0)).toISOString(), "2026-03-08T05:00:00.000Z");
  eq(dayAt("America/New_York", Date.parse("2026-11-01T04:30:00Z")).ends, Date.parse("2026-11-02T05:00:00Z")); eq(new Date(momentAt("Asia/Kolkata", "2026-12-27", 630)).toISOString(), "2026-12-27T05:00:00.000Z");
});
test("report: same totals before and after the names are deleted, and no names kept", async () => {
  const w = world(PAY), {tok, p, q} = await w.open(); for (const n of ["Ravi", "Meena", "Imran", "Sita"]) await w.join(q, n);
  w.now += 6 * 60000; let s = await w.call(tok, "POST", `/q/${q}/next`, {}); w.now += 3 * 60000; s = await w.call(tok, "POST", `/q/${q}/next`, {token: s.current.id, result: "done"}); s = await w.call(tok, "POST", `/q/${q}/next`, {token: s.current.id, result: "missed"});
  const a = await w.call(tok, "GET", `/places/${p.id}/report?days=7`); assert.deepEqual(a.total, {tokens: 4, completed: 1, not_found: 1, left: 0, wait_minutes: 8, service_minutes: 3}); eq(a.hours[10], 4); eq(a.days.length, 7); eq(a.days[6].tokens, 4);
  w.now += DAY; await purge(w.env.DB, w.now); await purge(w.env.DB, w.now); const b = await w.call(tok, "GET", `/places/${p.id}/report?days=7`); assert.deepEqual(b.total, a.total); eq(b.days[5].tokens, 4); eq(b.days[6].tokens, 0); eq(w.raw.prepare("SELECT COUNT(*) n FROM tokens").get().n, 0); assert(!JSON.stringify(w.raw.prepare("SELECT * FROM stats").all()).includes("Ravi"));
  eq((await w.call(tok, "GET", `/places/${p.id}/report?days=90`)).days.length, 7); w.raw.exec("UPDATE places SET pro_until = 99999999999999"); eq((await w.call(tok, "GET", `/places/${p.id}/report?days=900`)).days.length, 90);
  await w.call(tok, "POST", `/places/${p.id}/staff`, {email: "ben@example.com"}); eq((await w.call(await w.staff("ben"), "GET", `/places/${p.id}/report`)).code, 403);
});
test("API keys: Pro only, three at most, shown once, cancelled at once", async () => {
  const w = world(PAY), f = await w.open(); eq((await w.call(f.tok, "POST", `/places/${f.p.id}/keys`, {})).code, 409);
  const v = world(PAY), o = await v.pro(); assert.match(o.k, /^qhk_[\w-]{43}$/); const me = await v.call(o.tok, "GET", "/me"); assert(!JSON.stringify(me).includes(o.k)); eq(me.places[0].api.keys[0].tail, o.k.slice(-4)); assert(!JSON.stringify(v.raw.prepare("SELECT * FROM api_keys").all()).includes(o.k));
  await v.call(o.tok, "POST", `/places/${o.p.id}/keys`, {}); await v.call(o.tok, "POST", `/places/${o.p.id}/keys`, {}); eq((await v.call(o.tok, "POST", `/places/${o.p.id}/keys`, {})).code, 409);
  eq((await o.api("GET", "/queues")).queues[0].id, o.q); eq((await o.api("GET", "/queues", null, "qhk_" + "x".repeat(43))).code, 401); eq((await o.api("GET", "/queues", null, o.tok)).code, 401); eq((await v.call("", "GET", "/v1/queues", null, {Authorization: "Bearer " + o.k})).code, 403);
  await v.call(o.tok, "DELETE", `/places/${o.p.id}/keys/${me.places[0].api.keys[0].id}`); eq((await o.api("GET", "/queues")).code, 401);
  v.raw.exec("UPDATE places SET pro_until = 0"); const k2 = v.raw.prepare("SELECT COUNT(*) n FROM api_keys").get().n; eq(k2, 2);
});
test("API: add, call, finish, put back, book and report", async () => {
  const w = world(PAY), {api, q, tok} = await w.pro(), a = await api("POST", `/queues/${q}/tokens`, {name: "Ravi", phone: "9876543210"}); eq(a.token, "A-01"); eq(a.status, "waiting"); assert(a.link.endsWith("token.html#" + a.id)); await api("POST", `/queues/${q}/tokens`, {name: "Meena"});
  eq((await api("POST", `/queues/${q}/tokens`, {})).code, 400); eq((await api("POST", `/tokens/${a.id}/completed`, {})).code, 409);
  eq((await api("POST", `/queues/${q}/next`, {counter: "Counter 1"})).called.token, "A-01"); const again = await api("POST", `/queues/${q}/next`, {counter: "Counter 1"}); eq(again.code, 409); assert.match(again.error, /A-01 is still at Counter 1/); eq((await api("POST", `/queues/${q}/next`, {counter: "Counter 2"})).called.token, "A-02"); eq((await api("POST", `/queues/${q}/next`, {counter: "Counter 3"})).called, null);
  eq((await api("POST", `/tokens/${a.id}/completed`, {})).status, "completed"); eq((await api("POST", `/tokens/${a.id}/completed`, {})).code, 200); eq((await api("POST", `/tokens/${a.id}/back`, {})).status, "waiting"); eq((await api("GET", `/queues/${q}`)).waiting[0].token, "A-01"); eq((await api("POST", `/tokens/${a.id}/leave`, {})).status, "left");
  eq((await api("GET", `/queues/${q}/times`)).code, 409); await w.call(tok, "PATCH", "/q/" + q, {book: HOURS}); const b = await api("POST", `/queues/${q}/appointments`, {name: "Sita", day: "2026-12-26", time: "11:30"}); eq(b.time, "11:30"); eq((await api("GET", `/queues/${q}/appointments`)).appointments.length, 1); eq((await api("DELETE", "/appointments/" + b.id)).ok, true); eq((await api("DELETE", "/appointments/" + b.id)).code, 404); eq((await api("GET", "/report?days=30")).days.length, 30); eq((await api("GET", "/nope")).code, 404);
});
test("API: one place can't reach another, and calls are limited", async () => {
  const w = world(PAY), a = await w.pro(), tb = await w.staff("bob"), pb = await w.call(tb, "POST", "/places", {name: "Other", tz: "Asia/Kolkata"}), qb = pb.queues[0].id, t = await w.join(qb, "Private");
  for (const [m, p, b] of [["GET", "/queues/" + qb], ["POST", `/queues/${qb}/next`, {}], ["POST", `/queues/${qb}/tokens`, {name: "x"}], ["GET", "/tokens/" + t.id], ["POST", `/tokens/${t.id}/leave`, {}], ["GET", `/queues/${qb}/appointments`]]) eq((await a.api(m, p, b)).code, 404, p);
  let last; for (let i = 0; i < API.perMinute; i++) last = await a.api("GET", "/queues"); eq(last.code, 429); w.now += 60000; eq((await a.api("GET", "/queues")).code, 200);
  w.raw.exec("UPDATE hits SET n = 5000 WHERE k LIKE 'api:%'"); w.now += 60000; eq((await a.api("GET", "/queues")).code, 429);
});
test("messages out: signed, only to safe addresses, and a broken receiver never stops the queue", async () => {
  const {createHmac} = await import("node:crypto"), w = world(PAY), {tok, p, q} = await w.pro(), set = url => w.call(tok, "POST", `/places/${p.id}/hook`, {url});
  for (const u of ["http://a.com/hook", "https://localhost/hook", "https://127.0.0.1/hook", "https://[::1]/hook", "https://a.internal/hook", "https://u:p@a.com/hook", "https://a.com:8443/hook", "ftp://a.com", "https://queuehawk-api.x.workers.dev/hook"]) eq((await set(u)).code, 400, u);
  const r = await set("https://clinic.example.com/hook"); assert.match(r.secret, /^qhs_/); eq(r.answer, 200); eq(JSON.parse(w.hooks[0].body).event, "test"); assert(!JSON.stringify(await w.call(tok, "GET", "/me")).includes(r.secret));
  await w.join(q, "Ravi"); let s = await w.call(tok, "POST", `/q/${q}/next`, {counter: "2"}); await w.call(tok, "POST", `/q/${q}/next`, {token: s.current.id, result: "done"}); await Promise.all(w.jobs);
  assert.deepEqual(w.hooks.slice(1).map(h => JSON.parse(h.body).event).sort(), ["token.called", "token.completed", "token.created"]); const h = w.hooks[1], [, t, v] = h.sig.match(/^t=(\d+),v1=(.+)$/); eq(v, createHmac("sha256", r.secret).update(t + "." + h.body).digest("hex")); eq(h.redirect, "manual");
  w.hookDown = true; eq((await w.join(q, "Next")).code, 200); await Promise.all(w.jobs); const n = w.hooks.length; w.hookDown = false; w.raw.exec("UPDATE places SET pro_until = 0"); await w.join(q, "Free"); await Promise.all(w.jobs); eq(w.hooks.length, n);
  eq((await set("")).api.hook, "");
});
test("the upgrade gives an old database the same tables as a new one", async () => {
  const {DatabaseSync} = await import("node:sqlite"), {readFileSync} = await import("node:fs"), {execSync} = await import("node:child_process"), f = n => readFileSync(new URL("../" + n, import.meta.url), "utf8");
  const old = new DatabaseSync(":memory:"), fresh = new DatabaseSync(":memory:"); old.exec(execSync("git show 13c86f0:queuehawk-server/schema.sql", {cwd: new URL("..", import.meta.url)}).toString()); old.exec(f("upgrade-2.sql")); fresh.exec(f("schema.sql"));
  const cols = d => d.prepare("SELECT m.name AS t, c.name AS n, c.type, c.\"notnull\", c.dflt_value FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type = 'table' ORDER BY 1, 2").all(); assert.deepEqual(cols(old), cols(fresh));
});
test("a food stall calls orders as they are ready, in any order", async () => {
  const w = world(PAY), {tok, q, api} = await w.pro(), p = []; for (const n of ["R", "M", "S", "T"]) p.push(await w.join(q, n));
  let s = await w.call(tok, "POST", `/q/${q}/ready/${p[2].id}`, {counter: "Boba stall"}); eq((await w.call("", "GET", "/t/" + p[2].id)).status, "called"); s = await w.call(tok, "POST", `/q/${q}/ready/${p[0].id}`, {}); assert.deepEqual(s.others.map(x => x.token).sort(), ["A-01", "A-03"]); eq(s.current, null);
  await Promise.all([1, 2].map(() => w.call(tok, "POST", `/q/${q}/ready/${p[1].id}`, {}))); s = await w.call(tok, "POST", `/q/${q}/finish/${p[2].id}`, {}); eq(s.others.length, 2); eq(s.counts.done, 1); s = await w.call(tok, "POST", `/q/${q}/next`, {}); eq(s.current.token, "A-04");
  eq((await api("POST", `/tokens/${p[3].id}/call`, {})).code, 200); eq((await api("POST", `/tokens/${p[2].id}/call`, {})).code, 409); eq((await w.call(await w.staff("mallory"), "POST", `/q/${q}/ready/${p[1].id}`, {})).code, 403);
});
