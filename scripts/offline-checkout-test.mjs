// Offline checkout harness — local test tool only, never shipped or built.
// Reads the approved offline contract (.shipsite/plan/offline-checkout.json),
// injects a mock payment provider via a stubbed fetch (no network), and
// asserts the checkout route's exact mapping: unknown plans, wrong periods
// and missing prices are rejected. With an empty plans contract (free-first
// launch, sales closed) only rejection tests are possible.
import { readFileSync } from "node:fs";
import { handleApi } from "../backend/api.mjs";

const contractPath = new URL("../.shipsite/plan/offline-checkout.json", import.meta.url);
const contract = JSON.parse(readFileSync(contractPath, "utf8"));
if (!contract.offlineOnly) throw new Error("contract is not offline-only; refusing to run");

const calls = [];
let mockPrice = null; // set per case: null = provider has no price

globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), method: init?.method || "GET" });
  const target = String(url);
  if (target.includes("/prices/search")) {
    return {
      status: 200,
      json: async () => ({ data: mockPrice ? [mockPrice] : [] }),
    };
  }
  throw new Error(`offline harness: unexpected outbound call to ${target}`);
};

const env = {
  SHIPSITE_PROJECT_ID: "offline-harness",
  SHIPSITE_ENVIRONMENT: "preview",
  PAYMENT_TEST_SECRET_KEY: process.env.OFFLINE_PAYMENT_KEY || "offline-harness-key",
};

const post = (body) =>
  new Request("https://offline.local/api/pay/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const results = [];
const expect = (name, promise, wantStatus, wantError) =>
  promise.then(async (res) => {
    const json = await res.json();
    const ok = res.status === wantStatus && json.error === wantError;
    results.push({ name, ok, got: `${res.status} ${json.error}` });
    if (!ok) process.exitCode = 1;
  });

// 1. unknown_plan: a plan the route does not sell
await expect("unknown_plan", handleApi(post({ price_key: "deluxe-pro" }), env, {}), 400, "unknown_plan");

// 2. missing_price: plan known but the provider holds no matching price
//    (the approved contract's plans list is empty, so this is the only
//    positive-key case available offline)
mockPrice = null;
await expect("missing_price", handleApi(post({ price_key: "sync" }), env, {}), 502, "price_not_found");

// 3. wrong_interval: price exists but its period does not match the plan
mockPrice = { id: "price_offline", recurring: { interval: "month" } };
await expect("wrong_interval", handleApi(post({ price_key: "sync-annual" }), env, {}), 400, "wrong_interval");

for (const { name, ok, got } of results) console.log(`${ok ? "PASS" : "FAIL"} ${name} -> ${got}`);
if (process.exitCode) throw new Error("offline checkout harness failed");
console.log(`offline checkout harness passed (${results.length} rejection cases, ${calls.length} captured provider calls, no network reached)`);
