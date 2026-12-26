// A QueueHawk server on Node's own SQLite, in place of Cloudflare D1.
import {readFileSync} from "node:fs"; import {DatabaseSync} from "node:sqlite"; import {createHmac} from "node:crypto";
import server from "../worker.js";
export const PAY = {PADDLE_WEBHOOK_SECRET: "k", PADDLE_CLIENT_TOKEN: "live_x", PADDLE_PRICE_MONTH: "pri_m", PADDLE_PRICE_YEAR: "pri_y"};
export function world(extra = {}) {
  const raw = new DatabaseSync(":memory:"); raw.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  // D1 returns after a trip over the network; the pause lets requests overlap as they would there.
  const net = () => new Promise(r => setTimeout(r, Math.random() * 3));
  const DB = {prepare: sql => { const mk = args => ({bind: (...a) => mk(a), first: async () => { await net(); return raw.prepare(sql).get(...args) ?? null; }, all: async () => { await net(); return {results: raw.prepare(sql).all(...args)}; },
    run: async () => { await net(); return {meta: {changes: Number(raw.prepare(sql).run(...args).changes)}}; }}); return mk([]); }};
  const w = {raw, env: {DB, GOOGLE_CLIENT_ID: "x", SESSION_SECRET: "s", ID_SALT: "t", ...extra}, now: Date.UTC(2026, 11, 26, 5), mails: [], ip: "1.1.1.1", jobs: []};
  const deps = {now: () => w.now, fetch: async (u, o) => { w.mails.push(JSON.parse(o.body).id); return new Response("ok"); }, verify: async c => ({sub: c, email: c + "@example.com"})};
  w.call = async (tok, method, path, body, headers = {}) => { const r = await server.fetch(new Request("https://api.test" + path, {method, headers: {Origin: "https://chetan864.github.io", "CF-Connecting-IP": w.ip, ...(tok ? {Authorization: "Bearer " + tok} : {}), ...headers}, body: body ? JSON.stringify(body) : undefined}), w.env, {waitUntil: p => w.jobs.push(p)}, deps);
    return {...(await r.json().catch(() => ({}))), code: r.status}; };
  w.event = async (event_type, data, {at = w.now, secret = "k"} = {}) => { const body = JSON.stringify({event_type, occurred_at: new Date(at).toISOString(), data}), ts = Math.floor(w.now / 1000);
    const r = await server.fetch(new Request("https://api.test/paddle/webhook", {method: "POST", body, headers: {"Paddle-Signature": `ts=${ts};h1=${createHmac("sha256", secret).update(ts + ":" + body).digest("hex")}`}}), w.env, {}, deps); return {...(await r.json()), code: r.status}; };
  w.staff = async name => (await w.call("", "POST", "/auth/google", {credential: name})).token;
  w.open = async (name = "asha") => { const tok = await w.staff(name), p = await w.call(tok, "POST", "/places", {name: "Dr Rao Clinic", tz: "Asia/Kolkata"}); return {tok, p, q: p.queues[0].id}; };
  let n = 0; w.join = (q, name, device = "device-0000-" + String(++n).padStart(6, "0"), email) => w.call("", "POST", `/q/${q}/join`, {name, device, email});
  return w;
}
