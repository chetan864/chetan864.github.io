import {$, h, store, config, call, toast, loadScript, keepFresh, getPaddle, localPrices} from "./lib.js?b=100";
let me = null, place = null, q = null, busy = false, refresh = () => {};
const put = (el, ...kids) => el.replaceChildren(...kids.filter(k => k != null && k !== false));
const show = id => { for (const s of ["signin", "setup", "work"]) $(s).hidden = s !== id; $("signOut").hidden = id === "signin"; };
const joinUrl = code => new URL("join.html?q=" + code, location.href).href;

async function start() {
  if (!store.get("session")) return signIn();
  try { me = await call("GET", "/me"); } catch (e) { if (e.status === 401) return signIn(); $("status").textContent = e.message; setTimeout(start, 6000); return; }
  $("status").textContent = "";
  if (!me.places.length) { show("setup"); return; }
  place = me.places.find(p => p.id === store.get("place")) || me.places[0];
  show("work"); pick(place.queues.find(x => x.id === store.get("queue")) || place.queues[0]);
  if (me.alerts?.length) $("alerts").replaceChildren(h("div", {cls: "card"}, h("h2", {text: "Payments to look at"}), h("ul", {cls: "list"}, me.alerts.map(a => h("li", {}, h("span", {text: a.detail}), h("button", {cls: "mini", on: {click: async () => { await call("DELETE", "/alerts/" + a.id); $("alerts").replaceChildren(); start(); }}}, "Done"))))));
}
async function signIn() {
  show("signin"); $("status").textContent = "";
  try {
    const {googleClientId} = await config(); await loadScript("https://accounts.google.com/gsi/client");
    google.accounts.id.initialize({client_id: googleClientId, auto_select: false, use_fedcm_for_prompt: true, callback: async r => {
      try { store.set("session", (await call("POST", "/auth/google", {credential: r.credential})).token); start(); } catch (e) { $("status").textContent = e.message; } }});
    $("google").replaceChildren(); google.accounts.id.renderButton($("google"), {theme: "outline", size: "large", text: "signin_with", shape: "pill", width: 260});
  } catch (e) { $("status").textContent = e.message; }
}
$("signOut").addEventListener("click", () => { store.set("session", ""); location.reload(); });
$("setup").addEventListener("submit", async ev => {
  ev.preventDefault(); $("setupErr").textContent = "";
  try { await call("POST", "/places", {name: $("placeName").value, queue: $("queueName").value, tz: Intl.DateTimeFormat().resolvedOptions().timeZone}); await start(); $("qrCard").open = true; $("qrCard").scrollIntoView({block: "nearest"}); }
  catch (e) { $("setupErr").textContent = e.message; }
});

function pick(queue) {
  q = queue; store.set("place", place.id); store.set("queue", q.id);
  $("placeTitle").textContent = place.name;
  $("places").replaceChildren(...(me.places.length > 1 ? me.places.map(p => h("button", {cls: "mini", "aria-pressed": String(p === place), on: {click: () => { place = p; pick(p.queues[0]); }}}, p.name)) : []));
  $("queues").replaceChildren(...(place.queues.length > 1 ? place.queues.map(x => h("button", {cls: "mini", "aria-pressed": String(x === q), on: {click: () => pick(x)}}, x.prefix + " · " + x.name)) : []));
  drawQr(); drawSettings(); refresh = keepFreshOnce();
}
let fresh; const keepFreshOnce = () => { if (!fresh) fresh = keepFresh(async () => { if (!q) return 10; try { draw(await call("GET", `/q/${q.id}/board`)); $("status").textContent = ""; } catch (e) { if (e.status === 401) { signIn(); return 0; } $("status").textContent = e.message; } return 10; }); else fresh(); return fresh; };

