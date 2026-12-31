import { unifiedBrokerConfig } from "../lib/shipsite-auth.mjs";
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
function authTokens(request, name) {
  return (request.headers.get("cookie") || "").split(";").flatMap(piece => {
    const pos = piece.indexOf("=");
    return pos > 0 && piece.slice(0,pos).trim() === name ? [piece.slice(pos+1).trim()] : [];
  });
}
async function accountForSubject(env, sub, email, enroll) {
  if (!sub || !email || sub.length > 255 || email.length > 300) return null;
  const account = () => env.DB.prepare(
    "SELECT id,email,google_sub FROM users WHERE google_sub=?"
  ).bind(sub).first();
  let row = await account();
  if (!row && enroll) {
    const id = await sha256Hex("google:" + sub);
    await env.DB.prepare("INSERT INTO users(id,email,google_sub,created_at) VALUES(?,?,?,?) ON CONFLICT(google_sub) DO NOTHING")
      .bind(id,email,sub,nowIso()).run();
    row = await account();
  }
  // A matching email or session id never transfers an existing user's data.
  return row?.id && row.google_sub === sub && row.email.toLowerCase() === email.toLowerCase() ? row : null;
}
export async function rememberUser(identity, env) {
  if (identity?.sub === identity?.userSub) await accountForSubject(env,identity.sub,identity.email,true);
}
async function currentUser(request, env, enroll = false) {
  if (!env.DB) return null;
  const native = authTokens(request,SESSION_COOKIE);
  const bridge = authTokens(request,"shipsite_session");
  if (bridge.length + native.length !== 1) return null;
  if (bridge.length) {
    if (!unifiedBrokerConfig(env) || !/^[A-Za-z0-9_-]{16,128}$/.test(bridge[0])) return null;
    const sessions = await env.DB.prepare(
      "SELECT user_sub,user_email,expires_at FROM shipsite_sessions WHERE token_hash=? LIMIT 2"
    ).bind(await sha256Hex(bridge[0])).all();
    const session = sessions.results?.[0];
    if (sessions.results?.length !== 1 || !session?.user_sub || !session.user_email ||
        !(Date.parse(session.expires_at)>Date.now())) return null;
    const identities = await env.DB.prepare(
      "SELECT sub,user_sub,email FROM shipsite_auth_identities WHERE user_sub=? LIMIT 2"
    ).bind(session.user_sub).all();
    const identity = identities.results?.[0];
    if (identities.results?.length !== 1 || identity?.sub !== session.user_sub ||
        identity.email?.toLowerCase() !== session.user_email.toLowerCase()) return null;
    return accountForSubject(env,identity.sub,identity.email,enroll);
  }
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(native[0])) return null;
  const tokenHash = await sha256Hex(native[0]);
  const row = await env.DB.prepare(
    "SELECT u.id, u.email, u.google_sub FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires_at > ?2"
  ).bind(tokenHash, nowIso()).first();
  return row ? { id: row.id, email: row.email, google_sub: row.google_sub } : null;
}

export async function accountView(request,env,response) {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  try {
    if (path === "/api/auth/me") {
      const broker = authTokens(request,"shipsite_session").length;
      if (broker && response.status !== 200) return response;
      const user = await currentUser(request,env);
      if (!user) return err(401,"signed_out",{signedIn:false});
      const data = broker ? await response.json() : {signedIn:true,user:{email:user.email}};
      if (!data?.signedIn || data.user?.email?.toLowerCase() !== user.email.toLowerCase())
        return err(401,"signed_out",{signedIn:false});
      const plan = await activePlan(env,user.id);
      return json({...data,plan:plan?.tier || "free",subscription:!!plan});
    }
    if (path === "/api/auth/logout" || path === "/api/auth/signout" ||
        (path === "/api/auth/google/callback" && response.status === 302 &&
         (response.headers.get("set-cookie") || "").includes("shipsite_session="))) {
      const vals = authTokens(request,SESSION_COOKIE);
      if (vals.length > 4) return err(400,"ambiguous_session");
      for (const t of vals) if (t && env.DB)
        await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256Hex(t)).run();
      const headers = new Headers(response.headers);
      headers.append("Set-Cookie", SESSION_COOKIE+"=; Path=/; Secure; SameSite=Lax; HttpOnly; Max-Age=0");
      return new Response(response.body,{headers,status:response.status});
    }
    return response;
  } catch { return err(503,"session_unavailable"); }
}

