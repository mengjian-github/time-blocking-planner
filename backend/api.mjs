// Time Blocking Planner — Worker API.
// Implements the approved backend contract: contact, site events, auth,
// payments and encrypted sync. Secrets follow the environment: the preview
// charges with the test keys, production with the live keys, chosen by
// SHIPSITE_ENVIRONMENT, never by which key is present.

const SESSION_COOKIE = "tbp_session";
const SESSION_COOKIE_ALT = "shipsite_session";
const SESSION_HINT_COOKIE = "shipsite_session_hint";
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

async function findWebhookEvent(env, eventId) {
  return env.DB ? env.DB.prepare("SELECT id FROM webhook_events WHERE id = ?1").bind(eventId).first() : null;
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

// Relay signature: same scheme, plus freshness. Returns null when valid,
// otherwise why it failed.
async function verifyRelaySignature(request, raw, secret) {
  const header = request.headers.get("Stripe-Signature") || "";
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (!parts.t || !parts.v1) return "invalid_signature";
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(Math.floor(Date.now() / 1000) - t) > 300) return "stale_timestamp";
  return timingSafeHexEqual(await hmacHex(secret, `${parts.t}.${raw}`), parts.v1) ? null : "invalid_signature";
}

// Shared fulfillment for an ALREADY VERIFIED Stripe event (webhook + relay).
// Signature / relay-secret verification is NOT re-run here.
// Returns { received: true } only after DB writes commit; throws on failure.
// Exported for worker.mjs's relay mount.
export async function fulfillStripeEvent(event, env) {
  return fulfillStripeEventImpl(event, env);
}

