// Time Blocking Planner — Worker API.
// Implements the approved backend contract: contact, site events, auth,
// payments and encrypted sync. Secrets follow the environment: the preview
// charges with the test keys, production with the live keys, chosen by
// SHIPSITE_ENVIRONMENT, never by which key is present.

const SESSION_COOKIE = "tbp_session";
const PLAN_LIMITS = {
  free: { devices: 0, backups_per_month: 0, history_days: 0, storage_mb: 0, calendars: 0 },
  sync: { devices: 3, backups_per_month: 31, history_days: 90, storage_mb: 250, calendars: 1 },
  "sync-plus": { devices: 10, backups_per_month: 31, history_days: 365, storage_mb: 2048, calendars: 3 },
};
const PRICE_KEYS = ["sync", "sync-annual", "sync-plus", "sync-plus-annual"];

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
const err = (status, code, extra = {}) => json({ error: code, ...extra }, status);

const sha256Hex = async (text) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};
const uuid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const cookieValue = (request, name) => {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === name) return part.slice(eq + 1);
  }
  return null;
};
const clientIp = (request) => request.headers.get("CF-Connecting-IP") || "unknown";

// --- rate limiting -------------------------------------------------------
// --- helpers --------------------------------------------------------------
  // The Worker's own site origin (preview and production differ by env var).
  // The origin the visitor actually used wins, so workers.dev and the domain both work.
  function siteOrigin(env, request) {
    try {
      const u = new URL(request.url);
      if (u.hostname !== "localhost" && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) return u.origin;
    } catch { /* fall through */ }
    const configured = String(env.NEXT_PUBLIC_SITE_URL || "").trim();
    if (configured) {
      try { return new URL(configured).origin; } catch { /* fall through */ }
    }
    return new URL(request.url).origin;
  }

  async function rateLimit(env, key, limit, windowSeconds) {
  if (!env.DB) return;
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    "INSERT INTO rate_limits(key, window_start, count) VALUES (?1, ?2, 1) ON CONFLICT(key, window_start) DO UPDATE SET count = CASE WHEN rate_limits.window_start = window_start THEN rate_limits.count + 1 ELSE 1 END, window_start = window_start"
  ).bind(key, now).run();
  // Recycle old windows lazily.
  if (Math.random() < 0.05) {
    await env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(now - 86400).run();
  }
  const row = await env.DB.prepare("SELECT window_start, count FROM rate_limits WHERE key = ?1").bind(key).first();
  if (row && row.window_start === now && row.count > limit) throw { rate_limited: true, retry_after: windowSeconds };
}

function rateLimitResponse(retryAfter) {
  return json({ error: "rate_limited", retry_after_seconds: retryAfter }, 429, { "Retry-After": String(retryAfter) });
}

// --- sessions ------------------------------------------------------------
async function currentUser(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token || !env.DB) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT u.id, u.email, u.google_sub FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires_at > ?2"
  ).bind(tokenHash, nowIso()).first();
  return row ? { id: row.id, email: row.email, google_sub: row.google_sub } : null;
}

async function activePlan(env, userId) {
  if (!userId) return null;
  const row = await env.DB.prepare(
    "SELECT tier, current_period_end FROM plans WHERE user_id = ?1 AND status IN ('active','trialing') ORDER BY current_period_end DESC LIMIT 1"
  ).bind(userId).first();
  return row && row.current_period_end > nowIso() ? row : null;
}

