// LearnHawk phone app screens. All logic runs in core.js on this phone; nothing is sent to a server.
import {makeApp, openStore, BrowserModel, NoModel} from "./core.js";
import {Backup} from "./backup.js";

const $ = id => document.getElementById(id);
let app = null, backup = null, token = "", info = null, lesson = null, qi = 0, answers = {}, thumbs = "";
async function api(path, body){
  const r = await app.handle(body ? "POST" : "GET", path, body);
  if (r.status !== 200) throw new Error(r.body.error || "Something went wrong");
  return r.body;
}
function show(id){ for (const s of document.querySelectorAll("main section")) s.hidden = s.id !== id; $("msg").textContent = ""; }
function err(e){ $("msg").textContent = e.message || String(e); }
function el(tag, text, cls){ const x = document.createElement(tag); if (text !== undefined) x.textContent = text; if (cls) x.className = cls; return x; }

async function boot(){
  const data = await loadData();
  const model = await BrowserModel.detect();
  const {store, kept} = openStore(() => localStorage);
  app = makeApp({store, data, model: model.available ? model : new NoModel()});
  info = await api("/api/info");
  try { backup = new Backup(await (await fetch("config.json")).json()); } catch(e){ backup = new Backup({}); }
  setupBackup();
  $("ai-line").textContent = info.ai ? "Explain more simply uses the AI built into this phone's browser. Nothing leaves the phone." :
    "This phone's browser has no built-in AI, so you see each lesson's own explanation. Everything still works offline.";
  const note = kept ? "" : "Your browser is blocking storage, so progress won't be kept after you close this page. Allow storage for this site to keep it.";
  try { const me = await api("/api/me"); token = "local"; await (me.user.track ? home(me) : tracks()); }
  catch(e){ show("s-signup"); }
  if (note) $("msg").textContent = note;
}
async function loadData(){
  const idx = await (await fetch("data/index.json")).json();
  const get = async f => (await fetch("data/" + f)).json();
  return {packs: await Promise.all(idx.packs.map(get)), explore: await get(idx.explore), skills: await get(idx.skills),
    practice: await get(idx.practice), plans: idx.plans || []};
}
$("send").onclick = async () => { try {
  if (!$("agree").checked) throw new Error("Please read the privacy notice and tick that you agree");
  const r = await api("/api/start", {adult: $("adult").checked});
  token = "local"; loadScope(); r.user.track ? home({user: r.user}) : tracks();
} catch(e){ err(e); } };
$("forget").onclick = async (ev) => { ev.preventDefault();
  if (!confirm("Delete your progress, notes and settings from this phone? This cannot be undone.")) return;
  let cloud = "";
  if (backup && backup.signedIn()) { try { await backup.remove(); cloud = " Your Google backup is deleted too."; } catch(e){ cloud = " Your Google backup could not be deleted now: sign in and tap Delete my backup."; } }
  else if (backup && backup.on) cloud = " If you made a Google backup, sign in and tap Delete my backup to remove it too.";
  await api("/api/forget", {}); token = ""; show("s-signup"); $("msg").textContent = "Everything LearnHawk kept on this phone is deleted." + cloud;
};
function setupBackup(){
  if (!backup.on) return;
  $("gbox").hidden = false;
  const s = document.createElement("script");
  s.src = "https://accounts.google.com/gsi/client"; s.async = true;
  s.onload = () => {
    google.accounts.id.initialize({client_id: backup.clientId, auto_select: false, cancel_on_tap_outside: true,
      callback: r => { backup.credential = r.credential; $("gacts").hidden = false; $("g-msg").textContent = "Signed in with Google."; }});
    google.accounts.id.renderButton($("gbtn"), {theme: "outline", size: "large", text: "signin_with", width: 260});
  };
  s.onerror = () => { $("g-msg").textContent = "Google sign-in needs an internet connection."; };
  document.head.append(s);
  const say = t => { $("g-msg").textContent = t; };
  $("g-save").onclick = async () => { try { await backup.save(await api("/api/backup/export")); say("Saved to your backup."); } catch(e){ say(e.message); } };
  $("g-load").onclick = async () => { try { const r = await backup.load();
    if (!r.data) return say("There is no backup yet.");
    const done = await api("/api/backup/import", {data: r.data}); say("Restored."); token = "local"; loadScope(); done.user.track ? home({user: done.user}) : tracks(); } catch(e){ say(e.message); } };
  $("g-del").onclick = async () => { try { if (!confirm("Delete your LearnHawk backup? Progress on this phone stays.")) return;
    await backup.remove(); say("Your backup is deleted."); } catch(e){ say(e.message); } };
}
async function share(text){
  if (!text) return "";
  if (!confirm("This is what will be shared. Check that it holds no names:\n\n" + text)) return " Not shared.";
  try { if (navigator.share){ await navigator.share({title: "LearnHawk feedback", text}); return " Shared."; } } catch(e){ return " Not shared."; }
  try { await navigator.clipboard.writeText(text); return " Copied, so you can paste it where you like."; } catch(e){ return ""; }
}
const LEVELS = {basics: "Basics", intermediate: "Intermediate", advanced: "Advanced"};
const WHY = {business_owners: "Small shops lose money to missed GST rules and weak selling.",
  artisans: "Fair pricing and good photos decide whether makers earn a fair income.",
  homemakers: "Everyday food and buying choices shape the family's money and health.",
  data_engineers: "Interviews test concepts and trade-offs, and AI/ML roles now expect the next step.",
  ai: "Knowing what AI can and can't do keeps you safe and useful with it.",
  ml: "Most ML work fails in evaluation and production, not in the first model.",
  architecture: "Seeing how blocks fit together lets you design and explain systems with confidence.",
  engineering: "Each idea here runs inside a real Hawk app, so you learn what problem it solves and how it is built."};
