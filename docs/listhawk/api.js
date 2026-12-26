// ListHawk marketplace client: talks to the ListHawk server and to Google sign-in.
// Off until config.json has the server address, the Google client ID and the grievance contact.
const SESSION_KEY = "listhawk.session";

export class Market {
  constructor(cfg = {}, fetchFn = (...a) => fetch(...a)) {
    this.base = String(cfg.apiBase || "").replace(/\/+$/, "");
    this.clientId = String(cfg.googleClientId || "");
    this.grievance = {name: String(cfg.grievanceName || ""), email: String(cfg.grievanceEmail || "")};
    this.fetch = fetchFn;
    try { this.token = localStorage.getItem(SESSION_KEY) || ""; } catch { this.token = ""; }
    this.me = null;
  }
  get on() {
    return /^https:\/\/[^/]+$/.test(this.base) && this.googleOn
      && this.grievance.name.length > 1 && /@/.test(this.grievance.email);
  }
  get googleOn() { return /\.apps\.googleusercontent\.com$/.test(this.clientId);
  }
  get signedIn() { return !!this.token; }
  setToken(t) {
    this.token = t || "";
    try { if (t) localStorage.setItem(SESSION_KEY, t); else localStorage.removeItem(SESSION_KEY); } catch { /* storage blocked */ }
  }
  async call(method, path, body) {
    const headers = {};
    if (body) headers["Content-Type"] = "application/json";
    if (this.token) headers.Authorization = "Bearer " + this.token;
    let r;
    try {
      r = await this.fetch(this.base + path, {method, headers, body: body ? JSON.stringify(body) : undefined,
        credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store"});
    } catch { throw new Error("ListHawk can't reach its server. Check your internet connection."); }
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && this.token) { this.setToken(""); this.me = null; }
    if (!r.ok) { const e = new Error(data.error || "That didn't work. Try again."); e.status = r.status; throw e; }
    return data;
  }
  async signIn(credential) {
    const d = await this.call("POST", "/auth/google", {credential});
    this.setToken(d.token);
    return d;
  }
  async refreshMe() { this.me = this.token ? await this.call("GET", "/me") : null; return this.me; }
  signOut() { this.setToken(""); this.me = null; try { globalThis.google?.accounts?.id?.disableAutoSelect(); } catch { /* not loaded */ } }
  saveProfile(p) { return this.call("POST", "/me", p); }
  deleteAccount() { return this.call("DELETE", "/me"); }
  exportData() { return this.call("GET", "/me/export"); }
  browse({city, q, cat, kind, before}) {
    const p = new URLSearchParams({city});
    if (q) p.set("q", q);
    if (cat) p.set("cat", cat);
    if (kind) p.set("kind", kind);
    if (before) p.set("before", before);
    return this.call("GET", "/listings?" + p);
  }
  listing(id) { return this.call("GET", "/listings/" + encodeURIComponent(id)); }
  post(l) { return this.call("POST", "/listings", l); }
  update(id, change) { return this.call("PATCH", "/listings/" + encodeURIComponent(id), change); }
  remove(id) { return this.call("DELETE", "/listings/" + encodeURIComponent(id)); }
  myListings() { return this.call("GET", "/my/listings"); }
  startThread(listingId, body) { return this.call("POST", "/threads", {listingId, body}); }
  threads() { return this.call("GET", "/threads"); }
  thread(id) { return this.call("GET", "/threads/" + encodeURIComponent(id)); }
  addPhoto(id, jpeg) { return this.call("POST", "/listings/" + encodeURIComponent(id) + "/photos", {jpeg}); }
  addVideo(id, data) { return this.call("POST", "/listings/" + encodeURIComponent(id) + "/video", {data}); }
  // Returns a video as something the page can play. Only the two kinds ListHawk makes are accepted.
  async video(path) {
    if (!/^\/videos\/[a-f0-9]{24}$/.test(path)) throw new Error("This video isn't available any more.");
    const d = await this.call("GET", path);
    if (!["video/mp4", "video/webm"].includes(d.type)) throw new Error("This video can't be played.");
    return new Blob([Uint8Array.from(atob(d.data), c => c.charCodeAt(0))], {type: d.type});
  }
  // Photos come from the ListHawk server only; anything else in a listing isn't loaded.
  photoUrl(p) { return /^\/photos\/[a-f0-9]{24}$/.test(p) ? this.base + p : /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p) ? p : ""; }
  removeMedia(path) { return this.call("DELETE", path); }
  blocked() { return this.call("GET", "/blocks"); }
  unblock(id) { return this.call("DELETE", "/blocks/" + encodeURIComponent(id)); }
  sharePhone(id, phone) { return this.call("POST", "/threads/" + encodeURIComponent(id), {phone}); }
  rentalStep(id, body) { return this.call("POST", "/threads/" + encodeURIComponent(id) + "/rental", body); }
  rentalPhoto(id) { return this.call("GET", "/rental-photos/" + encodeURIComponent(id)); }
  send(id, body) { return this.call("POST", "/threads/" + encodeURIComponent(id), {body}); }
  report(type, id, reason, note) { return this.call("POST", "/reports", {type, id, reason, note}); }
  block(userId) { return this.call("POST", "/blocks", {userId}); }
  plans() { return this.call("GET", "/plans"); }
  checkout(kind, listingId) { return this.call("POST", "/checkout", {kind, listingId}); }
  proBoost(id) { return this.call("POST", "/listings/" + encodeURIComponent(id) + "/boost", {}); }
  billing() { return this.call("POST", "/me/billing", {}); }
  shop(id) { return this.call("GET", "/shops/" + encodeURIComponent(id)); }
  queue() { return this.call("GET", "/admin/queue"); }
  act(type, id, action, note) { return this.call("POST", "/admin/act", {type, id, action, note}); }
}

// Paddle's checkout (the payment page) is only loaded when someone taps a paid option, or outside India and the USA to show a price in their own currency. ListHawk never sees card or UPI details.
let paddleLoading = null, paddleEvents = () => {};
export function loadPaddle(env, token, onEvent) {
  if (onEvent) paddleEvents = onEvent;
  if (globalThis.Paddle?.Initialized) return Promise.resolve(globalThis.Paddle);
  if (!paddleLoading) paddleLoading = new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "https://cdn.paddle.com/paddle/v2/paddle.js"; s.async = true;
    s.onload = () => {
      try {
        if (env === "sandbox") Paddle.Environment.set("sandbox");
        Paddle.Initialize({token, eventCallback: e => paddleEvents(e)});
        ok(Paddle);
      } catch (e) { paddleLoading = null; no(new Error("The payment page didn't load. Try again.")); }
    };
    s.onerror = () => { paddleLoading = null; no(new Error("The payment page needs an internet connection.")); };
    document.head.append(s);
  });
  return paddleLoading;
}

// Loads Google's sign-in button into a container. Google's script is only fetched once the marketplace is on.
let gisLoading = null;
export function loadGoogle() {
  if (globalThis.google?.accounts?.id) return Promise.resolve();
  if (!gisLoading) gisLoading = new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => ok(); s.onerror = () => { gisLoading = null; no(new Error("Google sign-in needs an internet connection.")); };
    document.head.append(s);
  });
  return gisLoading;
}
export async function googleButton(el, clientId, onCredential) {
  await loadGoogle();
  google.accounts.id.initialize({client_id: clientId, auto_select: false, cancel_on_tap_outside: true, use_fedcm_for_prompt: true,
    callback: r => onCredential(r.credential)});
  google.accounts.id.renderButton(el, {theme: "outline", size: "large", text: "signin_with", shape: "pill", width: 260});
}
