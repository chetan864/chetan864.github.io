// One test for each thing our AI test agent found in ListHawk 0.4.0 (25 Dec 2026), so it can't come back.
import test from "node:test"; import assert from "node:assert/strict"; import {purge, DAY, prohibited, hideContacts} from "../worker.js"; import {world, drill, PAY} from "./world.mjs";
const row = (w, t, id) => w.raw.prepare(`SELECT * FROM ${t} WHERE id = ?`).get(id);
const pro = (w, t, txn, sub, kind = "pro_month", days = 30) => w.buy(t, kind, "", txn, {subscription_id: sub, customer_id: "ctm_1", billing_period: {ends_at: new Date(w.now + days * DAY).toISOString()}});
const isPro = async (w, t) => (await w.call(t, "GET", "/me")).plan.pro;

test("S1 deleting, closing or cleaning up an account cancels Pro; if Paddle is down the owner is told and it's tried again", async () => {
  const w = world(PAY), a = await w.join("asha"), b = await w.join("ravi"), c = await w.join("eve"), boss = await w.join("boss");
  for (const [t, n] of [[a, 1], [b, 2], [c, 3]]) assert.equal((await pro(w, t, "t" + n, "sub_" + n)).result, "applied");
  await w.event("subscription.paused", {id: "sub_1", status: "paused"}); assert.equal(await isPro(w, a), false);
  assert.equal((await w.call(a, "DELETE", "/me")).proCancelled, true); assert.deepEqual(w.cancelled, ["sub_1"]);
  const uid = w.raw.prepare("SELECT id FROM users WHERE nickname = 'ravi'").get().id;
  await w.call(boss, "POST", "/admin/act", {type: "user", id: uid, action: "ban"}); assert.deepEqual(w.cancelled, ["sub_1", "sub_2"]);
  w.paddleDown = true; assert.equal((await w.call(c, "DELETE", "/me")).proCancelled, false); assert.deepEqual(w.alerts(), ["cancel_pro"]);
  w.paddleDown = false; await purge(w.env.DB, w.now, w.env, {fetch: w.paddle}); assert.deepEqual(w.cancelled.at(-1), "sub_3"); assert.deepEqual(w.alerts(), []);
  const nokey = world({...PAY, PADDLE_API_KEY: ""}), d = await nokey.join("asha"), items = (await nokey.call("", "GET", "/plans")).items.map(i => i.kind);
  assert.ok(items.includes("rent90") && !items.some(k => k.startsWith("pro"))); assert.equal((await nokey.call(d, "POST", "/checkout", {kind: "pro_month"})).status, 503);
});
test("S1 idle Pro accounts are cancelled by the daily clean-up; a banned person can still reach billing", async () => {
  const w = world(PAY), a = await w.join("asha"); await pro(w, a, "t1", "sub_1"); w.raw.prepare("UPDATE users SET last_seen = 0").run();
  await purge(w.env.DB, w.now, w.env, {fetch: w.paddle}); assert.deepEqual(w.cancelled, ["sub_1"]); assert.equal(w.raw.prepare("SELECT COUNT(*) n FROM users").get().n, 0);
  const b = await w.join("ravi"); await pro(w, b, "t2", "sub_2"); w.raw.prepare("UPDATE users SET banned = 1").run(); assert.notEqual((await w.call(b, "POST", "/me/billing", {})).status, 403);
});
test("S2 a rented item stays, can be kept up, and a late payment lands", async () => {
  const w = world(PAY), a = await w.join("asha"), {id} = await w.call(a, "POST", "/listings", drill), co = await w.call(a, "POST", "/checkout", {kind: "rent90", listingId: id});
  await w.call(a, "PATCH", "/listings/" + id, {status: "sold"});
  assert.equal((await w.event("transaction.completed", {id: "t1", custom_data: co.customData, items: [{price: {id: "pri_RENT90"}}]})).result, "applied"); assert.equal(row(w, "listings", id).status, "sold");
  w.now += 60 * DAY; const t = (await w.call("", "POST", "/auth/google", {credential: "asha"})).token; assert.equal((await w.call(t, "PATCH", "/listings/" + id, {status: "active"})).status, 200);
  await w.call(t, "PATCH", "/listings/" + id, {status: "sold"}); w.now += 200 * DAY; await purge(w.env.DB, w.now); assert.ok(row(w, "listings", id));
  const t2 = (await w.call("", "POST", "/auth/google", {credential: "asha"})).token; await w.call(t2, "POST", "/me", {rulesOk: true, city: "Pune"}); assert.equal((await w.buy(t2, "rent365", id, "t2")).result, "applied");
  assert.equal((await w.call(t2, "PATCH", "/listings/" + id, {status: "active"})).status, 200);
});
test("S3 a closed account stays closed after deleting it", async () => {
  const w = world(), a = await w.join("asha"), boss = await w.join("boss"), uid = w.raw.prepare("SELECT id FROM users WHERE nickname = 'asha'").get().id;
  await w.call(boss, "POST", "/admin/act", {type: "user", id: uid, action: "ban"}); assert.equal((await w.call(a, "DELETE", "/me")).status, 200);
  assert.equal((await w.call("", "POST", "/auth/google", {credential: "asha"})).status, 403); assert.equal((await w.call(a, "POST", "/me", {nickname: "again", adult: true, rulesOk: true})).status, 403);
});
test("S4 two people who reported the same thing can both delete their accounts", async () => {
  const w = world(), a = await w.join("asha"), b = await w.join("ravi"), c = await w.join("eve"), {id} = await w.call(a, "POST", "/listings", drill);
  for (const t of [b, c]) await w.call(t, "POST", "/reports", {type: "listing", id, reason: "spam"}); for (const t of [b, c]) assert.equal((await w.call(t, "DELETE", "/me")).status, 200);
});
test("M1 M2 payments to refund reach the owner's list, and refunds take the paid days back once", async () => {
  const w = world(PAY), a = await w.join("asha"), boss = await w.join("boss"), {id} = await w.call(a, "POST", "/listings", drill), first = row(w, "listings", id).expires;
  await w.buy(a, "rent365", id, "t1"); assert.equal(row(w, "listings", id).expires, first + 365 * DAY);
  const back = {action: "refund", status: "approved", type: "full", transaction_id: "t1"}; assert.equal((await w.event("adjustment.created", {...back, status: "pending_approval"})).result, "ignored");
  assert.equal((await w.event("adjustment.updated", back)).result, "undone"); assert.equal((await w.event("adjustment.updated", back)).result, "nothing_to_undo"); assert.equal(row(w, "listings", id).expires, first);
  const co = await w.call(a, "POST", "/checkout", {kind: "rent90", listingId: id}); await w.call(a, "DELETE", "/listings/" + id);
  assert.equal((await w.event("transaction.completed", {id: "t2", custom_data: co.customData, items: [{price: {id: "pri_RENT90"}}]})).result, "not_applied");
  assert.equal((await w.event("transaction.completed", {id: "t3", items: [{price: {id: "pri_RENT90"}}]})).result, "unmatched");
  const q = await w.call(boss, "GET", "/admin/queue"); assert.deepEqual(q.alerts.map(x => x.kind), ["refund_not_applied", "refund_unmatched"]); assert.equal(q.alerts[0].detail, "t2");
  await w.call(boss, "POST", "/admin/act", {type: "alert", id: q.alerts[0].id}); assert.equal((await w.call(boss, "GET", "/admin/queue")).alerts.length, 1); assert.equal((await w.call(a, "POST", "/admin/act", {type: "alert", id: q.alerts[1].id})).status, 403);
  assert.equal((await w.event("transaction.completed", {id: "t9", items: [{price: {id: "pri_rowhawk"}}]})).result, "ignored"); assert.equal((await w.event("subscription.canceled", {id: "sub_rowhawk", status: "canceled", items: [{price: {id: "pri_rowhawk"}}]})).result, "ignored");
});
test("M3 many requests at once can't pass the limits", async () => {
  const w = world(PAY), a = await w.join("asha"), rs = await Promise.all(Array.from({length: 9}, () => w.call(a, "POST", "/listings", drill)));
  assert.equal(rs.filter(r => r.status === 200).length, 5); const ids = rs.filter(r => r.id).map(r => r.id), jpeg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(200, 7)]).toString("base64");
  assert.equal((await Promise.all(Array.from({length: 8}, () => w.call(a, "POST", `/listings/${ids[0]}/photos`, {jpeg})))).filter(r => r.status === 200).length, 3);
  await pro(w, a, "t1", "sub_1"); w.now += DAY / 2; for (let i = 0; i < 4; i++) ids.push((await w.call(a, "POST", "/listings", drill)).id); w.now += 2 * 3600_000;
  await Promise.all(ids.map(i => w.call(a, "POST", `/listings/${i}/boost`, {}))); for (const i of ids) await w.call(a, "POST", `/listings/${i}/boost`, {});
  assert.equal(w.raw.prepare("SELECT COUNT(*) n FROM listings WHERE sort_at = ?").get(w.now).n, 4);
});
test("M4 M7 kind can't be changed to dodge the fee; renewing needs a free place", async () => {
  const w = world(PAY), a = await w.join("asha"), {id} = await w.call(a, "POST", "/listings", drill); await w.call(a, "PATCH", "/listings/" + id, {title: "Bosch drill", kind: "sell"}); assert.equal(row(w, "listings", id).kind, "rent");
  assert.equal((await w.call(a, "PATCH", "/listings/" + id, {renew: true})).status, 402); await pro(w, a, "t1", "sub_1", "pro_month", 5);
  const more = []; for (let i = 0; i < 7; i++) more.push((await w.call(a, "POST", "/listings", {title: "Study desk", price: 5, category: "furniture", city: "Pune"})).id);
  w.now += 7 * DAY; assert.equal(await isPro(w, a), false); assert.equal((await w.call(a, "PATCH", "/listings/" + more[0], {renew: true})).status, 409);
  assert.equal((await w.call(a, "PATCH", "/listings/" + more[0], {title: "Study desk, oak"})).status, 200);
});
test("M5 M6 two subscriptions are noticed; late or mixed-up events can't bring Pro back", async () => {
  const w = world(PAY), a = await w.join("asha"), one = await w.call(a, "POST", "/checkout", {kind: "pro_month"}), two = await w.call(a, "POST", "/checkout", {kind: "pro_year"}), t0 = w.now;
  const paid = (id, sub, co, price, days) => w.event("transaction.completed", {id, subscription_id: sub, custom_data: co.customData, items: [{price: {id: price}}], billing_period: {ends_at: new Date(t0 + days * DAY).toISOString()}});
  await paid("t1", "sub_1", one, "pri_PRO_MONTH", 30); await paid("t2", "sub_2", two, "pri_PRO_YEAR", 365); assert.deepEqual(w.alerts(), ["two_pro"]); assert.equal((await w.call(a, "POST", "/checkout", {kind: "pro_month"})).status, 409);
  await w.event("subscription.canceled", {id: "sub_2", status: "canceled"}); assert.equal(await isPro(w, a), true);          // the first one is still paid for
  assert.equal((await paid("t3", "sub_1", one, "pri_PRO_MONTH", 60)).result, "applied");                                      // its renewal still counts
  await w.event("subscription.canceled", {id: "sub_1", status: "canceled"}, {at: t0 + 5000}); assert.equal(await isPro(w, a), false);
  await w.event("subscription.updated", {id: "sub_1", status: "active", current_billing_period: {ends_at: new Date(t0 + 90 * DAY).toISOString()}}, {at: t0 + 1000}); assert.equal(await isPro(w, a), false);
  const b = await w.join("ravi"), co = await w.call(b, "POST", "/checkout", {kind: "pro_month"}); await w.event("subscription.canceled", {id: "sub_9", status: "canceled", items: [{price: {id: "pri_PRO_MONTH"}}]});
  assert.equal((await paid("t9", "sub_9", co, "pri_PRO_MONTH", 30)).result, "not_applied"); assert.equal(await isPro(w, b), false); assert.ok(w.alerts().includes("refund_not_applied"));
});
test("a missed payment gives three days, not a whole period", async () => {
  const w = world(PAY), a = await w.join("asha"); await pro(w, a, "t1", "sub_1"); w.now += 30 * DAY; const t = (await w.call("", "POST", "/auth/google", {credential: "asha"})).token;
  await w.event("subscription.past_due", {id: "sub_1", status: "past_due", current_billing_period: {starts_at: new Date(w.now).toISOString(), ends_at: new Date(w.now + 30 * DAY).toISOString()}});
  assert.equal(await isPro(w, t), true); w.now += 4 * DAY; assert.equal(await isPro(w, t), false);
});
test("M8 Featured shows for every day paid for", async () => {
  const w = world(PAY), a = await w.join("asha"), {id} = await w.call(a, "POST", "/listings", {title: "Study desk", price: 5, category: "furniture", city: "Pune"}); w.now += 13 * DAY; await w.buy(a, "feature30", id, "t1");
  const l = row(w, "listings", id); assert.equal(l.featured_until, w.now + 30 * DAY); assert.ok(l.expires >= l.featured_until);
});
test("M10 M11 numbers and addresses are hidden, however they are written", async () => {
  const w = world(), a = await w.join("asha"); for (const city of ["98765 43210", "ravi@gmail.com", "Pune 98765/43210", "<b>x</b>"]) { assert.equal((await w.call(a, "POST", "/listings", {...drill, city})).status, 400); assert.equal((await w.call(a, "POST", "/me", {city})).status, 400); }
  for (const t of ["call9876543210", "Ph.No9876543210", "98765/43210", "98765*43210", "98765 (43210)", "98765\n43210", "9️⃣8️⃣7️⃣6️⃣5️⃣4️⃣3️⃣2️⃣1️⃣0️⃣", "⑨⑧⑦⑥⑤④③②①⓪", "nine eight seven six five four three two one zero", "nau aath saat chhe paanch chaar teen do ek shunya", "नौ आठ सात छह पांच चार तीन दो एक शून्य", "040-27654321", "ravi @ okhdfcbank", "ravi@ybl."]) assert.match(hideContacts(t), /hidden\]/, t);
  for (const t of ["120 x 60 cm", "650/750/1000 rupees", "2019 model, 45000 km, 85000", "two drawers, one key", "EMI 12 x 6500", "between 9 and 5"]) assert.equal(hideContacts(t), t);
});
test("M12 M13 ordinary things pass, banned things don't", async () => {
  for (const t of ["Royal Enfield Bullet 350", "Printer ink cartridge", "Water filter cartridge", "Bullet mixer grinder", "Weed cutter", "Ivory saree", "Ford Escort", "Escorts tractor", "Rivet gun", "Toy gun", "Temperature gun", "Glue-gun", "Brown sugar 1 kg", "Hash browns"]) assert.equal(prohibited(t), "", t);
  for (const t of ["handgun", "shotgun", "AK-47", "tamancha", "gaanja", "g.a.n.j.a", "hashish", "गांजा", "గంజాయి", "பிஸ்டல்", "call girls", "tiger skins", "elephant tusks", "fake Aadhar card", "first-copy shoes", "bank account on rent"]) assert.notEqual(prohibited(t), "", t);
  const w = world(), a = await w.join("asha"); assert.equal((await w.call(a, "POST", "/listings", {...drill, area: "ganja available"})).status, 422);
});
test("M17 L14 a listing being checked can't be deleted away; a sold one comes back as sold", async () => {
  const w = world(), a = await w.join("asha"), b = await w.join("ravi"), boss = await w.join("boss"), {id} = await w.call(a, "POST", "/listings", drill);
  await w.call(b, "POST", "/reports", {type: "listing", id, reason: "sexual"}); await w.call(a, "DELETE", "/listings/" + id); assert.match((await w.call(boss, "GET", "/admin/queue")).items[0].preview, /Bosch/);
  assert.equal((await w.call(boss, "POST", "/admin/act", {type: "listing", id, action: "ban"})).status, 200);
  const c = await w.join("eve"), two = await w.call(c, "POST", "/listings", drill); await w.call(c, "PATCH", "/listings/" + two.id, {status: "sold"}); await w.call(b, "POST", "/reports", {type: "listing", id: two.id, reason: "sexual"});
  await w.call(boss, "POST", "/admin/act", {type: "listing", id: two.id, action: "dismiss"}); assert.equal(row(w, "listings", two.id).status, "sold");
});
test("small ones: long words in search, newest messages, unblock list, odd input, photo removal", async () => {
  const w = world(), a = await w.join("asha"), b = await w.join("ravi"), {id} = await w.call(a, "POST", "/listings", {...drill, title: "తెలుగుపుస్తకాలుఅమ్మకానికి"});
  assert.equal((await w.call("", "GET", "/listings?city=Hyderabad&q=" + encodeURIComponent("తెలుగుపుస్తకాలుఅమ్మకానికి"))).listings.length, 1);
  const T = "/threads/" + (await w.call(b, "POST", "/threads", {listingId: id, body: "hi"})).threadId, tid = T.slice(9), u = w.raw.prepare("SELECT buyer_id b FROM threads").get().b;
  for (let i = 0; i < 520; i++) w.raw.prepare("INSERT INTO messages (id, thread_id, sender_id, body, created) VALUES (?,?,?,?,?)").run("m" + i, tid, u, "n" + i, w.now + i); assert.equal((await w.call(b, "GET", T)).messages.at(-1).body, "n519");
  const other = (await w.call(b, "GET", T)).thread.otherId; await w.call(b, "POST", "/blocks", {userId: other}); assert.deepEqual((await w.call(b, "GET", "/blocks")).blocked, [{id: other, nickname: "asha"}]);
  await w.call(b, "DELETE", "/blocks/" + other); assert.equal((await w.call(b, "GET", "/blocks")).blocked.length, 0);
  assert.equal((await w.call(a, "POST", "/listings", {...drill, title: {x: 1}})).status, 400); assert.equal((await w.call(a, "POST", "/listings", {...drill, rates: {day: 1e-9}})).status, 400);
  assert.equal((await w.call(a, "POST", "/listings", {title: "Study desk", price: " ", category: "furniture", city: "Pune"})).listing.price, null); assert.equal((await w.call(a, "POST", "/listings", [])).status, 400);
  const jpeg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(200, 7)]).toString("base64"), {photo} = await w.call(a, "POST", `/listings/${id}/photos`, {jpeg}); assert.equal((await w.call(b, "DELETE", photo)).status, 404); assert.equal((await w.call(a, "DELETE", photo)).status, 200);
});
test("fees show in rupees in India and in dollars elsewhere", async () => {
  const w = world(PAY), p = await w.call("", "GET", "/plans"); assert.equal(p.currency, "USD"); assert.ok(p.items.every(i => i.usd > 0 && i.inr >= 60));
  const {default: server} = await import("../worker.js"); const r = await server.fetch(new Request("https://api.test/plans", {headers: {"CF-IPCountry": "IN"}}), w.env, {}, {}); assert.equal((await r.json()).currency, "INR");
});
test("only countries other than India and the USA ask Paddle for a converted price", async () => {
  const w = world(PAY), {default: server} = await import("../worker.js"), ask = async cc => (await server.fetch(new Request("https://api.test/plans", {headers: cc ? {"CF-IPCountry": cc} : {}}), w.env, {}, {})).json();
  for (const [cc, local] of [["DE", true], ["GB", true], ["US", false], ["IN", false], ["", false]]) assert.equal((await ask(cc)).local, local, cc);
  assert.ok((await ask("DE")).items.every(i => /^pri_/.test(i.priceId)));
});
test("the owner sees whether Paddle accepts the key, and nobody else does", async () => {
  const {default: server} = await import("../worker.js");
  const w = world(PAY), boss = await w.join("boss"), ann = await w.join("ann");
  const ask = async (tok, status) => (await server.fetch(new Request("https://api.test/admin/queue", {headers: {Authorization: "Bearer " + tok}}), w.env, {}, {now: () => w.now, fetch: async () => new Response("{}", {status})})).json();
  assert.equal((await ask(boss, 200)).paddle, "ok"); assert.equal((await ask(boss, 403)).paddle, "refused"); assert.equal((await ask(boss, 500)).paddle, "unknown"); assert.equal((await ask(ann, 200)).paddle, undefined);
  delete w.env.PADDLE_API_KEY; assert.equal((await ask(boss, 200)).paddle, "missing");
});
test("Home shows the newest items from every city when no city is given, and one city when it is", async () => {
  const w = world(PAY), a = await w.join("ann"), b = await w.join("bob");
  await w.call(a, "POST", "/listings", {...drill, title: "Drill in Hyderabad"}); w.now += 1000;
  await w.call(b, "POST", "/listings", {...drill, title: "Drill in Pune", city: "Pune"});
  const titles = async q => (await w.call("", "GET", "/listings" + q)).listings.map(l => l.title);
  assert.deepEqual(await titles(""), ["Drill in Pune", "Drill in Hyderabad"]); assert.deepEqual(await titles("?city=pune"), ["Drill in Pune"]);
  assert.deepEqual(await titles("?city=&q=hyderabad"), ["Drill in Hyderabad"]); assert.deepEqual(await titles("?city=Delhi"), []);
});
