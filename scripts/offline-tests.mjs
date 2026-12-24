// Offline test harness: no network, no real Stripe keys, no orders written.
// Covers POST /api/pay/relay (probe + rejections) and checkout mapping
// against a mock provider, per the plan's offline-checkout.json (plans: [],
// reject: missing_price / unknown_plan / wrong_interval).
import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { handleApi } from "../backend/api.mjs";

const SECRET = "whsec_offline_test_only";
const PROJECT = "prj_offline_test";
const HOST = "site.invalid";
const BODY = JSON.stringify({ type: "shipsite.relay.probe", project: PROJECT, host: HOST });

function sign(body, secret = SECRET, t = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`, "utf8").digest("hex");
  return `t=${t},v1=${v1}`;
}

function relayRequest(body, header, secret = SECRET, t = Math.floor(Date.now() / 1000)) {
  return new Request("http://localhost:8787/api/pay/relay", {
    method: "POST",
    headers: { "Stripe-Signature": header ?? sign(body, secret, t) },
    body,
  });
}

const ENV = {
  SHIPSITE_PROJECT_ID: PROJECT,
  OWNER_RELAY_SECRET: SECRET,
  NEXT_PUBLIC_SITE_URL: `https://${HOST}`,
  SHIPSITE_ENVIRONMENT: "preview",
  PAYMENT_TEST_SECRET_KEY: "sk_test_offline",
};

let captured = [];
const mockProvider = (prices) => async (url, init) => {
  captured.push({ url: String(url), body: init?.body || "" });
  if (String(url).includes("/prices/search")) return { status: 200, json: async () => ({ data: prices }) };
  if (String(url).includes("/checkout/sessions")) return { status: 200, json: async () => ({ url: "https://checkout.example/hosted" }) };
  return { status: 400, json: async () => ({}) };
};
globalThis.fetch = mockProvider([{ id: "price_offline_1", unit_amount: 10000, currency: "usd", recurring: { interval: "year" } }]);

const run = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { console.error(`FAIL ${name}: ${e.message}`); process.exitCode = 1; }
};

// --- relay ---------------------------------------------------------------
await run("probe accepted: 204 + X-Shipsite-Relay-Host", async () => {
  const res = await handleApi(relayRequest(BODY), ENV, { waitUntil: () => {} });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("X-Shipsite-Relay-Host"), HOST);
});

await run("wrong host -> 403", async () => {
  const body = JSON.stringify({ type: "shipsite.relay.probe", project: PROJECT, host: "other.invalid" });
  const res = await handleApi(relayRequest(body), ENV, {});
  assert.equal(res.status, 403);
});

await run("wrong project -> 403", async () => {
  const body = JSON.stringify({ type: "shipsite.relay.probe", project: "prj_other", host: HOST });
  const res = await handleApi(relayRequest(body), ENV, {});
  assert.equal(res.status, 403);
});

await run("wrong signature -> 401", async () => {
  const res = await handleApi(relayRequest(BODY, sign(BODY, "whsec_wrong")), ENV, {});
  assert.equal(res.status, 401);
});

await run("stale timestamp -> 400", async () => {
  const t = Math.floor(Date.now() / 1000) - 3600;
  const res = await handleApi(relayRequest(BODY, undefined, SECRET, t), ENV, {});
  assert.equal(res.status, 400);
});

await run("missing secret -> fail closed 503", async () => {
  const res = await handleApi(relayRequest(BODY), { ...ENV, OWNER_RELAY_SECRET: "" }, {});
  assert.equal(res.status, 503);
});

await run("real event without id -> 400", async () => {
  const body = JSON.stringify({ type: "checkout.session.completed", data: { object: {} } });
  const res = await handleApi(relayRequest(body), ENV, {});
  assert.equal(res.status, 400);
});

await run("probe never touches the DB or provider", async () => {
  captured = [];
  await handleApi(relayRequest(BODY), ENV, {});
  assert.equal(captured.length, 0, `expected no provider calls, got ${captured.length}`);
});

// --- checkout mapping (offline-checkout.json: plans [], rejection only) ----
await run("checkout: unknown_plan rejected", async () => {
  const req = new Request("http://localhost:8787/api/pay/checkout", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ price_key: "not-a-plan" }),
  });
  const res = await handleApi(req, ENV, {});
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "unknown_plan");
});

await run("checkout: missing_price rejected when provider has none", async () => {
  globalThis.fetch = mockProvider([]);
  const req = new Request("http://localhost:8787/api/pay/checkout", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ price_key: "sync-plus-annual" }),
  });
  const res = await handleApi(req, ENV, {});
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, "price_not_found");
});

