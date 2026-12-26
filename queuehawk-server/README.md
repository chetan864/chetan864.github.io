# QueueHawk server

[Website](https://chetan864.github.io/queuehawk/) · [Watch it in one minute](https://youtu.be/goWLlzIzm0k)

Customers scan a QR code, get a token on their phone and see when it's their turn. Staff call the next person with one tap.
Pages: `docs/queuehawk/`. Server: `worker.js` (Cloudflare Worker + D1 database). Tests: `node --test queuehawk-server/tests/*.test.mjs`.

## What runs where
- **Worker `queuehawk-api`**: paste `dist/queuehawk-worker.js` into the Cloudflare editor. Build it with
  `npx esbuild queuehawk-server/entry.js --bundle --format=esm --charset=utf8 --outfile=queuehawk-server/dist/queuehawk-worker.js`.
- **D1 database `queuehawk`**, bound as `DB`. Create the tables with `schema.sql`.
- **Cron** `7 * * * *`: every hour, deletes the tokens of any place where the day has ended.

| Variable | What it is |
|---|---|
| `PADDLE_WEBHOOK_SECRET` (secret) | proves a payment message is from Paddle. Pro goes on sale once this is set |
| `MAIL_URL` | web address of `mail-script.gs`. The email box on the join page shows once this is set |

The Google sign-in id and the Paddle price ids aren't secret, so they are in `worker.js`. Paddle's public client token is in `docs/queuehawk/config.json`.

## Prices
Pro is $3.99 a month or $39 a year. India pays the same amount converted: ₹371 or ₹3,622 (₹92.87 to a dollar, 26 December 2026). Tax is always added on top.

## Version 2 (26 December 2026)
Counters, the waiting room screen, one-tap WhatsApp and SMS from the staff member's own phone, waiting times, calling in any order (food stalls), reports, installing on a phone or computer. Pro adds appointments, 90-day reports and the API (`docs/queuehawk/api.html`), with signed messages to the owner's software.

To move an existing database from version 1, run `upgrade-2.sql` once, then deploy the new Worker.
