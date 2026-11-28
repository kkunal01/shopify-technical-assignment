-- Centralized Multi-Store Shopify Audit & Activity Log Schema (SQLite)

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  shop_domain TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'production',
  api_version TEXT NOT NULL DEFAULT '2026-10',
  webhook_secret TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  last_event_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  shop_domain TEXT NOT NULL,
  webhook_id TEXT,
  event_topic TEXT NOT NULL,
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  resource_title TEXT,
  actor_type TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_id TEXT,
  actor_attribution_confidence TEXT NOT NULL,
  actor_attribution_note TEXT,
  occurred_at_utc TEXT NOT NULL,
  received_at_utc TEXT NOT NULL,
  occurred_at_ist TEXT NOT NULL,
  received_at_ist TEXT NOT NULL,
  summary TEXT NOT NULL,
  diff_json TEXT,
  diff_status TEXT NOT NULL,
  raw_payload_json TEXT NOT NULL,
  metadata_json TEXT,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS resource_snapshots (
  store_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  PRIMARY KEY (store_id, resource_type, resource_id),
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_store_webhook_id
  ON activity_logs (shop_domain, webhook_id)
  WHERE webhook_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_activity_store_occurred
  ON activity_logs (store_id, occurred_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_activity_topic
  ON activity_logs (event_topic);

CREATE INDEX IF NOT EXISTS idx_activity_category
  ON activity_logs (category);

CREATE INDEX IF NOT EXISTS idx_activity_actor_type
  ON activity_logs (actor_type);

CREATE INDEX IF NOT EXISTS idx_activity_occurred_desc
  ON activity_logs (occurred_at_utc DESC);

