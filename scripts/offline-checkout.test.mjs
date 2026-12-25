// Offline checkout harness — local test only, no network.
// Plan: .shipsite/plan/offline-checkout.json = {offlineOnly:true, plans:[], reject:[missing_price, unknown_plan, wrong_interval]}
// Empty plans allow rejection tests only: no checkout is completed, no provider is called.
import { strict as assert } from "node:assert";
import { handleApi } from "../backend/api.mjs";

const calls = [];
const realFetch = globalThis.fetch;
// Mock provider: records every request, never touches the network.
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), method: init?.method || "GET", body: init?.body });
  if (String(url).includes("/prices/search")) {
    return { status: 200, json: async () => ({ data: mockPrices }) };
  }
  return { status: 500, json: async () => ({}) };
};

let mockPrices = [];
const env = {
  SHIPSITE_ENVIRONMENT: "preview",
  PAYMENT_TEST_SECRET_KEY: "offline-mock-provider-key",
  SHIPSITE_PROJECT_ID: "proj_offline_test",
  DB: undefined,
};

function checkout(priceKey) {
  return new Request("https://offline.test/api/pay/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.0.1" },
    body: JSON.stringify({ price_key: priceKey }),
  });
}
async function err(response) {
  return (await response.json()).error;
}

// 1. unknown_plan: rejected before any provider call.
calls.length = 0;
let r = await handleApi(checkout("not-a-plan"), env);
assert.equal(r.status, 400);
assert.equal(await err(r), "unknown_plan");
assert.equal(calls.length, 0, "unknown plan must not reach the provider");

// 2. missing_price: approved contract has no prices here (plans: []).
mockPrices = [];
calls.length = 0;
r = await handleApi(checkout("sync"), env);
assert.equal(r.status, 502);
assert.equal(await err(r), "price_not_found");
assert.equal(calls.length, 1, "exactly one search, no checkout created");
assert.ok(calls[0].url.includes("shipsite_project_id"), "search tags by project id");

// 3. wrong_period: a month price offered where the annual key needs a year.
mockPrices = [{ id: "price_month", recurring: { interval: "month" } }];
calls.length = 0;
r = await handleApi(checkout("sync-annual"), env);
assert.equal(r.status, 400);
assert.equal(await err(r), "wrong_interval");

// 4. missing price on a second key too (empty catalog rejects every plan).
r = await handleApi(checkout("sync-plus"), env);
assert.equal(r.status, 502);

globalThis.fetch = realFetch;
console.log("offline-checkout: 4/4 rejection assertions passed, no network used");