async function activePlan(env, userId) {
  if (!userId) return null;
  const row = await env.DB.prepare(
    "SELECT tier, period_end,source_order_id FROM plans WHERE user_id = ?1 AND status IN ('active','trialing') ORDER BY period_end DESC LIMIT 1"
  ).bind(userId).first();
  return row && row.period_end > nowIso() ? row : null;
}

function signInReady(env) {
  return Boolean(unifiedBrokerConfig(env) || (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET));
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
  const id = env.SHIPSITE_PROJECT_ID;
  const spec = PRICE_SPECS[priceKey];
  const live = env.SHIPSITE_ENVIRONMENT === "production";
  if (!id || !spec || !key || !(live ? /^(sk|rk)_live_/ : /^(sk|rk)_test_/).test(key))
    throw {status:503,error:"payment_configuration_pending"};
  const query = "active:'true' AND metadata['shipsite_project_id']:'" + id + "' AND metadata['shipsite_tier_id']:'" + priceKey + "'";
  const result = await stripeRequest(key, "/prices/search?query=" + encodeURIComponent(query) + "&limit=2");
  const prices = result.data;
  const price = prices?.data?.[0];
  if (result.status !== 200 || prices?.has_more !== false || prices.data?.length !== 1 ||
      !price?.id || !price.active || price.livemode !== live || price.currency !== "usd" ||
      price.metadata?.shipsite_project_id !== id || price.metadata?.shipsite_tier_id !== priceKey ||
      price.unit_amount !== spec.unit_amount || price.recurring?.interval !== spec.interval ||
      price.recurring.interval_count !== 1) throw {status:503,error:"catalog_not_verified"};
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
  const fields = (request.headers.get("Stripe-Signature") || "").split(",").map(s=>s.trim());
  const t = fields.find(s=>/^t=[0-9]+$/.test(s))?.slice(2);
  if (!t || Math.abs(Date.now()/1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["verify"]);
  for (const signature of fields.filter(s=>/^v1=[a-fA-F0-9]{64}$/.test(s))) {
    const bytes = Uint8Array.from(signature.slice(3).match(/../g),s=>parseInt(s,16));
    if (await crypto.subtle.verify("HMAC",key,bytes,new TextEncoder().encode(t + "." + body))) return true;
  }
  return false;
}

// Direct and relay callers authenticate separately. Only the trusted site
// context selects the database and provider. Never grant from a return URL.
const stripeId = value => typeof value === "string" ? value : value?.id || null;

// Do not assume a copy of migration 0004 means its ALTER statements ran.
// Keep the original two-column dedupe table and six-column plans usable.
// Receipt details are site-local and bounded. No raw provider payloads.
async function receiptTable(env) {
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS sync_delivery_proofs (event_id TEXT PRIMARY KEY,type TEXT NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL)").run();
}
function recordId(env,event) {
  return env.DB.prepare("INSERT OR IGNORE INTO webhook_events (event_id,created_at) VALUES (?,?)").bind(event.id,nowIso());
}
function eventRow(env, event, payload) {
  return env.DB.prepare("INSERT OR IGNORE INTO sync_delivery_proofs (event_id,type,payload,created_at) VALUES (?,?,?,?)")
    .bind(event.id,event.type,JSON.stringify(payload),nowIso());
}

async function entitlementReceipt(env, field, value) {
  if (!value || !["pi","subscription","order"].includes(field)) return null;
  const rows = await env.DB.prepare(
    "SELECT payload FROM sync_delivery_proofs WHERE type IN ('checkout.session.completed','checkout.session.async_payment_succeeded','invoice.paid') AND CASE WHEN json_valid(payload) THEN json_extract(payload,?) END = ? ORDER BY created_at DESC LIMIT 2"
  ).bind("$."+field,value).all();
  const group = rows.results.map(x=>JSON.parse(x.payload));
  if (!group.length || group.some(x=>x.order!==group[0].order || x.customer!==group[0].customer)) return null;
  const r = group[0];
  return r.project === env.SHIPSITE_PROJECT_ID && r.live === (env.SHIPSITE_ENVIRONMENT === "production") ? r : null;
}

function invoiceIntent(invoice) {
  const lined = invoice.payments;
  if (lined == null) return stripeId(invoice.payment_intent);
  if (lined.has_more || lined.data?.length !== 1) return null;
  const entry = lined.data[0];
  if (entry?.status !== "paid" || entry.amount_paid !== invoice.amount_paid || entry.payment?.type !== "payment_intent") return null;
  const id=stripeId(entry.payment.payment_intent);
  return !invoice.payment_intent || stripeId(invoice.payment_intent) === id ? id : null;
}

function paidPeriod(invoice, row, ref, isFirst) {
  const item = invoice?.lines?.data?.[0];
  const stop = item?.period?.end;
  const expected = PRICE_SPECS[row.price_key];
  if (!invoice?.id || !invoiceIntent(invoice) || !expected || invoice.status !== "paid" || invoice.livemode !== ref.live ||
      stripeId(invoice.customer) !== ref.customer || !ref.customer ||
      (stripeId(invoice.subscription) || stripeId(invoice.parent?.subscription_details?.subscription)) !== ref.subscription ||
      invoice.currency !== row.currency || invoice.amount_paid !== expected.unit_amount ||
      invoice.billing_reason !== (isFirst ? "subscription_create" : "subscription_cycle") ||
      invoice.lines?.has_more !== false || invoice.lines.data?.length !== 1 || item?.quantity !== 1 ||
      (stripeId(item.price) || stripeId(item.pricing?.price_details?.price)) !== ref.price ||
      !Number.isSafeInteger(stop) || stop <= Date.now()/1000 || stop <= item.period.start) return null;
  return new Date(stop*1000).toISOString();
}

async function firstDelivery(env,event,session) {
  if (session.payment_status !== "paid") return true;
  const m = session.metadata || {};
  if (!session.id || m.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) return false;
  const order = await env.DB.prepare("SELECT * FROM orders WHERE provider_session_id = ?").bind(session.id).first();
  if (!order || !order.user_id || order.id !== await orderDigest(session.id) ||
      order.user_id !== m.user_id || order.user_id !== session.client_reference_id ||
      !PRICE_KEYS.includes(order.price_key) || order.price_key !== m.price_key ||
      order.currency !== "usd" || order.currency !== session.currency ||
      order.amount_total !== PRICE_SPECS[order.price_key].unit_amount || order.amount_total !== session.amount_total ||
      session.amount_subtotal !== order.amount_total || session.mode !== "subscription" ||
      session.status !== "complete" || !m.issued_price || m.channel !== (event.livemode?"live":"test")) return false;
  const issue=await env.DB.prepare("SELECT payload FROM sync_delivery_proofs WHERE event_id=? AND type='issued'").bind("issue:"+order.id).first();
  const issued = issue && JSON.parse(issue.payload);
  if (!env.SYNC_BUCKET || issued?.price !== m.issued_price || issued.project !== env.SHIPSITE_PROJECT_ID || issued.live !== event.livemode) return false;
  if (["refunded","cancelled"].includes(order.status)) return true;
  const ref = {order:order.id,project:m.shipsite_project_id,live:event.livemode,price:m.issued_price,
    subscription:stripeId(session.subscription),customer:stripeId(session.customer)};
  if (!ref.subscription || !ref.customer || !stripeId(session.invoice)) return false;
  if (order.status === "paid") {
    const existing = await entitlementReceipt(env,"order",ref.order);
    return existing?.customer === ref.customer && existing.subscription === ref.subscription;
  }
  if (order.status !== "pending") return false;
  const key = paymentKey(env);
  if (!key || !await env.DB.prepare("SELECT 1 AS ok FROM users WHERE id = ?").bind(order.user_id).first()) return false;
  const res = await stripeRequest(key, "/invoices/" + encodeURIComponent(stripeId(session.invoice)) + "?expand[]=payments");
  const invoice = res.data;
  const end = paidPeriod(invoice,order,ref,true);
  if (res.status !== 200 || !end || invoice.id !== stripeId(session.invoice)) return false;
  const evidence = {...ref,invoice:invoice.id,pi:invoiceIntent(invoice),end};
  const tier = order.price_key.startsWith("sync-plus") ? "sync-plus" : "sync";
  const now = nowIso();
  const args = [order.id,session.id,order.user_id,order.price_key];
  // A transaction is also the dedupe boundary. No receipt can survive a
  // failed plan write, even across direct/relay delivery of the same event.
  const props = {plan_id:order.price_key,order_id:order.id,amount_usd:order.amount_total/100,
    provider:"stripe",test:event.livemode?undefined:true,site_version_id:env.SHIPSITE_EVENT_VERSION||undefined,
    offer_id:m.shipsite_offer,variant:m.shipsite_variant,moment:m.shipsite_moment,ref:m.shipsite_ref};
  const metrics = await Promise.all(["checkout_completed","purchase"].map(async name => {
    const id="evs_"+(await sha256Hex(name+":stripe:"+session.id)).slice(0,16);
    return env.DB.prepare("INSERT OR IGNORE INTO shipsite_events (id,name,path,props,sid,created_at) SELECT ?,?,'/api/pay/webhook',?,NULL,? WHERE EXISTS (SELECT 1 FROM sync_delivery_proofs WHERE event_id=? AND type=?)")
      .bind(id,name,JSON.stringify(props),now,event.id,event.type);
  }));
  const claim = "id=? AND provider_session_id=? AND user_id=? AND price_key=? AND status='pending'";
  await receiptTable(env);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO plans (user_id,tier,status,period_end,source_order_id,updated_at) SELECT ?,?,'active',?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE "+claim+") AND EXISTS (SELECT 1 FROM users WHERE id=?) ON CONFLICT(user_id) DO UPDATE SET tier=excluded.tier,status='active',period_end=excluded.period_end,source_order_id=excluded.source_order_id,updated_at=excluded.updated_at WHERE plans.source_order_id=excluded.source_order_id OR plans.status NOT IN ('active','trialing') OR plans.period_end<=?")
      .bind(order.user_id,tier,end,order.id,now,...args,order.user_id,now),
    env.DB.prepare("UPDATE orders SET status='paid',period_end=?,updated_at=? WHERE "+claim+" AND EXISTS (SELECT 1 FROM plans WHERE user_id=? AND source_order_id=? AND status='active')")
      .bind(end,now,...args,order.user_id,order.id),
    env.DB.prepare("INSERT OR IGNORE INTO sync_delivery_proofs(event_id,type,payload,created_at) SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM orders WHERE id=? AND status='paid' AND user_id=? AND period_end=?)")
      .bind(event.id,event.type,JSON.stringify(evidence),now,order.id,order.user_id,end),
    env.DB.prepare("INSERT OR IGNORE INTO webhook_events(event_id,created_at) SELECT event_id,created_at FROM sync_delivery_proofs WHERE event_id=?")
      .bind(event.id),
    ...metrics,
  ]);
  if (!(await findWebhookEvent(env,event.id))) return false;
  return true;
}
async function followSubscription(env,event,obj) {
  const refund = event.type === "charge.refunded";
  const renewal = event.type === "invoice.paid";
  if (renewal && obj.billing_reason !== "subscription_cycle") return true;
  const link = refund ? stripeId(obj.payment_intent) : renewal ?
    stripeId(obj.subscription) || stripeId(obj.parent?.subscription_details?.subscription) : obj.id;
  const r = await entitlementReceipt(env,refund ? "pi" : "subscription",link);
  if (!r) return !obj.metadata?.shipsite_project_id;
  if (r.customer !== stripeId(obj.customer) || !obj.id) return false;
  const order = await env.DB.prepare("SELECT * FROM orders WHERE id=?").bind(r.order).first();
  if (!order) return false;
  if (order.status !== "paid") return ["refunded","cancelled"].includes(order.status);
  const belongs = "user_id=? AND source_order_id=? ";
  const user = [order.user_id,order.id];
  const now=nowIso();
  const group=[];
  let summary={...r};
  if (refund) {
    if (!r.pi || obj.currency !== "usd" || obj.amount !== order.amount_total ||
        !Number.isSafeInteger(obj.amount_refunded) || obj.amount_refunded<=0 || obj.amount_refunded>obj.amount) return false;
    summary={order:order.id,charge:obj.id,total:obj.amount_refunded};
    const id = "evs_" + (await sha256Hex("refund:stripe:"+obj.id)).slice(0,16);
    group.push(env.DB.prepare("INSERT INTO shipsite_events(id,name,path,props,sid,created_at) VALUES (?,'refund','/api/pay/webhook',?,NULL,?) ON CONFLICT(id) DO UPDATE SET props=excluded.props WHERE shipsite_events.name='refund' AND json_extract(shipsite_events.props,'$.amount_usd')<json_extract(excluded.props,'$.amount_usd')")
      .bind(id,JSON.stringify({amount_usd:obj.amount_refunded/100,provider:"stripe",test:!event.livemode,order_id:order.id}),now));
    if (obj.amount_refunded===obj.amount) {
      if (!obj.refunded) return false;
      // A refund for a different cycle must not revoke a newer renewal.
      if (r.end === order.period_end) {
        group.push(env.DB.prepare("UPDATE plans SET status='refunded',updated_at=? WHERE "+belongs+" AND period_end=?").bind(now,...user,r.end));
        group.push(env.DB.prepare("UPDATE orders SET status='refunded',updated_at=? WHERE id=? AND period_end=? AND status='paid'").bind(now,r.order,r.end));
      }
    }
  } else if (renewal) {
    const end=paidPeriod(obj,order,r,false);
    if (!end) return false;
    if (end<=order.period_end) return true;
    summary={...r,end,invoice:obj.id,pi:invoiceIntent(obj)};
    group.push(env.DB.prepare("UPDATE plans SET period_end=?,updated_at=? WHERE "+belongs+" AND period_end<? AND status='active'").bind(end,now,...user,end));
    group.push(env.DB.prepare("UPDATE orders SET period_end=?,updated_at=? WHERE id=? AND status='paid' AND period_end<?").bind(end,now,r.order,end));
  } else if (event.type === "customer.subscription.deleted" && obj.status === "canceled") {
    group.push(env.DB.prepare("UPDATE plans SET status='cancelled',updated_at=? WHERE "+belongs).bind(now,...user));
    group.push(env.DB.prepare("UPDATE orders SET status='cancelled',updated_at=? WHERE id=? AND status='paid'").bind(now,r.order));
  } else return true;
  group.push(eventRow(env,event,summary),recordId(env,event));
  await env.DB.batch(group);
  return true;
}