await run("checkout: wrong period (unknown key shape) rejected", async () => {
  const req = new Request("http://localhost:8787/api/pay/checkout", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ price_key: "sync-weekly" }),
  });
  const res = await handleApi(req, ENV, {});
  assert.equal(res.status, 400);
});

await run("checkout: stamps project + plan metadata on session and subscription", async () => {
  captured = [];
  globalThis.fetch = mockProvider([{ id: "price_offline_1", unit_amount: 10000, currency: "usd", recurring: { interval: "year" } }]);
  const req = new Request("http://localhost:8787/api/pay/checkout", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ price_key: "sync-plus-annual" }),
  });
  const res = await handleApi(req, ENV, {});
  assert.equal(res.status, 200);
  const call = captured.find((c) => c.url.includes("/checkout/sessions"));
  assert.ok(call, "no checkout session request captured");
  const params = new URLSearchParams(call.body);
  assert.equal(params.get("metadata[shipsite_project_id]"), PROJECT);
  assert.equal(params.get("metadata[price_key]"), "sync-plus-annual");
  assert.equal(params.get("subscription_data[metadata][shipsite_project_id]"), PROJECT);
  assert.equal(params.get("subscription_data[metadata][price_key]"), "sync-plus-annual");
  assert.equal(params.get("mode"), "subscription");
  assert.ok(!call.body.includes("sk_test"), "secret never sent in body");
});

// --- /api/auth/me against a standard shipsite_sessions row ---------------
const sha256HexSync = (text) => createHash("sha256").update(text, "utf8").digest("hex");

function mockDb(sessions = [], plans = []) {
  return {
    prepare(sql) {
      const params = [];
      const stmt = {
        bind(...args) { params.length = 0; params.push(...args); return stmt; },
        async first() {
          if (sql.includes("FROM shipsite_sessions")) {
            return sessions.find((r) => r.token_hash === params[0]) || null;
          }
          if (sql.includes("FROM plans")) {
            return plans.find((r) => r.user_id === params[0]) || null;
          }
          return null;
        },
        async all() { return { results: [] }; },
        async run() { return { success: true, meta: {} }; },
      };
      return stmt;
    },
  };
}

await run("auth/me: standard session row -> 200 signedIn true, free plan", async () => {
  const token = "offline_session_token_abc123";
  const db = mockDb([
    { id: "sess_1", token_hash: sha256HexSync(token), user_sub: "sub_offline_1", user_email: "buyer@example.com", user_name: "Offline Buyer", user_picture: null, expires_at: new Date(Date.now() + 86400000).toISOString() },
  ]);
  const req = new Request("http://localhost:8787/api/auth/me", { headers: { Cookie: `shipsite_session=${token}` } });
  const res = await handleApi(req, { ...ENV, DB: db }, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.signedIn, true);
  assert.equal(body.user.email, "buyer@example.com");
  assert.equal(body.user.name, "Offline Buyer");
  assert.equal(body.plan, "free");
  assert.equal(body.subscription, false);
});

await run("auth/me: no session cookie -> 401 signedIn false", async () => {
  const req = new Request("http://localhost:8787/api/auth/me", { headers: {} });
  const res = await handleApi(req, { ...ENV, DB: mockDb([]) }, {});
  assert.equal(res.status, 401);
  assert.equal((await res.json()).signedIn, false);
});

await run("auth/me: expired session row -> 401 signedIn false", async () => {
  const token = "offline_expired_token";
  const db = mockDb([
    { id: "sess_2", token_hash: sha256HexSync(token), user_sub: "sub_offline_2", user_email: "old@example.com", user_name: null, user_picture: null, expires_at: new Date(Date.now() - 3600000).toISOString() },
  ]);
  const req = new Request("http://localhost:8787/api/auth/me", { headers: { Cookie: `shipsite_session=${token}` } });
  const res = await handleApi(req, { ...ENV, DB: db }, {});
  assert.equal(res.status, 401);
  assert.equal((await res.json()).signedIn, false);
});

await run("auth/me: unknown token -> 401 signedIn false", async () => {
  const db = mockDb([
    { id: "sess_3", token_hash: sha256HexSync("some_other_token"), user_sub: "sub_offline_3", user_email: "x@example.com", user_name: null, user_picture: null, expires_at: new Date(Date.now() + 86400000).toISOString() },
  ]);
  const req = new Request("http://localhost:8787/api/auth/me", { headers: { Cookie: "shipsite_session=not_the_stored_token" } });
  const res = await handleApi(req, { ...ENV, DB: db }, {});
  assert.equal(res.status, 401);
  assert.equal((await res.json()).signedIn, false);
});

console.log(process.exitCode ? "OFFLINE TESTS FAILED" : "ALL OFFLINE TESTS PASSED");