const KIND_WHY = {seed_food: "Desi millets grow with little water and are part of local diets; knowing them helps families choose and farmers sell.",
  bhojan: "Traditional local food keeps farming, culture and food tourism alive.",
  craft: "Buying local crafts keeps artisans' skills and incomes alive.",
  event: "Festivals are where people meet farmers and makers directly."};
async function pickTrack(p, level){ try { const r = await api("/api/track", {pack: p.id, level: level || ""}); home({user: r.user}); } catch(e){ err(e); } }
function tracks(){
  const box = $("tracks"); box.replaceChildren();
  const sections = [];
  for (const p of info.packs) if (!sections.includes(p.section_title)) sections.push(p.section_title);
  for (const sec of sections){
    box.append(el("h2", sec));
    for (const p of info.packs.filter(x => x.section_title === sec)){
      const b = el("button", p.title + ": " + p.audience, "opt");
      b.onclick = () => pickTrack(p, "");
      box.append(b);
      if (WHY[p.id]) box.append(el("p", "Why it matters: " + WHY[p.id], "muted"));
      if (p.levels && p.levels.length){
        const row = el("div", undefined, "row");
        for (const lv of p.levels){ const lb = el("button", LEVELS[lv] || lv, "ghost"); lb.onclick = () => pickTrack(p, lv); row.append(lb); }
        box.append(row);
      }
    }
  }
  show("s-track");
}
async function home(me){
  const p = info.packs.find(x => x.id === me.user.track);
  $("track-name").textContent = p ? p.title + (me.user.level ? " · " + (LEVELS[me.user.level] || me.user.level) : "") : "";
  trackExplore();
  try { const full = await api("/api/me");
    const n = full.whats_new || [];
    $("news").hidden = !n.length;
    $("news").textContent = n.length ? "Updated after your feedback: " + n.map(c => c.lesson.replace(/_/g," ") + " (v" + c.version + ")").join(", ") : "";
  } catch(e){}
  show("s-home");
}
$("change").onclick = tracks;
$("start").onclick = async () => { try { lesson = await api("/api/today"); qi = 0; answers = {}; ask(); } catch(e){ err(e); } };
function ask(){
  const q = lesson.questions[qi];
  $("q-head").textContent = lesson.title + " · question " + (qi + 1) + " of " + lesson.questions.length;
  $("q-text").textContent = q.q;
  const box = $("q-opts"); box.replaceChildren();
  const since = Date.now();
  q.options.forEach((o, i) => { const b = el("button", o, "opt"); b.onclick = () => { if (Date.now() - since < 350) return;   // the second half of a double tap
    answers[q.id] = i; qi++; qi < lesson.questions.length ? ask() : finish(); }; box.append(b); });
  if (qi > 0){ const p = el("button", "Previous question", "ghost"); p.onclick = () => { if (Date.now() - since < 350) return; qi--; ask(); }; box.append(p); }
  show("s-q");
}
async function finish(){ try {
  const r = await api("/api/answer", {lesson: lesson.id, answers});
  $("sc").textContent = r.right + " / " + r.total;
  $("next").textContent = r.next_step;
  $("streak").textContent = r.streak_days + (r.streak_days === 1 ? " day" : " days") + " in a row";
  const box = $("results"); box.replaceChildren();
  r.results.forEach((x, i) => {
    const d = el("div", undefined, "res");
    d.append(el("p", (x.right ? "✓ " : "✗ ") + lesson.questions[i].q, x.right ? "ok" : "no"));
    if (!x.right) d.append(el("p", "Answer: " + x.answer));
    d.append(el("p", x.why, "muted"));
    const more = el("button", "Explain more simply", "ghost");
    more.onclick = async () => { try {
      const e = await api("/api/explain", {lesson: lesson.id, question: x.id, text: ""});
      const s = el("p", e.text, "shield"); d.append(s); more.hidden = true;
      if (!e.used_ai && !e.blocked) s.append(el("span", " (no AI on this phone: the lesson's own explanation)"));
    } catch(err2){ err(err2); } };
    d.append(more); box.append(d);
  });
  $("fb").value = ""; $("fb-done").hidden = true; thumbs = "";
  show("s-score");
} catch(e){ err(e); } }
$("up").onclick = () => { thumbs = "up"; sendFb(); };
$("down").onclick = () => { thumbs = "down"; sendFb(); };
async function sendFb(){ try {
  const r = await api("/api/feedback", {lesson: lesson.id, thumbs, comment: $("fb").value, share_ok: $("share").checked});
  $("fb-done").hidden = false;
  const how = await share(r.share_text);
  $("fb-done").textContent = (r.shared ? "Thanks." + how : "Thanks. Kept on this phone only.") +
    (r.masked ? " Personal details were removed." : "") + (r.flagged ? " Part of your note was not kept because it looked like instructions to the AI." : "");
} catch(e){ err(e); } }
$("home").onclick = () => api("/api/me").then(home).catch(err);

