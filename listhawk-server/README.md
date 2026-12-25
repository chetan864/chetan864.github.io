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

### E. Paid extras with Paddle (optional, off until every value is set)

ListHawk stays free for ordinary use: browse, post up to 5 listings at once, messages, reports. The paid extras are:

| Extra | Price (incl. tax) | Paddle price type |
|---|---|---|
| Boost to top | $2.99, India ₹149 | one-time |
| Featured for 7 days | $3.99, India ₹199 | one-time |
| Featured for 30 days | $9.99, India ₹499 | one-time |
| Rent listing for 90 days | $3.99, India ₹199 | one-time |
| Rent listing for a year | $9.99, India ₹599 | one-time |
| ListHawk Pro, monthly | $9.99 a month, India ₹499 | recurring, monthly, no trial |
| ListHawk Pro, yearly | $99 a year, India ₹4,999 | recurring, yearly, no trial |

Pro: up to 50 listings at once, 4 boosts a month, Pro seller badge, a shop page, view and chat counts.
Paddle may ask to review ListHawk before you can sell; ListHawk sells only these extras, never the goods people list.

1. In Paddle (the same account as the other Hawks), open **Catalog → Products → New product**. Make **ListHawk rent listing**,
   **ListHawk Featured**, **ListHawk Boost** (one price) and **ListHawk Pro** (tax category: standard digital goods).
   Add the dollar price as the base price, and the rupee price under **Set local prices by country → India**, with tax **included in the price**. The others get two prices each. Set the maximum quantity to 1.
   Paddle's smallest charge is ₹60, and its standard fee is 5% + 50¢ a sale, so very low prices leave little.
   Copy each price id (starts with `pri_`).
2. **Developer tools → Authentication**: make a **client-side token** (starts with `live_`) named ListHawk web.
   For ListHawk Pro, also make an **API key** with write access to customer portal sessions and subscriptions. Without it Pro stays
   off, because deleting or closing an account must cancel the subscription. The other extras work without it.
3. **Developer tools → Notifications → New destination**: URL `https://listhawk-api.yourname.workers.dev/paddle/webhook`,
   events `transaction.completed`, `adjustment.created`, `adjustment.updated`, `subscription.resumed`, `subscription.activated`, `subscription.updated`, `subscription.past_due`,
   `subscription.paused`, `subscription.canceled`. Copy its **secret key** (starts with `pdl_ntfset_`).
4. **Checkout → Website approval**: make sure `chetan864.github.io` is approved (it is for the other Hawks).
5. In the Worker's **Settings → Variables and Secrets**, add:
   - `PADDLE_CLIENT_TOKEN`, `PADDLE_PRICE_BOOST`, `PADDLE_PRICE_FEATURE7`, `PADDLE_PRICE_FEATURE30`,
     `PADDLE_PRICE_RENT90`, `PADDLE_PRICE_RENT365`,
     `PADDLE_PRICE_PRO_MONTH`, `PADDLE_PRICE_PRO_YEAR` as text
   - `PADDLE_WEBHOOK_SECRET` and (optional) `PADDLE_API_KEY` as **Secrets**
   - to test with Paddle's sandbox first, use sandbox values and add `PADDLE_ENV` = `sandbox`
6. Each option shows as soon as its price is set. Open ListHawk, sign in, and check that a rent listing under Mine shows
   **Keep it up longer**. Refunds and other payments that need you show under Mine as **Payments to look at**.

### Updating a server that is already running

Run the new `CREATE TABLE IF NOT EXISTS` lines of `schema.sql` in the D1 console first (running the whole file again is safe),
then paste the new `dist/listhawk-worker.js` and deploy.

## What the server keeps, and for how long

| Data | Kept |
|---|---|
| Account: scrambled id, nickname, city, dates | until deleted, or 12 months without use |
| Listings, with their photos and video | 30 days (renewable), then 7 more days |
| Conversations | 90 days after the last message |
| Closed reports | 180 days |
| Moderation record | 1 year |
| Record of a deleted account, posts removed for breaking rules | 180 days (IT Rules) |
| Payment records (which extra, when, Paddle ids) | 3 years |

Phone numbers, emails, UPI ids, card and ID numbers are hidden in every listing and message. No text goes to an AI model. A person can choose to send their own number
to one other person, once both have written.

Photos and videos are kept in the same database, as small as the app can make them. The free database holds 500 MB:
videos stop at 250 MB and photos at 400 MB, and listings still post without them.

## Tests

`node --test listhawk-server/tests/*.test.mjs` runs the server on Node's own SQLite (Node 22 or later).
Rebuild the one-file copy with `npx esbuild listhawk-server/entry.js --bundle --format=esm --outfile=listhawk-server/dist/listhawk-worker.js`.
