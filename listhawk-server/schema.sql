-- ListHawk marketplace database (Cloudflare D1, which is SQLite).
-- Keeps as little as it can: no email, no Google name or picture. A phone number only inside a message, if the person chose to share it.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,            -- HMAC of the Google account id, never the id itself
  nickname TEXT NOT NULL,         -- chosen by the person, shown to others
  city TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  rules_ok INTEGER NOT NULL DEFAULT 0, -- when they last read and accepted the rules (re-shown every 90 days)
  banned INTEGER NOT NULL DEFAULT 0,
  -- ListHawk Pro (paid through Paddle). Paddle keeps the buyer's name, email and payment details; ListHawk keeps only these.
  pro_until INTEGER NOT NULL DEFAULT 0,
  pro_sub TEXT NOT NULL DEFAULT '',          -- Paddle subscription id
  paddle_customer TEXT NOT NULL DEFAULT '',  -- Paddle customer id, only to open the billing page
  shop_id TEXT NOT NULL DEFAULT '',          -- public id of a Pro seller's shop page
  boosts_used INTEGER NOT NULL DEFAULT 0,    -- Pro boosts used in the current 30 days
  boost_period INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  price REAL,
  currency TEXT NOT NULL DEFAULT 'INR',
  category TEXT NOT NULL,
  condition TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL,
  city_key TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT '',
  payments TEXT NOT NULL DEFAULT '[]',
  offers INTEGER NOT NULL DEFAULT 0,
  ships INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'sell',         -- sell, rent, want
  rates TEXT NOT NULL DEFAULT '{}',          -- rent for a day, a month, a year
  after_rent TEXT NOT NULL DEFAULT '',       -- back, buy, keep: what the owner has in mind at the end
  soon TEXT NOT NULL DEFAULT '',             -- week, now
  status TEXT NOT NULL DEFAULT 'active', -- active, sold, hidden (waiting for review), removed, expired
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  sort_at INTEGER NOT NULL DEFAULT 0,        -- when it was posted or last moved to the top (Boost)
  featured_until INTEGER NOT NULL DEFAULT 0, -- paid Featured placement, always labelled in the app
  views INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS listings_city ON listings (city_key, status, sort_at);
CREATE INDEX IF NOT EXISTS listings_user ON listings (user_id);

-- Up to three small photos for each listing, as base64 JPEG. Deleted with the listing.
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  pos INTEGER NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,
  created INTEGER NOT NULL
);
-- One short video, without sound, for something people rent out. Base64 MP4 or WebM. Deleted with the listing.
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS videos_user ON videos (user_id, created);
CREATE INDEX IF NOT EXISTS photos_listing ON photos (listing_id, pos);
CREATE INDEX IF NOT EXISTS photos_user ON photos (user_id, created);

CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL,
  listing_title TEXT NOT NULL,
  listing_kind TEXT NOT NULL DEFAULT 'sell',
  buyer_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  UNIQUE (listing_id, buyer_id)
);
CREATE INDEX IF NOT EXISTS threads_buyer ON threads (buyer_id);
CREATE INDEX IF NOT EXISTS threads_seller ON threads (seller_id);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created INTEGER NOT NULL,
  phone INTEGER NOT NULL DEFAULT 0,   -- 1 when the person chose to share their own number
  hidden INTEGER NOT NULL DEFAULT 0   -- 1 while a report is checked, or after removal
);
CREATE INDEX IF NOT EXISTS messages_thread ON messages (thread_id, created);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,      -- listing, message, user
  target_id TEXT NOT NULL,
  reporter_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open, actioned, dismissed
  resolved INTEGER,
  UNIQUE (target_type, target_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS reports_open ON reports (status, created);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

-- Moderation record, kept one year (security logs) and then deleted.
CREATE TABLE IF NOT EXISTS modlog (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);

-- Minimal record of a closed account, kept 180 days as India's IT Rules ask, then deleted.
CREATE TABLE IF NOT EXISTS tombstones (
  user_id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL,
  created INTEGER NOT NULL,
  deleted INTEGER NOT NULL
);

-- Server secrets made on first start, so nobody has to type them in. Never sent to the app.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Paid boosts, Featured and Pro, one row per Paddle payment, kept 3 years for refunds and accounts, then deleted.
CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,            -- Paddle transaction id
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,             -- boost, feature7, feature30, rent90, rent365, pro_month, pro_year
  listing_id TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0  -- 0: paid but not applied, refund it from Paddle; 1: applied; 2: refunded and taken back
);
CREATE INDEX IF NOT EXISTS purchases_user ON purchases (user_id);

-- ListHawk Pro subscriptions, one row each, so late or doubled Paddle events can't bring back a cancelled one.
CREATE TABLE IF NOT EXISTS subs (
  id TEXT PRIMARY KEY,            -- Paddle subscription id
  user_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,           -- new, active, trialing, past_due, paused, canceled
  ends INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL DEFAULT 0   -- when the newest event we applied happened
);
CREATE INDEX IF NOT EXISTS subs_user ON subs (user_id);

-- Things the owner has to do: refunds, subscriptions Paddle didn't cancel. Shown under Mine.
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0
);

-- Closed accounts, by scrambled id only, so someone who broke the rules can't delete the account and come straight back.
CREATE TABLE IF NOT EXISTS bans (
  user_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
