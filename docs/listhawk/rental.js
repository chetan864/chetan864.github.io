// Fair Return on screen: the handover and return record under a rent chat, and settling a problem.
// Text goes in with textContent. In the downloaded file every piece of text is escaped.
import {formatPrice, goodDate} from "./core.js?b=080";
import {h, toast, twoTap, once, shrinkPhoto, download} from "./ui.js?b=080";

const REASONS = [["damaged", "It came back damaged"], ["parts", "Something is missing from it"], ["late", "It came back late"], ["missing", "It wasn't returned"], ["deposit", "The deposit wasn't given back"], ["other", "Something else"]];
const reasonText = id => (REASONS.find(r => r[0] === id) || ["", "Something else"])[1];
const TITLE = {handover: "Handover", right: "Handover checked", wrong: "Handover not agreed", return: "Return", fine: "Return checked: all fine", problem: "Problem", offer: "Another amount", agree: "Agreed", got: "Money received"};
const day = d => new Date(d + "T12:00:00").toLocaleDateString(undefined, {day: "numeric", month: "long", year: "numeric"}), when = t => new Date(t).toLocaleString(undefined, {day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit"});
const cash = (r, n) => (n ? formatPrice(n, r.currency) : formatPrice(0, r.currency, "x").replace(/^Free$/i, "0")) || "0";
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

// What an amount means for the two of them, in one sentence.
export function outcome(r, amount, owner, renter) {
  const back = Math.round((r.deposit - amount) * 100) / 100, it = (n, a, b) => n === "You" ? a : b;
  if (back < 0) { const pays = renter === "You" ? "you pay" : renter + " pays", to = owner === "You" ? "you" : /^The /.test(owner) ? "the owner" : owner;
    return r.deposit ? `${owner} ${it(owner, "keep", "keeps")} the ${cash(r, r.deposit)} deposit and ${pays} ${cash(r, -back)} more.` : `${pays[0].toUpperCase() + pays.slice(1)} ${to} ${cash(r, -back)}.`; }
  if (!r.deposit) return "Nobody pays anything.";
  if (!back) return `${owner} ${it(owner, "keep", "keeps")} the whole ${cash(r, r.deposit)} deposit.`;
  return amount ? `${owner} ${it(owner, "keep", "keeps")} ${cash(r, amount)} and ${it(owner, "give", "gives")} back ${cash(r, back)}.` : `${owner} ${it(owner, "give", "gives")} back the whole ${cash(r, r.deposit)} deposit.`;
}

const cache = new Map();   // photos are private, so they come through the signed-in connection and stay in memory only
async function photo(M, id) {
  if (!cache.has(id)) { if (cache.size > 60) cache.clear(); cache.set(id, M.rentalPhoto(id).then(d => { if (!/^\/9j\/[A-Za-z0-9+/=]+$/.test(d.data)) throw new Error(); return "data:image/jpeg;base64," + d.data; })); cache.get(id).catch(() => cache.delete(id)); }
  return cache.get(id);
}
const shots = (M, ids, alt) => ids.length ? h("div", {cls: "photos rec"}, ids.map((id, i) => { const img = h("img", {alt: `${alt}, photo ${i + 1}`, width: 150, height: 150}); photo(M, id).then(u => { img.src = u; }, () => img.replaceWith(h("span", {cls: "muted small", text: "Photo not available"}))); return h("button", {type: "button", cls: "shot", "aria-label": `Open ${alt.toLowerCase()} photo ${i + 1}`, on: {click: () => big(img)}}, img); })) : null;
function big(img) {
  if (!img.src) return;
  const d = h("dialog", {cls: "bigshot", "aria-label": img.alt}, h("img", {src: img.src, alt: img.alt}), h("button", {type: "button", cls: "btn ghost", on: {click: () => d.close()}}, "Close"));
  d.addEventListener("close", () => d.remove()); d.addEventListener("click", e => { if (e.target === d) d.close(); }); document.body.append(d); d.showModal();
}

// Up to four photos, made small on the phone first. That also drops where they were taken.
function picker(label) {
  const list = [], row = h("div", {cls: "photos"}), inp = h("input", {type: "file", accept: "image/*", multiple: true, cls: "sr"});
  const add = h("label", {cls: "btn ghost pick"}, `📷 ${label}`, inp), draw = () => { add.hidden = list.length >= 4; row.replaceChildren(...list.map((u, i) => h("div", {cls: "ph"}, h("img", {src: u, alt: `Photo ${i + 1}`}), h("button", {type: "button", "aria-label": `Remove photo ${i + 1}`, on: {click: () => { list.splice(i, 1); draw(); }}}, "✕")))); };
  inp.addEventListener("change", async () => {
    const fs = [...inp.files]; inp.value = ""; if (list.length + fs.length > 4) toast("Up to 4 photos.");
    for (const f of fs) { if (list.length >= 4) break; try { list.push(await shrinkPhoto(f)); } catch (e) { toast(e.message); } } draw();
  });
  return {el: h("div", {}, add, row), get: () => list.map(u => u.split(",")[1])};
}
let seq = 0;
const field = (label, el, hint) => { el.id ||= "rf" + ++seq; return h("div", {cls: "f"}, h("label", {for: el.id, text: label}), el, hint ? h("p", {cls: "hint", text: hint}) : null); };
const area = (ph) => h("textarea", {rows: 3, maxlength: 600, placeholder: ph}), num = v => h("input", {type: "text", inputmode: "decimal", maxlength: 12, value: v ?? null}), val = el => el.value.replace(/[,\s₹$€£]/g, "");

/** Draws the record card. ctx: {M, thread, act(body) -> Promise, report(box, stepId)} */
export function rentalCard(d, {M, myName, act, report}) {
  const r = d.rental, them = d.thread.with, owner = d.thread.role === "selling", O = owner ? "You" : them, R = owner ? them : "You";
  const btn = (text, body, cls = "btn", done) => h("button", {type: "button", cls, on: {click: ev => once(ev.currentTarget, async () => { try { await act(typeof body === "function" ? body() : body); if (done) toast(done); } catch (e) { toast(e.message); } })}}, text);
  const kids = [], say = (...t) => kids.push(...t.map(x => typeof x === "string" ? h("p", {text: x}) : x));
  // A form that opens under a button. It stays open while messages refresh, because the card is only redrawn when the record changes.
  const form = (title, cls, ...inside) => { const box = h("details", {cls: "form " + (cls || "")}, h("summary", {text: title}), ...inside); return box; };

  const handover = again => {
    const pics = picker("Add photos of it"), note = area("Works well. One scratch on the handle. Case and 12 bits."), dep = num(), end = h("input", {type: "date", min: today()});
    return form(again || "Fill in the handover record", "main", h("p", {cls: "small muted", text: `Do this together when it changes hands. ${them} checks it, and then neither of you can change it.`}),
      pics.el, field("What condition is it in?", note, "Say what works, what's scratched and what comes with it."), field("Deposit", dep, "Type 0 if there's none. It's paid between the two of you, not to ListHawk."), field("It comes back on", end),
      btn(`Send it to ${them} to check`, () => { if (!pics.get().length && note.value.trim().length < 5) throw new Error("Add a photo, or say what condition it's in."); if (val(dep) === "") throw new Error("Type the deposit. It can be 0."); if (!goodDate(end.value)) throw new Error("Pick the day it comes back."); return {do: "handover", photos: pics.get(), note: note.value, deposit: val(dep), ends: end.value}; }, "btn", "Sent. They can check it now."));
  };
  const amountBox = (first) => {
    const amt = num(first), out = h("p", {cls: "outcome", "aria-live": "polite"}), show = () => { const n = Number(val(amt)); out.textContent = val(amt) !== "" && Number.isFinite(n) && n >= 0 ? outcome(r, n, O, R) : ""; };
    amt.addEventListener("input", show); show(); return {amt, el: h("div", {}, field(owner ? "How much is fair for you to keep?" : `How much is fair for ${them} to keep?`, amt, "Think of the repair cost, or what it was worth that day, not the price of a new one."), out), set: n => { amt.value = String(n); show(); }};
  };
  const problem = () => {
    const why = h("select", {}, h("option", {value: "", text: "Pick one"}), REASONS.filter(x => owner ? x[0] !== "deposit" : !["late", "missing", "parts"].includes(x[0])).map(x => h("option", {value: x[0], text: !owner && x[0] === "damaged" ? "We don't agree about damage" : x[1]}))), note = area("The chuck doesn't grip any more. The repair shop says ₹400."), pics = picker("Add photos or the repair bill"), a = amountBox();
    return form("There's a problem", "", field("What went wrong?", why), field("What happened?", note), pics.el, a.el,
      btn(`Send it to ${them}`, () => { if (!why.value) throw new Error("Pick what went wrong."); if (note.value.trim().length < 5) throw new Error("Say what happened, in a sentence or two."); if (val(a.amt) === "") throw new Error("Type an amount. It can be 0."); return {do: "problem", reason: why.value, note: note.value, photos: pics.get(), amount: val(a.amt)}; }, "btn", `Sent. ${them} can agree or suggest another amount.`));
  };
  const record = () => h("button", {type: "button", cls: "btn ghost", on: {click: ev => once(ev.currentTarget, async () => { try { download(`rental-record-${r.ends}.html`, await recordFile(M, d, r, O, R, myName), "text/html"); toast("Saved. Open it to read or print it."); } catch { toast("The record couldn't be saved. Check your connection and try again."); } })}}, "Download the record");

  const S = r && r.status;
  if (!r || S === "cancelled") {
    const no = r && r.steps.at(-1);
    if (no && no.note) say(h("p", {}, h("b", {text: no.mine ? "You didn't agree: " : `${them} didn't agree: `}), no.note));
    say(h("p", {cls: "small", text: "Take photos together at handover and again at return. If something goes wrong, you both have the same record to settle it with."}), handover(no ? "Fill in the handover again" : ""));
  } else if (S === "handover") {
    if (r.lastMine) { say(`Waiting for ${them} to check it.`); const b = h("button", {type: "button", cls: "btn text"}); twoTap(b, "Take it back", "Tap again to take it back", async () => { try { await act({do: "wrong"}); } catch (e) { toast(e.message); } }); say(b); }
    else { const why = area("There are only 9 bits, not 12."); say(h("p", {}, h("b", {text: `${them} filled in the handover. Is it right?`})), h("p", {cls: "small", text: "Look at the photos, the condition, the deposit and the day below. Once you say yes, neither of you can change it."}), btn("Yes, it's right", {do: "right"}, "btn", "Agreed. You both have the record."), form("No, something isn't right", "", field("What isn't right?", why), btn("Send it back", () => ({do: "wrong", note: why.value}), "btn"))); }
  } else if (S === "out") {
    const late = r.ends < today();
    say(h("p", {}, h("b", {text: owner ? `${them} has it. ` : "You have it. "}), late ? `It was due back on ${day(r.ends)}.` : r.ends === today() ? "It comes back today." : `It comes back on ${day(r.ends)}.`));
    const pics = picker("Add photos of it now"), note = area("Came back clean. Everything is in the case."), first = r.steps.find(s => s.kind === "handover");
    say(form("It's coming back: fill in the return", "main", first && first.photos.length ? h("div", {}, h("p", {cls: "small", text: "At handover it looked like this. Take the same photos again."}), shots(M, first.photos, "At handover")) : null, pics.el, field("What condition is it in now?", note),
      btn(`Send it to ${them} to check`, () => ({do: "return", photos: pics.get(), note: note.value}), "btn", "Sent. They can check it now.")), problem());
  } else if (S === "return") {
    if (r.lastMine) say(`Waiting for ${them} to check the return.`, problem());
    else { const b = h("button", {type: "button", cls: "btn"}); twoTap(b, "All fine", owner && r.deposit ? `Tap again: the whole ${cash(r, r.deposit)} goes back` : "Tap again: all fine", async () => { try { await act({do: "right"}); } catch (e) { toast(e.message); } });
      say(h("p", {}, h("b", {text: `${them} filled in the return. Is all fine?`})), h("p", {cls: "small", text: owner ? "Check it before you tap. All fine means the whole deposit goes back." : "Check what they wrote and the photos below."}), b, problem()); }
  } else if (S === "problem") {
    const offers = r.steps.filter(s => s.kind === "problem" || s.kind === "offer"), mine = offers.filter(s => s.mine).at(-1), his = offers.filter(s => !s.mine).at(-1);
    say(h("p", {}, h("b", {text: `${reasonText(r.reason)}. `}), r.lastMine ? `Waiting for ${them} to answer.` : `${them} suggests:`), h("p", {cls: "outcome", text: outcome(r, r.amount, O, R)}));
    if (!r.lastMine) { const b = h("button", {type: "button", cls: "btn"}); twoTap(b, "Agree", "Tap again to agree. It can't be changed", async () => { try { await act({do: "agree"}); toast("Agreed. You both have the record."); } catch (e) { toast(e.message); } }); say(b); }
    const a = amountBox(), note = area("It was already loose at handover. See photo 2."), pics = picker("Add photos"), half = mine && his && Math.round((mine.amount + his.amount) / 2 * (r.currency === "JPY" ? 1 : 100)) / (r.currency === "JPY" ? 1 : 100);
    say(form(r.lastMine ? "Change my amount" : "Suggest another amount", "", half != null && half !== r.amount && mine.amount !== his.amount ? h("button", {type: "button", cls: "chip", on: {click: () => a.set(half)}}, `Meet halfway: ${cash(r, half)}`) : null, a.el, field("Why? (optional)", note), pics.el,
      btn("Send this amount", () => { if (val(a.amt) === "") throw new Error("Type an amount. It can be 0."); return {do: "offer", amount: val(a.amt), note: note.value, photos: pics.get()}; }, "btn", `Sent to ${them}.`)),
      h("details", {cls: "form"}, h("summary", {text: "We can't agree"}), h("ul", {cls: "tips"}, h("li", {text: "Meet and look at it together, or ask one person you both trust to look at the photos."}), h("li", {text: "Get a repair shop to write down the cost."}), h("li", {text: "Still stuck? Download the record. You can show it to a mediator or the small claims or local court office where you live."}), h("li", {text: "For theft, threats or fraud, go to the police. In India, the cybercrime helpline for online fraud is 1930."})), h("p", {cls: "small muted", text: "ListHawk doesn't decide who is right, and this isn't legal advice."})));
  } else {
    say(h("p", {}, h("b", {text: S === "settled" ? "You both agreed. " : "It came back fine. "}), outcome(r, r.amount, O, R)));
    const who = r.receiver === "owner" ? O : r.receiver === "renter" ? R : "";
    if (r.paid) say(h("p", {cls: "good", text: `${who} got the money. All done.`}));
    else if (who === "You") say(h("p", {cls: "small", text: "Tap this once the money has reached you."}), btn("I got the money", {do: "got"}, "btn", "All done."));
    else if (who) say(h("p", {cls: "small", text: `Pay ${who} directly. ${who} taps "I got the money" when it arrives.`}));
  }
  if (r && r.otherGone) { kids.length = 0; say(`${them === "Deleted account" ? "The other person" : them} deleted their account. This record stays here for you${["done", "settled"].includes(S) ? "" : ", but it can't be changed any more"}. Download it if you need it.`); if (r.receiver === (owner ? "owner" : "renter") && !r.paid) say(btn("I got the money", {do: "got"})); }

  const seen = r && S !== "cancelled";
  const steps = seen ? h("details", {cls: "steps", open: ["handover", "return", "problem"].includes(S) && !r.lastMine}, h("summary", {text: `See the record (${r.steps.length})`}), h("p", {cls: "small"}, `Deposit ${cash(r, r.deposit)} · back on ${day(r.ends)}`), compare(M, r), h("ol", {}, r.steps.map(s => stepView(M, r, s, them, O, R, report)))) : null;
  const old = (d.earlier || []).length ? h("p", {cls: "small muted"}, "Earlier rentals: ", d.earlier.map((e, i) => [i ? ", " : "", h("button", {type: "button", cls: "mini", on: {click: async () => download(`rental-record-${e.ends}.html`, await recordFile(M, d, e, O, R, myName), "text/html")}}, day(e.ends))])) : null;
  // Once chatting has just begun there may be no deal yet, so the record stays folded until it's in use.
  const inside = [...kids, steps, seen ? record() : null, old].filter(Boolean);
  return r && S !== "cancelled" && !(r.paid || (["done", "settled"].includes(S) && !r.receiver))
    ? h("div", {cls: "card rental"}, h("h2", {text: "🤝 Rental record"}), ...inside, form0())
    : h("details", {cls: "card rental", open: !!r && S === "cancelled"}, h("summary", {text: r && S !== "cancelled" ? "🤝 Rental record: all done" : "🤝 Rental record: protect the deposit"}), ...inside, seen ? handover("Renting it again? Fill in a new handover") : null);
  function form0() { return ["done", "settled"].includes(S) ? handover("Renting it again? Fill in a new handover") : null; }
}

// Handover and return photos next to each other, so a difference is easy to see.
function compare(M, r) {
  const a = r.steps.find(s => s.kind === "handover")?.photos || [], b = r.steps.filter(s => ["return", "problem"].includes(s.kind)).flatMap(s => s.photos).slice(0, 4);
  return a.length && b.length ? h("div", {cls: "compare"}, h("div", {}, h("b", {text: "At handover"}), shots(M, a, "At handover")), h("div", {}, h("b", {text: "At return"}), shots(M, b, "At return"))) : null;
}
function stepView(M, r, s, them, O, R, report) {
  const box = h("div");
  return h("li", {}, h("b", {text: TITLE[s.kind] || s.kind}), h("span", {cls: "muted small", text: ` · ${s.mine ? "You" : them} · ${when(s.created)}`}),
    s.kind === "problem" ? h("p", {text: reasonText(s.reason)}) : null, s.hidden ? h("p", {cls: "muted", text: "Hidden while a report is checked."}) : s.note ? h("p", {cls: "said", text: s.note}) : null,
    ["problem", "offer", "agree"].includes(s.kind) ? h("p", {cls: "small", text: outcome(r, s.amount, O, R)}) : null, shots(M, s.photos, TITLE[s.kind]),
    !s.mine && !s.hidden && (s.note || s.photos.length) ? h("button", {type: "button", cls: "mini", on: {click: () => report(box, s.id)}}, "Report") : null, box);
}

// One file with the words, the times and the photos inside it. It opens in any browser and prints.
async function recordFile(M, d, r, O, R, myName) {
  const e = t => String(t ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), me = x => x === "You" ? myName || "The person who downloaded this" : x, name = by => me(by === "owner" ? O : R), out = [];
  for (const s of r.steps) {
    const pics = await Promise.all(s.photos.map(p => photo(M, p)));
    out.push(`<li><h2>${e(TITLE[s.kind] || s.kind)}</h2><p class="m">${e(name(s.by))} (${s.by}) · ${e(when(s.created))} · ${new Date(s.created).toISOString()}</p>${s.kind === "problem" ? `<p>${e(reasonText(s.reason))}</p>` : ""}${s.hidden ? "<p>Hidden while a report is checked.</p>" : s.note ? `<p class="n">${e(s.note)}</p>` : ""}${["problem", "offer", "agree"].includes(s.kind) ? `<p>${e(outcome(r, s.amount, "The owner", "the renter"))}</p>` : ""}<div>${pics.map(u => `<img src="${u}" alt="">`).join("")}</div></li>`);
  }
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline'"><title>Rental record</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#111}h1{font-size:26px}h2{font-size:18px;margin:0}ol{padding-left:22px}li{margin:0 0 22px;break-inside:avoid}.m{color:#555;margin:0 0 6px;font-size:14px}.n{white-space:pre-wrap;overflow-wrap:anywhere}img{width:230px;max-width:48%;margin:0 8px 8px 0;border:1px solid #ccc}</style>
<h1>Rental record: ${e(d.thread.title)}</h1><p>Owner: ${e(me(O))}<br>Renter: ${e(me(R))}<br>Deposit: ${e(cash(r, r.deposit))}<br>Comes back on: ${e(day(r.ends))}${["done", "settled"].includes(r.status) ? `<br><b>Result: ${e(outcome(r, r.amount, "The owner", "the renter"))}</b>${r.paid ? " The money was received." : ""}` : "<br><b>Not settled yet.</b>"}</p><ol>${out.join("")}</ol>
<p class="m">Saved from ListHawk on ${e(when(Date.now()))}. ListHawk recorded the time of each step, and steps can't be changed afterwards in ListHawk. This file is a copy: check it against the record in the app. ListHawk didn't inspect the item or decide who is right.</p></html>`;
}
