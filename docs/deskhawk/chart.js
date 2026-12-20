// A small line chart on a canvas: price line, optional 50-day average, volume bars and a crosshair.
// The arrow keys move the crosshair, so the chart can be read without a mouse.
import {extent, niceTicks, sma, num} from "./core.js?b=003";

export function drawChart(canvas, bars, opts = {}) {
  // Custom properties hold light-dark() pairs, which a canvas can't read, so resolve each through a real element.
  const probe = document.createElement("span"); probe.style.display = "none"; canvas.parentNode.append(probe);
  const memo = {};
  const col = k => memo[k] ??= (probe.style.color = `var(${k})`, getComputedStyle(probe).color || "#888");
  ["--up", "--down", "--soft", "--grid", "--vol", "--accent"].forEach(col); probe.remove();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.clientWidth || 600, H = canvas.clientHeight || 320;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!bars.length) return () => {};

  const padL = 8, padR = 62, padT = 10, volH = opts.volume === false ? 0 : Math.round(H * 0.16), padB = 22;
  const plotH = H - padT - padB - volH - (volH ? 6 : 0);
  const closes = bars.map(b => b.c);
  const avg = opts.ma ? sma(closes, Math.min(50, Math.max(5, Math.floor(bars.length / 5)))) : null;
  const [lo, hi] = extent(avg ? closes.concat(avg.filter(Number.isFinite)) : closes);
  const x = i => padL + (bars.length === 1 ? 0 : i * (W - padL - padR) / (bars.length - 1));
  const y = v => padT + (hi - v) / (hi - lo) * plotH;
  const up = closes[closes.length - 1] >= closes[0];
  const line = up ? col("--up") : col("--down");

  // Grid and price labels on the right.
  ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = col("--soft"); ctx.strokeStyle = col("--grid"); ctx.lineWidth = 1;
  for (const t of niceTicks(lo, hi, 5)) {
    const yy = Math.round(y(t)) + 0.5;
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(W - padR, yy); ctx.stroke();
    ctx.fillText(num(t, t >= 1000 ? 0 : 2), W - padR + 6, yy + 4);
  }
  // Date labels along the bottom.
  const labels = Math.min(6, bars.length);
  for (let k = 0; k < labels; k++) {
    const i = Math.round(k * (bars.length - 1) / Math.max(1, labels - 1));
    const s = opts.monthly ? bars[i].t.slice(0, 7) : bars[i].t.slice(5);
    const tx = Math.min(Math.max(x(i) - 16, padL), W - padR - 34);
    ctx.fillText(bars.length > 300 ? bars[i].t.slice(0, 7) : s, tx, H - 6);
  }
  // Volume bars.
  if (volH) {
    const vmax = Math.max(...bars.map(b => b.v || 0)) || 1;
    const bw = Math.max(1, (W - padL - padR) / bars.length - 0.5);
    ctx.fillStyle = col("--vol");
    bars.forEach((b, i) => { const h = (b.v || 0) / vmax * volH; ctx.fillRect(x(i) - bw / 2, H - padB - h, bw, h); });
  }
  // Area and line.
  ctx.beginPath(); bars.forEach((b, i) => i ? ctx.lineTo(x(i), y(b.c)) : ctx.moveTo(x(i), y(b.c)));
  ctx.strokeStyle = line; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.lineTo(x(bars.length - 1), padT + plotH); ctx.lineTo(x(0), padT + plotH); ctx.closePath();
  ctx.globalAlpha = 0.09; ctx.fillStyle = line; ctx.fill(); ctx.globalAlpha = 1;
  if (avg) {
    ctx.beginPath(); let started = false;
    avg.forEach((v, i) => { if (v === null) return; started ? ctx.lineTo(x(i), y(v)) : (ctx.moveTo(x(i), y(v)), started = true); });
    ctx.strokeStyle = col("--accent"); ctx.lineWidth = 1.1; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
  }
  const base = ctx.getImageData(0, 0, canvas.width, canvas.height);

  // Crosshair: returns a function that moves it to bar i and reports that bar.
  return function cross(i) {
    ctx.putImageData(base, 0, 0);
    if (i === null || i === undefined) return null;
    i = Math.max(0, Math.min(bars.length - 1, i));
    const b = bars[i], xx = Math.round(x(i)) + 0.5, yy = Math.round(y(b.c)) + 0.5;
    ctx.strokeStyle = col("--soft"); ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + plotH); ctx.moveTo(padL, yy); ctx.lineTo(W - padR, yy); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = line; ctx.beginPath(); ctx.arc(xx, yy, 3.5, 0, 7); ctx.fill();
    return {i, bar: b};
  };
}

// Index of the bar nearest to a mouse x position.
export function barAt(canvas, n, clientX) {
  const r = canvas.getBoundingClientRect();
  const W = r.width, padL = 8, padR = 62;
  const f = (clientX - r.left - padL) / (W - padL - padR);
  return Math.max(0, Math.min(n - 1, Math.round(f * (n - 1))));
}
