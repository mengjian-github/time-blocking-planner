-- Fulfillment dedupe shared by /api/pay/webhook and /api/pay/relay:
-- one row per Stripe event id, one row per order/business effect.
CREATE TABLE IF NOT EXISTS webhook_effects (
  effect_key TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
