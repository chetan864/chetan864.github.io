// Small page helpers shared by the ListHawk screens. Text always goes in with textContent, never as HTML.
export const $ = id => document.getElementById(id);

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "on") for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === "text") el.textContent = v;
    else if (k === "cls") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

let toastTimer;
export function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  const ta = h("textarea", {readonly: true, cls: "sr"}); ta.value = text; document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove(); return ok;
}

export function ago(ts, now = Date.now()) {
  const m = Math.max(0, Math.round((now - ts) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} h ago`;
  const d = Math.round(hr / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

export function download(name, text, type = "application/json") {
  const blob = new Blob([text], {type});
  const a = h("a", {href: URL.createObjectURL(blob), download: name});
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// A button that needs two taps, so one slip doesn't delete anything.
export function twoTap(btn, label, armedLabel, onConfirm) {
  let timer;
  btn.textContent = label;
  btn.addEventListener("click", async () => {
    if (!btn.classList.contains("armed")) {
      btn.classList.add("armed"); btn.textContent = armedLabel;
      clearTimeout(timer); timer = setTimeout(() => { btn.classList.remove("armed"); btn.textContent = label; }, 5000);
      return;
    }
    clearTimeout(timer); btn.classList.remove("armed"); btn.textContent = label;
    await onConfirm();
  });
}

// Makes a photo small and saves it afresh as a JPEG, which also drops hidden details such as where it was taken.
export async function shrinkPhoto(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error("Pick a photo.");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch { throw new Error("That photo can't be opened. Try a JPG or PNG."); }
    for (const [side, q] of [[1000, .75], [900, .6], [700, .55], [500, .5]]) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      const data = c.toDataURL("image/jpeg", q);
      if (data.length < 280000) return data;
    }
    throw new Error("That photo is too big.");
  } finally { URL.revokeObjectURL(url); }
}

export const VIDEO_SECONDS = 10;
const VIDEO_TYPES = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp8", "video/webm"];
export const canShrinkVideo = () => typeof MediaRecorder !== "undefined" && !!HTMLCanvasElement.prototype.captureStream && VIDEO_TYPES.some(t => MediaRecorder.isTypeSupported(t));

// Records the first ten seconds afresh, small and without sound. That also drops hidden details such as where it was filmed.
export async function shrinkVideo(file, onProgress = () => {}) {
  if (!file || !/^video\//.test(file.type)) throw new Error("Pick a video.");
  const url = URL.createObjectURL(file), v = document.createElement("video");
  let timer = 0, stream;
  try {
    v.muted = true; v.playsInline = true; v.src = url;
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error("That video can't be opened. Try an MP4."));
      setTimeout(() => no(new Error("That video can't be opened. Try an MP4.")), 20000); });
    const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement("canvas");
    c.width = Math.max(2, Math.round(v.videoWidth * k / 2) * 2); c.height = Math.max(2, Math.round(v.videoHeight * k / 2) * 2);
    const x = c.getContext("2d"); x.drawImage(v, 0, 0, c.width, c.height);
    let poster = "";
    stream = c.captureStream(24);
    const parts = [], rec = new MediaRecorder(stream, {mimeType: VIDEO_TYPES.find(t => MediaRecorder.isTypeSupported(t)), videoBitsPerSecond: 800000});
    rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    const ended = new Promise((ok, no) => { rec.onstop = ok; rec.onerror = () => no(new Error("That video couldn't be made smaller.")); });
    rec.start(); await v.play();
    await new Promise(ok => { const t0 = performance.now(); timer = setInterval(() => {
      x.drawImage(v, 0, 0, c.width, c.height); if (!poster && v.currentTime > .4) poster = c.toDataURL("image/jpeg", .7); onProgress(Math.min(1, v.currentTime / Math.min(VIDEO_SECONDS, v.duration || VIDEO_SECONDS)));
      if (v.ended || v.currentTime >= VIDEO_SECONDS || performance.now() - t0 > (VIDEO_SECONDS + 5) * 1000) ok(); }, 1000 / 24); });
    clearInterval(timer); v.pause(); rec.stop(); await ended;
    const blob = new Blob(parts, {type: rec.mimeType.split(";")[0]});
    if (!blob.size) throw new Error("That video couldn't be made smaller.");
    if (blob.size > 1270000) throw new Error("That video is still too big. Try a shorter one, with less movement.");
    const b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = no; r.readAsDataURL(blob); });
    return {url: URL.createObjectURL(blob), data: b64, poster};
  } finally { clearInterval(timer); if (stream) stream.getTracks().forEach(t => t.stop()); v.removeAttribute("src"); URL.revokeObjectURL(url); }
}

// One tap, one action: the button rests until the answer is back, so a double tap can't post, send or pay twice.
export async function once(btn, fn) {
  if (btn.dataset.busy) return;
  btn.dataset.busy = "1"; btn.setAttribute("aria-busy", "true");
  try { return await fn(); } finally { delete btn.dataset.busy; btn.removeAttribute("aria-busy"); }
}

// A row of choices that works with the keyboard: Tab reaches the row, arrow keys move, and focus stays where it was after a redraw.
export function choices(box, items, current, onPick, cls = "chip") {
  const had = box.contains(document.activeElement) ? document.activeElement.dataset.v : null;
  const any = items.some(x => x.id === current);
  box.replaceChildren(...items.map((x, i) => h("button", {type: "button", cls, role: "radio", "data-v": x.id, "aria-checked": String(x.id === current),
    tabindex: x.id === current || (!any && !i) ? "0" : "-1", on: {click: () => onPick(x.id)}}, x.icon ? h("span", {"aria-hidden": "true", text: x.icon}) : null, x.icon && cls === "chip" ? " " : null, x.label)));
  if (had != null) [...box.children].find(b => b.dataset.v === had)?.focus({preventScroll: true});
  if (!box.dataset.keys) {
    box.dataset.keys = "1";
    box.addEventListener("keydown", e => {
      const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
      const all = [...box.children], i = all.indexOf(document.activeElement);
      if (!step || i < 0) return;
      e.preventDefault(); all[i].tabIndex = -1;
      const next = all[(i + step + all.length) % all.length]; next.tabIndex = 0; next.focus();
    });
  }
}
