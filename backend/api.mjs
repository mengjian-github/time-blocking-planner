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
    "SELECT tier, period_end FROM plans WHERE user_id = ?1 AND status IN ('active','trialing') ORDER BY period_end DESC LIMIT 1"
  ).bind(userId).first();
  return row && row.period_end > nowIso() ? row : null;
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

const PRICE_SPECS = {
  sync: { name: "Time Blocking Planner Sync", unit_amount: 600, interval: "month" },
  "sync-annual": { name: "Time Blocking Planner Sync", unit_amount: 6000, interval: "year" },
  "sync-plus": { name: "Time Blocking Planner Sync Plus", unit_amount: 1000, interval: "month" },
  "sync-plus-annual": { name: "Time Blocking Planner Sync Plus", unit_amount: 10000, interval: "year" },
};

async function priceForKey(env, key, priceKey) {
  const projectId = env.SHIPSITE_PROJECT_ID || "";
  const query = `active:'true' AND metadata['shipsite_project_id':'${projectId}'] AND metadata['shipsite_tier_id':'${priceKey}']`;
  const { data } = await stripeRequest(key, `/prices/search?query=${encodeURIComponent(query)}&limit=1`);
  let price = data?.data?.[0];
  if (!price) {
    // The search index can lag behind metadata writes; fall back to listing.
    const listed = await stripeRequest(key, "/prices?active=true&limit=100");
    price = (listed?.data?.data || []).find(
      (p) => p?.metadata?.shipsite_project_id === projectId && p?.metadata?.shipsite_tier_id === priceKey
    );
  }
  if (!price) {
    // No active price exists yet for this tier: create the product and the
    // recurring price so checkout works on test and live keys alike.
    const spec = PRICE_SPECS[priceKey];
    if (!spec) throw { status: 400, error: "unknown_plan" };
    const product = await stripeRequest(key, "/products", "POST", {
      name: spec.name,
      "metadata[shipsite_project_id]": projectId,
      "metadata[shipsite_tier_id]": priceKey,
    });
    if (product.status !== 200 || !product.data?.id) throw { status: 502, error: "price_not_found" };
    const created = await stripeRequest(key, "/prices", "POST", {
      currency: "usd",
      unit_amount: String(spec.unit_amount),
      product: product.data.id,
      "recurring[interval]": spec.interval,
      "metadata[shipsite_project_id]": projectId,
      "metadata[shipsite_tier_id]": priceKey,
    });
    if (created.status !== 200 || !created.data?.id) throw { status: 502, error: "price_not_found" };
    price = created.data;
  }
  const expected = priceKey.endsWith("annual") ? "year" : "month";
  if ((price?.recurring?.interval || "month") !== expected) {
    throw { status: 400, error: "wrong_interval" };
  }
  return price;
}

// --- server-side funnel events -------------------------------------------
// The selling funnel's server-only events are written here, by the checkout
// route and the payment webhook, never by a browser: POST /api/_site/events
// refuses these names. Every id is "evs_" + hex, stable per logical event so
// a replayed webhook inserts nothing new (INSERT OR IGNORE).
const SERVER_ONLY_EVENTS = [
  "checkout_started", "checkout_completed", "purchase", "refund", "paid_task",
  "checkout_error", "checkout_expired", "payment_failed", "trial_task",
];

async function recordEvent(env, name, props, { path = "", sid = null, idSeed = null } = {}) {
  if (!env.DB) return;
  const hex = idSeed
    ? (await sha256Hex(idSeed)).slice(0, 16)
    : Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare("INSERT OR IGNORE INTO shipsite_events (id, name, path, props, sid, created_at) VALUES (?1,?2,?3,?4,?5,?6)")
    .bind(`evs_${hex}`, name, String(path).slice(0, 300),
      props && Object.keys(props).length ? JSON.stringify(props).slice(0, 2000) : null,
      sid, nowIso()).run();
}

// The checkout's order_id: the provider checkout's id, digested so no email,
// session id or buyer reference ever lands in an analytics row.
async function orderDigest(providerId) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(providerId))));
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const FUNNEL_TAG = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;
function funnelFromQuery(q) {
  const tag = (v) => (v && FUNNEL_TAG.test(v) ? v : undefined);
  const ref = q.get("sfr");
  return {
    ref: ref && /^[0-9a-f]{16}$/.test(ref) ? ref : undefined,
    offer: tag(q.get("offer")),
    variant: (q.get("variant") || "").length <= 80 && q.get("variant") ? q.get("variant") : undefined,
    moment: tag(q.get("moment")),
    sid: (q.get("sid") || "").slice(0, 64) || undefined,
  };
}