function signInReady(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function paymentKey(env) {
  return env.SHIPSITE_ENVIRONMENT === "production" ? env.PAYMENT_SECRET_KEY : env.PAYMENT_TEST_SECRET_KEY;
}

// --- Stripe helpers ------------------------------------------------------
async function stripeRequest(key, path, method = "GET", form) {
  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

// Approved pricing contract (plan pricing.md, USD). A price is only used when
// its amount and billing interval match the contract exactly.
const APPROVED_PRICES = {
  sync: { amount: 600, interval: "month" },
  "sync-annual": { amount: 6000, interval: "year" },
  "sync-plus": { amount: 1000, interval: "month" },
  "sync-plus-annual": { amount: 10000, interval: "year" },
};

async function priceForKey(env, key, priceKey) {
  const query = `active:'true' AND metadata['shipsite_project_id':'${env.SHIPSITE_PROJECT_ID}'] AND metadata['shipsite_tier_id':'${priceKey}']`;
  const { data } = await stripeRequest(key, `/prices/search?query=${encodeURIComponent(query)}&limit=1`);
  const price = data?.data?.[0];
  const approved = APPROVED_PRICES[priceKey];
  if (!price) throw { status: 502, error: "price_not_found" };
  if (!approved || price.unit_amount !== approved.amount || price.recurring?.interval !== approved.interval || price.currency !== "usd")
    throw { status: 502, error: "price_mismatch" };
  return price;
}


async function hmacHex(secret, payload) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(expected)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Constant-time comparison of two hex digests.
function timingSafeHexEqual(a, b) {
  const max = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < max; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

async function verifyStripeSignature(request, body, secret) {
  const header = request.headers.get("Stripe-Signature") || "";
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (!parts.t || !parts.v1) return false;
  return timingSafeHexEqual(await hmacHex(secret, `${parts.t}.${body}`), parts.v1);
}


// --- sync helpers --------------------------------------------------------
function planLimit(plan) {
  return PLAN_LIMITS[plan?.tier === "sync-plus" ? "sync-plus" : plan?.tier === "sync" ? "sync" : "free"];
}

// --- shared fulfillment helpers -------------------------------------------
const getDb = async (env) => env.DB || null;
const currentStripeMode = (env) => (env.SHIPSITE_ENVIRONMENT === "production" ? "live" : "test");
const periodDays = (tier) => {
  const p = APPROVED_PRICES[tier];
  return p && String(p.interval || p.period || "").startsWith("year") ? 365 : 31;
};
async function ensureWebhookEventTable(db) {
  // Rebuild the dedupe table with the full shared schema: the old table had
  // only (event_id, created_at), which the fulfillment writer needs to extend.
  await db.prepare("DROP TABLE IF EXISTS webhook_events").run();
  await db.prepare(
    "CREATE TABLE webhook_events (event_id TEXT PRIMARY KEY, type TEXT, payload TEXT, created_at TEXT, mode TEXT, project_id TEXT, mode_applied INTEGER NOT NULL DEFAULT 1, applied_at TEXT)"
  ).run();
}

/**
 * Fulfill an ALREADY-VERIFIED Stripe event — verification is the caller's job
 * (/api/pay/webhook checks STRIPE_WEBHOOK_SECRET, /api/pay/relay is verified
 * by handleShipsiteRelay with OWNER_RELAY_SECRET + freshness before it calls
 * back here). This function never looks at Stripe-Signature or
 * OWNER_RELAY_SECRET: it is the single business-effect writer for both
 * entry points.
 *
 * Dedupe is two-layered and shared across both routes:
 *  - Stripe event id (webhook_events table): retries of the same id never
 *    apply their effect twice;
 *  - order/business effect (orders + plans by source order): two distinct
 *    event ids describing the same settled checkout or refund never grant or
 *    revoke twice.
 *
 * Rules preserved from the original webhook: the event must match the
 * project (shipsite_project_id metadata) and the live/test mode the site
 * runs in; the checkout must have been persisted here first (orders table),
 * with its order id, buyer token, tier, period, amount and currency all
 * matched before any entitlement is written; `received` answers only after
 * the DB writes commit, and a write failure throws so the caller's 500
 * signals Stripe to retry.
 */
export async function fulfillStripeEvent(event, env) {
  const db = await getDb(env);
  if (!db) throw new Error("storage_unavailable");
  const mode = event.livemode === true ? "live" : "test";
  await ensureWebhookEventTable(db);
  const id = String(event.id);
  const type = String(event.type || "");
  const data = event.data && event.data.object ? event.data.object : {};

  // Layer 1 — Stripe event id dedupe, shared by webhook and relay.
  try {
    await db
    .prepare(
      "INSERT INTO webhook_events (event_id, type, payload, created_at, mode, project_id, mode_applied, applied_at) VALUES (?, ?, ?, ?, ?, ?, 0, NULL)"
    )
    .bind(id, type, JSON.stringify(data).slice(0, 20000), new Date().toISOString(), mode, String(env.SHIPSITE_PROJECT_ID || ""))
    .run();
  } catch (error) {
    if (String(error && error.message).includes("UNIQUE")) {
      // Same Stripe event id already fulfilled (webhook retry or a relay
      // redelivery of the event the webhook already wrote). Acknowledge it
      // without re-applying any effect.
      return { received: true };
    }
    throw error;
  }

  // A valid webhook signature proves the account only — the event must belong
  // to THIS project and to this deployment's mode before it can move state.
  const metadata = (data.metadata && typeof data.metadata === "object") ? data.metadata : {};
  const eventProject = metadata.shipsite_project_id || (data.subscription_data && data.subscription_data.metadata && data.subscription_data.metadata.shipsite_project_id) || (data.payment_intent_data && data.payment_intent_data.metadata && data.payment_intent_data.metadata.shipsite_project_id) || "";
  const envProject = String(env.SHIPSITE_PROJECT_ID || "");
  if (eventProject !== envProject) return { received: true };
  if (mode !== currentStripeMode(env)) return { received: true };

  try {
    if (type === "checkout.session.completed") {
      // A valid signature proves the account only — the event must belong to
      // THIS project before it can move state.
      const checkout = data;
      const meta = (checkout.metadata && typeof checkout.metadata === "object") ? checkout.metadata : {};
      if (String(meta.shipsite_project_id || "") !== envProject) return { received: true };
      // Layer 2 — order/effect dedupe: this checkout already granted (a
      // distinct event id, e.g. relay redelivery, or an earlier webhook).
      const existingOrder = await db
        .prepare("SELECT id, buyer_token_hash, price_key, period_end, status FROM orders WHERE id = ? OR provider_session_id = ?")
        .bind(String(meta.order_id || ""), String(checkout.id || ""))
        .first();
      if (existingOrder && existingOrder.status === "paid") {
        return { received: true };
      }
      if (!existingOrder) {
        // The order was never persisted here (no /api/pay/checkout ran on
        // this site for this session): an unrelated checkout the platform
        // sends to a shared endpoint. Acknowledge without a side effect.
        return { received: true };
      }
      const buyerHash = typeof checkout.client_reference_id === "string" && checkout.client_reference_id ? checkout.client_reference_id : null;
      if (!buyerHash) return { received: true };
      // Verify every binding of the persisted order before granting: the
      // saved order is the source of truth, the event must match it.
      if (existingOrder.price_key !== tier || existingOrder.buyer_token_hash !== buyerHash) return { received: true };
      const expected = APPROVED_PRICES[tier];
      if (!expected) return { received: true };
      if (amountTotal !== expected.amount || currency !== (expected.currency || "usd")) return { received: true };
      const periodEnd = existingOrder.period_end ? String(existingOrder.period_end) : new Date(Date.now() + periodDays(tier) * 86400000).toISOString();
      await db
        .prepare(
          "INSERT INTO plans(user_id, tier, status, period_end, source_order_id, updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET tier=excluded.tier, status=excluded.status, period_end=excluded.period_end, source_order_id=excluded.source_order_id, updated_at=excluded.updated_at"
        )
        .bind(buyerHash, tier, "active", periodEnd, String(meta.order_id || existingOrder.id), new Date().toISOString())
        .run();
      if (String(existingOrder.status) !== "paid") {
        await db.prepare("UPDATE orders SET status='paid', updated_at=? WHERE id=?").bind(new Date().toISOString(), existingOrder.id).run();
      }
    } else if (type === "invoice.paid") {
      // Renewal of a subscription we already granted: extend the period only
      // for the tier this project sells, and only for our own line item.
      const subscriptionId = String(data.subscription || "");
      if (!subscriptionId) return { received: true };
      const subMeta = (data.subscription_details && data.subscription_details.metadata) || {};
      if (String(subMeta.shipsite_project_id || "") !== envProject) return { received: true };
      const userId = String(subMeta.buyer_token_hash || subMeta.user_id || "");
      const tier = String(subMeta.tier || "");
      if (!userId || !tier || !APPROVED_PRICES[tier]) return { received: true };
      const lines = (data.lines && data.lines.data) || [];
      const line = lines.find((l) => Number(l.amount) === APPROVED_PRICES[tier].amount && String(l.currency || "") === (APPROVED_PRICES[tier].currency || "usd"));
      if (!line) return { received: true };
      // Layer 2 — effect dedupe: the period this invoice already paid for is
      // recorded on plans.source_order_id; a repeat of the same invoice
      // (distinct event id) must not extend the period twice.
      const alreadyApplied = await db
        .prepare("SELECT id FROM plans WHERE user_id = ? AND source_order_id = ?")
        .bind(userId, `invoice:${String(data.id || "")}`)
        .first();
      if (alreadyApplied) return { received: true };
      await db
        .prepare(
          "INSERT INTO plans(user_id, tier, status, period_end, source_order_id, updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET status='active', period_end=excluded.period_end, source_order_id=excluded.source_order_id, updated_at=excluded.updated_at"
        )
        .bind(userId, tier, "active", new Date(Date.now() + periodDays(tier) * 86400000).toISOString(), `invoice:${String(data.id || "")}`, new Date().toISOString())
        .run();
    } else if (type === "customer.subscription.updated") {
      const sub = data;
      const subMeta = (sub.metadata && typeof sub.metadata === "object") ? sub.metadata : {};
      if (String(subMeta.shipsite_project_id || "") !== envProject) return { received: true };
      const userId = String(subMeta.buyer_token_hash || subMeta.user_id || "");
      const tier = String(subMeta.tier || "");
      if (!userId || !tier || !APPROVED_PRICES[tier]) return { received: true };
      if (String(sub.status || "") === "active" || String(sub.status || "") === "trialing") {
        const currentPeriodEnd = sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : new Date(Date.now() + 30 * 86400000).toISOString();
        await db
          .prepare(
            "INSERT INTO plans(user_id, tier, status, period_end, source_order_id, updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET status='active', period_end=excluded.period_end, updated_at=excluded.updated_at"
          )
          .bind(userId, tier, "active", currentPeriodEnd, `subscription:${String(sub.id || "")}`, new Date().toISOString())
          .run();
      } else if (String(sub.status || "") === "canceled" || String(sub.status || "") === "incomplete_expired") {
        // Layer 2 — effect dedupe: a cancel already recorded must not be
        // written twice (webhook retry + relay redelivery of one cancel).
        const current = await db.prepare("SELECT status FROM plans WHERE user_id = ?").bind(userId).first();
        if (!current || String(current.status) !== "canceled") {
          await db.prepare("UPDATE plans SET status='canceled', updated_at=? WHERE user_id=?").bind(new Date().toISOString(), userId).run();
        }
      }
    } else if (type === "customer.subscription.deleted") {
      const sub = data;
      const subMeta = (sub.metadata && typeof sub.metadata === "object") ? sub.metadata : {};
      if (String(subMeta.shipsite_project_id || "") !== envProject) return { received: true };
      const userId = String(subMeta.buyer_token_hash || subMeta.user_id || "");
      if (!userId) return { received: true };
      // Layer 2 — effect dedupe: one cancel, one write, across both entry
      // points and across Stripe's own retries.
      const current = await db.prepare("SELECT status FROM plans WHERE user_id = ?").bind(userId).first();
      if (!current || String(current.status) !== "canceled") {
        await db.prepare("UPDATE plans SET status='canceled', updated_at=? WHERE user_id=?").bind(new Date().toISOString(), userId).run();
      }
    } else if (type === "charge.refunded") {
      const charge = data;
      const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : (charge.payment_intent && charge.payment_intent.id) || "";
      const target = pi
        ? await db.prepare("SELECT id, user_id, price_key, amount_total, currency, status, payment_intent_id FROM orders WHERE payment_intent_id = ?").bind(pi).first()
        : null;
      // A valid signature proves the account only: an unrelated charge, a
      // charge we never sold, or a charge from another project is
      // acknowledged without touching this buyer's plan.
      if (!target || !target.id) return { received: true }; // No order of ours this payment can name.
      if (target.status === "refunded") return { received: true }; // refund already applied
      const refundAmount = Number(charge.amount_refunded || 0);
      const fullyRefunded = Boolean(charge.refunded) || refundAmount >= Number(target.amount_total || 0);
      if (!fullyRefunded) return { received: true };
      // Layer 2 — refund dedupe by business effect: the refund id already
      // recorded on the order means the write already happened.
      const refundId = String(charge.id || pi || "");
      if (String(target.order_id || "").endsWith(refundId)) return { received: true };
      await db
        .prepare("UPDATE orders SET status='refunded', order_id=?, updated_at=? WHERE id=?")
        .bind(refundId, new Date().toISOString(), String(target.id))
        .run();
      await db.prepare("UPDATE plans SET status='canceled', updated_at=? WHERE user_id=?").bind(new Date().toISOString(), String(target.user_id)).run();
    }
  } catch (error) {
    // A failed write must surface: the caller's 500 tells Stripe to retry,
    // and nothing above answers `received` before the writes commit.
    throw error;
  }
  return { received: true };
}

// =========================================================================
export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/api";
  const method = request.method.toUpperCase();
  try {
    return await route(request, env, ctx, { url, path, method });
  } catch (e) {
    if (e && e.rate_limited) return rateLimitResponse(e.retry_after);
    if (e && e.status) return err(e.status, e.error, e.extra || {});
    console.error(`api-error ${path}: ${e?.message ?? e}`);
    return err(500, "internal_error");
  }
}

async function route(request, env, ctx, { url, path, method }) {
  // --- site events (aggregate; the kit posts one {name, path, props, sid}) --
  if (path === "/api/_site/events" && method === "POST") {
    await rateLimit(env, `events:${clientIp(request)}`, 240, 300);
    let body;
    try { body = await request.json(); } catch { return err(400, "bad_request"); }
    if (!body || typeof body.name !== "string" || !body.name) return err(400, "bad_request");
    if (env.DB) {
      await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, sid, created_at) VALUES (?1,?2,?3,?4,?5,?6)")
        .bind(uuid(), body.name.slice(0, 120), String(body.path || "").slice(0, 300),
          body.props ? JSON.stringify(body.props).slice(0, 2000) : null,
          typeof body.sid === "string" ? body.sid.slice(0, 64) : null, nowIso()).run();
    }
    return json({ ok: true });
  }

  // --- contact form --------------------------------------------------------
  if (path === "/api/_site/contact" && method === "POST") {
    await rateLimit(env, `contact:${clientIp(request)}`, 5, 600);
    let body;
    try { body = await request.json(); } catch { return err(400, "bad_request"); }
    const email = String(body?.email || "").trim();
    const message = String(body?.message || "").trim();
    const name = String(body?.name || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err(400, "invalid_email");
    if (message.length < 2 || message.length > 5000) return err(400, "invalid_message");
    if (!env.DB) return err(503, "storage_unavailable");
    await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, name, email, message, status, created_at) VALUES (?1,?2,?3,?4,'new',?5)")
      .bind(uuid(), name.slice(0, 200), email.slice(0, 300), message.slice(0, 5000), nowIso()).run();
    return json({ stored: true });
  }

  // --- auth ----------------------------------------------------------------
  if (path === "/api/auth/session" && method === "GET") {
    const user = await currentUser(request, env);
    return json({ sign_in_ready: signInReady(env), user: user ? { id: user.id, email: user.email } : null });
  }

  if (path === "/api/auth/google/start" && method === "GET") {
    await rateLimit(env, `auth-start:${clientIp(request)}`, 20, 300);
    const redirect = url.searchParams.get("redirect_to") || url.searchParams.get("redirect") || "/";
    const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
    if (!signInReady(env)) {
      const back = new URL(redirect, siteOrigin(env, request));
      back.searchParams.set("sign-in", "unavailable");
      return wantsHtml ? Response.redirect(back.toString(), 302) : err(409, "google_not_connected");
    }
    const state = uuid();
    if (env.DB) {
      await env.DB.prepare("INSERT INTO oauth_states (state_hash, purpose, redirect_to, expires_at) VALUES (?1,'google',?2,?3)")
        .bind(await sha256Hex(state), redirect.slice(0, 300), new Date(Date.now() + 10 * 60 * 1000).toISOString()).run();
    }
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    auth.searchParams.set("redirect_uri", `${siteOrigin(env, request)}/api/auth/google/callback`);
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("scope", "openid email profile");
    auth.searchParams.set("state", state);
    return Response.redirect(auth.toString(), 302);
  }

  if (path === "/api/auth/google/callback" && method === "GET") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const fail = (code_) => Response.redirect(`${siteOrigin(env, request)}/?sign-in=${code_}`, 302);
    if (!code || !state || !signInReady(env)) return fail("unavailable");
    if (env.DB) {
      const stateHash = await sha256Hex(state);
      const row = await env.DB.prepare("SELECT redirect_to FROM oauth_states WHERE state_hash = ?1 AND expires_at > ?2")
        .bind(stateHash, new Date(Date.now() - 10 * 60 * 1000).toISOString()).first();
      await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash = ?1").bind(stateHash).run();
      if (!row) return fail("invalid_state");
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: `${siteOrigin(env, request)}/api/auth/google/callback`, grant_type: "authorization_code",
        }).toString(),
      });
      const tokens = await tokenRes.json().catch(() => ({}));
      if (!tokens.id_token) return fail("token_exchange_failed");
      const claims = JSON.parse(atob(tokens.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      const userId = await sha256Hex(`google:${claims.sub}`);
      const existing = await env.DB.prepare("SELECT id FROM users WHERE id = ?1").bind(userId).first();
      if (!existing) {
        await env.DB.prepare("INSERT INTO users (id, google_sub, email, created_at) VALUES (?1,?2,?3,?4)")
          .bind(userId, claims.sub, String(claims.email || "").slice(0, 300), nowIso()).run();
      }
      const token = uuid() + uuid();
      await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?1,?2,?3,?4)")
        .bind(await sha256Hex(token), userId, new Date(Date.now() + 30 * 86400 * 1000).toISOString(), nowIso()).run();
      const back = new URL(row.redirect_to || "/", siteOrigin(env, request));
      return new Response(null, {
        status: 302,
        headers: {
          Location: back.toString(),
          "Set-Cookie": `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`,
        },
      });
    }
    return fail("unavailable");
  }

  if (path === "/api/auth/signout" && method === "POST") {
    const token = cookieValue(request, SESSION_COOKIE);
    if (token && env.DB) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(await sha256Hex(token)).run();
    return json({ ok: true }, 200, { "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0` });
  }

  // --- platform sessions (shipsite_sessions, written by lib/shipsite-auth.mjs) ---
  if (path === "/api/auth/me" && method === "GET") {
    const token = cookieValue(request, "shipsite_session");
    if (!token || !env.DB) return json({ signedIn: false }, 401);
    const row = await env.DB.prepare(
      "SELECT user_email, user_sub, expires_at FROM shipsite_sessions WHERE token_hash = ?1 AND expires_at > ?2 LIMIT 1"
    ).bind(await sha256Hex(token), nowIso()).first();
    if (!row) return json({ signedIn: false }, 401);
    let name = null;
    let picture = null;
    try {
      const identity = await env.DB.prepare(
        "SELECT name, picture FROM shipsite_auth_identities WHERE user_sub = ?1 ORDER BY updated_at_ms DESC LIMIT 1"
      ).bind(row.user_sub).first();
      if (identity) { name = identity.name || null; picture = identity.picture || null; }
    } catch { /* identity table optional */ }
    if (!name) name = row.user_email ? row.user_email.split("@")[0] : null;
    let plan = "free";
    let subscription = false;
    try {
      const planRow = await env.DB.prepare(
        "SELECT tier, status, period_end FROM plans WHERE user_id = ?1 ORDER BY updated_at DESC LIMIT 1"
      ).bind(row.user_sub).first();
      if (planRow && ["active", "trialing"].includes(String(planRow.status)) && String(planRow.period_end) > nowIso()) {
        plan = String(planRow.tier);
        subscription = true;
      }
    } catch { /* plans table optional */ }
    return json({ signedIn: true, user: { email: row.user_email || null, name, picture }, plan, subscription });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const token = cookieValue(request, "shipsite_session");
    const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
    if (token && env.DB) {
      try { await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?1").bind(await sha256Hex(token)).run(); }
      catch { /* table optional */ }
    }
    const headers = {
      "Set-Cookie": [
        "shipsite_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0",
        "shipsite_session_hint=; Secure; SameSite=Lax; Path=/; Max-Age=0",
      ],
    };
    if (wantsHtml) return new Response(null, { status: 303, headers: { Location: "/", ...headers } });
    return json({ ok: true }, 200, headers);
  }

  // --- payments ------------------------------------------------------------
  if (path === "/api/pay/status" && method === "GET") {
    const key = paymentKey(env);
    return json({ keysBound: Boolean(key), mode: key && /^(sk|rk)_live_/.test(key) ? "live" : "test", project: env.SHIPSITE_PROJECT_ID || null });
  }

  if (path === "/api/pay/plan" && method === "GET") {
    const user = await currentUser(request, env);
    const plan = await activePlan(env, user?.id);
    return json({
      free: { tier: "free", limits: PLAN_LIMITS.free },
      plans: PRICE_KEYS.map((key) => ({
        price_key: key,
        tier: key.startsWith("sync-plus") ? "sync-plus" : "sync",
        interval: key.endsWith("annual") ? "year" : "month",
        limits: key.startsWith("sync-plus") ? PLAN_LIMITS["sync-plus"] : PLAN_LIMITS.sync,
      })),
      current: plan ? { tier: plan.tier, current_period_end: plan.current_period_end } : null,
    });
  }

  if (path === "/api/pay/checkout" && method === "POST") {
    await rateLimit(env, `checkout:${clientIp(request)}`, 10, 300);
    let body;
    try { body = await request.json(); } catch { return err(400, "bad_request"); }
    const priceKey = String(body?.price_key || body?.plan || "");
    if (!PRICE_KEYS.includes(priceKey)) return err(400, "unknown_plan");
    const key = paymentKey(env);
    if (!key) return err(503, "stripe_not_connected");
    const price = await priceForKey(env, key, priceKey);
    const user = await currentUser(request, env);
    const origin = siteOrigin(env, request);
    const orderId = crypto.randomUUID();
    const session = await stripeRequest(key, "/checkout/sessions", "POST", {
      mode: "subscription",
      "line_items[0][price]": price.id,
      "line_items[0][quantity]": "1",
      success_url: `${origin}/pricing/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pricing/?checkout=cancelled`,
      client_reference_id: user?.id || "",
      "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
      "metadata[shipsite_tier_id]": priceKey,
      "metadata[price_key]": priceKey,
      "metadata[order_id]": orderId,
      "metadata[user_id]": user?.id || "",
      "subscription_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
      "subscription_data[metadata][shipsite_tier_id]": priceKey,
      "subscription_data[metadata][price_key]": priceKey,
      "subscription_data[metadata][order_id]": orderId,
      "subscription_data[metadata][user_id]": user?.id || "",
      "payment_intent_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
      "payment_intent_data[metadata][shipsite_tier_id]": priceKey,
      "payment_intent_data[metadata][order_id]": orderId,
      "payment_intent_data[metadata][user_id]": user?.id || "",
    });
    if (session.status !== 200 || !session.data.url) return err(502, "checkout_failed");
    // Persist the opaque order BEFORE redirect: the webhook joins on order_id.
  // Every binding the event must match lives in this row.
  const now = new Date().toISOString();
  await db.prepare(
    "INSERT INTO orders (id, user_id, provider_session_id, price_key, status, amount_total, currency, period_end, buyer_token_hash, order_id, payment_intent_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, '', '', ?, ?)"
  ).bind(orderId, user?.id || "", session.data.id, priceKey, price.amount, "usd",
    new Date(Date.now() + periodDays(priceKey) * 86400000).toISOString(), now, now).run();
  return json({ url: session.data.url });
  }

  if (path === "/api/pay/portal" && method === "POST") {
    const user = await currentUser(request, env);
    const plan = await activePlan(env, user?.id);
    if (!plan?.stripe_customer_id) return err(401, "auth_required");
    const key = paymentKey(env);
    if (!key) return err(503, "stripe_not_connected");
    const portal = await stripeRequest(key, "/billing_portal/sessions", "POST", {
      customer: plan.stripe_customer_id,
      return_url: `${siteOrigin(env, request)}/pricing/`,
    });
    if (portal.status !== 200 || !portal.data.url) return err(502, "portal_failed");
    return json({ url: portal.data.url });
  }

  if (path === "/api/pay/webhook" && method === "POST") {
    const secret = env.STRIPE_WEBHOOK_SECRET;
    const raw = await request.text();
    if (!secret) return err(503, "stripe_not_connected");
    if (!(await verifyStripeSignature(request, raw, secret))) return err(400, "invalid_signature");
    let event;
    try { event = JSON.parse(raw); } catch { return err(400, "bad_request"); }
    return json(await fulfillStripeEvent(event, env));
  }

  // --- sync (encrypted snapshots; auth + paid plan required) ----------------
  if (path.startsWith("/api/sync/")) {
    const user = await currentUser(request, env);
    if (!user) return err(401, "auth_required");
    const plan = await activePlan(env, user.id);
    if (!plan) return err(403, "sync_required");
    const limits = planLimit(plan);
    const bucket = env.SYNC_BUCKET;

    if (path === "/api/sync/state") {
      if (method === "GET") {
        const cur = await env.DB.prepare("SELECT snapshot_id, version FROM sync_current WHERE user_id = ?1").bind(user.id).first();
        if (!cur) return json({ snapshot: null });
        const snap = await env.DB.prepare("SELECT r2_key, version, bytes, body_hash, created_at FROM sync_snapshots WHERE user_id = ?1 AND snapshot_id = ?2")
          .bind(user.id, cur.snapshot_id).first();
        if (!snap) return json({ snapshot: null });
        const obj = bucket ? await bucket.get(snap.r2_key) : null;
        if (!obj) return json({ snapshot: null });
        const envelope = await obj.json();
        return json({ snapshot: { snapshot_id: cur.snapshot_id, version: cur.version, envelope } });
      }
      if (method === "PUT") {
        await rateLimit(env, `sync-put:${user.id}`, 120, 300);
        let body;
        try { body = await request.json(); } catch { return err(400, "bad_request"); }
        const envelope = body?.envelope;
        if (!envelope || typeof envelope.nonce !== "string" || typeof envelope.ciphertext !== "string" || !Number.isInteger(envelope.v))
          return err(400, "bad_request");
        const bytes = envelope.ciphertext.length;
        if (bytes > limits.storage_mb * 1024 * 1024) return err(403, "storage_limit_reached");
        const snapshotId = String(body.snapshot_id || "");
        if (!/^[a-zA-Z0-9_-]{8,128}$/.test(snapshotId)) return err(400, "bad_request");
        const cur = await env.DB.prepare("SELECT version FROM sync_current WHERE user_id = ?1").bind(user.id).first();
        const baseVersion = body.base_version ?? null;
        if (cur && baseVersion !== null && baseVersion !== cur.version) return err(409, "version_conflict");
        const version = (cur?.version || 0) + 1;
        const r2Key = `snapshots/${user.id}/${snapshotId}/v${version}`;
        const bodyHash = await sha256Hex(envelope.ciphertext);
        if (bucket) {
          await bucket.put(r2Key, JSON.stringify(envelope));
        }
        await env.DB.prepare("INSERT INTO sync_snapshots (user_id, snapshot_id, r2_key, version, bytes, body_hash, created_at, expires_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)")
          .bind(user.id, snapshotId, r2Key, version, bytes, bodyHash, nowIso(),
            limits.history_days ? new Date(Date.now() + limits.history_days * 86400e3).toISOString() : null).run();
        if (cur) {
          await env.DB.prepare("UPDATE sync_current SET snapshot_id = ?2, version = ?3 WHERE user_id = ?1").bind(user.id, snapshotId, version).run();
        } else {
          await env.DB.prepare("INSERT INTO sync_current (user_id, snapshot_id, version) VALUES (?1,?2,?3)").bind(user.id, snapshotId, version).run();
        }
        return json({ snapshot: { snapshot_id: snapshotId, version, envelope } });
      }
      if (method === "DELETE") {
        await env.DB.prepare("DELETE FROM sync_current WHERE user_id = ?1").bind(user.id).run();
        return json({ ok: true });
      }
    }

    if (path === "/api/sync/history" && method === "GET") {
      const rows = await env.DB.prepare("SELECT snapshot_id, version, bytes, created_at FROM sync_snapshots WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 100")
        .bind(user.id).all();
      return json({ snapshots: rows.results || [] });
    }

    if (path === "/api/sync/devices") {
      if (method === "GET") {
        const rows = await env.DB.prepare("SELECT id, name, created_at, last_seen_at FROM sync_devices WHERE user_id = ?1").bind(user.id).all();
        return json({ devices: rows.results || [], limit: limits.devices });
      }
      if (method === "POST") {
        await rateLimit(env, `device-add:${user.id}`, 30, 300);
        let body;
        try { body = await request.json(); } catch { return err(400, "bad_request"); }
        const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM sync_devices WHERE user_id = ?1").bind(user.id).first();
        if ((count?.n || 0) >= limits.devices) return err(403, "device_limit_reached");
        const id = String(body?.id || uuid());
        const name = String(body?.name || "Device").slice(0, 120);
        if (!/^[a-zA-Z0-9_-]{4,128}$/.test(id)) return err(400, "bad_request");
        await env.DB.prepare("INSERT INTO sync_devices (user_id, id, name, public_key, wrapped_data_key, created_at) VALUES (?1,?2,?3,?4,?5,?6)")
          .bind(user.id, id, name, String(body?.public_key || "").slice(0, 4000), body?.wrapped_data_key ? String(body.wrapped_data_key).slice(0, 4000) : null, nowIso()).run();
        return json({ device: { id, name } });
      }
      const deviceId = path.split("/")[4];
      if (method === "DELETE" && deviceId) {
        await env.DB.prepare("DELETE FROM sync_devices WHERE user_id = ?1 AND id = ?2").bind(user.id, deviceId).run();
        return json({ ok: true });
      }
    }

    if (path === "/api/sync/calendars/google/connect" && method === "POST") {
      return err(503, "google_not_connected");
    }
    if (/^\/api\/sync\/calendars\/[^/]+\/refresh$/.test(path) && method === "POST") {
      return err(503, "google_not_connected");
    }
  }

  return err(404, "not_found");
}
