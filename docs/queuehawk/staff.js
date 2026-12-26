import {$, h, store, config, call, toast, loadScript, keepFresh, getPaddle, localPrices, installer, twice, dayText, timeText} from "./lib.js?b=200";
let me = null, place = null, q = null, busy = false, refresh = () => {};
const put = (el, ...kids) => el.replaceChildren(...kids.filter(k => k != null && k !== false));
const show = id => { for (const s of ["signin", "setup", "work"]) $(s).hidden = s !== id; $("signOut").hidden = id === "signin"; };
const pageUrl = file => new URL(file, location.href).href, joinUrl = code => pageUrl("join.html?q=" + code);
installer($("installBtn"), $("installNote"));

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
  drawQr(); drawAppts(); drawSettings(); refresh = keepFreshOnce();
}
let fresh; const keepFreshOnce = () => { if (!fresh) fresh = keepFresh(async () => { if (!q) return 10; try { draw(await call("GET", `/q/${q.id}/board`)); $("status").textContent = ""; } catch (e) { if (e.status === 401) { signIn(); return 0; } $("status").textContent = e.message; } return 10; }); else fresh(); return fresh; };

async function act(path, body, after) {
  if (busy) return; busy = true; for (const b of document.querySelectorAll("#work button")) b.disabled = true;
  try { const b = await call("POST", `/q/${q.id}/${path}`, body); draw(b); if (after) after(b); $("status").textContent = ""; } catch (e) { toast(e.message); }
  busy = false; for (const b of document.querySelectorAll("#work button")) b.disabled = false;
}
// The message opens in the staff member's own WhatsApp or SMS app. They press send, so QueueHawk charges nothing for it.
const say = (p, called) => called ? `${place.name}: token ${p.token}, it's your turn. Please come to ${p.counter || "the counter"}.` : `${place.name}: token ${p.token}, your turn is coming up. See your place in line: ${pageUrl("token.html#" + p.id)}`;
const alerts = (phone, text) => phone ? [h("a", {cls: "btn mini", target: "_blank", rel: "noopener", href: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`}, "WhatsApp"), h("a", {cls: "btn mini", href: `sms:+${phone}?body=${encodeURIComponent(text)}`}, "SMS")] : [];
const person = (p, ...btns) => h("li", {}, h("span", {}, h("b", {text: p.token}), p.name, p.appt ? h("small", {cls: "muted", text: " · booked " + timeText(p.appt)}) : null, p.counter ? h("small", {cls: "muted", text: " · " + p.counter}) : null), h("div", {cls: "acts"}, btns));
const mini = (text, fn) => h("button", {cls: "mini", on: {click: fn}}, text), at = extra => ({...extra, counter: $("counter").value});
const nobody = t => [h("li", {cls: "muted", text: t})];
function draw(b) {
  if (!q || b.queue.id !== q.id) return;
  const c = b.current, n = b.counts, key = JSON.stringify(b);
  if (draw.last === key) return; draw.last = key;
  put($("now"), h("p", {cls: "muted", text: c ? "Now serving" : n.waiting ? "Ready when you are" : "Nobody is waiting"}),
    c ? h("div", {cls: "num", text: c.token}) : null, c ? h("p", {cls: "who", text: c.name}) : null, c?.appt ? h("p", {cls: "muted", text: "Booked for " + timeText(c.appt)}) : null, c?.phone ? h("div", {cls: "row center"}, h("span", {cls: "muted small", text: "Tell them:"}), alerts(c.phone, say(c, true))) : null,
    c ? h("div", {cls: "row fill"}, h("button", {cls: "big good", on: {click: () => act("next", at({token: c.id, result: "done"}))}}, "✓ Completed"), h("button", {cls: "big warn", on: {click: () => act("next", at({token: c.id, result: "missed"}))}}, "✕ Not found"))
      : n.waiting ? h("button", {cls: "big main full", on: {click: () => act("next", at({}))}}, "Call next") : h("p", {text: "New tokens show here by themselves."}),
    c ? h("p", {cls: "small muted", style: "margin:12px 0 0"}, "Both buttons call the next person. ", h("button", {cls: "text", on: {click: () => act("next", {token: c.id, result: "done", stop: true})}}, "Completed, then take a break")) : null);
  $("waitH").textContent = `Waiting (${n.waiting})`; $("wait").replaceChildren(...(b.waiting.length ? b.waiting.map(p => person(p, alerts(p.phone, say(p)), $("anyOrder").checked ? mini("Call", () => act("ready/" + p.id, at({}))) : null)) : nobody("Nobody")));
  $("missBox").hidden = !b.missed.length; $("miss").replaceChildren(...b.missed.map(p => person(p, mini("They're back", () => act("back/" + p.id, {})))));
  $("otherBox").hidden = !b.others.length; $("otherH").textContent = $("anyOrder").checked ? "Called, not collected yet" : "With other staff now"; $("other").replaceChildren(...b.others.map(p => person(p, $("anyOrder").checked ? alerts(p.phone, say(p, true)) : null, mini("Mark completed", () => act("finish/" + p.id, {})))));
  $("doneBox").hidden = !b.done.length; $("doneH").textContent = `Completed today (${n.done})`; $("done").replaceChildren(...b.done.map(p => person(p, mini("Put back", () => act("back/" + p.id, {})))));
  $("today").textContent = `${n.today} of ${n.limit} tokens used today`;
  place.open = b.open; $("openBtn").textContent = b.open ? "Stop new tokens" : "Take new tokens"; $("openBtn").className = "mini" + (b.open ? "" : " main"); $("closed").hidden = b.open;
}
$("addForm").addEventListener("submit", ev => { ev.preventDefault(); const name = $("addName").value; if (!name.trim()) { toast("Type the customer's name."); return; } act("add", {name, phone: $("addPhone").value}, b => { $("addName").value = $("addPhone").value = ""; toast(`${name.trim()} has token ${b.added}. Tell them the number.`); }); });
$("openBtn").addEventListener("click", async () => { try { const p = await call("PATCH", "/places/" + place.id, {open: !place.open}); toast(p.open ? "New tokens are on." : "New tokens are off. People already waiting stay in line."); draw.last = ""; fresh(); } catch (e) { toast(e.message); } });

function drawQr() {
  const url = joinUrl(q.id), qr = qrcode(0, "M"); qr.addData(url); qr.make();
  const svg = () => { const n = qr.getModuleCount(), S = "http://www.w3.org/2000/svg", s = document.createElementNS(S, "svg"), p = document.createElementNS(S, "path"); let d = ""; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`; s.setAttribute("viewBox", `0 0 ${n + 8} ${n + 8}`); s.setAttribute("role", "img"); s.setAttribute("aria-label", "QR code to join the queue"); s.setAttribute("shape-rendering", "crispEdges"); p.setAttribute("d", d); p.setAttribute("fill", "#000"); s.append(p); return s; };
  $("tvLink").href = pageUrl("tv.html?q=" + q.id); $("addPhone").hidden = !place.phones;
  $("qr").replaceChildren(svg()); $("qrLink").textContent = url; $("qrLink").href = url;
  $("poster").replaceChildren(h("p", {cls: "p1", text: place.name}), h("p", {cls: "p2", text: "Scan to get your token"}), h("div", {cls: "pq"}, svg()), h("p", {cls: "p3", text: `${q.name}. No app needed: open your phone's camera and point it here.`}), h("p", {cls: "p4", text: "No smartphone? Ask at the counter. · QueueHawk"}));
}
$("printBtn").addEventListener("click", () => window.print());

const ask = (label, value, max, save, btn = "Save") => { const i = h("input", {maxlength: max, value, "aria-label": label}); return h("form", {cls: "row", style: "margin:8px 0", on: {submit: async e => { e.preventDefault(); try { if (await save(i.value) !== true) { toast("Saved."); await start(); } } catch (er) { toast(er.message); } }}}, h("div", {style: "flex:1;min-width:160px"}, i), h("button", {}, btn)); };
$("counter").value = store.get("counter"); $("counter").addEventListener("input", () => { store.set("counter", $("counter").value.trim()); });
$("anyOrder").checked = !!store.get("anyOrder"); $("anyOrder").addEventListener("change", () => { store.set("anyOrder", $("anyOrder").checked ? "1" : ""); draw.last = ""; fresh?.(); });

// ---------- appointments ----------
let apptDay = "";
async function drawAppts() {
  $("apptCard").hidden = !q.book; if (!q.book) return;
  $("bookFor").href = pageUrl(`book.html?q=${q.id}&staff=1`); $("bookShare").href = $("bookShare").textContent = pageUrl("book.html?q=" + q.id);
  if (!$("apptCard").open) return;
  try {
    const d = await call("GET", `/q/${q.id}/bookings` + (apptDay ? "?day=" + apptDay : "")); $("apptDay").value = d.day;
    $("appts").replaceChildren(...(d.list.length ? d.list.map(b => h("li", {}, h("span", {}, h("b", {text: timeText(b.time)}), b.name), h("div", {cls: "acts"}, b.arrived ? h("span", {cls: "muted small", text: "Checked in"}) : [alerts(b.phone, `${place.name}: your appointment is on ${dayText(b.day)} at ${timeText(b.time)}. Check in or cancel here: ${b.link}`), d.day === d.today ? mini("Arrived", () => act(`bookings/${b.id}/arrive`, {}, () => { toast(b.name + " is in the queue."); drawAppts(); })) : null, twice("Cancel", "Tap again", async () => { await call("DELETE", `/q/${q.id}/bookings/${b.id}`); drawAppts(); })]))) : nobody("No appointments on this day")));
  } catch (e) { toast(e.message); }
}
$("apptCard").addEventListener("toggle", () => { if ($("apptCard").open) drawAppts(); });
$("apptDay").addEventListener("change", () => { apptDay = $("apptDay").value; drawAppts(); });

// ---------- reports ----------
let span = 7, rep = null;
const minutes = m => (m == null ? "–" : m < 1 ? "<1 min" : Math.round(m) + " min");
const bars = (title, rows) => { const top = Math.max(1, ...rows.map(r => r.n)); return h("figure", {cls: "bars"}, h("figcaption", {}, h("b", {text: title}), h("span", {cls: "muted small", text: "Most: " + top})), h("div", {cls: "plot", role: "img", "aria-label": title + ". The table below has every number."}, rows.map(r => { const b = h("i", {tabindex: r.n ? 0 : null, "data-tip": `${r.label}: ${r.n}`}); b.style.height = (r.n / top * 100) + "%"; return h("div", {}, b); })), h("div", {cls: "axis"}, h("span", {text: rows[0].label}), rows.length > 1 ? h("span", {text: rows[rows.length - 1].label}) : null)); };
async function drawReport() {
  if (!$("repCard").open || !place.owner) return;
  try { rep = await call("GET", `/places/${place.id}/report?days=${span}`); } catch (e) { toast(e.message); return; }
  const t = rep.total, row = (a, r) => h("tr", {}, [a, r.tokens, r.completed, r.not_found, r.left, minutes(r.wait_minutes), minutes(r.service_minutes)].map(c => h("td", {text: String(c)})));
  const hrs = rep.hours.map((n, i) => ({n, label: timeText(String(i).padStart(2, "0") + ":00")})), used = hrs.map((r, i) => (r.n ? i : -1)).filter(i => i >= 0);
  put($("report"), h("div", {cls: "chips"}, [7, 30, 90].map(n => h("button", {cls: "mini", "aria-pressed": String(n === span), disabled: n > place.limits.days, on: {click: () => { span = n; drawReport(); }}}, `${n} days`))), place.limits.days < 30 ? h("p", {cls: "muted small", text: "30 and 90 days are part of Pro."}) : null,
    h("dl", {cls: "tiles"}, [["Tokens", t.tokens], ["Completed", t.completed], ["Not found", t.not_found], ["Left the queue", t.left], ["Average wait", minutes(t.wait_minutes)], ["Average time served", minutes(t.service_minutes)]].map(([k, v]) => h("div", {}, h("dt", {text: k}), h("dd", {text: String(v)})))),
    t.tokens ? bars("Tokens each day", rep.days.map(d => ({n: d.tokens, label: dayText(d.day, {day: "numeric", month: "short"})}))) : h("p", {cls: "muted", text: "Your numbers show here after the first tokens."}), t.tokens ? bars("Busiest hours", hrs.slice(used[0], used[used.length - 1] + 1)) : null,
    t.tokens ? h("details", {}, h("summary", {text: "See the table"}), h("div", {cls: "scroll"}, h("table", {}, h("thead", {}, h("tr", {}, ["Day", "Tokens", "Completed", "Not found", "Left", "Wait", "Served"].map(c => h("th", {text: c})))), h("tbody", {}, rep.days.filter(d => d.tokens).map(d => row(dayText(d.day), d)), rep.queues.length > 1 ? rep.queues.map(x => row(x.name, x)) : null)))) : null,
    t.tokens ? h("p", {}, h("button", {cls: "mini", on: {click: saveCsv}}, "Download for Excel")) : null, h("p", {cls: "muted small", text: "Reports hold counts only. Customers' names are deleted each night."}));
}
function saveCsv() {
  const keys = ["day", "tokens", "completed", "not_found", "left", "wait_minutes", "service_minutes"], text = [keys.join(","), ...rep.days.map(d => keys.map(k => d[k] ?? "").join(","))].join("\r\n");
  const a = h("a", {href: URL.createObjectURL(new Blob([text], {type: "text/csv"})), download: `queuehawk-${rep.from}-to-${rep.to}.csv`}); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$("repCard").addEventListener("toggle", drawReport);

// ---------- the API ----------
const copyBox = (label, value) => h("div", {cls: "secret"}, h("p", {}, h("b", {text: label})), h("code", {text: value}), h("button", {cls: "mini", on: {click: async () => { try { await navigator.clipboard.writeText(value); toast("Copied."); } catch { toast("Select it and copy it."); } }}}, "Copy"));
function drawApi(fresh = {}) {
  const box = $("api"), a = place.api; if (!a) return;
  const intro = h("p", {}, "Let your own software add customers, call the next person, book appointments and read reports. ", h("a", {href: "api.html"}, "Read the instructions"));
  if (!place.pro) return put(box, intro, h("p", {cls: "muted", text: "The API is part of QueueHawk Pro."}));
  put(box, intro, h("h2", {text: "API keys"}), fresh.key ? copyBox("Your new key. Copy it now: it's shown only once.", fresh.key) : null,
    h("ul", {cls: "list"}, a.keys.map(k => h("li", {}, h("span", {}, k.name, h("small", {cls: "muted", text: ` · ends in ${k.tail} · ${k.used ? "used " + new Date(k.used).toLocaleDateString() : "not used yet"}`})), twice("Cancel", "Tap again", async () => { place.api = (await call("DELETE", `/places/${place.id}/keys/${k.id}`)).api; drawApi(); toast("That key stopped working."); })))),
    a.keys.length < a.max ? ask("Name of the software", "", 40, async v => { const r = await call("POST", `/places/${place.id}/keys`, {name: v}); place.api = r.api; drawApi(r); return true; }, "Make a key") : null,
    h("h2", {text: "Messages to your software", style: "margin-top:18px"}), h("p", {cls: "muted small", text: "QueueHawk can tell your software when someone joins, is called or is finished. Type its web address. Leave it empty to stop."}), fresh.secret ? copyBox(`Your signing secret, shown only once. ${fresh.answer >= 200 && fresh.answer < 300 ? "The test message arrived." : "The test message didn't arrive, so check the address."}`, fresh.secret) : null,
    ask("Web address of your software", a.hook, 300, async v => { const r = await call("POST", `/places/${place.id}/hook`, {url: v}); place.api = r.api; drawApi(r); return true; }));
}
function drawSettings() {
  const own = place.owner; $("ownerOnly").hidden = !own; if (!own) return;
  drawApi(); drawReport();
  put($("set"),
    h("h2", {text: "Name of your place"}), ask("Name of your place", place.name, 60, v => call("PATCH", "/places/" + place.id, {name: v})),
    h("h2", {text: "Queues", style: "margin-top:18px"}), ...place.queues.map(x => h("div", {}, h("div", {cls: "between"}, h("span", {cls: "muted small", text: `Tokens ${x.prefix}-01, ${x.prefix}-02…` + (x.over ? " Not taking tokens: this needs Pro." : "")}), place.queues.length > 1 ? twice("Delete", "Tap again", async () => { await call("DELETE", "/q/" + x.id); await start(); }) : null), ask("Queue name", x.name, 40, v => call("PATCH", "/q/" + x.id, {name: v})),
      h("details", {}, h("summary", {text: "Waiting time and appointments"}), h("p", {cls: "muted small", style: "margin:8px 0 0", text: "Usual minutes for one customer. It's used until three people have been served today. Type 0 to show no estimate until then."}), ask("Usual minutes for one customer", String(x.mins || 0), 3, v => call("PATCH", "/q/" + x.id, {mins: Number(v)})), hoursForm(x)))),
    place.queues.length < place.limits.queues ? h("div", {}, h("p", {cls: "muted small", text: "Add another queue, such as Billing or Dr Mehta. Each one gets its own QR code."}), ask("New queue name", "", 40, v => call("POST", `/places/${place.id}/queues`, {name: v}))) : null,
    h("h2", {text: "Phone numbers", style: "margin-top:18px"}), h("label", {cls: "check"}, h("input", {type: "checkbox", checked: place.phones, on: {change: async e => { try { await call("PATCH", "/places/" + place.id, {phones: e.target.checked}); toast("Saved."); await start(); } catch (er) { toast(er.message); } }}}), "Ask customers for a phone number (optional for them)"),
    h("p", {cls: "muted small", text: "Then you can tell someone by WhatsApp or SMS with one tap. It opens your own app with the message ready. Numbers are deleted each night."}), place.phones ? ask("Your country code", place.cc, 5, v => call("PATCH", "/places/" + place.id, {cc: v})) : null,
    h("h2", {text: "Staff", style: "margin-top:18px"}), h("p", {cls: "muted small", text: `They open this page and sign in with the Google email you add. Up to ${place.limits.staff} people, with you.`}),
    h("ul", {cls: "list"}, place.staff.map(e => h("li", {}, h("span", {text: e}), twice("Remove", "Tap again", async () => { await call("DELETE", `/places/${place.id}/staff`, {email: e}); await start(); })))),
    place.staff.length < place.limits.staff - 1 ? ask("Staff member's Google email", "", 120, v => call("POST", `/places/${place.id}/staff`, {email: v})) : null,
    h("h2", {text: "Your account", style: "margin-top:18px"}), h("p", {cls: "muted small", text: "Signed in as " + me.email}),
    twice("Delete my place and account", "Tap again to delete everything", async () => { await call("DELETE", "/me"); store.set("session", ""); location.href = "./"; }, "warn mini"));
  drawPro();
}
const toMin = v => { const [a, b] = v.split(":"); return +a * 60 + +b; }, toTime = m => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
function hoursForm(x) {
  if (!place.pro) return h("p", {cls: "muted small", text: "Appointments are part of QueueHawk Pro."});
  const b = x.book || {on: false, days: [1, 2, 3, 4, 5, 6], from: 600, to: 1020, step: 30, per: 1}, field = (l, attrs) => { const i = h("input", attrs); return [i, h("label", {}, l, i)]; };
  const [on, onL] = field("", {type: "checkbox", checked: b.on}), [from, fromL] = field("From", {type: "time", value: toTime(b.from)}), [to, toL] = field("To", {type: "time", value: toTime(b.to === 1440 ? 1439 : b.to)}), [step, stepL] = field("Minutes each", {type: "number", min: 5, max: 240, value: b.step}), [per, perL] = field("People at each time", {type: "number", min: 1, max: 20, value: b.per});
  onL.className = "check"; onL.append("Let customers book a time"); const days = [1, 2, 3, 4, 5, 6, 0].map(d => { const i = h("input", {type: "checkbox", checked: b.days.includes(d), value: d}); return h("label", {cls: "check"}, i, dayText(`2026-02-0${d + 1}`, {weekday: "short"})); });
  return h("form", {cls: "hours", on: {submit: async e => { e.preventDefault(); try { await call("PATCH", "/q/" + x.id, {book: {on: on.checked, days: days.map(l => l.firstChild).filter(i => i.checked).map(i => +i.value), from: toMin(from.value), to: toMin(to.value), step: +step.value, per: +per.value}}); toast("Saved."); await start(); } catch (er) { toast(er.message); } }}}, onL, h("div", {cls: "row"}, days), h("div", {cls: "row"}, fromL, toL, stepL, perL), h("button", {}, "Save appointment times"));
}
async function drawPro() {
  const box = $("pro");
  if (place.pro) { box.replaceChildren(h("h2", {text: "QueueHawk Pro is on"}), h("p", {text: `Paid until ${new Date(place.proUntil - 2 * 86400000).toLocaleDateString()}. It renews by itself. To cancel or change your card, use the link in Paddle's email.`})); return; }
  if (!me.selling) { box.replaceChildren(h("h2", {text: "QueueHawk Pro"}), h("p", {text: "Coming soon: 1,000 tokens a day, 5 queues, 10 staff, appointments, 90-day reports and the API."})); return; }
  const pl = await call("GET", "/plans"), pr = await localPrices(pl);
  const buy = kind => async () => { try { const d = await call("POST", `/places/${place.id}/checkout`, {plan: kind}); (await getPaddle(() => { toast("Payment done. Pro switches on within a minute."); for (const s of [5, 20, 60]) setTimeout(start, s * 1000); })).Checkout.open({items: [{priceId: d.priceId, quantity: 1}], customData: d.customData, settings: {displayMode: "overlay", theme: "light", allowLogout: true}}); } catch (e) { toast(e.message); } };
  box.replaceChildren(h("h2", {text: "Busy place? Get QueueHawk Pro"}), h("ul", {cls: "tips"}, ["1,000 tokens a day (free: 30)", "5 queues, each with its own QR code (free: 1)", "10 staff (free: 2, with you)", "Appointments", "Reports for 90 days (free: 7)", "The API, to connect your own software"].map(t => h("li", {text: t}))),
    h("div", {cls: "row"}, h("button", {cls: "main", on: {click: buy("month")}}, pr.month + " a month + tax"), h("button", {on: {click: buy("year")}}, pr.year + " a year + tax")),
    h("p", {cls: "muted small", style: "margin:10px 0 0", text: "Prices don't include tax. Paddle adds GST, VAT or sales tax for your country and shows the total before you pay. Cancel any time."}));
}
start();