async function trackExplore(){ try {
  const v = await api("/api/explore"), box = $("track-explore");
  box.replaceChildren();
  if (!v.on || !v.guides.length){ box.hidden = true; return; }
  const g = v.guides[0], foods = g.items.filter(i => i.kind === "seed_food");
  box.append(el("b", "Explore food and health"), el("p", g.health_note, "muted"));
  for (const it of foods.slice(0, 4)) box.append(el("p", it.title + ": " + (it.health && it.health[0] ? it.health[0].claim : it.summary)));
  box.hidden = false;
} catch(e){} }

let backTo = "s-signup";
async function explore(){ try {
  backTo = token ? "s-home" : "s-signup";
  const v = await api("/api/explore");
  const box = $("ex-items"); box.replaceChildren();
  if (!v.on || !v.guides.length){ $("ex-title").textContent = "Explore is switched off"; show("s-explore"); return; }
  const g = v.guides[0];
  $("ex-title").textContent = g.title; $("ex-region").textContent = g.region + ". Checked " + g.checked + ".";
  $("ex-bhojan").textContent = g.bhojan_note; $("ex-health").textContent = g.health_note;
  for (const [kind, label] of Object.entries(g.kinds)){
    const items = g.items.filter(i => i.kind === kind);
    if (!items.length) continue;
    box.append(el("h2", label));
    for (const it of items){
      const d = el("div", undefined, "item");
      d.append(el("h3", it.title), el("p", it.summary), el("p", "Why it matters: " + (KIND_WHY[it.kind] || ""), "muted"));
      if (it.status) d.append(el("p", "Status: " + it.status, "status"));
      if (it.health && it.health.length){
        const ul = el("ul");
        for (const h of it.health){ const src = it.sources.find(s => s.id === h.source); ul.append(el("li", h.claim + " (" + (src ? src.name : "") + ")")); }
        d.append(el("p", "Health notes", "muted"), ul);
      }
      const sp = el("p", "Sources: ", "src");
      it.sources.forEach((s, i) => { if (!/^https:\/\//.test(s.url)) return; const a = el("a", s.name + (s.date && s.date !== "undated" ? " (" + s.date + ")" : "")); a.href = s.url; a.target = "_blank"; a.rel = "noopener noreferrer"; if (i) sp.append(", "); sp.append(a); });
      d.append(sp); box.append(d);
    }
  }
  show("s-explore");
} catch(e){ err(e); } }
$("explore-btn").onclick = explore; $("explore-btn2").onclick = explore;
$("ex-back").onclick = () => backTo === "s-home" ? api("/api/me").then(home).catch(err) : show("s-signup");
// Global / Local switch
async function loadScope(){ try { if (!token) return; const r = await api("/api/scope"); $("scope").checked = r.scope === "local"; } catch(e){} }
$("scope").onchange = async () => { try {
  if (!token){ err(new Error("Start first to switch between Global and Local")); $("scope").checked = true; return; }
  await api("/api/scope", {scope: $("scope").checked ? "local" : "global"});
  const me = await api("/api/me"); home(me);
} catch(e){ err(e); } };
for (const b of document.querySelectorAll(".back")) b.onclick = () => api("/api/me").then(home).catch(err);

// Gap finder
function gapItem(g){
  const d = el("div", undefined, "item");
  d.append(el("span", g.kind, "tag"), el("h3", g.title));
  if (g.why_now) d.append(el("p", g.why_now));
  if (g.daily_problem) d.append(el("p", "Real-life problem: " + g.daily_problem, "muted"));
  if (g.source && /^https:\/\//.test(g.source.url)){ const a = el("a", "Source: " + g.source.name + " (" + g.source.date + ")"); a.href = g.source.url; a.target = "_blank"; a.rel = "noopener noreferrer"; const p = el("p", undefined, "src"); p.append(a); d.append(p); }
  return d;
}
async function showGaps(){ const r = await api("/api/gaps"); const box = $("gp-list"); box.replaceChildren();
  const known = (await api("/api/gaps/known")).known;
  if (known.length){ const row = el("div", undefined, "row"); row.append(el("p", "You know (tap one to remove it):", "muted"));
    for (const k of known){ const b = el("button", k.name + " ×", "ghost"); b.setAttribute("aria-label", "Remove " + k.name); b.onclick = async () => { try { await api("/api/gaps/forget", {id: k.id}); await showGaps(); } catch(e){ err(e); } }; row.append(b); }
    box.append(row); }
  if (!r.gaps.length) box.append(el("p", "No gaps found yet. Tell me what you know, or take a lesson first.", "muted"));
  for (const g of r.gaps) box.append(gapItem(g)); }
$("gaps-btn").onclick = async () => { try { show("s-gaps"); await showGaps(); } catch(e){ err(e); } };
$("gp-tell").onclick = async () => { try { await api("/api/gaps/tell", {text: $("gp-known").value}); await showGaps(); } catch(e){ err(e); } };
$("gp-plan").onclick = async () => { try {
  const body = {minutes_per_day: parseInt($("gp-min").value || "20", 10)};
  if ($("gp-hours").value) body.hours = parseFloat($("gp-hours").value); else if ($("gp-days").value) body.days = parseInt($("gp-days").value, 10);
  const r = await api("/api/gaps/plan", body); const box = $("gp-plan-out"); box.replaceChildren();
  for (const d of r.timeline){ const it = el("div", undefined, "item"); it.append(el("h3", "Day " + d.day + " · " + d.date + " · " + d.minutes + " min")); for (const g of d.items) it.append(el("p", "• " + g.title)); box.append(it); }
  if (r.not_fitted.length) box.append(el("p", r.not_fitted.length + " more gaps need more time.", "muted"));
} catch(e){ err(e); } };

// Expert practice
$("practice-btn").onclick = async () => { try {
  const r = await api("/api/practice"); const box = $("pr-list"); box.replaceChildren(); $("pr-case").hidden = true;
  $("pr-disc").textContent = r.cases[0] ? r.cases[0].disclaimer : "Expert practice uses Indian paperwork, so it shows in the Local view.";
  for (const c of r.cases){ const b = el("button", c.title, "opt"); b.onclick = () => practiceCase(c); box.append(b); }
  show("s-practice");
} catch(e){ err(e); } };
function practiceCase(c){
  const box = $("pr-case"); box.replaceChildren(); box.hidden = false;
  box.append(el("h2", c.title), el("p", c.story));
  for (const t of c.tasks){
    const id = "pt-" + t.id; box.append(el("label", t.ask));
    if (t.type === "choice"){ const sel = el("select"); sel.id = id; t.options.forEach((o, i) => { const op = el("option", o); op.value = String(i); sel.append(op); }); box.append(sel); }
    else { const inp = el("input"); inp.type = "text"; inp.inputMode = "decimal"; inp.id = id; box.append(inp); }
  }
  const go = el("button", "Check my answers"); box.append(go);
  go.onclick = async () => { try {
    const answers = {}; for (const t of c.tasks){ const v = $("pt-" + t.id).value; answers[t.id] = t.type === "choice" ? parseInt(v, 10) : v; }
    const r = await api("/api/practice/answer", {case: c.id, answers}); const out = el("div"); if (go.result) go.result.remove(); go.result = out;
    out.append(el("div", r.right + " / " + r.total, "score"));
    for (const x of r.results) out.append(el("p", (x.right ? "✓ " : "✗ ") + x.why, x.right ? "ok" : "no"));
    if (r.badge){ out.append(el("p", "You earned a practice badge. It is signed on this device and records practice, not a qualification.", "shield")); const ta = el("textarea"); ta.readOnly = true; ta.rows = 3; ta.value = r.badge; out.append(ta); }
    out.append(el("p", r.disclaimer, "dev")); box.append(out);
  } catch(e){ err(e); } };
}

// App feedback
$("appfb-btn").onclick = () => { $("af-done").textContent = ""; show("s-appfb"); };
$("af-send").onclick = async () => { try {
  const r = await api("/api/app-feedback", {kind: $("af-kind").value, area: $("af-area").value, text: $("af-text").value, share_ok: $("af-ok").checked});
  const how = await share(r.share_text);
  $("af-done").textContent = "Thanks, it's saved on this phone." + how + (r.masked ? " Personal details were removed." : "") + (r.flagged ? " Part of it looked like instructions to the AI, so it wasn't kept." : "");
  $("af-text").value = "";
} catch(e){ err(e); } };

boot().then(loadScope).catch(err);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
