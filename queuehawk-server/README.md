# QueueHawk server

Customers scan a QR code, get a token on their phone and see when it's their turn. Staff call the next person with one tap.
Pages: `docs/queuehawk/`. Server: `worker.js` (Cloudflare Worker + D1 database). Tests: `node --test queuehawk-server/tests/*.test.mjs`.

## What runs where
- **Worker `queuehawk-api`**: paste `dist/queuehawk-worker.js` into the Cloudflare editor. Build it with
  `npx esbuild queuehawk-server/entry.js --bundle --format=esm --charset=utf8 --outfile=queuehawk-server/dist/queuehawk-worker.js`.
- **D1 database `queuehawk`**, bound as `DB`. Create the tables with `schema.sql`.
- **Cron** `7 * * * *`: every hour, deletes the tokens of any place where the day has ended.

| Variable | What it is |
|---|---|
| `GOOGLE_CLIENT_ID` | Google sign-in for staff |
| `ALLOWED_ORIGIN` | `https://chetan864.github.io` |
| `ADMIN_EMAILS` | who sees payment alerts |
| `PADDLE_CLIENT_TOKEN`, `PADDLE_PRICE_MONTH`, `PADDLE_PRICE_YEAR` | Paddle checkout |
| `PADDLE_WEBHOOK_SECRET` (secret) | proves a payment message is from Paddle. Pro goes on sale once this is set |
| `MAIL_URL` | web address of `mail-script.gs`. The email box shows once this is set |

## Prices
Pro is $9.99 a month or $99 a year. India pays the same amount converted: ₹928 or ₹9,194 (₹92.87 to a dollar, 26 December 2026). Tax is always added on top.

## Next version
TV display · several counters · WhatsApp or SMS alerts · appointments · waiting-time estimates · reports
