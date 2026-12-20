// Optional "Back up with Google". Off until the owner adds a Google client ID and a backup server
// address to config.json. Google's sign-in gives a short-lived ID token; LearnHawk sends it with each
// save, restore or delete, and the server checks it. The token is kept in memory only.
export class Backup {
  constructor(cfg, fetchFn = (...a) => fetch(...a)) {
    this.clientId = String(cfg.google_client_id || "");
    this.url = String(cfg.backup_url || "").replace(/\/+$/, "");
    this.fetch = fetchFn;
    this.credential = null;
  }
  get on() { return /\.apps\.googleusercontent\.com$/.test(this.clientId) && /^https:\/\//.test(this.url); }
  signedIn() { return !!this.credential; }
  async call(path, extra = {}) {
    if (!this.credential) throw new Error("Sign in with Google first");
    const r = await this.fetch(this.url + path, {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({credential: this.credential, ...extra}), credentials: "omit", referrerPolicy: "no-referrer"});
    const data = await r.json().catch(() => ({}));
    if (r.status === 401) { this.credential = null; throw new Error("Your Google sign-in ran out. Sign in again."); }
    if (!r.ok) throw new Error(data.error || "The backup did not work. Try again.");
    return data;
  }
  save(data) { return this.call("/save", {data}); }
  load() { return this.call("/load"); }
  remove() { return this.call("/delete"); }
}
