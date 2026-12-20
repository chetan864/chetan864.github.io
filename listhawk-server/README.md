# ListHawk marketplace server

The ListHawk app (https://chetan864.github.io/listhawk/) works on its own for writing listings, the shortlist and the safety check.
The shared marketplace (Browse, Post on ListHawk, Messages, reports) needs this small server. It stays switched off until
`docs/listhawk/config.json` has all four values: `apiBase`, `googleClientId`, `grievanceName`, `grievanceEmail`.

Try the marketplace without any setup: https://chetan864.github.io/listhawk/?demo=1 (sample data, nothing leaves the page).

## What runs where

- **Google sign-in** checks who someone is. ListHawk keeps only a scrambled id, never the email, name or photo.
- **Cloudflare Worker** (`worker.js`, or the one-file copy `dist/listhawk-worker.js`) answers the app.
- **Cloudflare D1** (`schema.sql`) stores listings, messages, reports and blocks. A daily job deletes what has run out.
- Free plans of both are enough to start.

## Setup, step by step

### A. Google sign-in (about 10 minutes)

1. Open https://console.cloud.google.com and sign in.
2. At the top, open the project list and choose **New project**. Name it `ListHawk` and create it.
3. In the menu, open **Google Auth Platform** (it may show as **APIs & Services → OAuth consent screen**) and choose **Get started**.
   App name `ListHawk`, your support email, audience **External**, your contact email. Accepting Google's terms here is your step.
4. Under **Branding**, add the home page `https://chetan864.github.io/listhawk/`, the privacy policy
   `https://chetan864.github.io/listhawk/privacy.html` and the terms `https://chetan864.github.io/listhawk/terms.html`.
5. Under **Clients**, choose **Create client**, type **Web application**, name `ListHawk web`.
   Under **Authorized JavaScript origins** add `https://chetan864.github.io`. Create it and copy the **Client ID**
   (it ends in `.apps.googleusercontent.com`).
6. Under **Audience**, choose **Publish app** so anyone can sign in. ListHawk only asks for the basic sign-in, so
   Google doesn't need to review it.

### B. Cloudflare server (about 15 minutes)

1. Make a free account at https://dash.cloudflare.com/sign-up and confirm your email. Creating the account is your step.
2. Database: open **Storage & Databases → D1 SQL Database → Create**, name it `listhawk`. Open it, go to **Console**,
   paste everything in `schema.sql` and run it.
3. Server: open **Workers & Pages → Create → Create Worker** (start from "Hello World"), name it `listhawk-api`, and deploy.
   Then **Edit code**, replace all the code with `dist/listhawk-worker.js`, and **Deploy** again.
4. In the Worker's **Settings → Bindings**, add a **D1 database** binding with variable name `DB` and pick `listhawk`.
5. In **Settings → Variables and Secrets**, add three text variables:
   - `GOOGLE_CLIENT_ID` = the Client ID from step A5
   - `ALLOWED_ORIGIN` = `https://chetan864.github.io`
   - `ADMIN_EMAILS` = the Google email that should see the review queue
   The server makes its own secret keys the first time it starts and keeps them in the database.
6. In **Settings → Trigger events**, add a **Cron trigger** `30 21 * * *` (daily clean-up at 3:00 AM India time).
7. Copy the Worker's address, like `https://listhawk-api.yourname.workers.dev`. Opening `…/health` should show `{"ok":true}`.

### C. Grievance officer

India's IT Rules ask every platform that hosts other people's posts to publish a grievance officer's name and contact.
Decide whose name and which email to publish.

### D. Switch it on

Put the four values in `docs/listhawk/config.json` (or send them to Claude to do it):

```json
{
  "apiBase": "https://listhawk-api.yourname.workers.dev",
  "googleClientId": "1234-abc.apps.googleusercontent.com",
  "grievanceName": "Your name",
  "grievanceEmail": "you@example.com"
}
```

The app's security rules already allow any `*.workers.dev` address. A custom domain needs a one-line change to the
`Content-Security-Policy` in `docs/listhawk/index.html`.

## What the server keeps, and for how long

| Data | Kept |
|---|---|
| Account: scrambled id, nickname, city, dates | until deleted, or 12 months without use |
| Listings | 30 days (renewable), then 7 more days |
| Conversations | 90 days after the last message |
| Closed reports | 180 days |
| Moderation record | 1 year |
| Record of a deleted account, posts removed for breaking rules | 180 days (IT Rules) |

Phone numbers, emails, UPI ids, card and ID numbers are hidden in every listing and message. No text goes to an AI model.

## Tests

`node --test` on the files in `/mnt/project-files/listhawk/tests/` (server, app logic, and a full app walk-through in jsdom).
