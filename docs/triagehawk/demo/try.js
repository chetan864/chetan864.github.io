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

  // Same split as the engine, but remembers which pasted line each row came from.
  function sourceLines(raw) {
    const text = String(raw || "").replace(/\r\n?/g, "\n");
    const lines = text.split("\n");
    const blocks = /\n\s*\n/.test(text);
    const out = [];
    let start = null;
    lines.forEach((ln, i) => {
      if (!blocks) { if (ln.trim()) out.push(i + 1); return; }
      if (ln.trim()) { if (start === null) start = i + 1; }
      else if (start !== null) { out.push(start); start = null; }
    });
    if (blocks && start !== null) out.push(start);
    return { lines: out, blocks, total: lines.filter((l) => l.trim()).length };
  }

  const REDUCED = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let timer = null;

  function run() {
    $("err").textContent = "";
    const raw = box.value;
    const { requests, cut } = E.split(raw);
    if (!requests.length) { $("err").textContent = "Paste at least one request first."; return; }
    const src = sourceLines(raw);
    const lineOf = (i) => (src.lines.length >= requests.length ? src.lines[i] : null);
    const t0 = performance.now();
    const items = E.triageAll(requests, RULES[set.value]);
    const ms = Math.max(1, Math.round(performance.now() - t0));
    // Per-row facts for the trail, read with the same guard functions the engine uses.
    const facts = requests.map((text, i) => {
      const [, hidden] = E.clean(text);
      const masked = E.maskPii(text)[0];
      const kinds = [...masked.matchAll(/\[(\w+) masked\]/g)].map((m) => m[1].replace(/_/g, " "));
      const bullet = /^\s*(?:[-*•·]|\d{1,3}[.)])\s+/u.test(raw.split(/\r?\n/)[(lineOf(i) || 1) - 1] || "");
      return { line: lineOf(i), hidden, pii: kinds, scan: E.scanInput(text), bullet };
    });
    const F = (t) => facts[Number(t.id.slice(1)) - 1];
    for (const t of items) t._f = F(t);
    last = items;
    const stages = buildStages(items, requests, cut, src, ms);
    $("pipe").hidden = false;
    $("out").hidden = true;
    animate(stages, () => { render(items, ms); });
  }

  function buildStages(items, requests, cut, src, ms) {
    const n = items.length, ids = (list) => list.map((t) => t.id);
    const hid = items.filter((t) => t._f.hidden), pii = items.filter((t) => t._f.pii.length);
    const flagged = items.filter((t) => t._f.scan.length), held = items.filter((t) => t.route === "review");
    const skip = items.filter((t) => t.route === "skip");
    const area = items.filter((t) => t.product !== "Unsure"), typed = items.filter((t) => t.kind !== "other");
    const routine = items.filter((t) => ["automate", "ai"].includes(t.route));
    const creative = items.filter((t) => ["engineers", "users", "experts"].includes(t.route));
    const merged = items.filter((t) => t.demand > 1);
    const seen = new Set(); let asks = 0;
    for (const t of items) { if (seen.has(t.id)) continue; asks += 1; t.same_as.forEach((x) => seen.add(x)); seen.add(t.id); }
    const lab = (L) => items.filter((t) => t.route !== "review" && t.route !== "skip" && t.label === L).length;
    const piiCount = {}; pii.forEach((t) => t._f.pii.forEach((k) => { piiCount[k] = (piiCount[k] || 0) + 1; }));
    const piiText = Object.entries(piiCount).map(([k, v]) => `${v} ${k}`).join(", ") || "none found";
    const note = {
      clean: (t) => `${t._f.hidden} hidden character(s) removed`,
      mask: (t) => `masked: ${t._f.pii.join(", ")}`,
      scan: (t) => (t.route === "review" ? "HELD: " : "flagged, kept: ") + t._f.scan.map((f) => f.title).join("; "),
      classify: (t) => `${t.product === "Unsure" ? "no area" : t.product} · ${t.kind_label}${t.route === "skip" ? " · not a request" : ""}`,
      route: (t) => SHORT[t.route] || t.route,
      merge: (t) => `same ask as ${t.same_as.join(", ")} · asked by ${t.demand}`,
      score: (t) => `impact ${t.impact} ÷ effort ${t.effort} × 10 = ${t.score.toFixed(1)} → ${t.route === "review" ? "Held" : t.label}`,
    };
    return [
      { key: "extract", tag: "Extract", name: "Read rows", inn: src.total, out: n,
        log: `${n} rows read from ${src.total} non-empty line(s), ${src.blocks ? "one row per block" : "one row per line"}${cut ? `, ${cut} over the 200 limit left out` : ""}`,
        rows: items, note: (t) => `line ${t._f.line ?? "?"}${t._f.bullet ? ", bullet removed" : ""}`, level: cut ? "warn" : "ok" },
      { key: "clean", tag: "Transform", name: "Clean text", inn: n, out: n,
        log: `${hid.length} row(s) had hidden characters removed; text folded for matching (NFKC, lower case)`, rows: hid, note: note.clean, level: hid.length ? "warn" : "ok" },
      { key: "mask", tag: "Transform", name: "Mask PII", inn: n, out: n,
        log: `${pii.length} row(s) masked: ${piiText}`, rows: pii, note: note.mask, level: pii.length ? "warn" : "ok" },
      { key: "scan", tag: "Transform", name: "Security scan", inn: n, out: n, side: held.length ? `${held.length} held` : "",
        log: `${flagged.length} row(s) look like prompt injection; ${held.length} held for a person, never sent to an AI`, rows: flagged, note: note.scan, level: held.length ? "bad" : "ok" },
      { key: "classify", tag: "Transform", name: "Problem and KPI", inn: n, out: n, side: skip.length ? `${skip.length} not a request` : "",
        log: `area matched for ${area.length}, problem type for ${typed.length}; ${skip.length} not a request (auto-replies)`, rows: items, note: note.classify, level: "ok" },
      { key: "route", tag: "Transform", name: "Routine or creative", inn: n, out: n,
        log: `${routine.length} routine (automate or AI), ${creative.length} creative (people), ${held.length} held, ${skip.length} skipped`, rows: items, note: note.route, level: "ok" },
      { key: "merge", tag: "Transform", name: "Merge same asks", inn: n, out: asks, unit: "asks",
        log: `${n} rows → ${asks} different asks; ${merged.length} row(s) share an ask with another`, rows: merged, note: note.merge, level: "ok" },
      { key: "score", tag: "Transform", name: "Score and rank", inn: n, out: n,
        log: `P1 ${lab("P1")} · P2 ${lab("P2")} · P3 ${lab("P3")}  (score = impact ÷ effort × 10)`, rows: items, note: note.score, level: "ok" },
      { key: "load", tag: "Load", name: "Ranked table", inn: n, out: n,
        log: `${n} rows written to the ranked table and CSV; ${E.buildNext(items).length} on the build-next list. The real run took ${ms} ms, slowed down here so you can watch`, rows: [], note: () => "", level: "ok" },
    ];
  }

  function animate(stages, done) {
    if (timer) clearTimeout(timer);
    const flow = $("flow"), log = $("log"), peek = $("peek");
    flow.replaceChildren(); log.replaceChildren(); peek.hidden = true;
    const boxes = stages.map((st) => {
      const b = el("button", "st"); b.type = "button";
      b.append(el("small", null, st.tag), el("b", null, st.name));
      const c = el("span"); c.append(el("i", null, st.inn), document.createTextNode(" in → "), el("i", null, st.out), document.createTextNode(" " + (st.unit || "out")));
      b.append(c);
      if (st.side) b.append(el("em", "side", "flagged: " + st.side));
      b.addEventListener("click", () => showPeek(st, b));
      flow.append(b);
      return b;
    });
    const start = performance.now();
    const step = REDUCED ? 0 : 260;
    let i = 0;
    const next = () => {
      if (i > 0) boxes[i - 1].classList.remove("run");
      if (i === stages.length) { done(); return; }
      const st = stages[i], b = boxes[i];
      b.classList.add("on", "run");
      const t = ((performance.now() - start) / 1000).toFixed(2).padStart(5, "0");
      const line = el("span", null, `[${t}s] ${st.key.padEnd(8)} `);
      log.append(line, el("span", st.level, st.log), document.createTextNode("\n"));
      i += 1;
      timer = step ? setTimeout(next, step) : (next(), null);
    };
    $("pipe").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "start" });
    next();
  }

  function showPeek(st, b) {
    document.querySelectorAll(".st.sel").forEach((x) => x.classList.remove("sel"));
    b.classList.add("sel");
    const peek = $("peek"); peek.replaceChildren(); peek.hidden = false;
    peek.append(el("h3", null, `${st.tag}: ${st.name}`), el("p", null, st.log));
    if (!st.rows.length) {
      peek.append(el("p", null, st.key === "load" ? "The ranked table and the CSV below are this stage's output." : "No rows were changed at this stage."));
      return;
    }
    const tb = el("table"), head = el("tr");
    ["Row", "Request (masked)", "What this stage did"].forEach((h) => head.append(el("th", null, h)));
    const thead = el("thead"); thead.append(head); tb.append(thead);
    const body = el("tbody");
    [...st.rows].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).slice(0, 12).forEach((t) => {
      const tr = el("tr");
      tr.append(el("td", "n", t.id), el("td", null, t.text.length > 90 ? t.text.slice(0, 90) + "…" : t.text), el("td", null, st.note(t)));
      body.append(tr);
    });
    tb.append(body);
    const wrap = el("div", "tbl"); wrap.append(tb); peek.append(wrap);
    if (st.rows.length > 12) peek.append(el("p", null, `and ${st.rows.length - 12} more rows`));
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
      const d = el("details"); d.append(el("summary", null, "Trail"));
      d.append(trail(t)); prob.append(d);
      tr.append(el("td", "n", t.rank), p, prob, el("td", null, t.kpi + (t.baseline ? ` (now ${t.baseline})` : "")),
        el("td", null, SHORT[t.route] || t.route), el("td", "n", t.demand));
      tb.append(tr);
    }
    $("out").hidden = false;
  }

  function trail(t) {
    const f = t._f, ol = el("ol", "trail");
    const add = (stage, text) => { const li = el("li"); li.append(el("b", null, stage + ": "), document.createTextNode(text)); ol.append(li); };
    add("Extract", `row ${t.id}${f.line ? `, from pasted line ${f.line}` : ""}`);
    add("Clean", f.hidden ? `${f.hidden} hidden character(s) removed` : "nothing to remove");
    add("Mask", f.pii.length ? `masked ${f.pii.join(", ")}` : "no personal data found");
    add("Scan", f.scan.length ? (t.route === "review" ? "held: " : "flagged: ") + f.scan.map((x) => x.title).join("; ") : "no injection found");
    add("Problem and KPI", `${t.product === "Unsure" ? "no area matched" : t.product} · ${t.kind_label} · KPI: ${t.kpi}`);
    add("Route", SHORT[t.route] || t.route);
    add("Merge", t.demand > 1 ? `same ask as ${t.same_as.join(", ")}, asked by ${t.demand}` : "no repeat ask");
    add("Score", `impact ${t.impact} ÷ effort ${t.effort} × 10 = ${t.score.toFixed(1)} → ${t.route === "review" ? "held at P3" : t.label}`);
    add("Load", `rank ${t.rank} of ${last.length}`);
    const why = el("details"); why.append(el("summary", null, "Rules that fired"));
    const ul = el("ul"); t.reasons.forEach((r) => ul.append(el("li", null, r))); why.append(ul);
    const li = el("li"); li.append(why); ol.append(li);
    return ol;
  }

  function csv() {
    if (!last.length) return;
    const head = ["rank", "row", "source_line", "priority", "score", "impact", "effort", "area", "problem", "kpi", "baseline", "lane", "route", "asked_by", "same_as", "pii_masked", "held", "request"];
    const lines = [head.join(",")];
    for (const t of last) {
      const row = [t.rank, t.id, t._f ? t._f.line ?? "" : "", t.route === "review" ? "Held" : t.label, t.score, t.impact, t.effort, t.product, t.problem, t.kpi,
        t.baseline, t.lane, t.route, t.demand, t.same_as.join(" "), t._f ? t._f.pii.join(" ") : "", t.route === "review" ? "yes" : "no", t.text];
      lines.push(row.map((v) => '"' + E.csvSafe(String(v)).replace(/"/g, '""') + '"').join(","));
    }
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = el("a"); a.href = URL.createObjectURL(blob); a.download = "triagehawk-ranked.csv";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  $("go").addEventListener("click", run);
  $("sample").addEventListener("click", () => { box.value = SAMPLES[set.value].join("\n"); count(); run(); });
  $("clear").addEventListener("click", () => { box.value = ""; count(); $("out").hidden = true; $("pipe").hidden = true; if (timer) clearTimeout(timer); last = []; box.focus(); });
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
