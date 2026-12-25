// Shared Stripe fulfillment for /api/pay/webhook and /api/pay/relay.
// Takes an ALREADY VERIFIED Stripe event: this module never checks
// Stripe-Signature or OWNER_RELAY_SECRET. Dedupes by Stripe event id and by
// business effect across both paths, verifies this project's metadata, and
// grants once. Returns {received:true} only after the database writes
// commit; a failure throws so the caller can answer 500 (retry).

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const nowIso = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Order/business-effect dedupe key: refund by refund id, everything else by
// (type, order/business id). Both webhook and relay paths compute it the same
// way, so an event delivered over both is granted once.
export function stripeEffectKey(event) {
  const object = event?.data?.object || {};
  const orderId = object.metadata?.order_id || object.id || object.payment_intent || "";
  if (event?.type === "charge.refunded") {
    const refundId = object.refunds?.data?.[0]?.id || object.latest_refund || object.id;
    return `refund:${refundId || orderId || "unknown"}`;
  }
  return `${event?.type || "unknown"}:${orderId || "unknown"}`;
}

export async function fulfillStripeEvent(event, env) {
  if (!event?.id) return json({ error: "missing_event_id" }, 400);
  const object = event.data?.object || {};
  const meta = object.metadata || {};
  if (meta.shipsite_project_id && meta.shipsite_project_id !== env.SHIPSITE_PROJECT_ID)
    return json({ error: "project_mismatch" }, 403);

  if (env.DB) {
    // Record the event id first: if this delivery already ran (same event id
    // over webhook and relay), never run its business effect a second time.
    const seenEvent = await env.DB.prepare("SELECT id FROM webhook_events WHERE id = ?1").bind(event.id).first();
    if (seenEvent) return json({ received: true, duplicate: true });
    const seenEffect = await env.DB.prepare("SELECT id FROM webhook_effects WHERE effect_key = ?1").bind(stripeEffectKey(event)).first();
    if (seenEffect) {
      await env.DB.prepare("INSERT INTO webhook_events (id, type, payload, created_at) VALUES (?1,?2,?3,?4)")
        .bind(event.id, event.type || "", JSON.stringify(event).slice(0, 20000), nowIso()).run();
      return json({ received: true, duplicate: true });
    }

    if (event.type === "checkout.session.completed") {
      const session = object;
      const priceKey = session.metadata?.price_key || "";
      const userId = session.metadata?.user_id || session.client_reference_id || null;
      const tier = priceKey.startsWith("sync-plus") ? "sync-plus" : "sync";
      const period = priceKey.endsWith("annual") ? "year" : "month";
      const end = new Date(period === "year" ? Date.now() + 365 * 86400e3 : Date.now() + 31 * 86400e3).toISOString();
      if (userId) {
        const planId = `${userId}:${session.subscription || session.id}`;
        // Business-effect dedupe: one grant per order/subscription.
        const dup = await env.DB.prepare("SELECT id FROM plans WHERE id = ?1").bind(planId).first();
        if (dup) {
          await env.DB.prepare("INSERT INTO webhook_effects (effect_key, event_id, created_at) VALUES (?1,?2,?3) ON CONFLICT(effect_key) DO NOTHING")
            .bind(stripeEffectKey(event), event.id, nowIso()).run();
          return json({ received: true, duplicate: true });
        }
        await env.DB.prepare(
          "INSERT INTO plans (id, user_id, tier, status, stripe_customer_id, stripe_subscription_id, current_period_end, created_at) VALUES (?1,?2,?3,'active',?4,?5,?6,?7) ON CONFLICT(id) DO NOTHING"
        ).bind(planId, userId, tier, session.customer || null, session.subscription || null, end, nowIso()).run();
        await env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE user_id = ?1 AND id != ?2 AND status = 'active'")
          .bind(userId, planId).run();
      }
    }

    if (event.type === "invoice.paid") {
      // Renewal: push the period end out for the subscription the invoice belongs to.
      const subId = object.subscription || null;
      if (subId) {
        const row = await env.DB.prepare("SELECT id, current_period_end FROM plans WHERE stripe_subscription_id = ?1 AND status = 'active'").bind(subId).first();
        if (row) {
          const base = Math.max(Date.now(), Date.parse(row.current_period_end) || Date.now());
          await env.DB.prepare("UPDATE plans SET current_period_end = ?2 WHERE id = ?1").bind(row.id, new Date(base + 31 * 86400e3).toISOString()).run();
        }
      }
    }

    if (event.type === "customer.subscription.updated") {
      await env.DB.prepare("UPDATE plans SET status = ?2 WHERE stripe_subscription_id = ?1")
        .bind(object.id, object.status || "active").run();
    }

    if (event.type === "customer.subscription.deleted" || event.type === "charge.refunded") {
      const subId = event.type === "customer.subscription.deleted" ? object.id : object.subscription;
      if (subId) await env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE stripe_subscription_id = ?1").bind(subId).run();
    }

    // Record event and effect only after the business writes above succeeded,
    // so a failed write never marks the event as handled.
    await env.DB.prepare("INSERT INTO webhook_events (id, type, payload, created_at) VALUES (?1,?2,?3,?4)")
      .bind(event.id, event.type || "", JSON.stringify(event).slice(0, 20000), nowIso()).run();
    await env.DB.prepare("INSERT INTO webhook_effects (effect_key, event_id, created_at) VALUES (?1,?2,?3) ON CONFLICT(effect_key) DO NOTHING")
      .bind(stripeEffectKey(event), event.id, nowIso()).run();
  }

  return json({ received: true });
}
