import { mock } from "node:test";
import { drawCrate, reserveCrate, uniqueDelivery } from "../../functions/_lib/crate-packs";
import { crateMarket, crateReview, crateTerms, crateTiers, editionArt, editionFor, editions, fixedContents, tierPool } from "../../lib/crate-editions";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { fieldDesign, fieldSeries, fieldTypes, firstEditionArt, originalFieldSeries } from "../../lib/store-field-series";
import { createOrResumeStoreCheckout, listPublishedStore, listStorePurchases, reconcileStoreWebhook, storeRuntime } from "../../functions/_lib/store-commerce";
import { releaseFieldDesign } from "../../functions/_lib/store-field-release";
import { handlePrivateVault } from "../../functions/_lib/vault";
import { onRequestGet as catalogue, onRequestPost as saveDraft } from "../../functions/api/owner/store/catalog";
import { onRequest as publish } from "../../functions/api/owner/store/publish";
import { onRequest as publicCatalogue } from "../../functions/api/store/catalog";
import type { Env, SessionUser } from "../../functions/_lib/types";
import { emptyVaultSlots, supporterCardArtworkUrl, type VaultCabinetResponse } from "../../lib/vault";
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
    const cabinet = async (token: string = VAULT_LOCAL.playerToken, settings = env) => {
      const response = await handlePrivateVault(new Request("https://dzn.test/api/player/vault",
        { headers: { cookie: "dzn_session=" + token } }), settings, "player");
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
    assert.equal(originalFieldSeries.length, 18);
    assert.equal(fieldSeries.length, 30);
    assert.equal(new Set(fieldSeries.map(item => item.key)).size, 30);
    const counts = { supporter_pack: 6, profile_theme: 4, calling_card_pack: 6, chat_cosmetic_pack: 4,
      group_branding_pack: 5, event_presentation_theme: 5 };
    for (const series of ["Ranked", "Glory", "Aftermath"]) {
      const cards = fieldSeries.filter(item => item.edition.startsWith(series + " · "));
      assert.equal(cards.length, 4);
      assert.equal(cards.filter(item => item.price === 300).length, 1);
    }
    assert.equal(new Set(fieldSeries.map(item => item.image)).size, 30);
    for (const type of Object.keys(fieldTypes) as (keyof typeof fieldTypes)[]) {
      assert.equal(fieldSeries.filter(item => item.type === type).length, counts[type]);
    }
    const artwork = [...fieldSeries, firstEditionArt];
    assert.equal(fieldDesign(firstEditionArt.key), undefined);
    assert.equal(supporterCardArtworkUrl(firstEditionArt.key), firstEditionArt.image);
    assert.equal(new Set(artwork.flatMap(card => [card.video, card.previewVideo])).size, 62);
    for (const design of artwork) {
      assert.ok(existsSync("public" + design.image));
      const stem = design === firstEditionArt ? "/store/cards/field/first-edition" : design.image.replace(/\.webp$/, "");
      assert.equal(design.video, stem + ".mp4");
      assert.equal(design.previewVideo, stem + "-preview.mp4");
      const durations: number[] = [];
      for (const [file, height, budget] of [[design.video, 1200, 6_500_000], [design.previewVideo, 600, 2_000_000]] as const) {
        const mp4 = readFileSync("public" + file);
        const table = mp4.indexOf("stsd");
        const moov = mp4.indexOf("moov"), mdat = mp4.indexOf("mdat");
        assert.ok(moov > 0 && table > moov && table < mdat);
        const avc = table + 16;
        assert.equal(mp4.toString("ascii", avc, avc + 4), "avc1");
        assert.equal(mp4.subarray(moov, mdat).includes("soun"), false);
        assert.deepEqual([mp4.readUInt16BE(avc + 28), mp4.readUInt16BE(avc + 30)], [design.aspect * height, height]);
        assert.ok(mp4.length < budget);
        const header = mp4.indexOf("mvhd", moov);
        assert.ok(header > moov && header < mdat);
        assert.equal(mp4[header + 4], 0);
        durations.push(mp4.readUInt32BE(header + 20) / mp4.readUInt32BE(header + 16));
      }
      assert.equal(durations[0], durations[1], design.name);
      const mythic = fieldDesign(design.key)?.type === "supporter_pack";
      assert.ok(durations[0] >= (mythic ? 7 : 2) && durations[0] <= 9, design.name);
    }
    for (const [i, design] of fieldSeries.entries()) {
      assert.equal(design.price, design.type === "supporter_pack" ? 300 : 200);
      const input = { ...first, fieldKey: design.key, expectedAmount: design.price };
      const released = await publish(ownerContext("publish", input));
      assert.equal(released.ok, true, await released.text());
      assert.ok((await releaseFieldDesign(env, request, actor, input)).ok);
      const store = await listPublishedStore(env);
      if (!store.ok) throw new Error("Missing local catalogue");
      const item = store.products.find(p => p.product_key === design.key)!;
      assert.equal(item.unit_amount_minor, design.price);
      const bypass = await createOrResumeStoreCheckout(env, request, actor, {
        publicationId: item.publication_id, requestKey: "field-as-crate-" + i, crateOffer: "invalid",
      }, { createCheckout: async () => assert.fail("Crate offers cannot bypass Store consent") });
      assert.ok(!bypass.ok && bypass.error === "INVALID_ORDER_REQUEST");
      const session = "cs_test_field" + i, intent = "pi_field" + i;
      const checkout = await createOrResumeStoreCheckout(env, request, actor, {
        publicationId: item.publication_id, requestKey: "test-field-order-" + i,
      }, { createCheckout: async params => ({
        id: session, url: "https://checkout.stripe.com/c/pay/local", status: "open", mode: "payment", consent_collection: { terms_of_service: "required" },
        livemode: false, client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
        metadata: { dzn_store_order_id: String(params.client_reference_id) },
      }) });
      if (!checkout.ok) throw new Error(checkout.error);
      const metadata = { dzn_store_order_id: checkout.order.id };
      const event = { id: "evt_field" + i, type: "checkout.session.completed", livemode: false,
        data: { object: { id: session, payment_status: "paid", consent: { terms_of_service: "accepted" }, payment_intent: intent, amount_total: design.price, currency: "gbp", metadata } } };
      await reconcileStoreWebhook(env, event, JSON.stringify(event));
      assert.ok((await reconcileStoreWebhook(env, event, JSON.stringify(event))).duplicate);
      assert.deepEqual((await listStorePurchases(env, actor)).ownedProductKeys, [design.key]);
      const repeat = await createOrResumeStoreCheckout(env, request, actor, {
        publicationId: item.publication_id, requestKey: "test-second-attempt-" + i,
      }, { createCheckout: async () => assert.fail("A second purchase must stop before Stripe") });
      assert.ok(!repeat.ok && repeat.error === "PURCHASE_LIMIT_REACHED");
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
      assert.deepEqual((await listStorePurchases(env, actor)).ownedProductKeys, []);
      assert.equal((await cabinet()).items.length, 0);
    }
    assert.equal(prices.size, 30);
    const admin = await catalogue(ownerContext("catalog?limit=100"));
    assert.equal(admin.status, 200);
    const payload = await admin.json() as {runtime: typeof runtime};
    assert.equal(payload.runtime.publications?.filter(p => p.available === 1).length, 30);
    assert.doesNotMatch(JSON.stringify(payload), /price_test_|whsec_|sk_test_|stripe_price_id/i);
    const disabled = await listPublishedStore({ ...env, DZN_VAULT_ENABLED: "false" } as Env);
    assert.ok(disabled.ok && disabled.products.length === 0);
    assert.equal(new Set(editions.map(item => item.id)).size, 972);
    assert.equal(new Set(editions.map(item => item.name)).size, 972);
    const testEnv = { ...env, DZN_CRATE_TEST_CHECKOUT_ENABLED: "true" } as Env;
    for (const tier of crateTiers) {
      const pool = tierPool(tier).map(item => item.id);
      assert.equal(pool.length, 324);
      const kinds = new Set(tierPool(tier).map(item => item.kind));
      assert.equal(kinds.size, 9);
      for (const kind of kinds) assert.equal(tierPool(tier).filter(item => item.kind === kind).length, 36);
      assert.equal(pool.filter(id => editionArt(id)?.signature).length, 1);
      assert.equal(pool.slice(0, 36).filter(id => editionArt(id)?.signature).length, 1);
      for (const id of pool) {
        const art = editionArt(id)!;
        assert.ok(art.box && art.finish >= 0 && art.finish < 27);
        assert.equal(art.rail, crateTiers.indexOf(tier) + 1);
      }
      for (const [variant, finish] of tier.finishes.slice(0, 3).entries()) {
        const id = tier.key + "-" + variant + "-supply-whiteout-weapon";
        assert.equal(editionFor(id)?.name, "Permafrost · " + finish);
        assert.equal(editionArt(id)?.finish, crateTiers.indexOf(tier) * 3 + variant);
      }
      const review = crateReview(tier, pool.length)!;
      assert.equal(review.odds, tier.id === "mythic" ? "1.08" : "0.93");
      assert.equal(crateReview(tier, tier.id === "mythic" ? 3 : 2), null);
      assert.equal(crateReview(tier, pool.length + 1), null);
      assert.equal(crateReview(tier, 4)?.odds, tier.id === "mythic" ? "87.50" : "75.00");
      assert.ok(review.terms.includes("£" + tier.price / 100 + " once"));
      assert.ok(review.terms.includes("£" + tier.cap * tier.price / 100));
      let extras = 0;
      for (let byte = 0; byte < 256; byte++) {
        const drop = drawCrate(tier, pool, byte);
        if (drop.extra) extras++;
        assert.equal(new Set(drop.items).size, drop.extra ? 4 : 3);
      }
      assert.equal(extras, tier.id === "mythic" ? 128 : 0);
      // Enumerate each possible start against a fixed shuffle. Every item must
      // occur exactly k times in n draws, including partially collected pools.
      for (const size of [pool.length, 253, 72, 59, 12, 9, 5, 4]) {
        for (const count of tier.id === "mythic" ? [3,4] : [3]) {
          const counts = new Map(pool.slice(0, size).map(id => [id, 0]));
          let next = 0;
          const rng = mock.method(crypto, "getRandomValues", (array: Uint32Array) => {
            const index = next;
            next = 0;
            return array.fill(index);
          });
          try {
            for (let start = 0; start < size; start++) {
              next = start;
              const { items } = drawCrate(tier, [...counts.keys()], count === 4 ? 0 : 255);
              assert.equal(new Set(items).size, count);
              if (size >= count * tier.finishes.length) assert.equal(new Set(items.map(id => id.slice(tier.key.length + 3))).size, count);
              for (const id of items) counts.set(id, counts.get(id)! + 1);
            }
            assert.ok([...counts.values()].every(n => n === count));
          } finally { rng.mock.restore(); }
        }
      }
      const release = { ...first, fieldKey: tier.key, expectedAmount: tier.price };
      assert.equal((await releaseFieldDesign(env, request, actor, release)).ok, false);
      assert.equal((await releaseFieldDesign({ ...testEnv, STRIPE_SECRET_KEY: "sk_live_disabled" }, request, actor, release)).ok, false);
      const released = await releaseFieldDesign(testEnv, request, actor, release);
      assert.ok(released.ok, JSON.stringify(released));
      const list = await listPublishedStore(testEnv);
      if (!list.ok) throw new Error("Missing crate offers");
      const offer = list.crateOffers.find(item => item.product_key === tier.key)!;
      assert.ok(offer);
      assert.equal(list.products.length, 30);
      const input = { publicationId: offer.publication_id, requestKey: "sealed-order-" + tier.id };
      assert.equal((await createOrResumeStoreCheckout(testEnv, request, actor, input)).ok, false);
      const session = "cs_test_pack" + tier.id, intent = "pi_pack" + tier.id;
      const paidInput = { ...input, crateOffer: review.consent };
      const oldOffer = [crateTerms, "review-v1", tier.key, tier.price, tier.cap, 72, tier.id === "mythic" ? "4.86" : "4.17"].join(":");
      const oldTab = await createOrResumeStoreCheckout(testEnv, request, actor, { ...input, crateOffer: oldOffer });
      assert.ok(!oldTab.ok && oldTab.error === "CRATE_REVIEW_REQUIRED");
      const wrong = await createOrResumeStoreCheckout(testEnv, request, actor, { ...input, crateOffer: crateTerms });
      assert.ok(!wrong.ok && wrong.error === "CRATE_REVIEW_REQUIRED");
      assert.equal((await db.prepare("SELECT id FROM store_commerce_orders WHERE request_key=?").bind(input.requestKey).first()), null);
      const pending = await reserveCrate(db, actor.id, tier, "test");
      assert.ok(pending);
      const order = await createOrResumeStoreCheckout(testEnv, request, actor, paidInput, { createCheckout: async params => ({
        id: session, url: "https://checkout.stripe.com/c/pay/local", status: "open", mode: "payment", consent_collection: { terms_of_service: "required" },
        livemode: false, client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
        metadata: { dzn_store_order_id: String(params.client_reference_id) },
      }) });
      assert.ok(order.ok, JSON.stringify(order));
      assert.doesNotMatch(JSON.stringify(order), /supply-|_pick/);
      const recorded = await db.prepare("SELECT immutable_item_snapshot_json AS snapshot FROM store_commerce_orders WHERE id=?")
        .bind(order.order.id).first<{snapshot:string}>();
      const snapshot = JSON.parse(recorded!.snapshot);
      assert.deepEqual(snapshot.crateReview, review);
      assert.equal(snapshot.digitalDeliveryConsent, undefined);
      assert.equal(snapshot.crateEligibility, undefined);
      assert.equal(snapshot.crateCheckout.acceptedAt, undefined);
      assert.equal(snapshot.crateCheckout.version, "stripe-crate-v1");
      const wrongRetry = await createOrResumeStoreCheckout(testEnv, request, actor, { ...input, crateOffer: crateReview(tier, pool.length - 3)!.consent });
      assert.ok(!wrongRetry.ok && wrongRetry.error === "CRATE_REVIEW_REQUIRED");
      await assert.rejects(() => pending.guard.run(), /integer overflow/);
      assert.equal((await cabinet()).items.length, 0);
      assert.equal((await createOrResumeStoreCheckout(testEnv, request, actor, { ...paidInput, requestKey: input.requestKey + "2" })).ok, false);
      const metadata = { dzn_store_order_id: order.order.id };
      const event = { id: "evt_paid_" + tier.id, type: "checkout.session.completed", livemode: false,
        data: { object: { id: session, payment_status: "paid", consent: { terms_of_service: "accepted" }, payment_intent: intent, amount_total: tier.price, currency: "gbp", metadata } } };
      await reconcileStoreWebhook(testEnv, event, JSON.stringify(event));
      const unlocked = await cabinet();
      const ids = unlocked.items.map(item => item.catalog.id);
      assert.ok(ids.length === 3 || (tier.id === "mythic" && ids.length === 4));
      assert.deepEqual(unlocked.paidCrates?.[0]?.items, ids);
      assert.equal((await cabinet(VAULT_LOCAL.playerToken, testEnv)).deliveredCrates?.[tier.key], 1);
      // Local D1 only. A test delivery cannot consume a live edition or vice versa.
      const liveReservation = await reserveCrate(db, actor.id, tier, "live");
      assert.equal(liveReservation?.crate.poolSize, pool.length);
      await uniqueDelivery(db, actor.id, tier.key, order.order.id, "live").run();
      const liveCabinet = await cabinet(VAULT_LOCAL.playerToken, { ...testEnv, DZN_VAULT_STORE_MODE: "live" } as Env);
      assert.equal(liveCabinet.paidCrates?.length, 0);
      assert.ok(ids.every(id => pool.includes(id)));
      assert.deepEqual((await cabinet()).paidCrates, unlocked.paidCrates);
      assert.equal((await cabinet(VAULT_LOCAL.otherToken)).items.length, 0);
      const slots = emptyVaultSlots();
      slots.hero = unlocked.items[0].id;
      const equip = await handlePrivateVault(new Request("https://dzn.test/api/player/vault", {
        method: "PUT", headers: { cookie: "dzn_session=" + VAULT_LOCAL.playerToken, origin: "https://dzn.test", "content-type": "application/json" },
        body: JSON.stringify({ slots, published: true, expectedVersion: unlocked.showcase.version }),
      }), testEnv, "player");
      assert.equal(equip.status, 200, await equip.text());
      // A second purchase must have its own receipt and exclude every edition already delivered.
      const stale = await createOrResumeStoreCheckout(testEnv, request, actor, { ...paidInput, requestKey: input.requestKey + "-stale" });
      assert.ok(!stale.ok && stale.error === "CRATE_REVIEW_REQUIRED");
      const second = await createOrResumeStoreCheckout(testEnv, request, actor, {
        ...paidInput, requestKey: input.requestKey + "-again", crateOffer: crateReview(tier, pool.length - ids.length)!.consent },
        { createCheckout: async params => ({
          id: session + "2", url: "https://checkout.stripe.com/c/pay/local", status: "open", mode: "payment", consent_collection: { terms_of_service: "required" },
          livemode: false, client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
          metadata: { dzn_store_order_id: String(params.client_reference_id) },
        }) });
      assert.ok(second.ok, JSON.stringify(second));
      assert.notEqual(second.order.id, order.order.id);
      const next = { ...event, id: event.id + "2", data: { object: { ...event.data.object, id: session + "2",
        payment_intent: intent + "2", metadata: { dzn_store_order_id: second.order.id } } } };
      await reconcileStoreWebhook(testEnv, next, JSON.stringify(next));
      await reconcileStoreWebhook(testEnv, next, JSON.stringify(next));
      const combined = await cabinet();
      assert.equal(combined.paidCrates?.length, 2);
      assert.ok(combined.items.length >= ids.length + 3);
      assert.equal(new Set(combined.items.map(item => item.catalog.id)).size, combined.items.length);
      const refund = { id: "evt_case_refund_" + tier.id, type: "charge.refunded", livemode: false,
        data: { object: { id: "ch_crate" + tier.id, payment_intent: intent, refunded: true, amount_refunded: tier.price, metadata } } };
      await reconcileStoreWebhook(testEnv, refund, JSON.stringify(refund));
      const single = await cabinet(VAULT_LOCAL.playerToken, testEnv);
      assert.equal(single.paidCrates?.length, 1);
      assert.equal(single.deliveredCrates?.[tier.key], 2);
      assert.ok(ids.every(id => single.drawnEditions?.includes(id)));
      assert.deepEqual((await cabinet(VAULT_LOCAL.otherToken, testEnv)).drawnEditions, []);
      assert.equal(single.paidCrates?.[0]?.id, second.order.id);
      assert.ok(single.items.every(item => !ids.includes(item.catalog.id)));
      const reverseSecond = { ...refund, id: refund.id + "2", data: { object: {
        ...refund.data.object, id: refund.data.object.id + "2", payment_intent: intent + "2", metadata: { dzn_store_order_id: second.order.id },
      } } };
      await reconcileStoreWebhook(testEnv, reverseSecond, JSON.stringify(reverseSecond));
      assert.equal((await cabinet()).items.length, 0);

      // Force the same selection on an expired order and its replacement in this isolated fixture.
      if (tier.id === "origin") {
        const reserve = async (suffix: string) => {
          const rng = mock.method(crypto, "getRandomValues", (array: Uint32Array) => array.fill(0));
          try {
            const created = await createOrResumeStoreCheckout(testEnv, request, actor,
              { ...paidInput, requestKey: input.requestKey + suffix, crateOffer: crateReview(tier, pool.length - combined.items.length)!.consent }, { createCheckout: async params => ({
                id: session + suffix, url: "https://checkout.stripe.com/c/pay/local", status: "open", mode: "payment", consent_collection: { terms_of_service: "required" },
                livemode: false, client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
                metadata: { dzn_store_order_id: String(params.client_reference_id) },
              }) });
            assert.ok(created.ok, JSON.stringify(created));
            return { ...event, id: event.id + suffix, data: { object: { ...event.data.object, id: session + suffix,
              payment_intent: intent + suffix, metadata: { dzn_store_order_id: created.order.id } } } };
          } finally { rng.mock.restore(); }
        };
        const late = await reserve("late");
        const expired = { ...late, id: "evt_pack_expired", type: "checkout.session.expired" };
        await reconcileStoreWebhook(testEnv, expired, JSON.stringify(expired));
        const replacement = await reserve("replacement");
        const result = await reconcileStoreWebhook(testEnv, late, JSON.stringify(late));
        assert.equal(result.processingStatus, "manual_review");
        assert.equal((await cabinet()).items.length, 0);
        await reconcileStoreWebhook(testEnv, replacement, JSON.stringify(replacement));
        const replaced = await cabinet();
        assert.equal(replaced.items.length, 3);
        assert.ok(replaced.items.every(row => !combined.items.some(prior => prior.catalog.id === row.catalog.id)));
        const reverse = { ...refund, id: "evt_replacement_refund", data: { object: { ...refund.data.object,
          id: "ch_replacement", payment_intent: intent + "replacement", metadata: replacement.data.object.metadata } } };
        await reconcileStoreWebhook(testEnv, reverse, JSON.stringify(reverse));
        assert.equal((await cabinet()).items.length, 0);
      }
    }
    // Exercise the production branch entirely in local D1, with an isolated
    // mock price list and no network or real account credentials.
    const uk = { ...env, DZN_APP_URL: "https://dayz-network.com", STRIPE_SECRET_KEY: "sk_live_localfixture",
      DZN_STORE_LIVE_CHECKOUT_ENABLED: "true", DZN_VAULT_STORE_MODE: "live",
      DZN_BILLING_SELLER_NAME: "Fixture", DZN_BILLING_SUPPORT_EMAIL: "support@example.test" } as Env;
    const paused = { ...uk, DZN_CRATE_LIVE_CHECKOUT_PAUSED: "true" } as Env;
    const origin = "https://dayz-network.com";
    const checkout = new Request(origin + "/api/store/orders", { headers: { "cf-ipcountry": "GB" } });
    // A forged GB header must not override the trusted connection metadata.
    const from = (country: string, regionCode?: string) => Object.assign(new Request(checkout), { cf: { country, regionCode } });
    const british = from("GB");
    const blockedMarkets = [checkout, from("XX"), from("T1"), from("CU"), from("IR"), from("KP"), from("SY"),
      from("UA"), from("UA", "09"), from("UA", "UA-14"), from("UA", "40"), from("UA", "43"), from("RU", "CR"),
      Object.assign(new Request(request), {cf:{country:"GB"}})];
    const localPrices = new Map<string, { id: string; lookup_key: string; unit_amount: number }>();
    globalThis.fetch = async (url, init) => {
      const target = new URL(url instanceof Request ? url.url : url);
      assert.equal(target.hostname, "api.stripe.com");
      if (target.pathname === "/v1/prices" && init?.method === "POST") {
        const body = new URLSearchParams(String(init.body));
        const key = body.get("lookup_key")!;
        const price = { id: "price_local_live_" + localPrices.size, lookup_key: key, unit_amount: Number(body.get("unit_amount")) };
        localPrices.set(key, price);
        return Response.json(price);
      }
      if (target.pathname === "/v1/prices") return Response.json({ data: [] });
      const price = [...localPrices.values()].find(p => target.pathname === "/v1/prices/" + p.id);
      assert.ok(price);
      return Response.json({ ...price, active: true, currency: "gbp", type: "one_time", livemode: true });
    };
    for (const tier of crateTiers) {
      const release = { fieldKey: tier.key, expectedMode: "live", expectedAmount: tier.price, publish: true };
      assert.equal((await releaseFieldDesign(uk, british, actor, release)).ok, false);
      const selected = { ...release, crateMarket };
      assert.equal((await releaseFieldDesign(paused, british, actor, selected)).ok, false);
      assert.equal((await releaseFieldDesign(uk, request, actor, selected)).ok, false);
      const sent = await releaseFieldDesign(uk, british, actor, selected);
      assert.ok(sent.ok, JSON.stringify(sent));
      const list = await listPublishedStore(uk, british);
      assert.ok(list.ok && list.crateMode === "live");
      const offer = list.crateOffers.find(row => row.product_key === tier.key)!;
      assert.equal(offer.unit_amount_minor, tier.price);
      assert.equal(offer.lifetime_limit_per_account, tier.cap);
      const input = { publicationId: offer.publication_id, requestKey: "local-live-order-" + tier.id,
        crateOffer: crateReview(tier, tierPool(tier).length)!.consent };
      for (const req of blockedMarkets) {
        const blocked = await createOrResumeStoreCheckout(uk, req, actor, input);
        assert.ok(!blocked.ok && blocked.error === "CRATE_REGION");
      }
      const wrongFormat = await createOrResumeStoreCheckout(uk, from("BE"), actor, input);
      assert.ok(!wrongFormat.ok && wrongFormat.error === "CRATE_REVIEW_REQUIRED");
      const outdated = await createOrResumeStoreCheckout(uk, from("US"), actor, { ...input, crateEligibility: "uk-adult-v1" });
      assert.ok(!outdated.ok && outdated.error === "CRATE_ELIGIBILITY");
      const absent = await createOrResumeStoreCheckout(uk, british, actor, { ...input, crateEligibility: true });
      assert.ok(!absent.ok && absent.error === "CRATE_ELIGIBILITY");
      const forged = await createOrResumeStoreCheckout(uk, british, actor, { ...input, digitalDeliveryConsent: true });
      assert.ok(!forged.ok && forged.error === "CRATE_ELIGIBILITY");
      const id = "cs_live_local_" + tier.id;
      const order = await createOrResumeStoreCheckout(uk, from("US"), actor, input, { createCheckout: async params => {
        assert.equal(params["payment_method_options[card][request_three_d_secure]"], "any");
        assert.equal(params["line_items[0][price]"], localPrices.get(tier.key)!.id);
        assert.equal(params["consent_collection[terms_of_service]"], "required");
        const message = String(params["custom_text[terms_of_service_acceptance][message]"]);
        assert.match(message, /at least 18.*immediate delivery.*right to cancel/);
        assert.match(message, /terms#supply-crates.*refunds#supply-crates/);
        assert.doesNotMatch(JSON.stringify(params), /international-adult-v2|uk-adult-v1|supply-\d|crateEligibility/);
        return { id, url: "https://checkout.stripe.com/c/pay/fixture", status: "open", mode: "payment", consent_collection: { terms_of_service: "required" }, livemode: true,
          client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
          metadata: { dzn_store_order_id: String(params.client_reference_id) } };
      }});
      assert.ok(order.ok, JSON.stringify(order));
      assert.equal(order.order.totalAmountMinor, tier.price);
      const changed = await createOrResumeStoreCheckout(uk, from("BR"), actor, input);
      assert.ok(!changed.ok && changed.error === "ORDER_CONSENT_RESTART_REQUIRED");
      const denied = await createOrResumeStoreCheckout(uk, from("KP"), actor, input);
      assert.ok(!denied.ok && denied.error === "CRATE_REGION");
      assert.equal((await createOrResumeStoreCheckout(paused, british, actor, input)).ok, false);
      assert.equal((await createOrResumeStoreCheckout(uk, british, actor, { ...input, crateOffer: undefined })).ok, false);
      const metadata = { dzn_store_order_id: order.order.id };
      const intent = "pi_live_local_" + tier.id;
      const event = { id: "evt_live_" + tier.id, type: "checkout.session.completed", livemode: true,
        data: { object: { id, payment_status: "paid", consent: { terms_of_service: "accepted" }, payment_intent: intent, amount_total: tier.price, currency: "gbp", metadata } } };
      await reconcileStoreWebhook(paused, event, JSON.stringify(event));
      const evidence = await db.prepare("SELECT safe_summary_json FROM store_commerce_events WHERE stripe_event_id=?")
        .bind(event.id).first<{ safe_summary_json: string }>();
      assert.deepEqual(JSON.parse(evidence!.safe_summary_json).crateConfirmation,
        { version: "stripe-crate-v1", source: "stripe_checkout", accepted: true });
      assert.equal((await reconcileStoreWebhook(uk, event, JSON.stringify(event))).duplicate, true);
      const granted = await cabinet(VAULT_LOCAL.playerToken, paused);
      const ids = granted.paidCrates?.find(row => row.key === tier.key)?.items ?? [];
      assert.ok(ids.length === 3 || (tier.id === "mythic" && ids.length === 4));
      assert.deepEqual((await cabinet(VAULT_LOCAL.otherToken, uk)).paidCrates, []);
      assert.ok(!(await cabinet()).items.some(item => ids.includes(item.catalog.id)));
      const refund = { id: "evt_live_refund_" + tier.id, type: "charge.refunded", livemode: true,
        data: { object: { id: "ch_local_" + tier.id, payment_intent: intent, refunded: true, amount_refunded: tier.price, metadata } } };
      await reconcileStoreWebhook(uk, refund, JSON.stringify(refund));
      const reversed = await cabinet(VAULT_LOCAL.playerToken, uk);
      assert.deepEqual(reversed.paidCrates, []);
      assert.equal(reversed.deliveredCrates?.[tier.key], 1);
      assert.ok(ids.every(id => reversed.drawnEditions?.includes(id)));
      assert.equal((await reserveCrate(db, actor.id, tier, "live"))?.crate.poolSize, tierPool(tier).length - ids.length);
    }
    for (const [format, requests] of [
      ["live", [british, from("US"), from("FR"), from("JP"), from("CA"), from("DE"), from("AU"), from("ZA"), from("UA", "30")]],
      ["fixed", [from("BR"), from("BE"), from("CN")]], ["restricted", blockedMarkets],
    ] as const) {
      for (const req of requests) {
        const response = await publicCatalogue({ ...ownerContext("catalog"), env: uk, request: req });
        assert.match(response.headers.get("Cache-Control")!, /no-store/);
        const result = await response.json() as { crateMode: string; crateOffers: { description: string }[] };
        assert.equal(result.crateMode, format);
        assert.equal(result.crateOffers.length, format === "restricted" ? 0 : 3);
        if (format === "fixed") assert.ok(result.crateOffers.every(row => !row.description.includes("random")));
      }
    }
    // One delivered and refunded Origin still consumes its slot. Reach the last
    // slot, expire A, reserve B, then receive the two payments in that order.
    const finalTier = crateTiers.find(tier => tier.id === "origin")!;
    const finalCatalogue = await listPublishedStore(uk, british);
    assert.ok(finalCatalogue.ok);
    const finalOffer = finalCatalogue.crateOffers.find(row => row.product_key === finalTier.key)!;
    const reserveFinal = async (n: number, remaining: number) => {
      const id = "cs_live_final_" + n;
      const order = await createOrResumeStoreCheckout(uk, british, actor, {
        publicationId: finalOffer.publication_id, requestKey: "local-final-order-" + n,
        crateOffer: crateReview(finalTier, remaining)!.consent,
      }, { createCheckout: async params => ({
        id, url: "https://checkout.stripe.com/c/pay/fixture", status: "open", mode: "payment", consent_collection: { terms_of_service: "required" }, livemode: true,
        client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
        metadata: { dzn_store_order_id: String(params.client_reference_id) },
      }) });
      assert.ok(order.ok, JSON.stringify(order));
      return { id: "evt_final_" + n, type: "checkout.session.completed", livemode: true,
        data: { object: { id, payment_status: "paid", consent: { terms_of_service: "accepted" }, payment_intent: "pi_live_final_" + n,
          amount_total: finalTier.price, currency: "gbp", metadata: { dzn_store_order_id: order.order.id } } } };
    };
    const settle = (event: Parameters<typeof reconcileStoreWebhook>[1]) => reconcileStoreWebhook(uk, event, JSON.stringify(event));
    for (let n = 1; n < 23; n++) {
      assert.equal((await settle(await reserveFinal(n, tierPool(finalTier).length - 3 * n))).processingStatus, "processed");
    }
    const finalRemaining = tierPool(finalTier).length - 3 * 23;
    const late = await reserveFinal(23, finalRemaining);
    await settle({ ...late, id: "evt_final_expiry", type: "checkout.session.expired" });
    const replacement = await reserveFinal(24, finalRemaining);
    assert.equal((await settle(late)).processingStatus, "manual_review");
    assert.equal((await settle(replacement)).processingStatus, "processed");
    assert.equal((await settle(replacement)).duplicate, true);
    const finalVault = await cabinet(VAULT_LOCAL.playerToken, uk);
    assert.equal(finalVault.deliveredCrates?.[finalTier.key], 24);
    assert.ok(finalVault.paidCrates?.some(row => row.id === replacement.data.object.metadata.dzn_store_order_id));
    assert.ok(!finalVault.paidCrates?.some(row => row.id === late.data.object.metadata.dzn_store_order_id));
    assert.equal(await reserveCrate(db, actor.id, finalTier, "live"), null);
    assert.equal(await reserveCrate(db, actor.id, finalTier, "live", true), null);
    // Alternate fixed markets after the reversed random Mythic. Fixed contents
    // must be identical to the preview, even across retries and refunds.
    const mythic = crateTiers.find(tier => tier.id === "mythic")!;
    const fixedOffer = finalCatalogue.crateOffers.find(row => row.product_key === mythic.key)!;
    for (const [n, country] of ["BE", "BR", "CN"].entries()) {
      const before = await cabinet(VAULT_LOCAL.playerToken, uk);
      assert.equal(before.fixedMythics, n);
      const remaining = tierPool(mythic).map(item => item.id).filter(id => !before.drawnEditions?.includes(id));
      const items = fixedContents(mythic, remaining, n);
      assert.deepEqual(items, remaining.slice(0, n === 1 ? 4 : 3));
      const input = { publicationId: fixedOffer.publication_id, requestKey: "local-fixed-order-" + n,
        crateOffer: crateReview(mythic, remaining.length, items)!.consent };
      const tampered = await createOrResumeStoreCheckout(uk, from(country), actor, { ...input,
        crateOffer: crateReview(mythic, remaining.length, remaining.slice(3, 6))!.consent });
      assert.ok(!tampered.ok && tampered.error === "CRATE_REVIEW_REQUIRED");
      const id = "cs_live_fixed_" + n;
      const order = await createOrResumeStoreCheckout(uk, from(country), actor, input, { createCheckout: async params => ({
        id, url: "https://checkout.stripe.com/c/pay/fixture", status: "open", mode: "payment", consent_collection: { terms_of_service: "required" }, livemode: true,
        client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
        metadata: { dzn_store_order_id: String(params.client_reference_id) },
      }) });
      assert.ok(order.ok, JSON.stringify(order));
      const incompatible = await createOrResumeStoreCheckout(uk, british, actor, input);
      assert.ok(!incompatible.ok && incompatible.error === "ORDER_CONSENT_RESTART_REQUIRED");
      const metadata = { dzn_store_order_id: order.order.id };
      const payment_intent = "pi_live_fixed_" + n;
      const delivery = await settle({ id: "evt_fixed_" + n, type: "checkout.session.completed", livemode: true,
        data: { object: { id, payment_status: "paid", consent: { terms_of_service: "accepted" }, payment_intent, amount_total: mythic.price, currency: "gbp", metadata } } });
      assert.equal(delivery.processingStatus, "processed");
      const after = await cabinet(VAULT_LOCAL.playerToken, uk);
      assert.deepEqual(after.paidCrates?.find(row => row.id === order.order.id)?.items, items);
      assert.equal(after.fixedMythics, n + 1);
      assert.equal(after.deliveredCrates?.[mythic.key], n + 2);
      if (n === 0) {
        const refund = { id: "evt_fixed_refund", type: "charge.refunded", livemode: true,
          data: { object: { id: "ch_fixed", payment_intent, refunded: true, amount_refunded: mythic.price, metadata } } };
        await reconcileStoreWebhook(uk, refund, JSON.stringify(refund));
      }
    }
    // A payment or a dispute resolution alone cannot substitute for the buyer's confirmation.
    const elite = crateTiers.find(tier => tier.id === "elite")!;
    const eliteOffer = finalCatalogue.crateOffers.find(row => row.product_key === elite.key)!;
    const direct = { publicationId: eliteOffer.publication_id, requestKey: "direct-checkout-no-confirmation",
      crateOffer: crateReview(elite, tierPool(elite).length - 3)!.consent };
    const session = (params: Record<string, string | number>) => ({
      id: "cs_live_unconfirmed", url: "https://checkout.stripe.com/c/pay/local", status: "open", mode: "payment", livemode: true,
      client_reference_id: String(params.client_reference_id), expires_at: Number(params.expires_at),
      metadata: { dzn_store_order_id: String(params.client_reference_id) },
    });
    const invalid = await createOrResumeStoreCheckout(uk, british, actor, direct, { createCheckout: async params => session(params) });
    assert.ok(!invalid.ok && invalid.error === "INVALID_CHECKOUT_SESSION");
    const pending = await createOrResumeStoreCheckout(uk, british, actor, direct, { createCheckout: async params => ({
      ...session(params), consent_collection: { terms_of_service: "required" },
    }) });
    assert.ok(pending.ok, JSON.stringify(pending));
    const resumed = { id: "cs_live_unconfirmed", url: "https://checkout.stripe.com/c/pay/local", status: "open",
      mode: "payment", livemode: true, client_reference_id: pending.order.id, expires_at: Math.floor(Date.now() / 1000) + 600,
      metadata: { dzn_store_order_id: pending.order.id } };
    const unsafeRetry = await createOrResumeStoreCheckout(uk, british, actor, direct, { retrieveCheckout: async () => resumed });
    assert.ok(!unsafeRetry.ok && unsafeRetry.error === "INVALID_CHECKOUT_SESSION");
    const retry = await createOrResumeStoreCheckout(uk, british, actor, direct, {
      retrieveCheckout: async () => ({ ...resumed, consent_collection: { terms_of_service: "required" } }),
    });
    assert.ok(retry.ok && retry.order.id === pending.order.id);
    const unconfirmed = { id: "evt_no_consent", type: "checkout.session.completed", livemode: true, data: { object: {
      id: "cs_live_unconfirmed", payment_status: "paid", payment_intent: "pi_no_consent", amount_total: elite.price,
      currency: "gbp", metadata: { dzn_store_order_id: pending.order.id },
    } } };
    assert.equal((await settle(unconfirmed)).processingStatus, "manual_review");
    const dispute = { id: "evt_no_consent_closed", type: "charge.dispute.closed", livemode: true, data: { object: {
      id: "dp_no_consent", status: "won", payment_intent: "pi_no_consent", metadata: unconfirmed.data.object.metadata,
    } } };
    assert.equal((await settle(dispute)).processingStatus, "manual_review");
    const hasGrant = () => db.prepare("SELECT 1 FROM store_commerce_entitlements WHERE order_id=?").bind(pending.order.id).first();
    assert.equal(await hasGrant(), null);
    assert.equal((await settle({ ...unconfirmed, id: "evt_with_consent", data: { object: {
      ...unconfirmed.data.object, consent: { terms_of_service: "accepted" },
    } } })).processingStatus, "processed");
    assert.ok(await hasGrant());

    // Dispute opens first, payment with acceptance arrives second, then the dispute closes.
    const held = await createOrResumeStoreCheckout(uk, british, actor,
      { ...direct, requestKey: "direct-checkout-held", crateOffer: crateReview(elite, tierPool(elite).length - 6)!.consent },
      { createCheckout: async params => ({
        ...session(params), id: "cs_live_held", consent_collection: { terms_of_service: "required" },
      }) });
    assert.ok(held.ok, JSON.stringify(held));
    const heldRefs = { payment_intent: "pi_held", metadata: { dzn_store_order_id: held.order.id } };
    const opened = { id: "evt_held_open", type: "charge.dispute.created", livemode: true,
      data: { object: { ...heldRefs, id: "dp_held", amount: elite.price } } };
    const accepted = { id: "evt_held_paid", type: "checkout.session.completed", livemode: true,
      data: { object: { ...unconfirmed.data.object, ...heldRefs, id: "cs_live_held", consent: { terms_of_service: "accepted" } } } };
    const closed = { id: "evt_held_won", type: "charge.dispute.closed", livemode: true,
      data: { object: { ...opened.data.object, status: "won" } } };
    const heldCount = () => db.prepare("SELECT COUNT(*) FROM store_commerce_entitlements WHERE order_id=? AND status='active'")
      .bind(held.order.id).first<number>("COUNT(*)");
    assert.equal((await settle(opened)).processingStatus, "processed");
    assert.equal((await settle(accepted)).processingStatus, "processed");
    assert.equal((await settle(accepted)).duplicate, true);
    assert.equal(await heldCount(), 0);
    assert.equal((await settle(closed)).processingStatus, "processed");
    assert.equal((await settle(closed)).duplicate, true);
    assert.equal(await heldCount(), 1);
    console.log("Live-mode fixtures passed for international checkout, fixed contents, market changes, reversals and final-slot replacement.");
    console.log("972 editions, all three checkout prices, 128 of 256 bonus values and verified deliveries passed.");
    console.log("30 Field series purchases verified with simulated Stripe, private delivery, retries and reversals.");
  } finally {
    globalThis.fetch = original;
    await mf.dispose();
  }
}
