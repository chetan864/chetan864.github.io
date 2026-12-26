import {$, call, keepFresh, aboutText, deviceId} from "./lib.js?b=200";
const code = (new URLSearchParams(location.search).get("q") || location.hash.slice(1)).toLowerCase();
const device = deviceId();
const off = msg => { $("form").hidden = true; $("off").hidden = false; $("offText").textContent = msg; };

if (!/^[a-z0-9]{8}$/.test(code)) off("Scan the QR code at the counter to join its queue.");
else keepFresh(async () => {
  try {
    const q = await call("GET", "/q/" + code);
    document.title = "Join the queue · " + q.place; $("place").textContent = q.place; $("queue").textContent = q.queue;
    if (!q.open) { off("This queue isn't taking tokens right now. Please ask at the counter."); return 30; }
    $("off").hidden = true; $("form").hidden = false; $("mailBox").hidden = !q.mail; $("phoneBox").hidden = !q.phones; $("phone").placeholder = q.cc === "91" ? "98765 43210" : q.cc ? "+" + q.cc : "+44 7700 900000";
    $("book").hidden = !q.book; $("bookLink").href = "book.html?q=" + code; $("about").textContent = q.about ? aboutText(q.about) + " to wait. It can change." : "";
    $("waiting").textContent = q.waiting === 0 ? "Nobody is waiting." : q.waiting === 1 ? "1 person is waiting." : q.waiting + " people are waiting.";
    return 30;
  } catch (e) { if (e.status === 404) { off(e.message); return 0; } $("waiting").textContent = e.message; return 10; }
});
$("form").addEventListener("submit", async ev => {
  ev.preventDefault(); $("err").textContent = "";
  if (!$("name").value.trim()) { $("err").textContent = "Type your name."; $("name").focus(); return; }
  $("go").disabled = true;
  try { const t = await call("POST", `/q/${code}/join`, {name: $("name").value, email: $("email").value, phone: $("phone").value, device}); location.href = "token.html#" + t.id; }
  catch (e) { $("err").textContent = e.message; $("go").disabled = false; }
});
for (const id of ["name", "email", "phone"]) $(id).addEventListener("input", () => { $("err").textContent = ""; });
window.addEventListener("pageshow", () => { $("go").disabled = false; });
