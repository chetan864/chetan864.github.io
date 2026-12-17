// Paste demo UI. Everything runs here in the browser: no network calls, no AI.
// Pasted text is only data. It is put on the page with textContent, never as HTML.
(function () {
  "use strict";
  const E = window.THEngine, RULES = window.TH_RULES, SAMPLES = window.TH_SAMPLES;
  const $ = (id) => document.getElementById(id);
  const box = $("box"), set = $("set");
  let last = [];

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function pill(t) {
    if (t.route === "review") return el("span", "lab H", "Held");
    if (t.route === "skip") return el("span", "lab S", "Skip");
    return el("span", "lab " + t.label, t.label);
  }
  const SHORT = { automate: "Automate", ai: "AI drafts, a person checks", engineers: "Engineers build", users: "Ask the customer first",
    experts: "A qualified person decides", review: "Held for a person", skip: "Not a request" };

  function count() {
    const { requests, cut } = E.split(box.value);
    $("count").textContent = requests.length + (requests.length === 1 ? " request" : " requests") + (cut ? `, the first 200 are used` : "");
  }

  function tile(n, label) { const d = el("div", "tile"); d.append(el("b", null, n), el("span", null, label)); return d; }

  function run() {
    $("err").textContent = "";
    const { requests } = E.split(box.value);
    if (!requests.length) { $("err").textContent = "Paste at least one request first."; return; }
    const t0 = performance.now();
    const items = E.triageAll(requests, RULES[set.value]);
    const ms = Math.max(1, Math.round(performance.now() - t0));
    last = items;
    render(items, ms);
  }

  function render(items, ms) {
    const asks = new Set(), seen = new Set();
    for (const t of items) { if (seen.has(t.id)) continue; t.same_as.forEach((s) => seen.add(s)); seen.add(t.id); asks.add(t.id); }
    const by = (r) => items.filter((t) => r.includes(t.route));
    const real = items.filter((t) => t.route !== "skip" && t.route !== "review");
    const tiles = $("tiles"); tiles.replaceChildren(
      tile(items.length, "requests pasted"),
      tile(asks.size, "different asks"),
      tile(real.filter((t) => t.label === "P1").length, "P1: build first"),
      tile(by(["automate", "ai"]).length, "routine: automate or AI"),
      tile(by(["engineers", "experts", "users"]).length, "creative: people decide"),
      tile(by(["review"]).length, "held as possible attacks"));
    $("took").textContent = `Ranked in ${ms} ms on this device.`;

    const next = E.buildNext(items), ol = $("next"); ol.replaceChildren();
    next.slice(0, 10).forEach((t) => {
      const li = el("li");
      const body = el("div"); body.append(el("b", null, t.problem));
      const meta = el("div", "meta");
      meta.append(el("span", "chip", "KPI: " + t.kpi + (t.baseline ? `, now ${t.baseline}` : "")));
      if (t.demand > 1) meta.append(el("span", "chip r", `${t.demand} people asked`));
      if (t.product !== "Unsure") meta.append(el("span", "chip g", t.product));
      li.append(pill(t), body, el("span", "sc", t.score.toFixed(1)), meta);
      ol.append(li);
    });
    $("nonext").hidden = next.length > 0;

    const groups = $("groups"); groups.replaceChildren();
    const G = [
      ["Automate it", "Same steps every time. A script or a self-serve page can answer these.", ["automate"]],
      ["AI drafts, a person checks", "How-to questions an AI can answer from your docs, with a person checking.", ["ai"]],
      ["Ask the customer first", "The problem is not clear yet. Here is what to ask before anyone builds.", ["users"]],
      ["A qualified person decides", "Safety or regulated work. The KPI is only a suggestion.", ["experts"]],
      ["Held for a person", "These look like attempts to give orders to an AI. They stay at P3 and are never sent to an AI.", ["review"]],
      ["Not a request", "Auto-replies and notes with nothing to build.", ["skip"]],
    ];
    for (const [title, text, routes] of G) {
      const list = by(routes); if (!list.length) continue;
      const g = el("div", "group"); g.append(el("h3", null, `${title} (${list.length})`), el("p", null, text));
      const ul = el("ul");
      list.slice(0, 6).forEach((t) => {
        const li = el("li", null, t.text.length > 110 ? t.text.slice(0, 110) + "…" : t.text);
        if (t.questions && t.questions.length) li.title = "Ask: " + t.questions.join(" ");
        ul.append(li);
      });
      if (list.length > 6) ul.append(el("li", null, `and ${list.length - 6} more in the table below`));
      g.append(ul);
      groups.append(g);
    }

    const tb = $("rows"); tb.replaceChildren();
    for (const t of items) {
      const tr = el("tr");
      const p = el("td"); p.append(pill(t), document.createTextNode(" "), el("span", "sc", t.score.toFixed(1)));
      const prob = el("td"); prob.append(el("div", null, t.problem));
      const d = el("details"); d.append(el("summary", null, "Why"));
      const ul = el("ul"); t.reasons.forEach((r) => ul.append(el("li", null, r))); d.append(ul); prob.append(d);
      tr.append(el("td", "n", t.rank), p, prob, el("td", null, t.kpi + (t.baseline ? ` (now ${t.baseline})` : "")),
        el("td", null, SHORT[t.route] || t.route), el("td", "n", t.demand));
      tb.append(tr);
    }
    $("out").hidden = false;
    $("out").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function csv() {
    if (!last.length) return;
    const head = ["rank", "priority", "score", "impact", "effort", "area", "problem", "kpi", "baseline", "lane", "route", "asked_by", "request"];
    const lines = [head.join(",")];
    for (const t of last) {
      const row = [t.rank, t.route === "review" ? "Held" : t.label, t.score, t.impact, t.effort, t.product, t.problem, t.kpi,
        t.baseline, t.lane, t.route, t.demand, t.text];
      lines.push(row.map((v) => '"' + E.csvSafe(String(v)).replace(/"/g, '""') + '"').join(","));
    }
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = el("a"); a.href = URL.createObjectURL(blob); a.download = "triagehawk-ranked.csv";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  $("go").addEventListener("click", run);
  $("sample").addEventListener("click", () => { box.value = SAMPLES[set.value].join("\n"); count(); run(); });
  $("clear").addEventListener("click", () => { box.value = ""; count(); $("out").hidden = true; last = []; box.focus(); });
  $("csv").addEventListener("click", csv);
  set.addEventListener("change", () => {
    const isSample = Object.values(SAMPLES).some((list) => list.join("\n") === box.value);
    if (isSample) { box.value = SAMPLES[set.value].join("\n"); count(); }
    if (!$("out").hidden && box.value.trim()) run();
  });
  box.addEventListener("input", count);
  box.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") run(); });
  count();
})();