async function act(path, body, after) {
  if (busy) return; busy = true; for (const b of document.querySelectorAll("#work button")) b.disabled = true;
  try { const b = await call("POST", `/q/${q.id}/${path}`, body); draw(b); if (after) after(b); $("status").textContent = ""; } catch (e) { toast(e.message); }
  busy = false; for (const b of document.querySelectorAll("#work button")) b.disabled = false;
}
const person = (p, btn, fn) => h("li", {}, h("span", {}, h("b", {text: p.token}), p.name), btn ? h("button", {cls: "mini", on: {click: fn}}, btn) : null);
const nobody = t => [h("li", {cls: "muted", text: t})];
function draw(b) {
  if (!q || b.queue.id !== q.id) return;
  const c = b.current, n = b.counts, key = JSON.stringify(b);
  if (draw.last === key) return; draw.last = key;
  put($("now"), h("p", {cls: "muted", text: c ? "Now serving" : n.waiting ? "Ready when you are" : "Nobody is waiting"}),
    c ? h("div", {cls: "num", text: c.token}) : null, c ? h("p", {cls: "who", text: c.name}) : null,
    c ? h("div", {cls: "row fill"}, h("button", {cls: "big good", on: {click: () => act("next", {token: c.id, result: "done"})}}, "✓ Completed"), h("button", {cls: "big warn", on: {click: () => act("next", {token: c.id, result: "missed"})}}, "✕ Not found"))
      : n.waiting ? h("button", {cls: "big main full", on: {click: () => act("next", {})}}, "Call next") : h("p", {text: "New tokens show here by themselves."}),
    c ? h("p", {cls: "small muted", style: "margin:12px 0 0"}, "Both buttons call the next person. ", h("button", {cls: "text", on: {click: () => act("next", {token: c.id, result: "done", stop: true})}}, "Completed, then take a break")) : null);
  $("waitH").textContent = `Waiting (${n.waiting})`; $("wait").replaceChildren(...(b.waiting.length ? b.waiting.map(p => person(p)) : nobody("Nobody")));
  $("missBox").hidden = !b.missed.length; $("miss").replaceChildren(...b.missed.map(p => person(p, "They're back", () => act("back/" + p.id, {}))));
  $("otherBox").hidden = !b.others.length; $("other").replaceChildren(...b.others.map(p => person(p, "Mark completed", () => act("finish/" + p.id, {}))));
  $("doneBox").hidden = !b.done.length; $("doneH").textContent = `Completed today (${n.done})`; $("done").replaceChildren(...b.done.map(p => person(p, "Put back", () => act("back/" + p.id, {}))));
  $("today").textContent = `${n.today} of ${n.limit} tokens used today`;
  place.open = b.open; $("openBtn").textContent = b.open ? "Stop new tokens" : "Take new tokens"; $("openBtn").className = "mini" + (b.open ? "" : " main"); $("closed").hidden = b.open;
}
$("addForm").addEventListener("submit", ev => { ev.preventDefault(); const name = $("addName").value; if (!name.trim()) { toast("Type the customer's name."); return; } act("add", {name}, b => { $("addName").value = ""; toast(`${name.trim()} has token ${b.added}. Tell them the number.`); }); });
$("openBtn").addEventListener("click", async () => { try { const p = await call("PATCH", "/places/" + place.id, {open: !place.open}); toast(p.open ? "New tokens are on." : "New tokens are off. People already waiting stay in line."); draw.last = ""; fresh(); } catch (e) { toast(e.message); } });

