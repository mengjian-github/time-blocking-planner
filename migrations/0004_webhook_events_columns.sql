-- webhook_events was created (0001) with only event_id/created_at; the webhook
-- route stores the event type and raw payload for dedupe and refund matching.
ALTER TABLE webhook_events ADD COLUMN type TEXT;
ALTER TABLE webhook_events ADD COLUMN payload TEXT;
ALTER TABLE plans ADD COLUMN stripe_subscription_id TEXT;