export async function settlePayment(event, env) {
  if (!env.DB || !env.SHIPSITE_PROJECT_ID || !/^evt_[a-zA-Z0-9]+$/.test(event?.id||"")) return false;
  const obj = event?.data?.object;
  const live = env.SHIPSITE_ENVIRONMENT === "production";
  if (!obj || obj.livemode !== live || event.livemode !== live) return false;
  if (obj.metadata?.shipsite_project_id && obj.metadata.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) return true;
  if (await findWebhookEvent(env,event.id)) {
    // A legacy marker alone does not prove delivery.
    const receipt = await env.DB.prepare("SELECT 1 AS ok FROM sync_delivery_proofs WHERE event_id=? AND type=?").bind(event.id,event.type).first();
    return !!receipt;
  }
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded")
    return firstDelivery(env,event,obj);
  if (["invoice.paid","customer.subscription.deleted","charge.refunded"].includes(event.type))
    return followSubscription(env,event,obj);
  if (event.type === "checkout.session.expired" && obj.metadata?.shipsite_project_id === env.SHIPSITE_PROJECT_ID) {
    await recordEvent(env,"checkout_expired",{provider:"stripe",test:!live,order_id:await orderDigest(obj.id)},
      {path:"/api/pay/webhook",idSeed:"checkout_expired:stripe:"+obj.id});
  }
  if (event.type === "invoice.payment_failed" && await entitlementReceipt(env,"subscription",stripeId(obj.subscription))) {
    await recordEvent(env,"payment_failed",{reason:"card_declined",provider:"stripe",test:!live},
      {path:"/api/pay/webhook",idSeed:"payment_failed:stripe:"+obj.id});
  }
  return true;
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
    const user = await currentUser(request,env,true);
    if (!user) return {ok:false,response:err(401,"auth_required")};
    if (await activePlan(env,user.id)) return {ok:false,response:err(409,"manage_existing_subscription")};
    if (!env.SYNC_BUCKET) return {ok:false,response:err(503,"sync_unavailable")};
    await receiptTable(env);
    const price = await priceForKey(env,key,priceKey);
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
      "metadata[issued_price]": price.id,
      "metadata[channel]": test ? "test" : "live",
      "subscription_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID,
      "subscription_data[metadata][shipsite_tier_id]": priceKey,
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
    if (!session.data.id || session.data.livemode !== !test) return {ok:false,response:err(503,"session_missing")};
    const orderId = await orderDigest(session.data.id);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO orders (id,user_id,provider_session_id,price_key,status,amount_total,currency,created_at,updated_at) VALUES (?,?,?,?,'pending',?,'usd',?,?)")
        .bind(orderId,user.id,session.data.id,priceKey,price.unit_amount,nowIso(),nowIso()),
      env.DB.prepare("INSERT INTO sync_delivery_proofs(event_id,type,payload,created_at) VALUES (?,'issued',?,?)")
        .bind("issue:"+orderId,JSON.stringify({price:price.id,project:env.SHIPSITE_PROJECT_ID,live:!test}),nowIso())
    ]);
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
      if (body?.plan && body.price_key && body.plan !== body.price_key) return err(400,"ambiguous_plan");
      priceKey = String(body?.price_key || body?.plan || "");
    } else {
      if (new Set([...url.searchParams.getAll("price_key"),...url.searchParams.getAll("plan")]).size !== 1) return err(400,"ambiguous_plan");
      priceKey = url.searchParams.get("price_key") || url.searchParams.get("plan") || "";
    }
    if (method === "GET" && !request.headers.get("x-shipsite-checkout")) {
      const isNav = (request.headers.get("Accept") || "").includes("text/html") ||
        (request.headers.get("Sec-Fetch-Mode") || "") === "navigate";
      // A signed-out buyer's navigation goes through sign-in first, and sign-in
      // returns straight to this checkout so the purchase is not lost.
      if (isNav && PRICE_KEYS.includes(priceKey) && signInReady(env) && !(await currentUser(request, env,true))) {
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
    const proof = plan?.source_order_id && await entitlementReceipt(env,"order",plan.source_order_id);
    if (!proof?.customer || !proof.subscription) {
      // A signed-out buyer's navigation goes through sign-in first, and sign-in
      // returns straight to the portal, the way checkout does. A signed-in
      // visitor without a subscription is never sent round the sign-in loop.
      if (isNavGet && !user && signInReady(env)) {
        const start = new URL("/api/auth/google/start", siteOrigin(env, request));
        start.searchParams.set("returnTo", url.pathname);
        return Response.redirect(start.toString(), 302);
      }
      // A browser navigation always lands on a page, never on raw JSON, and
      // the page says why: no subscription on this account, or no sign-in.
      if (isNavGet) {
        return Response.redirect(`${siteOrigin(env, request)}/pricing/?portal=${user ? "nosub" : "signin"}`, 302);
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
      customer: proof.customer,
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
    const secret = env.SHIPSITE_ENVIRONMENT === "production" ? env.STRIPE_WEBHOOK_SECRET : env.STRIPE_TEST_WEBHOOK_SECRET;
    const raw = await request.text();
    if (!secret || !(await verifyStripeSignature(request,raw,secret))) return err(400,"invalid_signature");
    let event;
    try { event=JSON.parse(raw); } catch { return err(400,"invalid_request"); }
    try { return await settlePayment(event,env) ? json({received:true}) : err(503,"delivery_pending"); }
    catch { return err(503,"delivery_pending"); }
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
        if (!bucket) return err(503,"sync_unavailable");
        {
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