function drawQr() {
  const url = joinUrl(q.id), qr = qrcode(0, "M"); qr.addData(url); qr.make();
  const svg = () => { const n = qr.getModuleCount(), S = "http://www.w3.org/2000/svg", s = document.createElementNS(S, "svg"), p = document.createElementNS(S, "path"); let d = ""; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`; s.setAttribute("viewBox", `0 0 ${n + 8} ${n + 8}`); s.setAttribute("role", "img"); s.setAttribute("aria-label", "QR code to join the queue"); s.setAttribute("shape-rendering", "crispEdges"); p.setAttribute("d", d); p.setAttribute("fill", "#000"); s.append(p); return s; };
  $("qr").replaceChildren(svg()); $("qrLink").textContent = url; $("qrLink").href = url;
  $("poster").replaceChildren(h("p", {cls: "p1", text: place.name}), h("p", {cls: "p2", text: "Scan to get your token"}), h("div", {cls: "pq"}, svg()), h("p", {cls: "p3", text: `${q.name}. No app needed: open your phone's camera and point it here.`}), h("p", {cls: "p4", text: "No smartphone? Ask at the counter. · QueueHawk"}));
}
$("printBtn").addEventListener("click", () => window.print());

const ask = (label, value, max, save) => { const i = h("input", {maxlength: max, value, "aria-label": label}); return h("form", {cls: "row", style: "margin:8px 0", on: {submit: async e => { e.preventDefault(); try { await save(i.value); toast("Saved."); await start(); } catch (er) { toast(er.message); } }}}, h("div", {style: "flex:1;min-width:160px"}, i), h("button", {}, "Save")); };
const twice = (text, sure, fn, cls = "mini") => { let t; const b = h("button", {cls, type: "button"}, text); b.addEventListener("click", async () => { if (!t) { b.textContent = sure; t = setTimeout(() => { t = 0; b.textContent = text; }, 4000); return; } try { await fn(); } catch (e) { toast(e.message); } }); return b; };
function drawSettings() {
  const own = place.owner; $("ownerOnly").hidden = !own; if (!own) return;
  put($("set"),
    h("h2", {text: "Name of your place"}), ask("Name of your place", place.name, 60, v => call("PATCH", "/places/" + place.id, {name: v})),
    h("h2", {text: "Queues", style: "margin-top:18px"}), ...place.queues.map(x => h("div", {}, h("div", {cls: "between"}, h("span", {cls: "muted small", text: `Tokens ${x.prefix}-01, ${x.prefix}-02…` + (x.over ? " Not taking tokens: this needs Pro." : "")}), place.queues.length > 1 ? twice("Delete", "Tap again", async () => { await call("DELETE", "/q/" + x.id); await start(); }) : null), ask("Queue name", x.name, 40, v => call("PATCH", "/q/" + x.id, {name: v})))),
    place.queues.length < place.limits.queues ? h("div", {}, h("p", {cls: "muted small", text: "Add another queue, such as Billing or Dr Mehta. Each one gets its own QR code."}), ask("New queue name", "", 40, v => call("POST", `/places/${place.id}/queues`, {name: v}))) : null,
    h("h2", {text: "Staff", style: "margin-top:18px"}), h("p", {cls: "muted small", text: `They open this page and sign in with the Google email you add. Up to ${place.limits.staff} people, with you.`}),
    h("ul", {cls: "list"}, place.staff.map(e => h("li", {}, h("span", {text: e}), twice("Remove", "Tap again", async () => { await call("DELETE", `/places/${place.id}/staff`, {email: e}); await start(); })))),
    place.staff.length < place.limits.staff - 1 ? ask("Staff member's Google email", "", 120, v => call("POST", `/places/${place.id}/staff`, {email: v})) : null,
    h("h2", {text: "Your account", style: "margin-top:18px"}), h("p", {cls: "muted small", text: "Signed in as " + me.email}),
    twice("Delete my place and account", "Tap again to delete everything", async () => { await call("DELETE", "/me"); store.set("session", ""); location.href = "./"; }, "warn mini"));
  drawPro();
}
async function drawPro() {
  const box = $("pro");
  if (place.pro) { box.replaceChildren(h("h2", {text: "QueueHawk Pro is on"}), h("p", {text: `Paid until ${new Date(place.proUntil - 2 * 86400000).toLocaleDateString()}. It renews by itself. To cancel or change your card, use the link in Paddle's email.`})); return; }
  if (!me.selling) { box.replaceChildren(h("h2", {text: "QueueHawk Pro"}), h("p", {text: "Coming soon: 1,000 tokens a day, 5 queues and 10 staff."})); return; }
  const pl = await call("GET", "/plans"), pr = await localPrices(pl);
  const buy = kind => async () => { try { const d = await call("POST", `/places/${place.id}/checkout`, {plan: kind}); (await getPaddle(pl.token, () => { toast("Payment done. Pro switches on within a minute."); for (const s of [5, 20, 60]) setTimeout(start, s * 1000); })).Checkout.open({items: [{priceId: d.priceId, quantity: 1}], customData: d.customData, settings: {displayMode: "overlay", theme: "light", allowLogout: true}}); } catch (e) { toast(e.message); } };
  box.replaceChildren(h("h2", {text: "Busy place? Get QueueHawk Pro"}), h("ul", {cls: "tips"}, ["1,000 tokens a day (free: 30)", "5 queues, each with its own QR code (free: 1)", "10 staff (free: 2, with you)"].map(t => h("li", {text: t}))),
    h("div", {cls: "row"}, h("button", {cls: "main", on: {click: buy("month")}}, pr.month + " a month + tax"), h("button", {on: {click: buy("year")}}, pr.year + " a year + tax")),
    h("p", {cls: "muted small", style: "margin:10px 0 0", text: "Prices don't include tax. Paddle adds GST, VAT or sales tax for your country and shows the total before you pay. Cancel any time."}));
}
start();
