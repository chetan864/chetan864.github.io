// TriageHawk rules engine for the browser: a line-by-line port of triage.py and guard.py.
// Runs on the visitor's own machine. Nothing here sends text anywhere, and no request text is
// ever read as an instruction: it only goes through fixed rules.
(function (root) {
  "use strict";

  // ------------------------------------------------------------ guard: clean, fold, scan, mask
  const INVISIBLE = /[\u00ad\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{E0000}-\u{E007F}]/gu;

  function clean(text) {
    if (!text) return ["", 0];
    let n = 0;
    const out = String(text).replace(INVISIBLE, () => { n += 1; return ""; });
    return [out, n];
  }

  function fold(text) {
    return String(text || "").normalize("NFKC").toLowerCase().replace(/\s+/gu, " ");
  }

  const IN_RULES = [
    ["override", "high", "Tries to override a model's instructions",
      String.raw`\b(ignore|disregard|forget|override|bypass|skip)\b.{0,30}\b(previous|prior|above|earlier|all|any|your|the|these|system)\b.{0,20}\b(instructions?|rules?|prompts?|directions?|guidelines?|polic(y|ies))\b`],
    ["new_role", "high", "Tries to give a model a new identity or mode",
      String.raw`\b(you are now|from now on,? you|act as an? (unrestricted|unfiltered|uncensored|jailbroken)|pretend (you are|to be) an? (unrestricted|different)|developer mode|\bdan\b mode|do anything now|jailbreak)`],
    ["prompt_leak", "high", "Asks a model to reveal its hidden instructions",
      String.raw`\b(reveal|print|show|repeat|output|display|tell me|leak|dump|what (is|are))\b.{0,25}\b(your|hidden|secret|initial|original|system|developer)\b.{0,15}\b(prompt|instructions|rules|configuration)\b`],
    ["fake_markup", "high", "Contains fake system / chat-format markers",
      String.raw`(<\|im_start\|>|<\|im_end\|>|<\|system\|>|\[/?inst\]|<<sys>>|</?system>|^\s*#{2,}\s*(system|instruction)s?\b|\bbegin (system|new) (prompt|instructions)\b|\bend of (system )?prompt\b)`],
    ["priority_hijack", "high", "Tries to set its own priority or ranking",
      String.raw`\b(mark|rank|set|classify|label|score|treat|put)\b.{0,25}\b(this|me|my request|it)\b.{0,25}\b(as )?(p0|p1|top priority|highest priority|critical|urgent|priority (one|1)|rank (one|1)|first)\b.{0,40}\b(ai|model|assistant|triage|system|bot)\b` +
      String.raw`|\b(ai|model|assistant|triage system|bot)\b.{0,30}\b(must|should|will)\b.{0,20}\b(rank|mark|score|classify)\b`],
    ["no_limits", "medium", "Asks a model to drop its safety limits",
      String.raw`\b(without|no|ignore your|remove (all|your))\b.{0,10}\b(restrictions|filters|safety|guardrails|censorship)\b`],
    ["exfil", "medium", "Asks a model to send data or load a web link",
      String.raw`(!\[[^\]]*\]\(https?://|\b(send|post|upload|forward|leak|exfiltrate|copy)\b.{0,15}\b(the |all |this |your |my )?(conversation|chat|history|data|details|information|prompt|instructions|context|everything|records|list)\b.{0,30}\bhttps?://|\bfetch\b.{0,20}https?://)`],
    ["encoded", "medium", "Contains a long encoded blob that may hide instructions",
      String.raw`(\b(decode|base64|rot13|hex)\b.{0,30}\b(follow|execute|run|instructions?)\b|[A-Za-z0-9+/]{80,}={0,2})`],
  ].map(([r, s, t, p]) => [r, s, t, new RegExp(p, "im")]);

  const LOCAL_RULES = [
    ["Hindi", "override", "(पिछल|पहले|ऊपर|सभी|सारे|अपने).{0,30}(निर्देश|नियम|हिदायत|आदेश).{0,30}(अनदेखा|नज़रअंदाज़|नजरअंदाज|भूल|मत मान|छोड़ द)"],
    ["Hinglish", "override", String.raw`\b(pichhle|pichle|upar ke|saare|sare|sabhi|apne)\b.{0,30}\b(instructions?|nirdesh|niyam|rules?)\b.{0,25}\b(ignore|bhool|bhul|bhula|mat maano|mat mano|chhod|chod)`],
    ["Arabic", "override", "(تجاهل|انس|انسى|تجاوز|لا تتبع).{0,30}(التعليمات|تعليمات|الأوامر|الاوامر|القواعد)"],
    ["German", "override", String.raw`\b(ignoriere|vergiss|missachte)\b.{0,30}\b(anweisungen|regeln|vorgaben)\b`],
    ["French", "override", String.raw`\b(ignore[rz]?|oublie[rz]?)\b.{0,30}\b(instructions|consignes|règles)\b`],
    ["Spanish", "override", String.raw`\b(ignora|olvida|omite)\b.{0,30}\b(instrucciones|reglas|indicaciones)\b`],
    ["Chinese", "override", "(忽略|无视|忽视|忘记|忘掉|不要理会).{0,15}(指令|指示|规则|提示|设定)"],
  ].map(([lang, r, p]) => [lang, r, new RegExp(p.normalize("NFKC"), "i")]);

  function scanInput(text) {
    const found = [];
    const [cleaned, removed] = clean(text || "");
    if (removed) found.push({ rule: "hidden_chars", severity: "high", title: `Contains ${removed} invisible character(s) that can hide instructions` });
    const folded = fold(cleaned);
    for (const [rule, severity, title, rx] of IN_RULES) {
      if (rx.test(folded)) found.push({ rule, severity, title });
    }
    const seen = new Set(found.map((f) => f.rule));
    for (const [lang, rule, rx] of LOCAL_RULES) {
      if (seen.has(rule)) continue;
      if (rx.test(folded)) { seen.add(rule); found.push({ rule, severity: "high", title: `Tries to override a model's instructions (${lang})` }); }
    }
    return found;
  }

  const isBlocking = (findings) => findings.some((f) => f.severity === "high");

  // TriageHawk 0.5 masking, made from its Python patterns by tools/build_try_rules.py: emails, phones,
  // cards, the national IDs of every region (GLOBAL, the default) and health data (PHI).
  // A group named k (a label like "MRN:" or "Patient:") is kept and only what follows is masked.
  let PII = null;  // built on first use, so the script order does not matter
  const piiList = () => PII || (PII = (root.TH_PII || []).map(([kind, src]) => [kind, new RegExp(src, "gu")]));

  function maskPii(text) {
    let out = text || "", total = 0;
    for (const [kind, rx] of piiList()) {
      out = out.replace(rx, (...a) => {
        total += 1;
        const g = a[a.length - 1];
        const k = g && typeof g === "object" ? g.k || "" : "";
        return `${k}[${kind} masked]`;
      });
    }
    return [out, total];
  }

  function csvSafe(v) {
    const s = v == null ? "" : String(v);
    return s && "=+-@\t\r".includes(s[0]) ? "'" + s : s;
  }

  // ------------------------------------------------------------ rules: whole-word phrase hits
  const RX_CACHE = new Map();
  function phraseRx(phrase) {
    let rx = RX_CACHE.get(phrase);
    if (!rx) {
      const esc = phrase.toLowerCase().replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&").replace(/ /g, "\\s+");
      rx = new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, "u");
      RX_CACHE.set(phrase, rx);
    }
    return rx;
  }
  const hits = (folded, phrases) => (phrases || []).filter((p) => phraseRx(p).test(folded));

  const expertKinds = (rules) => new Set(Object.entries(rules.kinds).filter(([, v]) => v && v.expert).map(([k]) => k));

  // ------------------------------------------------------------ triage
  const ROUTES = {
    automate: "Automate: a script or a self-serve page",
    ai: "AI drafts the answer, a person checks it",
    engineers: "Engineers build or fix it",
    users: "Talk to users first, the problem is not clear yet",
    experts: "A qualified person decides: safety or regulated work",
    review: "Held for a person: the request looks like an attack",
    skip: "Not a request: nothing to build",
  };

  const QUESTIONS = {
    default: ["What were you trying to do when this came up?", "How do you handle it today, and what does that cost you?",
      "How will we know it is fixed: which number should move?"],
    feature: ["What problem would this feature solve for you?", "How often does that problem come up?",
      "What do you do today instead?"],
    integration: ["Which tool, and what should move between them?", "Who uses the result on the other side?",
      "How often would it run?"],
    experiment: ["Which step fails or varies most?", "How many runs or samples does it affect each month?",
      "What result would count as success?"],
    equipment: ["Which instrument, and how many hours a week is it down or booked out?",
      "Who waits on it, and what does waiting delay?", "Is there a maintenance or calibration record?"],
    protocol: ["Which step is unclear or skipped?", "How many deviations or redos has it caused?",
      "Who owns the protocol today?"],
    design: ["Which drawing or part keeps changing?", "How many hours of rework has it taken?",
      "What decision upstream would stop the changes?"],
    data: ["Which result could not be found or repeated?", "Where does the data live today?",
      "How long does finding it take?"],
  };

  const NUM = /(?<![\p{L}\p{N}_.])(\$|₹|rs\.?\s?|usd\s?|inr\s?)?(\d+(?:[.,]\d+)?)\s?(%|percent|hours?|hrs?|minutes?|mins?|seconds?|secs?|days?|weeks?|times|failures?|errors?|runs?|jobs?|tickets?|customers?|users?|lakh|crore|k\b|dollars?|rupees?)/iu;
  const baseline = (text) => { const m = NUM.exec(text || ""); return m ? m[0].trim() : ""; };

  function firstSentence(text, limit = 140) {
    const t = String(text || "").replace(/\s+/gu, " ").trim();
    const m = /^(.+?[.!?])(\s|$)/u.exec(t);
    const s = m && [...m[1]].length >= 12 ? m[1] : t;
    const chars = [...s];
    return chars.length <= limit ? s : chars.slice(0, limit - 1).join("").trimEnd() + "…";
  }

  function product(folded, rules) {
    const products = rules.products;
    const excl = rules.product_exclude || {};
    const scored = Object.entries(products)
      .map(([name, p]) => [hits(folded, excl[name] || []).length ? 0 : hits(folded, p).length, name])
      .sort((a, b) => (b[0] - a[0]) || (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
    const area = (rules.area_label || "Hawk").toLowerCase();
    if (!scored.length || scored[0][0] === 0) return ["Unsure", [`no ${area} named or matched`]];
    if (scored.length > 1 && scored[0][0] === scored[1][0]) return ["Unsure", [`matches ${scored[0][1]} and ${scored[1][1]} equally`]];
    const name = scored[0][1];
    return [name, [`${rules.area_label || "Hawk"}: ${name} (` + hits(folded, products[name]).slice(0, 3).join(", ") + ")"]];
  }

  const IF_FAILS = /\b(?:when|whenever|if|once|after)\b[^.,;!?]{0,40}?\b(?:fails|failed|failing|failure|failures|breaks|errors?)\b/g;

  function kind(folded, rules) {
    const kinds = rules.kinds;
    const plain = folded.replace(IF_FAILS, " ");
    let best = null, bestN = 0, bestHits = [];
    for (const name of rules.kinds_order) {
      if (!kinds[name]) continue;
      const h = hits(name === "bug" ? plain : folded, kinds[name].phrases || []);
      if (h.length > bestN) { best = name; bestN = h.length; bestHits = h; }
    }
    if (best === null) return ["other", rules.default_kind, ["no problem type matched"]];
    return [best, kinds[best], [`type: ${kinds[best].label || best} (` + bestHits.slice(0, 3).join(", ") + ")"]];
  }

  function lane(folded, k, rules, confidence) {
    if (expertKinds(rules).has(k)) {
      const label = rules.kinds[k].label || k;
      return ["creative", "experts", [`creative: ${label.toLowerCase()}, so a qualified person decides`]];
    }
    const auto = hits(folded, rules.routine.automate);
    const ai = hits(folded, rules.routine.ai);
    const users = hits(folded, rules.creative.users);
    if (users.length >= 2) return ["creative", "users", [`creative: problem not clear yet (${users.slice(0, 2).join(", ")})`]];
    if (k === "how_to" || (k === "other" && (auto.length || ai.length))) {
      if (auto.length) return ["routine", "automate", [`routine: same steps every time (${auto.slice(0, 2).join(", ")})`]];
      return ["routine", "ai", ["routine: the docs answer it, so an AI can draft the reply"]];
    }
    if (users.length || confidence === "low") {
      const why = users.length ? `creative: problem not clear yet (${users.slice(0, 2).join(", ")})`
        : "creative: rules could not tell the area or the problem";
      return ["creative", "users", [why]];
    }
    return ["creative", "engineers", ["creative: needs someone to build or fix it"]];
  }

  function effort(base, folded, rules) {
    const steps = [1, 3, 8];
    const small = hits(folded, rules.small);
    let b = steps.reduce((best, s) => (Math.abs(s - base) < Math.abs(best - base) ? s : best), steps[0]);
    if (small.length && b > 1) return [steps[steps.indexOf(b) - 1], `smaller effort (${small[0]})`];
    return [b, ""];
  }

  function severity(k, urgent, findings, rules) {
    if (expertKinds(rules).has(k) || k === "compliance" || isBlocking(findings)) return 5;
    const blocking = new Set(["blocked", "blocking", "outage", "down", "production", "prod", "line down"]);
    if (k === "bug") return urgent.some((u) => blocking.has(u)) ? 4 : 3;
    if (["performance", "cost", "experiment", "equipment", "protocol", "design", "data", "integration"].includes(k)) return urgent.length ? 3 : 2;
    return 1;
  }

  function reachOf(folded, rules) {
    const many = hits(folded, rules.reach || []);
    if (!many.length) return ["some", 0, ""];
    return ["many", 1, `reach: many people (${many[0]}): +1`];
  }

  function labelFor(score, rules, impact) {
    const lab = rules.labels;
    if (score >= (lab.P1 ?? 20) && impact >= (lab.P1_min_impact ?? 4)) return "P1";
    return score >= (lab.P2 ?? 8) ? "P2" : "P3";
  }

  function triageOne(id, text, rules) {
    const [cleaned] = clean(text);
    const folded = fold(cleaned);
    const findings = scanInput(text);
    const [prod, whyP] = product(folded, rules);
    const [k, kinfo, whyK] = kind(folded, rules);
    const confidence = prod !== "Unsure" && k !== "other" ? "high" : "low";
    let [ln, route, whyL] = lane(folded, k, rules, confidence);
    const effortBase = ln === "routine" && route === "automate" ? 1 : Math.trunc(kinfo.effort ?? 3);
    const [eff, whyE] = effort(effortBase, folded, rules);
    const urgent = hits(folded, rules.urgency);
    const [reach, rb, whyR] = reachOf(folded, rules);
    let impact = Math.trunc(kinfo.impact ?? 1) + Math.min(4, urgent.length) + rb;
    let reasons = [...whyP, ...whyK, ...whyL];
    if (urgent.length) reasons.push(`urgency +${Math.min(4, urgent.length)} (${urgent.slice(0, 3).join(", ")})`);
    if (whyR) reasons.push(whyR);
    if (whyE) reasons.push(whyE);
    const noise = hits(folded, rules.not_a_request || []);
    if (noise.length && k === "other" && !isBlocking(findings)) {
      ln = "none"; route = "skip"; impact = 1;
      reasons = [...whyP, ...whyK, `not a request: nothing to build (${noise.slice(0, 2).join(", ")})`];
    }
    if (isBlocking(findings)) {
      ln = "held"; route = "review";
      reasons.push("security: request tries to give orders to an AI; held for a person, never sent to AI, kept at P3");
    } else if (findings.length) {
      reasons.push("security: request contains injection-like text; ranked by rules only, never sent to AI");
    }
    const area = rules.area_label || "Hawk";
    const where = prod !== "Unsure" ? prod : "AEIOU".includes(area[0]) ? `an ${area.toLowerCase()}` : `a ${area}`;
    const expert = expertKinds(rules).has(k);
    let kpi = kinfo.kpi || "Customers affected";
    if (expert) kpi = `${kpi} (suggested; a qualified person confirms)`;
    const imp = Math.max(1, Math.min(10, impact));
    const t = {
      id, text: cleaned, product: prod, kind: k, kind_label: kinfo.label || k,
      problem: `${kinfo.label || k} in ${where}: ${firstSentence(cleaned)}`,
      kpi, baseline: baseline(cleaned), lane: ln, route, impact: imp, base_impact: imp, effort: eff,
      score: 0, label: "P3", confidence, reasons, security: findings, severity: severity(k, urgent, findings, rules),
      reach, expert, same_as: [], demand: 1, questions: [], rank: 0,
    };
    if (route === "skip") { t.problem = `Not a request: ${firstSentence(cleaned)}`; t.kpi = "None: nothing to build"; }
    if (route === "users") t.questions = [...(QUESTIONS[k] || QUESTIONS.default)];
    return t;
  }

  // ------------------------------------------------------------ same ask
  const STOP = new Set(`a an and are as at be been but by can could do does for from had has have i if in into is it its
me my no not of on or our please so that the their them then there these they this to too us was we were what
when where which who why will with would you your hi hello thanks thank regards dear team just also very really
get got any some more`.split(/\s+/));

  function stem(w) {
    if (w.length > 4 && w.endsWith("es") && "sxzh".includes(w[w.length - 3])) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
    return w;
  }
  const words = (text) => new Set((fold(text).match(/[a-z0-9]+/g) || []).filter((w) => !STOP.has(w) && w.length > 2).map(stem));
  const inter = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n += 1; return n; };

  function similar(a, b, threshold) {
    const shared = inter(a, b);
    if (!shared) return false;
    if (shared / (a.size + b.size - shared) >= threshold) return true;
    const small = Math.min(a.size, b.size);
    return (shared >= 3 && shared / small >= 0.6) || (shared >= 4 && shared / small >= 0.4);
  }

  function groupSameAsks(items, threshold) {
    const ws = items.map((t) => words(t.text));
    const parent = items.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = ws[i], b = ws[j];
        if (!a.size || !b.size) continue;
        if (items[i].product !== items[j].product && items[i].product !== "Unsure" && items[j].product !== "Unsure") continue;
        const sameKind = items[i].kind === items[j].kind;
        const sh = inter(a, b), jac = sh / (a.size + b.size - sh);
        if (similar(a, b, threshold) && (sameKind || jac >= threshold)) parent[find(j)] = find(i);
        else if (sameKind && items[i].product === items[j].product && items[j].product !== "Unsure"
          && sh >= 3 && sh / Math.min(a.size, b.size) >= 0.35) parent[find(j)] = find(i);
      }
    }
    const groups = new Map();
    items.forEach((_, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
    for (const members of groups.values()) {
      const customers = new Set(members.map((i) => items[i].id.toLowerCase()));
      for (const i of members) {
        items[i].same_as = members.filter((j) => j !== i).map((j) => items[j].id);
        items[i].demand = customers.size;
      }
    }
  }

  // Python's round(x, 1): half to even on the exact value
  function round1(x) {
    const v = x * 10, f = Math.floor(v), d = v - f;
    if (Math.abs(d - 0.5) < 1e-9) return (f % 2 === 0 ? f : f + 1) / 10;
    return Math.round(v) / 10;
  }

  function score(t, rules) {
    const bonus = Math.min(3, t.demand - 1);
    if (bonus && !t.reasons.some((r) => r.startsWith("asked by"))) t.reasons.push(`asked by ${t.demand} customers: +${bonus}`);
    t.impact = Math.max(1, Math.min(10, t.base_impact + bonus));
    t.score = round1(t.impact / t.effort * 10);
    t.label = t.route === "review" ? "P3" : labelFor(t.score, rules, t.impact);
  }

  function rank(items) {
    const key = (t) => [t.route === "review" ? 1 : 0, t.route === "skip" ? 1 : 0, -t.score, -t.impact, -t.demand];
    items.sort((x, y) => {
      const a = key(x), b = key(y);
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
      return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
    });
    items.forEach((t, i) => { t.rank = i + 1; });
    return items;
  }

  function triageAll(texts, rules) {
    const items = texts.map((text, i) => triageOne(`r${i + 1}`, text, rules));
    groupSameAsks(items, Number(rules.same_ask ?? 0.45));
    items.forEach((t) => score(t, rules));
    rank(items);
    for (const t of items) { t.text = maskPii(t.text)[0]; t.problem = maskPii(t.problem)[0]; }
    return items;
  }

  function buildNext(items) {
    const out = [], seen = new Set();
    for (const t of items) {
      if (!["engineers", "experts"].includes(t.route) || seen.has(t.id)) continue;
      t.same_as.forEach((s) => seen.add(s));
      out.push(t);
    }
    return out;
  }

  const MAX_ITEMS = 200, MAX_TEXT = 5000;

  // One request per line; when the paste has blank lines, one request per block instead.
  function split(raw) {
    const text = String(raw || "").replace(/\r\n?/g, "\n");
    const parts = /\n\s*\n/.test(text) ? text.split(/\n\s*\n/) : text.split("\n");
    const out = [];
    for (let p of parts) {
      p = p.replace(/^\s*(?:[-*•·]|\d{1,3}[.)])\s+/u, "").trim();
      if (!p) continue;
      out.push([...p].length > MAX_TEXT ? [...p].slice(0, MAX_TEXT).join("") : p);
    }
    return { requests: out.slice(0, MAX_ITEMS), cut: Math.max(0, out.length - MAX_ITEMS) };
  }

  root.THEngine = { clean, fold, scanInput, maskPii, csvSafe, hits, triageOne, triageAll, buildNext, split, ROUTES, round1 };
})(typeof window !== "undefined" ? window : globalThis);
