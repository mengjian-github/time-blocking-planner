-- Fulfillment plumbing for the shared fulfillStripeEvent(event, env):
-- 1) orders gain the payment_intent binding a charge.refunded needs;
-- 2) webhook_events grows the dedupe schema (mode/project/event-id) used by
--    both /api/pay/webhook and /api/pay/relay; existing event ids are kept.
ALTER TABLE orders ADD COLUMN payment_intent_id TEXT;
CREATE TABLE IF NOT EXISTS webhook_events_new (event_id TEXT PRIMARY KEY, type TEXT, payload TEXT, created_at TEXT, mode TEXT, project_id TEXT, mode_applied INTEGER NOT NULL DEFAULT 1, applied_at TEXT);
INSERT OR IGNORE INTO webhook_events_new (event_id, type, payload, created_at, mode, project_id, mode_applied, applied_at)
  SELECT event_id, NULL, NULL, created_at, NULL, NULL, 1, NULL FROM webhook_events;
DROP TABLE webhook_events;
ALTER TABLE webhook_events_new RENAME TO webhook_events;
