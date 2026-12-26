import {$, h, call, keepFresh, deviceId, twice, dayText, timeText, toast} from "./lib.js?b=200";
const params = new URLSearchParams(location.search), code = (params.get("q") || "").toLowerCase(), staff = params.has("staff"), id = location.hash.slice(1);
const off = m => { $("form").hidden = $("mine").hidden = true; $("off").hidden = false; $("offText").textContent = m; };
let day = "", min = null;
async function times() {
  let f; try { f = await call("GET", `/q/${code}/times` + (day ? "?day=" + day : "")); } catch (e) { return off(e.message); }
  $("form").hidden = false; $("place").textContent = f.place; $("queue").textContent = f.queue; document.title = "Book a time · " + f.place; $("phoneBox").hidden = !f.phones && !staff; $("phone").placeholder = f.cc === "91" ? "98765 43210" : "+" + (f.cc || "44 7700 900000");
  if (!f.day) return off("No free days in the next two weeks. Please ask at the counter.");
  if (day !== f.day) min = null; day = f.day;
  $("days").replaceChildren(...f.days.map(d => h("button", {type: "button", cls: "mini", "aria-pressed": String(d === day), on: {click: () => { day = d; min = null; times(); }}}, dayText(d))));
  $("times").replaceChildren(...f.times.map(t => h("button", {type: "button", cls: "mini", disabled: !t.left, "aria-pressed": String(t.min === min), on: {click: ev => { min = t.min; for (const b of $("times").children) b.setAttribute("aria-pressed", String(b === ev.currentTarget)); $("err").textContent = ""; }}}, timeText(t.time) + (t.left ? "" : " full"))));
}
$("form").addEventListener("submit", async ev => {
  ev.preventDefault(); $("err").textContent = "";
  if (min === null) { $("err").textContent = "Choose a time."; return; }
  if (!$("name").value.trim()) { $("err").textContent = staff ? "Type the customer's name." : "Type your name."; $("name").focus(); return; }
  $("go").disabled = true;
  try {
    const b = await call("POST", `/q/${code}/${staff ? "bookings" : "book"}`, {day, min, name: $("name").value, phone: $("phone").value, device: deviceId()});
    if (staff) { toast(`Booked: ${$("name").value.trim()}, ${dayText(day)}, ${timeText(b.time)}`); $("name").value = $("phone").value = ""; min = null; await times(); } else location.href = "book.html#" + b.id;
  } catch (e) { $("err").textContent = e.message; if (e.status === 409) { min = null; times(); } }
  $("go").disabled = false;
});
addEventListener("hashchange", () => location.reload());
if (/^[a-f0-9]{24}$/.test(id)) keepFresh(async () => {
  let b; try { b = await call("GET", "/b/" + id); } catch (e) { if (e.status === 404) { off(e.message); return 0; } $("net").textContent = e.message; return 10; }
  $("net").textContent = ""; $("mine").hidden = false; $("mPlace").textContent = `${b.place} · ${b.queue}`; $("mDay").textContent = dayText(b.day, {weekday: "long", day: "numeric", month: "long"}); $("mTime").textContent = timeText(b.time); $("mName").textContent = b.name; document.title = "Your appointment · " + b.place;
  $("here").hidden = !!b.token || !b.ready; $("wait").hidden = !!b.token || b.ready; $("toToken").hidden = !b.token; $("toToken").href = "token.html#" + b.token; $("cancelBox").hidden = !!b.token;
  $("mail").href = "mailto:?subject=" + encodeURIComponent(`My appointment at ${b.place}`) + "&body=" + encodeURIComponent(`${b.place}, ${dayText(b.day, {weekday: "long", day: "numeric", month: "long", year: "numeric"})}, ${timeText(b.time)}.\n\nCheck in or cancel:\n${location.href}`);
  if (!$("cancelBox").children.length) $("cancelBox").append(twice("Cancel this appointment", "Tap again to cancel", async () => { await call("POST", `/b/${id}/cancel`, {}); off("Your appointment is cancelled."); }, "text"));
  return b.token ? 0 : 60;
});
else if (/^[a-z0-9]{8}$/.test(code)) { if (staff) { $("title").textContent = "Book for a customer"; $("nameL").textContent = "Customer's name"; } times(); } else off("Scan the QR code at the counter to book a time.");
$("here").addEventListener("click", async () => { $("here").disabled = true; try { location.href = "token.html#" + (await call("POST", `/b/${id}/arrive`, {})).token; } catch (e) { $("net").textContent = e.message; $("here").disabled = false; } });
