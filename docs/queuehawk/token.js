import {$, call, keepFresh, aboutText, timeText} from "./lib.js?b=200";
let id = location.hash.slice(1), last = "";
const SAY = {called: ["It's your turn", ""], done: ["You're done", "Thank you for waiting."], missed: ["We called you", "We couldn't find you. Please see the counter, and they'll put you back in line."], left: ["You left the queue", "Scan the QR code again if you change your mind."]};
const end = m => { $("num").textContent = "–"; $("say").textContent = m; $("more").textContent = ""; $("acts").hidden = true; $("serving").textContent = $("about").textContent = ""; };
if (!/^[a-f0-9]{24}$/.test(id)) end("Scan the QR code at the counter to get a token.");
else keepFresh(async () => {
  let t; try { t = await call("GET", "/t/" + id); } catch (e) { if (e.status === 404) { end(e.message); return 0; } $("net").textContent = e.message; return 8; }
  $("net").textContent = "";
  const [say, more] = SAY[t.status] || (t.ahead === 0 ? ["You're next", "Please stay near the counter."] : [t.ahead === 1 ? "1 person is ahead of you" : t.ahead + " people are ahead of you", "Keep this page open. It updates by itself."]);
  $("place").textContent = t.place; $("queue").textContent = t.queue; $("num").textContent = t.token; $("who").textContent = t.name; $("say").textContent = say; $("more").textContent = t.status === "called" ? `Please come to ${t.counter || "the counter"} now.` : more;
  $("about").textContent = t.status === "waiting" && t.about ? aboutText(t.about) + ". It can change." : ""; $("appt").textContent = t.appt ? "Appointment at " + timeText(t.appt) : "";
  $("serving").textContent = t.serving.length && t.status === "waiting" ? "Now serving " + t.serving.join(", ") : "";
  $("card").classList.toggle("turn", t.status === "called"); $("acts").hidden = !["waiting", "missed"].includes(t.status);
  document.title = (t.status === "called" ? "Your turn! " : "") + t.token + " · " + t.place;
  if (t.status === "called" && last && last !== "called") try { navigator.vibrate?.([300, 150, 300, 150, 500]); } catch { /* not allowed */ }
  last = t.status;
  const link = location.origin + location.pathname + "#" + id;
  $("mail").href = "mailto:?subject=" + encodeURIComponent(`My token ${t.token} at ${t.place}`) + "&body=" + encodeURIComponent(`My token is ${t.token} at ${t.place}.\n\nSee how many people are ahead:\n${link}`);
  $("again").hidden = !["done", "left"].includes(t.status); $("again").href = "join.html?q=" + t.code;
  return ["done", "left"].includes(t.status) ? 0 : t.status !== "waiting" || t.ahead <= 1 ? 8 : t.ahead <= 5 ? 15 : 30;
});
let armed; $("leave").addEventListener("click", async () => {
  if (!armed) { armed = setTimeout(() => { armed = 0; $("leave").textContent = "Leave the queue"; }, 4000); $("leave").textContent = "Tap again to leave"; return; }
  try { await call("POST", `/t/${id}/leave`, {}); location.reload(); } catch (e) { $("net").textContent = e.message; }
});
window.addEventListener("hashchange", () => location.reload());
