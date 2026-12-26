import {$, h, call, keepFresh} from "./lib.js?b=200";
const code = (new URLSearchParams(location.search).get("q") || "").toLowerCase(); let seen = null, audio = null;
const clock = () => { $("clock").textContent = new Date().toLocaleTimeString([], {hour: "numeric", minute: "2-digit"}); }; clock(); setInterval(clock, 10000);
function chime() { for (const [f, t] of [[660, 0], [880, .22]]) { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = f; o.connect(g).connect(audio.destination); g.gain.setValueAtTime(.35, audio.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + t + .5); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .5); } }
function announce(list) {
  if (!audio || !list.length) return; chime(); if (!window.speechSynthesis) return;
  for (const s of list) { const u = new SpeechSynthesisUtterance(`Token ${s.token.replace("-0", " ").replace("-", " ")}. ${s.counter ? "Please come to " + s.counter : "Please come to the counter"}.`); u.rate = .9; setTimeout(() => speechSynthesis.speak(u), 800); }
}
$("sound").addEventListener("click", () => { audio = audio || new AudioContext(); audio.resume(); chime(); $("sound").hidden = true; });
$("full").addEventListener("click", async () => { try { await document.documentElement.requestFullscreen(); } catch { /* not allowed here */ } });
document.addEventListener("fullscreenchange", () => { $("full").hidden = !!document.fullscreenElement; });
const awake = async () => { try { if (!document.hidden) await navigator.wakeLock?.request("screen"); } catch { /* the screen may sleep */ } }; awake(); document.addEventListener("visibilitychange", awake);
if ("serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});
if (!/^[a-z0-9]{8}$/.test(code)) $("net").textContent = "Open this screen from the staff page.";
else {
  const qr = qrcode(0, "M"); qr.addData(new URL("join.html?q=" + code, location.href).href); qr.make(); const n = qr.getModuleCount(), S = "http://www.w3.org/2000/svg", s = document.createElementNS(S, "svg"), p = document.createElementNS(S, "path"); let d = ""; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`; s.setAttribute("viewBox", `0 0 ${n + 4} ${n + 4}`); s.setAttribute("role", "img"); s.setAttribute("aria-label", "QR code to join the queue"); s.setAttribute("shape-rendering", "crispEdges"); p.setAttribute("d", d); s.append(p); $("tvqr").append(s);
  keepFresh(async () => {
    let t; try { t = await call("GET", `/q/${code}/tv`); } catch (e) { $("net").textContent = e.message; return e.status === 404 ? 0 : 15; }
    $("net").textContent = ""; $("place").textContent = t.place; document.title = t.place + " · now serving"; $("join").hidden = !t.open; $("joinName").textContent = t.queues.length > 1 ? t.queues.find(x => x.code === code)?.name || "" : "";
    const now = t.queues.flatMap(x => x.serving), key = c => c.token + c.at, fresh = seen ? now.filter(c => !seen.has(key(c))) : []; seen = new Set(now.map(key));
    $("board").className = "board" + (t.queues.length > 1 ? " many" : "");
    $("board").replaceChildren(...t.queues.map(x => h("section", {}, h("h2", {text: x.name}), x.serving.length ? h("ul", {cls: "calls"}, x.serving.slice(0, t.queues.length > 2 ? 3 : 5).map(c => h("li", {cls: fresh.some(f => key(f) === key(c)) ? "new" : ""}, h("b", {text: c.token}), h("span", {text: c.counter})))) : h("p", {cls: "none", text: x.waiting ? "Starting soon" : "Nobody is waiting"}), h("p", {cls: "next"}, x.next.length ? ["Next: ", h("b", {text: x.next.join("  ")}), x.waiting > x.next.length ? `  and ${x.waiting - x.next.length} more` : ""] : ""))));
    announce(fresh); return t.open ? 10 : 60;
  });
}
