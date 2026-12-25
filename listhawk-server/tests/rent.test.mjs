// Run: node --test listhawk-server/tests/   (uses Node's own SQLite in place of Cloudflare D1)
import test from "node:test"; import assert from "node:assert/strict"; import {readFileSync} from "node:fs"; import {DatabaseSync} from "node:sqlite";
import {createHmac} from "node:crypto";
import server, {purge, DAY, VIDEO_CHARS} from "../worker.js";
import {cleanRates, priceLabel, encodeShare, decodeShare, buildListing, safetyCheck, reminder, goodDate, quality} from "../../docs/listhawk/core.js";

function world(extra = {}) {
  const raw = new DatabaseSync(":memory:"); raw.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const DB = {prepare: sql => { const mk = args => ({bind: (...a) => mk(a), first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({results: raw.prepare(sql).all(...args)}), run: async () => ({meta: {changes: Number(raw.prepare(sql).run(...args).changes)}})}); return mk([]); }};
  const env = {DB, GOOGLE_CLIENT_ID: "x", SESSION_SECRET: "s", ID_SALT: "t", ADMIN_EMAILS: "boss@example.com", ...extra}, O = "https://chetan864.github.io";
  const w = {raw, env, now: Date.UTC(2026, 11, 25)};
  w.call = async (tok, method, path, body) => { const r = await server.fetch(new Request("https://api.test" + path, {method, headers: {Origin: O, "Content-Type": "application/json", ...(tok ? {Authorization: "Bearer " + tok} : {})},
    body: body ? JSON.stringify(body) : undefined}), env, {}, {now: () => w.now, verify: async c => ({sub: c, email: c === "boss" ? "boss@example.com" : ""})}); return {status: r.status, ...(await r.clone().json().catch(() => ({}))), res: r}; };
  w.join = async name => { const {token} = await w.call("", "POST", "/auth/google", {credential: name}); await w.call(token, "POST", "/me", {nickname: name, city: "Hyderabad", adult: true, rulesOk: true}); return token; };
  return w;
}
const drill = {title: "Bosch drill with bits", details: "Works well", category: "tools", city: "Hyderabad", kind: "rent", rates: {day: 150, month: 1200}, after: "buy", soon: "week", condition: "Small marks"};
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]).toString("base64").replace(/=+$/, m => m);
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(300, 1)]).toString("base64");

