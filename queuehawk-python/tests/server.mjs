// Runs the real QueueHawk server code on this computer, with made-up places, for the Python tests.
import http from "node:http";
import {world, PAY} from "../../queuehawk-server/tests/world.mjs";
import server from "../../queuehawk-server/worker.js";
const w = world(PAY), o = await w.pro();
http.createServer(async (q, r) => {
  let b = ""; for await (const c of q) b += c;
  if (q.url === "/free") { w.raw.exec("UPDATE places SET pro_until = 0"); return r.end("ok"); }
  if (q.url.startsWith("/moved/")) { r.writeHead(302, {Location: "/stolen"}); return r.end(); }
  if (q.url.startsWith("/broken/")) { r.writeHead(502); return r.end("<html>"); }
  if (q.url.startsWith("/slow/")) return;
  const res = await server.fetch(new Request("https://api.test" + q.url, {method: q.method, headers: q.headers, body: ["GET", "HEAD"].includes(q.method) ? undefined : b}), w.env, {waitUntil: () => {}}, {fetch: async () => new Response("ok")});
  r.writeHead(res.status, Object.fromEntries(res.headers)); r.end(Buffer.from(await res.arrayBuffer()));
}).listen(0, "127.0.0.1", function () { console.log(JSON.stringify({port: this.address().port, key: o.k, queue: o.q, place: o.p.id, tok: o.tok})); });
