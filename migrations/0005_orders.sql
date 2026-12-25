-- Opaque checkout orders: persisted before any redirect, bound to the buyer,
-- project tier, period and approved amount. Fulfilled only via webhook/relay.
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  tier TEXT,
  period TEXT,
  amount_usd REAL,
  currency TEXT,
  status TEXT,
  stripe_session_id TEXT,
  created_at TEXT
);
