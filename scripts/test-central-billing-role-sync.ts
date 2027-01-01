import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { syncRolesAfterBillingEvent } from "../functions/_lib/central-billing-role-sync";
import { onRequest as stripeWebhook } from "../functions/api/stripe/webhook";
import { createWebhookFixture } from "./fixtures/billing-webhook";
import type { Env, PagesContext } from "../functions/_lib/types";

const identity = "123456789012345678";
let rows: Array<{ discord_user_id: unknown }> = [{ discord_user_id: identity }];
let reads = 0;
const calls: string[] = [];
const db = { prepare(sql: string) {
  assert.match(sql, /stripe_mode = 'live'[\s\S]*outcome = 'applied'/);
  return { bind(id: string) {
    assert.equal(id, "evt_test");
    return { async all() { reads++; return { success: true, results: rows }; } };
  } };
} } as unknown as D1Database;
const env = { DB: db, DZN_MEMBER_ROLE_SYNC_ENABLED: "true" } as Env;
const sync = async (_env: Env, id: string) => { calls.push(id); return "unavailable" as const; };
async function run() {
  assert.equal(await syncRolesAfterBillingEvent({ ...env, DZN_MEMBER_ROLE_SYNC_ENABLED: undefined }, { id: "evt_test", livemode: true }, sync), "disabled");
  assert.equal(reads, 0);
  assert.equal(await syncRolesAfterBillingEvent(env, { id: "evt_test", livemode: false }, sync), "unavailable");
  assert.equal(await syncRolesAfterBillingEvent(env, { id: "bad", livemode: true }, sync), "unavailable");
  assert.equal(reads, 0);
  assert.equal(await syncRolesAfterBillingEvent(env, { id: "evt_test", livemode: true }, sync), "unavailable");
  assert.deepEqual(calls, [identity]);
  for (const invalid of [[], [{ discord_user_id: "not-a-discord-id" }], [{ discord_user_id: identity }, { discord_user_id: identity }]]) {
    rows = invalid;
    assert.equal(await syncRolesAfterBillingEvent(env, { id: "evt_test", livemode: true }, sync), "unavailable");
  }
  assert.deepEqual(calls, [identity]);
  rows = [{ discord_user_id: identity }];
  assert.equal(await syncRolesAfterBillingEvent(env, { id: "evt_test", livemode: true }, async () => { throw new Error("offline"); }), "unavailable");

  // Exercise the real HTTP handler with a signed synthetic event and local
  // SQLite, rather than calling only the helper. No network is contacted.
  const fixture = await createWebhookFixture();
  fixture.db.sqlite.exec(`UPDATE users SET discord_id = '${identity}' WHERE id = 'user-owner'`);
  const originalFetch = globalThis.fetch;
  const pending: Promise<unknown>[] = [];
  const webhookEnv = { ...fixture.env, STRIPE_SECRET_KEY: "sk_live_fixture", STRIPE_WEBHOOK_SECRET: "whsec_fixture",
    DZN_MEMBER_ROLE_SYNC_ENABLED: "true" } as Env;
  const payload = JSON.stringify({ id: "evt_role_integration", livemode: true, type: "checkout.session.completed",
    data: { object: { id: "cs_fixture", mode: "subscription", customer: "cus_fixture", subscription: "sub_fixture",
      metadata: { discord_user_id: identity } } } });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", "whsec_fixture").update(`${timestamp}.${payload}`).digest("hex");
  const makeRequest = (header: string) => new Request("https://local.test/api/stripe/webhook", {
    method: "POST", body: payload, headers: { "stripe-signature": header },
  });
  const context = (request: Request): PagesContext => ({ request, env: webhookEnv, params: {}, data: {},
    waitUntil: (promise) => { pending.push(promise); }, next: async () => new Response(null, { status: 404 }) });
  globalThis.fetch = async (input) => {
    assert.equal(String(input), "https://api.stripe.com/v1/subscriptions/sub_fixture");
    return Response.json({ id: "sub_fixture", customer: "cus_fixture", status: "active", livemode: true,
      current_period_start: 1788220800, current_period_end: 1790812800,
      items: { data: [{ price: { id: "price_pro_fixture" } }] } });
  };
  try {
    const rejected = await stripeWebhook(context(makeRequest(`t=${timestamp},v1=invalid`)));
    assert.equal(rejected.status, 400);
    assert.equal(pending.length, 0);
    const accepted = await stripeWebhook(context(makeRequest(`t=${timestamp},v1=${signature}`)));
    assert.equal(accepted.status, 200);
    assert.equal(pending.length, 1);
    // The real role synchronizer refuses to act without a complete protected
    // production configuration, even after billing was committed.
    assert.equal(await pending[0], "invalid_configuration");
    const receipt = fixture.db.sqlite.prepare("SELECT discord_user_id, outcome FROM billing_webhook_receipts WHERE event_id = ?")
      .get("evt_role_integration");
    assert.equal(receipt?.discord_user_id, identity);
    assert.equal(receipt?.outcome, "applied");
  } finally {
    globalThis.fetch = originalFetch;
    fixture.db.sqlite.close();
  }
  console.log("Billing role trigger: signed synthetic webhook and local SQLite only; no real Stripe or Discord request.");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
