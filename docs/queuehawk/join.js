import {$, h, store, call, keepFresh} from "./lib.js?b=100";
const code = (new URLSearchParams(location.search).get("q") || location.hash.slice(1)).toLowerCase();
let device = store.get("device");
if (!/^[A-Za-z0-9-]{16,64}$/.test(device)) { device = crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, "0")).join(""); store.set("device", device); }
const off = msg => { $("form").hidden = true; $("off").hidden = false; $("offText").textContent = msg; };

if (!/^[a-z0-9]{8}$/.test(code)) off("Scan the QR code at the counter to join its queue.");
else keepFresh(async () => {
  try {
    const q = await call("GET", "/q/" + code);
    document.title = "Join the queue · " + q.place; $("place").textContent = q.place; $("queue").textContent = q.queue;
    if (!q.open) { off("This queue isn't taking tokens right now. Please ask at the counter."); return 30; }
    $("off").hidden = true; $("form").hidden = false; $("mailBox").hidden = !q.mail;
    $("waiting").textContent = q.waiting === 0 ? "Nobody is waiting." : q.waiting === 1 ? "1 person is waiting." : q.waiting + " people are waiting.";
    return 30;
  } catch (e) { if (e.status === 404) { off(e.message); return 0; } $("waiting").textContent = e.message; return 10; }
});
$("form").addEventListener("submit", async ev => {
  ev.preventDefault(); $("err").textContent = "";
  if (!$("name").value.trim()) { $("err").textContent = "Type your name."; $("name").focus(); return; }
  $("go").disabled = true;
  try { const t = await call("POST", `/q/${code}/join`, {name: $("name").value, email: $("email").value, device}); location.href = "token.html#" + t.id; }
  catch (e) { $("err").textContent = e.message; $("go").disabled = false; }
});
for (const id of ["name", "email"]) $(id).addEventListener("input", () => { $("err").textContent = ""; });
window.addEventListener("pageshow", () => { $("go").disabled = false; });
