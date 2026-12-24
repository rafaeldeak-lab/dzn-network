import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { Miniflare } from "miniflare";
import { fieldSeries, fieldTypes } from "../../lib/store-field-series";
import { createOrResumeStoreCheckout, listPublishedStore, reconcileStoreWebhook, storeRuntime } from "../../functions/_lib/store-commerce";
import { releaseFieldDesign } from "../../functions/_lib/store-field-release";
import { handlePrivateVault } from "../../functions/_lib/vault";
import { onRequestGet as catalogue, onRequestPost as saveDraft } from "../../functions/api/owner/store/catalog";
import { onRequest as publish } from "../../functions/api/owner/store/publish";
import type { Env, SessionUser } from "../../functions/_lib/types";
import { emptyVaultSlots, type VaultCabinetResponse } from "../../lib/vault";
import { createVaultLocalFixture, VAULT_LOCAL, vaultLocalEnv } from "./vault-local";

export async function testFieldSeries(apply: (db: D1Database, name: string) => Promise<void>) {
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }",
    compatibilityDate: "2026-05-08", d1Databases: ["DB"], d1Persist: false });
  const original = globalThis.fetch;
  try {
    const db = await mf.getD1Database("DB") as unknown as D1Database;
    await createVaultLocalFixture(db, { withStore: false });
    for (const file of ["0081_store_catalog_foundation.sql", "0082_store_order_inventory_foundation.sql",
      "0083_store_fulfilment_receipt_foundation.sql", "0084_store_commerce_runtime.sql"]) await apply(db, file);
    const env = { ...vaultLocalEnv(db), DZN_STORE_ENABLED: "true", DZN_STORE_ADMIN_ENABLED: "true",
      DZN_STORE_COMMERCE_ENABLED: "true", DZN_STORE_PUBLIC_ENABLED: "true", DZN_STORE_CHECKOUT_ENABLED: "true",
      DZN_PLATFORM_OWNER_DISCORD_IDS: "100000000000000001", STRIPE_SECRET_KEY: "sk_test_local",
      STRIPE_STORE_WEBHOOK_SECRET: "whsec_local", DZN_APP_URL: "https://dzn.test" } as Env;
    const actor: SessionUser = { id: VAULT_LOCAL.playerId, discord_id: "100000000000000001", username: "Local", avatar: null };
    const request = new Request("https://dzn.test/api/owner/store/publish");
    const cabinet = async (token: string = VAULT_LOCAL.playerToken) => {
      const response = await handlePrivateVault(new Request("https://dzn.test/api/player/vault",
        { headers: { cookie: "dzn_session=" + token } }), env, "player");
      assert.equal(response.status, 200);
      return await response.json() as VaultCabinetResponse;
    };
    const runtime = await storeRuntime(env, request, []);
    assert.equal(runtime.checkoutEnabled && runtime.vaultReady && runtime.fulfilmentEnabled, true);
    assert.equal(runtime.mode, "test");
    assert.equal((await storeRuntime(env, new Request("https://dayz-network.com"), [])).checkoutEnabled, false);
    assert.equal((await storeRuntime({ ...env, STRIPE_STORE_WEBHOOK_SECRET: "" } as Env, request, [])).paymentsEnabled, false);
    assert.equal((await storeRuntime({ ...env, DZN_VAULT_STORE_MODE: "live" } as Env, request, [])).vaultReady, false);
    const first = { fieldKey: fieldSeries[0].key, publish: true, expectedAmount: 300, expectedMode: "test" };
    for (const [token, origin, expected] of [["", "https://dzn.test", 401], [VAULT_LOCAL.otherToken, "https://dzn.test", 403],
      [VAULT_LOCAL.playerToken, "https://elsewhere.test", 403]] as const) {
      const response = await publish({ env, request: new Request(request, { method: "POST", headers: {
        cookie: "dzn_session=" + token, origin, "content-type": "application/json" }, body: JSON.stringify(first) }),
        next: async () => new Response(), params: {}, data: {}, waitUntil() {} });
      assert.equal(response.status, expected);
    }
    const ownerContext = (path: string, body?: unknown) => ({
      env, request: new Request("https://dzn.test/api/owner/store/" + path, {
        method: body ? "POST" : "GET", headers: { cookie: "dzn_session=" + VAULT_LOCAL.playerToken,
          origin: "https://dzn.test", "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }), next: async () => new Response(), params: {}, data: {}, waitUntil() {},
    });
    const reserved = await saveDraft(ownerContext("catalog", { product: { productKey: " DZN_FIELD_toxic-crown " } }));
    assert.equal((await reserved.json() as {error: string}).error, "RESERVED_DESIGN_KEY");
    const prices = new Map<string, {id: string; lookup_key: string; unit_amount: number}>();
    globalThis.fetch = async (url, init) => {
      const target = new URL(url instanceof Request ? url.url : url);
      if (target.hostname !== "api.stripe.com") return original(url, init);
      if (init?.method === "POST") {
        const body = new URLSearchParams(String(init.body)), key = body.get("lookup_key")!;
        assert.equal(body.get("currency"), "gbp");
        assert.equal(body.has("recurring[interval]"), false);
        assert.equal(new Headers(init.headers).get("idempotency-key"), "dzn-release-v1-" + key);
        assert.equal(prices.has(key), false);
        const price = { id: "price_test_" + prices.size, lookup_key: key, unit_amount: Number(body.get("unit_amount")) };
        prices.set(key, price);
        return Response.json(price);
      }
      if (target.pathname === "/v1/prices") return Response.json({ data: [prices.get(target.searchParams.get("lookup_keys[0]")!)].filter(Boolean) });
      const found = [...prices.values()].find(item => target.pathname === "/v1/prices/" + item.id);
      return Response.json({ ...found, active: true, currency: "gbp", type: "one_time", livemode: false });
    };
    for (const invalid of [{ expectedAmount: 1 }, { expectedMode: "live" }, { publish: false }, { fieldKey: "unmapped" }]) {
      assert.equal((await releaseFieldDesign(env, request, actor, { ...first, ...invalid })).ok, false);
    }
    assert.equal(prices.size, 0);
    assert.equal(fieldSeries.length, 18);
    assert.equal(new Set(fieldSeries.map(item => item.image)).size, 18);
    for (const type of Object.keys(fieldTypes)) assert.equal(fieldSeries.filter(item => item.type === type).length, 3);
    for (const [i, design] of fieldSeries.entries()) {
      assert.ok(existsSync("public" + design.image));
      if (design.video) assert.ok(existsSync("public" + design.video));
      assert.equal(design.price, design.type === "supporter_pack" ? 300 : 200);
      const input = { ...first, fieldKey: design.key, expectedAmount: design.price };
      const released = await publish(ownerContext("publish", input));
      assert.equal(released.ok, true, await released.text());
      assert.ok((await releaseFieldDesign(env, request, actor, input)).ok);
      const store = await listPublishedStore(env);
      if (!store.ok) throw new Error("Missing local catalogue");
      const item = store.products.find(p => p.product_key === design.key)!;
      assert.equal(item.unit_amount_minor, design.price);
      const session = "cs_test_field" + i, intent = "pi_field" + i;
      const checkout = await createOrResumeStoreCheckout(env, request, actor, {
        publicationId: item.publication_id, requestKey: "test-field-order-" + i, digitalDeliveryConsent: true,
      }, { createCheckout: async params => ({
        id: session, url: "https://checkout.stripe.com/c/pay/local", status: "open", mode: "payment",
        livemode: false, client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
        metadata: { dzn_store_order_id: String(params.client_reference_id) },
      }) });
      if (!checkout.ok) throw new Error(checkout.error);
      const metadata = { dzn_store_order_id: checkout.order.id };
      const event = { id: "evt_field" + i, type: "checkout.session.completed", livemode: false,
        data: { object: { id: session, payment_status: "paid", payment_intent: intent, amount_total: design.price, currency: "gbp", metadata } } };
      await reconcileStoreWebhook(env, event, JSON.stringify(event));
      assert.ok((await reconcileStoreWebhook(env, event, JSON.stringify(event))).duplicate);
      const vault = await cabinet();
      assert.equal(vault.items.length, 1);
      assert.equal(vault.items[0].catalog.artUrl, design.image);
      assert.equal(vault.items[0].catalog.kind, design.type === "profile_theme" ? "scene" : "card");
      assert.equal((await cabinet(VAULT_LOCAL.otherToken)).items.length, 0);
      const slots = emptyVaultSlots();
      if (design.type === "profile_theme") slots.scene = vault.items[0].id;
      else slots.hero = vault.items[0].id;
      const equip = await handlePrivateVault(new Request("https://dzn.test/api/player/vault", {
        method: "PUT", headers: { cookie: "dzn_session=" + VAULT_LOCAL.playerToken,
          origin: "https://dzn.test", "content-type": "application/json" },
        body: JSON.stringify({ slots, published: false, expectedVersion: vault.showcase.version }),
      }), env, "player");
      assert.equal(equip.status, 200, await equip.text());
      assert.deepEqual((await cabinet()).showcase.slots, slots);
      const refund = { id: "evt_field_refund" + i, type: "charge.refunded", livemode: false,
        data: { object: { id: "ch_field" + i, payment_intent: intent, refunded: true, amount_refunded: design.price, metadata } } };
      await reconcileStoreWebhook(env, refund, JSON.stringify(refund));
      assert.equal((await cabinet()).items.length, 0);
    }
    assert.equal(prices.size, 18);
    const admin = await catalogue(ownerContext("catalog?limit=100"));
    assert.equal(admin.status, 200);
    const payload = await admin.json() as {runtime: typeof runtime};
    assert.equal(payload.runtime.publications?.filter(p => p.available === 1).length, 18);
    assert.doesNotMatch(JSON.stringify(payload), /price_test_|whsec_|sk_test_|stripe_price_id/i);
    const disabled = await listPublishedStore({ ...env, DZN_VAULT_ENABLED: "false" } as Env);
    assert.ok(disabled.ok && disabled.products.length === 0);
    console.log("18 Field series purchases verified with simulated Stripe, private delivery, retries and reversals.");
  } finally {
    globalThis.fetch = original;
    await mf.dispose();
  }
}
