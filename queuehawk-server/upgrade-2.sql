-- Version 1 to 2. Run once, before the new server goes live. New databases need only schema.sql.
ALTER TABLE tokens ADD COLUMN phone TEXT;
ALTER TABLE tokens ADD COLUMN counter TEXT NOT NULL DEFAULT '';
ALTER TABLE tokens ADD COLUMN called INTEGER;
ALTER TABLE tokens ADD COLUMN appt TEXT;
ALTER TABLE places ADD COLUMN phones INTEGER NOT NULL DEFAULT 0;
ALTER TABLE places ADD COLUMN cc TEXT NOT NULL DEFAULT '';
ALTER TABLE places ADD COLUMN hook_url TEXT;
ALTER TABLE places ADD COLUMN hook_secret TEXT;
ALTER TABLE queues ADD COLUMN mins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE queues ADD COLUMN book TEXT;
CREATE TABLE IF NOT EXISTS bookings (id TEXT PRIMARY KEY, queue_id TEXT NOT NULL, place_id TEXT NOT NULL, day TEXT NOT NULL, min INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT, device TEXT, token_id TEXT, created INTEGER NOT NULL, purge_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS bookings_day ON bookings (queue_id, day, min);
CREATE INDEX IF NOT EXISTS bookings_purge ON bookings (purge_at);
CREATE TABLE IF NOT EXISTS stats (queue_id TEXT NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL, place_id TEXT NOT NULL, joined INTEGER NOT NULL, done INTEGER NOT NULL, missed INTEGER NOT NULL, gone INTEGER NOT NULL, wait_ms INTEGER NOT NULL, wait_n INTEGER NOT NULL, serve_ms INTEGER NOT NULL, serve_n INTEGER NOT NULL, PRIMARY KEY (queue_id, day, hour));
CREATE INDEX IF NOT EXISTS stats_place ON stats (place_id, day);
CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, place_id TEXT NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, tail TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER);
CREATE INDEX IF NOT EXISTS keys_place ON api_keys (place_id);
