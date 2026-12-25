// A ListHawk server on Node's own SQLite, in place of Cloudflare D1.
import {readFileSync} from "node:fs"; import {DatabaseSync} from "node:sqlite";
import {createHmac} from "node:crypto";
import server, {purge, DAY} from "../worker.js";

export function world(extra = {}) {
  const raw = new DatabaseSync(":memory:"); raw.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const DB = {prepare: sql => { const mk = args => ({bind: (...a) => mk(a), first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({results: raw.prepare(sql).all(...args)}), run: async () => ({meta: {changes: Number(raw.prepare(sql).run(...args).changes)}})}); return mk([]); }};
  const env = {DB, GOOGLE_CLIENT_ID: "x", SESSION_SECRET: "s", ID_SALT: "t", ADMIN_EMAILS: "boss@example.com", ...extra}, O = "https://chetan864.github.io";
  const w = {raw, env, cancelled: [], paddleDown: false, now: Date.UTC(2026, 11, 25)};
  w.paddle = async url => { if (w.paddleDown) throw new Error("down"); w.cancelled.push(url.split("/subscriptions/")[1]?.split("/")[0]); return new Response("{}"); };
  w.event = async (event_type, data, {at = w.now, secret = "k"} = {}) => { const body = JSON.stringify({event_type, occurred_at: new Date(at).toISOString(), data}), ts = Math.floor(w.now / 1000);
    return (await server.fetch(new Request("https://api.test/paddle/webhook", {method: "POST", body, headers: {"Paddle-Signature": `ts=${ts};h1=${createHmac("sha256", secret).update(ts + ":" + body).digest("hex")}`}}), env, {}, {now: () => w.now})).json(); };
  w.buy = async (tok, kind, listingId, txn, extra = {}) => { const co = await w.call(tok, "POST", "/checkout", {kind, listingId}); if (co.status !== 200) return co;
    return {...co, ...(await w.event("transaction.completed", {id: txn, custom_data: co.customData, items: [{price: {id: co.priceId}, quantity: 1}], ...extra}))}; };
  w.alerts = () => raw.prepare("SELECT kind FROM alerts WHERE done = 0 ORDER BY rowid").all().map(x => x.kind);
  w.call = async (tok, method, path, body) => { const r = await server.fetch(new Request("https://api.test" + path, {method, headers: {Origin: O, "Content-Type": "application/json", ...(tok ? {Authorization: "Bearer " + tok} : {})},
    body: body ? JSON.stringify(body) : undefined}), env, {}, {now: () => w.now, fetch: w.paddle, verify: async c => ({sub: c, email: c === "boss" ? "boss@example.com" : ""})}); return {...(await r.clone().json().catch(() => ({}))), status: r.status, res: r}; };
  w.join = async name => { const {token} = await w.call("", "POST", "/auth/google", {credential: name}); await w.call(token, "POST", "/me", {nickname: name, city: "Hyderabad", adult: true, rulesOk: true}); return token; };
  return w;
}
export const drill = {title: "Bosch drill with bits", details: "Works well", category: "tools", city: "Hyderabad", kind: "rent", rates: {day: 150, month: 1200}, after: "buy", soon: "week", condition: "Small marks"};
export const NAMES = ["BOOST", "FEATURE7", "FEATURE30", "RENT90", "RENT365", "PRO_MONTH", "PRO_YEAR"];
export const PAY = {PADDLE_WEBHOOK_SECRET: "k", PADDLE_CLIENT_TOKEN: "live_x", PADDLE_API_KEY: "api", ...Object.fromEntries(NAMES.map(n => ["PADDLE_PRICE_" + n, "pri_" + n]))};