async function fulfillStripeEventImpl(event, env) {
  if (!event?.id) return err(400, "missing_event_id");
  const object = event.data?.object || {};
  const meta = object.metadata || {};
  if (meta.shipsite_project_id && meta.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) return err(403, "project_mismatch");
  if (env.DB) {
    const seen = await findWebhookEvent(env, event.id);
    if (seen) return json({ received: true, duplicate: true });
    await env.DB.prepare("INSERT INTO webhook_events (id, type, payload, created_at) VALUES (?1,?2,?3,?4)")
      .bind(event.id, event.type || "", JSON.stringify(event).slice(0, 20000), nowIso()).run();
  }
  if (env.DB && event.type === "checkout.session.completed") {
    const session = object;
    const priceKey = session.metadata?.price_key || "";
    const userId = session.metadata?.user_id || session.client_reference_id || null;
    const tier = priceKey.startsWith("sync-plus") ? "sync-plus" : "sync";
    const period = priceKey.endsWith("annual") ? "year" : "month";
    const end = new Date(period === "year" ? Date.now() + 365 * 86400e3 : Date.now() + 31 * 86400e3).toISOString();
    if (userId) {
      await env.DB.prepare(
        "INSERT INTO plans (id, user_id, tier, status, stripe_customer_id, stripe_subscription_id, current_period_end, created_at) VALUES (?1,?2,?3,'active',?4,?5,?6,?7) ON CONFLICT(id) DO NOTHING"
      ).bind(`${userId}:${session.subscription || session.id}`, userId, tier, session.customer || null,
        session.subscription || null, end, nowIso()).run();
      await env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE user_id = ?1 AND id != ?2 AND status = 'active'")
        .bind(userId, `${userId}:${session.subscription || session.id}`).run();
    }
  }
  if (env.DB && event.type === "invoice.paid") {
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
  if (env.DB && event.type === "customer.subscription.updated") {
    await env.DB.prepare("UPDATE plans SET status = ?2 WHERE stripe_subscription_id = ?1")
      .bind(object.id, object.status || "active").run();
  }
  if (env.DB && (event.type === "customer.subscription.deleted" || event.type === "charge.refunded")) {
    const subId = event.type === "customer.subscription.deleted" ? object.id : object.subscription;
    if (subId) await env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE stripe_subscription_id = ?1").bind(subId).run();
  }
  return json({ received: true });
}

function configuredHostname(env) {
  const configured = String(env.NEXT_PUBLIC_SITE_URL || "").trim();
  try { return new URL(configured).hostname; } catch { return null; }
}

// --- sync helpers --------------------------------------------------------
function planLimit(plan) {
  return PLAN_LIMITS[plan?.tier === "sync-plus" ? "sync-plus" : plan?.tier === "sync" ? "sync" : "free"];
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

  // --- session routes (read/write shipsite_sessions) -------------------------
  if (path === "/api/auth/me" && method === "GET") {
    const token = cookieValue(request, SESSION_COOKIE) || cookieValue(request, SESSION_COOKIE_ALT);
    if (!token || !env.DB) return err(401, "signedIn", { signedIn: false });
    try {
      const tokenHash = await sha256Hex(token);
      const row = await env.DB.prepare(
        "SELECT user_sub, user_email, user_name, user_picture, expires_at FROM shipsite_sessions WHERE token_hash = ?1"
      ).bind(tokenHash).first();
      if (!row || new Date(row.expires_at).getTime() < Date.now())
        return err(401, "signedIn", { signedIn: false });
      const plan = await activePlan(env, row.user_sub);
      const subscription = Boolean(plan && plan.stripe_subscription_id);
      return json({
        signedIn: true,
        user: {
          email: row.user_email || null,
          name: row.user_name || null,
          picture: row.user_picture || null,
        },
        plan: plan?.tier || "free",
        subscription,
      });
    } catch {
      return err(401, "signedIn", { signedIn: false });
    }
  }

  if (path === "/api/auth/logout" && (method === "GET" || method === "POST" || method === "DELETE")) {
    const token = cookieValue(request, SESSION_COOKIE) || cookieValue(request, SESSION_COOKIE_ALT);
    if (token && env.DB) {
      try {
        await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?1").bind(await sha256Hex(token)).run();
      } catch { /* table may not exist yet */ }
    }
    const clearCookies = `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0; ` +
      `${SESSION_COOKIE_ALT}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0; ` +
      `${SESSION_HINT_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
    const accept = request.headers.get("Accept") || "";
    if (accept.includes("text/html")) {
      return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": clearCookies } });
    }
    return json({ ok: true }, 200, { "Set-Cookie": clearCookies });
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
    const session = await stripeRequest(key, "/checkout/sessions", "POST", {
      mode: "subscription",
      "line_items[0][price]": price.id,
      "line_items[0][quantity]": "1",
      success_url: `${origin}/pricing/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pricing/?checkout=cancelled`,
      client_reference_id: user?.id || "",
      "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
      "metadata[price_key]": priceKey,
      "metadata[user_id]": user?.id || "",
      "subscription_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
      "subscription_data[metadata][price_key]": priceKey,
      "subscription_data[metadata][user_id]": user?.id || "",
    });
    if (session.status !== 200 || !session.data.url) return err(502, "checkout_failed");
    if (session.data.metadata) {
      await env.DB.prepare("UPDATE checkout_orders SET session_id = ?2 WHERE id = ?1").bind(order.id, session.data.id).run().catch(() => {});
    }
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
    return fulfillStripeEvent(event, env);
  }

  // Shipsite relay: same Stripe signature scheme with freshness, verified
  // against OWNER_RELAY_SECRET. Handles the signed probe first, before any
  // transaction validation; a probe never touches business data.
  if (path === "/api/pay/relay" && method === "POST") {
    const raw = await request.text();
    const secret = env.OWNER_RELAY_SECRET;
    if (!secret) return err(503, "relay_not_connected");
    const sigFail = await verifyRelaySignature(request, raw, secret);
    if (sigFail) return err(sigFail === "stale_timestamp" ? 400 : 401, sigFail);
    let event;
    try { event = JSON.parse(raw); } catch { return err(400, "bad_request"); }
    if (event?.type === "shipsite.relay.probe") {
      const host = configuredHostname(env);
      if (event.project !== env.SHIPSITE_PROJECT_ID || !host || event.host !== host) return err(403, "relay_mismatch");
      return new Response(null, { status: 204, headers: { "X-Shipsite-Relay-Host": host } });
    }
    // Real events over the relay: a real event must carry an id (reject before
    // anything else after the signature); live mode only, then the same
    // fulfillment (dedupe by event id, project metadata, grant) as the direct webhook.
    // The relay mount in worker.mjs handles this route now; this block is
    // kept as a fallback for direct calls. Verification and event-id/livemode
    // checks are already done by handleShipsiteRelay in worker.mjs.
    if (!event?.id) return err(400, "missing_event_id");
    return fulfillStripeEvent(event, env);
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