test("rent listing: posted, found by kind, terms kept", async () => {
  const w = world(), a = await w.join("asha");
  const r = await w.call(a, "POST", "/listings", drill); assert.equal(r.status, 200, r.error);
  const rent = await w.call("", "GET", "/listings?city=hyderabad&kind=rent"); assert.equal(rent.listings.length, 1);
  const l = rent.listings[0]; assert.deepEqual(l.rates, {day: 150, month: 1200}); assert.equal(l.after, "buy"); assert.equal(l.soon, "week"); assert.equal(l.price, 150);
  assert.equal((await w.call("", "GET", "/listings?city=hyderabad&kind=sell")).listings.length, 0);
  assert.equal((await w.call("", "GET", "/listings?city=hyderabad&kind=x' OR 1=1--")).listings.length, 1); // unknown kind is ignored
  await w.call(a, "PATCH", "/listings/" + r.id, {title: "Bosch drill, serviced"});
  assert.deepEqual((await w.call("", "GET", "/listings/" + r.id)).listing.rates, {day: 150, month: 1200});
});
test("bad rents are refused", async () => {
  const w = world(), a = await w.join("asha");
  for (const rates of [{}, null, {day: 0}, {day: -5}, {day: "abc"}, {day: 1e12}, {week: 5}]) assert.equal((await w.call(a, "POST", "/listings", {...drill, rates})).status, 400);
  assert.equal((await w.call(a, "POST", "/listings", {...drill, title: "Air gun on rent"})).status, 422)
  for (const t of ["Nail gun with nails", "Glue gun", "Spray gun for paint"]) assert.equal((await w.call(a, "POST", "/listings", {...drill, title: t})).status, 200);
  assert.equal((await w.call(a, "POST", "/listings", {...drill, title: "Pistol on rent"})).status, 422);
  assert.equal((await w.call("", "POST", "/listings", drill)).status, 401);
});
test("wanted posts and old style sell posts still work", async () => {
  const w = world(), a = await w.join("asha");
  assert.equal((await w.call(a, "POST", "/listings", {title: "Need a wheelchair", category: "other", city: "Pune", kind: "want"})).listing.kind, "want");
  const s = (await w.call(a, "POST", "/listings", {title: "Study desk", price: 500, category: "furniture", city: "Pune"})).listing; assert.equal(s.kind, "sell"); assert.equal(s.price, 500);
});
test("photos: owner only, three at most, JPEG only, gone with the listing", async () => {
  const w = world(), a = await w.join("asha"), b = await w.join("ravi"), id = (await w.call(a, "POST", "/listings", drill)).id, P = `/listings/${id}/photos`;
  assert.equal((await w.call(b, "POST", P, {jpeg})).status, 404);
  for (const bad of ["", "<svg>", "PHN2Zz4=", 5, null, "/9j/!!!!", "/9j/" + "A".repeat(294000)]) assert.ok([400, 413].includes((await w.call(a, "POST", P, {jpeg: bad})).status));
  for (let i = 0; i < 3; i++) assert.equal((await w.call(a, "POST", P, {jpeg})).status, 200);
  assert.equal((await w.call(a, "POST", P, {jpeg})).status, 409);
  const photos = (await w.call("", "GET", "/listings/" + id)).listing.photos; assert.equal(photos.length, 3);
  const img = await server.fetch(new Request("https://api.test" + photos[0]), w.env, {}, {}); assert.equal(img.headers.get("Content-Type"), "image/jpeg"); assert.equal(img.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(Buffer.from(await img.arrayBuffer()).toString("base64"), jpeg);
  await w.call(b, "POST", "/reports", {type: "listing", id, reason: "sexual"});
  assert.equal((await server.fetch(new Request("https://api.test" + photos[0]), w.env, {}, {})).status, 404);   // hidden listing hides its photos
  const boss = await w.join("boss"), q = await w.call(boss, "GET", "/admin/queue"); assert.equal(q.items[0].photos.length, 3); assert.equal((await w.call(b, "GET", "/admin/queue")).status, 403);
  await w.call(boss, "POST", "/admin/act", {type: "listing", id, action: "restore"});
  await w.call(a, "DELETE", "/listings/" + id); assert.equal(w.raw.prepare("SELECT COUNT(*) n FROM photos").get().n, 0);
});
test("video: rent only, one each, real video only, hidden with the listing", async () => {
  const w = world(), a = await w.join("asha"), b = await w.join("ravi"), id = (await w.call(a, "POST", "/listings", drill)).id, V = `/listings/${id}/video`;
  for (const data of ["", "AAAA", jpeg, Buffer.from("<html><script>".repeat(20)).toString("base64"), {}, null]) assert.equal((await w.call(a, "POST", V, {data})).status, 400);
  assert.equal((await w.call(a, "POST", V, {data: "A".repeat(VIDEO_CHARS + 4)})).status, 413);
  assert.equal((await w.call(b, "POST", V, {data: mp4})).status, 404);
  assert.equal((await w.call(a, "POST", V, {data: mp4})).status, 200); assert.equal((await w.call(a, "POST", V, {data: mp4})).status, 409);
  const sell = (await w.call(a, "POST", "/listings", {title: "Study desk", category: "furniture", city: "Pune"})).id; assert.equal((await w.call(a, "POST", `/listings/${sell}/video`, {data: mp4})).status, 400);
  const v = (await w.call("", "GET", "/listings/" + id)).listing.video, got = await w.call("", "GET", v); assert.equal(got.type, "video/mp4"); assert.equal(got.data, mp4);
  await w.call(b, "POST", "/reports", {type: "listing", id, reason: "private_info"}); assert.equal((await w.call(b, "GET", v)).status, 404);
  const boss = await w.join("boss"); assert.equal((await w.call(boss, "GET", v)).status, 200);
  await w.call(a, "DELETE", "/me"); for (const t of ["videos", "photos"]) assert.equal(w.raw.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0);
});
test("no room left: the video is refused, the listing stays", async () => {
  const w = world(), a = await w.join("asha"), id = (await w.call(a, "POST", "/listings", drill)).id;
  w.raw.prepare("INSERT INTO photos VALUES ('z','z','z',0,260000000,'x',0)").run();
  assert.equal((await w.call(a, "POST", `/listings/${id}/video`, {data: mp4})).status, 507); assert.equal((await w.call(a, "POST", `/listings/${id}/photos`, {jpeg})).status, 200);
});
test("phone number: only by choice, only after both wrote", async () => {
  const w = world(), a = await w.join("asha"), b = await w.join("ravi"), c = await w.join("eve"), id = (await w.call(a, "POST", "/listings", drill)).id;
  const t = (await w.call(b, "POST", "/threads", {listingId: id, body: "Call me on 9876543210"})).threadId, T = "/threads/" + t;
  assert.match((await w.call(a, "GET", T)).messages[0].body, /hidden/); assert.equal((await w.call(b, "GET", T)).thread.canShare, false);
  assert.equal((await w.call(b, "POST", T, {phone: "9876543210"})).status, 409);
  await w.call(a, "POST", T, {body: "Yes, it is free"});
  for (const bad of ["", "abc", "123", "9876543210; pay me", "<b>9876543210</b>"]) assert.equal((await w.call(b, "POST", T, {phone: bad})).status, 400);
  assert.equal((await w.call(c, "POST", T, {phone: "9876543210"})).status, 404);
  const d = await w.call(b, "POST", T, {phone: "+91 98765-43210"}); assert.equal(d.messages.at(-1).body, "My phone number: +919876543210"); assert.equal(d.thread.kind, "rent");
});
test("rent fee: first 30 days free, then ₹99 or ₹299 keeps it up; no payment, no extra days", async () => {
  const names = ["BOOST", "FEATURE7", "FEATURE30", "RENT90", "RENT365", "PRO_MONTH", "PRO_YEAR"];
  const w = world({PADDLE_WEBHOOK_SECRET: "k", PADDLE_CLIENT_TOKEN: "live_x", ...Object.fromEntries(names.map(n => ["PADDLE_PRICE_" + n, "pri_" + n]))});
  const a = await w.join("asha"), b = await w.join("ravi"), {id} = await w.call(a, "POST", "/listings", drill);
  const items = (await w.call("", "GET", "/plans")).items; assert.equal(items.find(i => i.kind === "rent90").inr, 99); assert.equal(items.find(i => i.kind === "rent365").inr, 299);
  assert.equal((await w.call(a, "PATCH", "/listings/" + id, {renew: true})).status, 402);
  assert.equal((await w.call(b, "POST", "/checkout", {kind: "rent90", listingId: id})).status, 409);
  const sell = (await w.call(a, "POST", "/listings", {title: "Study desk", category: "furniture", city: "Pune"})).id; assert.equal((await w.call(a, "POST", "/checkout", {kind: "rent90", listingId: sell})).status, 409);
  w.now += 32 * DAY; await purge(w.env.DB, w.now); assert.equal(w.raw.prepare("SELECT status s FROM listings WHERE id = ?").get(id).s, "expired");
  const again = (await w.call("", "POST", "/auth/google", {credential: "asha"})).token;
  const co = await w.call(again, "POST", "/checkout", {kind: "rent90", listingId: id}); assert.equal(co.status, 200, co.error);
  const pay = async (txn, price, secret = "k") => { const body = JSON.stringify({event_type: "transaction.completed", data: {id: txn, custom_data: co.customData, items: [{price: {id: price}}]}}), ts = Math.floor(w.now / 1000);
    return (await server.fetch(new Request("https://api.test/paddle/webhook", {method: "POST", body, headers: {"Paddle-Signature": `ts=${ts};h1=${createHmac("sha256", secret).update(ts + ":" + body).digest("hex")}`}}), w.env, {}, {now: () => w.now})).json(); };
  assert.equal((await pay("t0", "pri_RENT90", "wrong")).error, "Bad signature."); assert.equal((await pay("t1", "pri_BOOST")).result, "mismatch");
  assert.equal((await pay("t2", "pri_RENT90")).result, "applied"); assert.equal((await pay("t2", "pri_RENT90")).result, "duplicate");
  const l = w.raw.prepare("SELECT status, expires FROM listings WHERE id = ?").get(id); assert.equal(l.status, "active"); assert.equal(l.expires, w.now + 90 * DAY);
});
test("app rules: rates, share link, text, safety, reminders", () => {
  assert.deepEqual(cleanRates({day: "100", month: "", year: "-1", x: 5}), {day: 100});
  const l = {...drill, currency: "INR", payments: ["Cash"]}; assert.equal(priceLabel(l), "₹150 a day · ₹1,200 a month");
  const s = decodeShare(encodeShare(l)); assert.equal(s.kind, "rent"); assert.deepEqual(s.rates, drill.rates); assert.equal(s.after, "buy");
  assert.equal(decodeShare(encodeShare({title: "x", price: 5, currency: "INR"})).kind, "sell");
  const t = buildListing(l); assert.match(t.title, /^For rent: /); assert.match(t.body, /Rent: ₹150 a day/); assert.match(t.body, /we agree on them together/);
  assert.equal(buildListing({kind: "want", title: "A drill", price: 100, currency: "INR"}).body.includes("Condition"), false);
  assert.equal(safetyCheck("Refundable deposit 500", {rent: true}).level, "low"); assert.equal(safetyCheck("Pay deposit first", {rent: true}).flags.some(f => f.id === "payfirst"), true); assert.equal(safetyCheck("Deposit 500").flags.length > 0, true);
  assert.ok(quality(l).score > 0);
  for (const [d, ok] of [["2027-02-28", true], ["2027-02-30", false], ["", false], ["31-01-2027", false]]) assert.equal(goodDate(d), ok);
  const r = reminder("Drill; big, new\nX", "2027-12-31", false); assert.match(r.google, /20271231%2F20280101/); assert.match(r.ics, /SUMMARY:Rent ends: return Drill\\; big\\, new X\r\n/); assert.ok(!r.whatsapp.includes("+"));
});