async function findWebhookEvent(env, eventId) {
  return env.DB ? env.DB.prepare("SELECT event_id FROM webhook_events WHERE event_id = ?1").bind(eventId).first() : null;
}

async function verifyStripeSignature(request, body, secret) {
  const header = request.headers.get("Stripe-Signature") || "";
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (!parts.t || !parts.v1) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = await crypto.subtle.sign("HMAC", key,
    new TextEncoder().encode(`${parts.t}.${body}`));
  const hex = [...new Uint8Array(expected)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === parts.v1;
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
    // Server-only funnel events are never accepted from a browser.
    if (SERVER_ONLY_EVENTS.includes(body.name)) return err(400, "server_only_event");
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
  if (path === "/api/auth/config" && method === "GET") {
    return json({ sign_in_ready: signInReady(env), google_ready: signInReady(env), ready: signInReady(env) });
  }

  if (path === "/api/auth/me" && method === "GET") {
    const user = await currentUser(request, env);
    if (!user) return err(401, "signed_out", { signedIn: false });
    const plan = await activePlan(env, user.id);
    return json({
      signedIn: true,
      user: { email: user.email, name: null, picture: null },
      plan: plan?.tier || "free",
      subscription: Boolean(plan),
    });
  }

  if (path === "/api/auth/session" && method === "GET") {
    const user = await currentUser(request, env);
    return json({ sign_in_ready: signInReady(env), user: user ? { id: user.id, email: user.email } : null });
  }

  if (path === "/api/auth/google/start" && method === "GET") {
    await rateLimit(env, `auth-start:${clientIp(request)}`, 20, 300);
    const redirect = url.searchParams.get("returnTo") || url.searchParams.get("redirect_to") || url.searchParams.get("redirect") || "/";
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

  if (path === "/api/auth/logout" && method === "POST") {
    const token = cookieValue(request, SESSION_COOKIE);
    if (token && env.DB) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(await sha256Hex(token)).run();
    const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
    const clearCookies = [
      `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`,
      `${SESSION_HINT_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`,
    ];
    if (wantsHtml) {
      const headers = new Headers({ Location: `${siteOrigin(env, request)}/` });
      for (const c of clearCookies) headers.append("Set-Cookie", c);
      return new Response(null, { status: 303, headers });
    }
    const headers = new Headers({ "Content-Type": "application/json" });
    for (const c of clearCookies) headers.append("Set-Cookie", c);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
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
      current: plan ? { tier: plan.tier, current_period_end: plan.period_end } : null,
    });
  }

  const startCheckout = async (priceKey, funnel = {}) => {
    if (!PRICE_KEYS.includes(priceKey)) return { ok: false, response: err(400, "unknown_plan") };
    const key = paymentKey(env);
    if (!key) return { ok: false, response: err(503, "stripe_not_connected") };
    const probe = request.headers.get("x-shipsite-probe") ? true : undefined;
    const test = /^(sk|rk)_live_/.test(key) ? undefined : true;
    const price = await priceForKey(env, key, priceKey);
    const user = await currentUser(request, env);
    const origin = siteOrigin(env, request);
    const sid = (request.headers.get("cookie") || "").match(/(?:^|;\s*)shipsite_sid=([A-Za-z0-9_-]{1,64})/)?.[1] || null;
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
      ...(funnel.ref ? { "metadata[shipsite_ref]": funnel.ref } : {}),
      ...(funnel.offer ? { "metadata[shipsite_offer]": funnel.offer } : {}),
      ...(funnel.variant ? { "metadata[shipsite_variant]": funnel.variant } : {}),
      ...(funnel.moment ? { "metadata[shipsite_moment]": funnel.moment } : {}),
      ...(sid ? { "metadata[shipsite_sid]": sid } : {}),
    });
    if (session.status !== 200 || !session.data.url) {
      await recordEvent(env, "checkout_error", {
        plan_id: priceKey, provider: "stripe", reason: "other", ...(probe ? { probe: 1 } : {}), ...(test ? { test } : {}),
      }, { path: "/api/pay/checkout" });
      return { ok: false, response: err(502, "checkout_failed") };
    }
    // Persist the opaque order the webhook later verifies against: this exact
    // checkout session with its price key, amount and currency, still pending.
    if (env.DB) {
      try {
        await env.DB.prepare(
          "INSERT INTO orders (id, user_id, provider_session_id, price_key, status, amount_total, currency, buyer_token_hash, created_at, updated_at) VALUES (?1,?2,?3,?4,'pending',?5,?6,?7,?8,?8) ON CONFLICT(provider_session_id) DO NOTHING"
        ).bind(
          await orderDigest(session.data.id),
          user?.id || `guest:${sid || "anon"}`,
          session.data.id,
          priceKey,
          typeof session.data.amount_total === "number" ? session.data.amount_total : null,
          session.data.currency || null,
          sid || "",
          nowIso()
        ).run();
      } catch {}
    }
    // The checkout started: the server's own funnel row, never a browser post.
    await recordEvent(env, "checkout_started", {
      plan_id: priceKey,
      ...(funnel.offer ? { offer_id: funnel.offer } : {}),
      ...(funnel.variant ? { variant: funnel.variant } : {}),
      ...(funnel.moment ? { moment: funnel.moment } : {}),
      ...(funnel.ref ? { ref: funnel.ref } : {}),
      order_id: await orderDigest(session.data.id),
      provider: "stripe",
      ...(env.SHIPSITE_EVENT_VERSION ? { site_version_id: env.SHIPSITE_EVENT_VERSION } : {}),
      ...(probe ? { probe: 1 } : {}),
      ...(test ? { test } : {}),
    }, { path: "/api/pay/checkout", idSeed: `checkout_started:stripe:${session.data.id}` });
    return { ok: true, url: session.data.url };
  };

  const funnelFromQuery = (q) => {
    const plain = (v) => (/^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(v || "") ? v : undefined);
    return {
      ref: /^[0-9a-f]{16}$/.test(q.get("sfr") || "") ? q.get("sfr") : undefined,
      offer: plain(q.get("offer")),
      variant: q.get("variant") && q.get("variant").length <= 80 && /^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(q.get("variant")) ? q.get("variant") : undefined,
      moment: plain(q.get("moment")),
    };
  };

  if (path === "/api/pay/checkout" && (method === "POST" || method === "GET")) {
    const isNavGet = method === "GET" && !request.headers.get("x-shipsite-checkout") &&
      ((request.headers.get("Accept") || "").includes("text/html") ||
        (request.headers.get("Sec-Fetch-Mode") || "") === "navigate");
    try {
      await rateLimit(env, `checkout:${clientIp(request)}`, 10, 300);
    } catch (e) {
      if (e && e.rate_limited && isNavGet) {
        // A rate-limited browser navigation still lands on a page.
        return Response.redirect(`${siteOrigin(env, request)}/pricing/?checkout=unavailable`, 302);
      }
      throw e;
    }
    let priceKey = "";
    if (method === "POST") {
      let body;
      try { body = await request.json(); } catch { return err(400, "bad_request"); }
      priceKey = String(body?.price_key || body?.plan || "");
    } else {
      priceKey = url.searchParams.get("price_key") || url.searchParams.get("plan") || "";
    }
    if (method === "GET" && !request.headers.get("x-shipsite-checkout")) {
      const isNav = (request.headers.get("Accept") || "").includes("text/html") ||
        (request.headers.get("Sec-Fetch-Mode") || "") === "navigate";
      // A signed-out buyer's navigation goes through sign-in first, and sign-in
      // returns straight to this checkout so the purchase is not lost.
      if (isNav && PRICE_KEYS.includes(priceKey) && signInReady(env) && !(await currentUser(request, env))) {
        const checkoutUrl = new URL("/api/pay/checkout", siteOrigin(env, request));
        checkoutUrl.searchParams.set("plan", priceKey);
        const start = new URL("/api/auth/google/start", siteOrigin(env, request));
        start.searchParams.set("returnTo", checkoutUrl.pathname + checkoutUrl.search);
        return Response.redirect(start.toString(), 302);
      }
      try {
        const result = await startCheckout(priceKey, funnelFromQuery(url.searchParams));
        if (result.ok) return Response.redirect(result.url, 302);
        if (!isNav) return result.response;
      } catch (e) {
        if (e && e.rate_limited) {
          if (!isNav) return rateLimitResponse(e.retry_after);
        } else if (!isNav) {
          throw e;
        }
      }
      // A visitor navigation must land on a page, never on raw JSON.
      return Response.redirect(`${siteOrigin(env, request)}/pricing/?checkout=unavailable`, 302);
    }
    const result = await startCheckout(priceKey, funnelFromQuery(url.searchParams));
    return result.ok ? json({ url: result.url }) : result.response;
  }

  if (path === "/api/pay/portal" && (method === "POST" || method === "GET")) {
    const isNavGet = method === "GET" &&
      ((request.headers.get("Accept") || "").includes("text/html") ||
        (request.headers.get("Sec-Fetch-Mode") || "") === "navigate");
    const user = await currentUser(request, env);
    const plan = await activePlan(env, user?.id);
    if (!plan?.stripe_customer_id) {
      // A browser navigation always lands on a page, never on raw JSON.
      if (isNavGet) {
        return Response.redirect(`${siteOrigin(env, request)}/pricing/?portal=signin`, 302);
      }
      return err(401, "auth_required");
    }
    const key = paymentKey(env);
    if (!key) {
      if (isNavGet) {
        return Response.redirect(`${siteOrigin(env, request)}/pricing/?portal=unavailable`, 302);
      }
      return err(503, "stripe_not_connected");
    }
    const portal = await stripeRequest(key, "/billing_portal/sessions", "POST", {
      customer: plan.stripe_customer_id,
      return_url: `${siteOrigin(env, request)}/pricing/`,
    });
    if (portal.status !== 200 || !portal.data.url) {
      if (isNavGet) {
        return Response.redirect(`${siteOrigin(env, request)}/pricing/?portal=unavailable`, 302);
      }
      return err(502, "portal_failed");
    }
    if (isNavGet) return Response.redirect(portal.data.url, 302);
    return json({ url: portal.data.url });
  }

  if (path === "/api/pay/webhook" && method === "POST") {
    const secret = env.STRIPE_WEBHOOK_SECRET;
    const raw = await request.text();
    // The signature is checked first: a bad or missing signature is always
    // 400 invalid_signature, never 503 and never a config answer.
    if (!secret || !(await verifyStripeSignature(request, raw, secret))) return err(400, "invalid_signature");
    const event = JSON.parse(raw);
    if (env.DB && event.id) {
      const seen = await findWebhookEvent(env, event.id);
      if (seen) return json({ received: true, duplicate: true });
      await env.DB.prepare("INSERT INTO webhook_events (event_id, type, payload, created_at) VALUES (?1,?2,?3,?4)")
        .bind(event.id, event.type || "", raw.slice(0, 20000), nowIso()).run();
    }
    if (env.DB && event.type === "checkout.session.completed") {
      const session = event.data?.object || {};
      const userId = session.metadata?.user_id || session.client_reference_id || null;
      // Funnel settlement: checkout_completed once per checkout, purchase when
      // the plan is actually granted, both with the same order_id digest as
      // checkout_started and both stable under a replayed webhook.
      const m = session.metadata || {};
      const orderId = await orderDigest(session.id);
      const amountUsd = typeof session.amount_total === "number" ? session.amount_total / 100 : null;
      const funProps = {
        plan_id: m.price_key || null,
        offer_id: m.offer || undefined,
        variant: m.variant || undefined,
        moment: m.moment || undefined,
        ref: m.sfr || undefined,
        order_id: orderId,
        amount_usd: amountUsd,
        provider: "stripe",
        test: session.livemode === false ? true : undefined,
        site_version_id: env.SHIPSITE_EVENT_VERSION || undefined,
      };
      await recordEvent(env, "checkout_completed", funProps, { path: "/api/pay/webhook", idSeed: `checkout_completed:stripe:${session.id}` });
      // Grant only from a verified local order: paid at Stripe, matching this
      // exact checkout (tier, currency, amount) and still pending locally — so
      // duplicates, replays, unpaid or foreign sessions grant nothing.
      const local = env.DB
        ? await env.DB.prepare("SELECT * FROM orders WHERE provider_session_id = ?1").bind(session.id).first()
        : null;
      const amountCents = typeof session.amount_total === "number" ? session.amount_total : null;
      const verified = !!local
        && local.status === "pending"
        && session.payment_status === "paid"
        && local.price_key === (m.price_key || null)
        && (local.currency || null) === (session.currency || null)
        && local.amount_total === amountCents;
      const tier = (session.metadata?.price_key || "").startsWith("sync-plus") ? "sync-plus" : "sync";
      const period = (session.metadata?.price_key || "").endsWith("annual") ? "year" : "month";
      const end = new Date(period === "year" ? Date.now() + 365 * 86400e3 : Date.now() + 31 * 86400e3).toISOString();
      let granted = false;
      if (userId && verified) {
        const marked = await env.DB.prepare(
          "UPDATE orders SET status = 'paid', period_end = ?2, updated_at = ?3 WHERE id = ?1 AND status = 'pending'"
        ).bind(orderId, end, nowIso()).run();
        if (marked.meta?.changes) {
          await env.DB.prepare(
            "INSERT INTO plans (user_id, tier, status, period_end, source_order_id, updated_at, stripe_subscription_id) VALUES (?1,?2,'active',?3,?4,?5,?6) ON CONFLICT(user_id) DO UPDATE SET tier=excluded.tier, status='active', period_end=excluded.period_end, source_order_id=excluded.source_order_id, updated_at=excluded.updated_at, stripe_subscription_id=excluded.stripe_subscription_id"
          ).bind(userId, tier, end, orderId, nowIso(), session.subscription || null).run();
          granted = true;
        }
      }
      if (granted) await recordEvent(env, "purchase", {
        plan: tier,
        amount_usd: amountUsd,
        provider: "stripe",
        order_id: funProps.order_id,
        offer_id: funProps.offer_id,
        variant: funProps.variant,
        moment: funProps.moment,
        ref: funProps.ref,
        test: session.livemode === false ? true : undefined,
        site_version_id: env.SHIPSITE_EVENT_VERSION || undefined,
      }, { path: "/api/pay/webhook", idSeed: `purchase:stripe:${session.id}` });
    }
    if (env.DB && event.type === "charge.refunded") {
      const ch = event.data?.object || {};
      let orderId = await orderDigest(ch.payment_intent || ch.charge || ch.id);
      try {
        const row = await env.DB.prepare("SELECT payload FROM webhook_events WHERE type='checkout.session.completed' AND payload LIKE ?1 ORDER BY created_at DESC LIMIT 1")
          .bind(`%${ch.payment_intent}%`).first();
        const prev = row && typeof row.payload === "string" ? JSON.parse(row.payload) : row?.payload;
        if (prev && typeof prev.id === "string" && prev.id.startsWith("cs_")) orderId = await orderDigest(prev.id);
      } catch {}
      await recordEvent(env, "refund", {
        amount_usd: typeof ch.amount_refunded === "number" ? ch.amount_refunded / 100 : null,
        provider: "stripe",
        order_id: orderId,
        test: ch.livemode === false ? true : undefined,
        site_version_id: env.SHIPSITE_EVENT_VERSION || undefined,
      }, { path: "/api/pay/webhook", idSeed: `refund:stripe:${ch.id}` });
    }
    if (env.DB && event.type === "checkout.session.expired") {
      const session = event.data?.object || {};
      await recordEvent(env, "checkout_expired", {
        provider: "stripe",
        order_id: await orderDigest(session.id),
        test: session.livemode === false ? true : undefined,
        site_version_id: env.SHIPSITE_EVENT_VERSION || undefined,
      }, { path: "/api/pay/webhook", idSeed: `checkout_expired:stripe:${session.id}` });
    }
    if (env.DB && event.type === "invoice.payment_failed") {
      const inv = event.data?.object || {};
      await recordEvent(env, "payment_failed", {
        reason: "card_declined",
        provider: "stripe",
        test: inv.livemode === false ? true : undefined,
        site_version_id: env.SHIPSITE_EVENT_VERSION || undefined,
      }, { path: "/api/pay/webhook", idSeed: `payment_failed:stripe:${inv.id}` });
    }
    if (env.DB && (event.type === "customer.subscription.deleted" || event.type === "customer.subscription.updated")) {
      const sub = event.data?.object || {};
      await env.DB.prepare("UPDATE plans SET status = ?2 WHERE stripe_subscription_id = ?1")
        .bind(sub.id, event.type === "customer.subscription.deleted" ? "cancelled" : sub.status || "active").run();
    }
    return json({ received: true });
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
