# ListHawk marketplace server

The ListHawk app (https://chetan864.github.io/listhawk/) works on its own for writing listings, the shortlist and the safety check.
The shared marketplace (Browse, Post on ListHawk, Messages, reports) needs this small server. It stays switched off until
`docs/listhawk/config.json` has `apiBase`, `grievanceName`, `grievanceEmail`, and at least one way to sign in:
`googleClientId`, or `"phoneSignIn": true` (a code texted to an Indian mobile number).

Try the marketplace without any setup: https://chetan864.github.io/listhawk/?demo=1 (sample data, nothing leaves the page).

## What runs where

- **Google sign-in** checks who someone is. ListHawk keeps only a scrambled id, never the email, name or photo.
- **Phone sign-in** (optional) texts a 6-digit code to an Indian mobile number through MSG91 or Twilio. ListHawk keeps
  only a scrambled id, never the number. Limits: 30 seconds between codes, 10 a day per number, 20 an hour per network,
  5 wrong tries per code, codes run out after 10 minutes.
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

### C2. Phone sign-in (optional; pick one provider)

Any company sending texts to Indian numbers must be registered on DLT (TRAI's rule). Option 1 is the reliable one for India.

**Option 1: MSG91 with your own DLT registration (recommended; a few working days)**
1. Register as a **Principal Entity** on a DLT portal (for example Jio TrueConnect, Airtel or Vi). You need your company PAN,
   a Certificate of Incorporation or GST certificate, and a signed authorization letter. The fee is about ₹5,900, one time.
   Registering and paying are your steps.
2. On the DLT portal, register a **Header** (sender ID, 6 letters, like `LSTHWK`) of type **Service Implicit**.
3. Register a **Content template** of type **Service Implicit**:
   `{#var#} is your ListHawk sign-in code. It expires in 10 minutes. Don't share it with anyone.`
4. Make an MSG91 account (your step), add your DLT Entity ID, the header and the approved template, and bind MSG91's
   telemarketer ID on the DLT portal as MSG91's guide says.
5. In MSG91, create a **Flow** (SMS template) with the same text, using the variable `##otp##` for the code. Copy its
   **Template ID** and your **Auth key**.
6. In the Worker's **Settings → Variables and Secrets**, add:
   - `PHONE_PROVIDER` = `msg91`
   - `MSG91_AUTH_KEY` = your auth key (as a **Secret**)
   - `MSG91_TEMPLATE_ID` = the template ID

**Option 2: Twilio international route (no DLT, faster to try, delivery to India is less reliable)**
1. Make a Twilio account and buy a number or a Messaging Service (your steps; this costs money per text).
2. In the Worker's variables, add `PHONE_PROVIDER` = `twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` (as a **Secret**),
   and either `TWILIO_FROM` (your Twilio number) or `TWILIO_MESSAGING_SERVICE_SID`.

Optionally add `ADMIN_PHONES` = your 10-digit mobile number, so signing in with it opens the review queue.
Then set `"phoneSignIn": true` in `config.json` (step D). Test once with your own number before you announce it.

### C. Grievance officer

India's IT Rules ask every platform that hosts other people's posts to publish a grievance officer's name and contact.
Decide whose name and which email to publish.

### D. Switch it on

Put the values in `docs/listhawk/config.json` (or send them to Claude to do it). Leave `googleClientId` empty if you
use only phone sign-in, and set `phoneSignIn` to `false` if you use only Google:

```json
{
  "apiBase": "https://listhawk-api.yourname.workers.dev",
  "googleClientId": "1234-abc.apps.googleusercontent.com",
  "grievanceName": "Your name",
  "grievanceEmail": "you@example.com",
  "phoneSignIn": false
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
| Sign-in code records (scrambled code, counts, scrambled network id) | deleted within a day |

Phone numbers, emails, UPI ids, card and ID numbers are hidden in every listing and message. No text goes to an AI model.

## Tests

`node --test` on the files in `/mnt/project-files/listhawk/tests/` (server, app logic, and a full app walk-through in jsdom).
