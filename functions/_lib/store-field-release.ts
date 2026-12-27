import { caseProducts, crateMarket, tierFor } from "../../lib/crate-editions";
import { liveCratesEnabled, testCratesEnabled } from "./crate-packs";
import { fieldDesign } from "../../lib/store-field-series";
import { createStoreCatalogDraft, storeDraftAdminEnabled } from "./store-catalog-admin";
import { publishStoreProduct, storeRuntime } from "./store-commerce";
import { stripeFormRequest, stripeGetRequest } from "./stripe";
import type { Env, SessionUser } from "./types";

type ReviewedRow = {
  id: string; price_id: string; unit_amount_minor: number; name: string; description: string;
  product_type: string; fulfilment_kind: string; status: string;
};
type PriceRef = { id: string; lookup_key: string };

// Called only by the authenticated, same-origin owner publish route, once per selected design.
// The client cannot supply the selling price, fulfilment contract, Stripe ID or stock limits.
export async function releaseFieldDesign(env: Env, request: Request, actor: SessionUser, input: Record<string, unknown>) {
  const fail = (status: number, message: string) => ({ ok: false as const, status, message });
  const tier = typeof input.fieldKey === "string" ? tierFor(input.fieldKey) : undefined;
  if (tier && !(input.expectedMode === "test" ? testCratesEnabled(env) :
    input.expectedMode === "live" && liveCratesEnabled(env) && input.crateMarket === crateMarket)) {
    return fail(403, "Check the crate release, sales market and Store mode before publishing.");
  }
  const design = typeof input.fieldKey === "string" && (fieldDesign(input.fieldKey) ?? caseProducts.find(item => item.key === input.fieldKey));
  if (!design || input.publish !== true || input.expectedAmount !== design.price || !storeDraftAdminEnabled(env)) {
    return fail(400, "Review the selected item and its one-time price.");
  }
  try {
    const runtime = await storeRuntime(env, request, []);
    if (!runtime.mode || runtime.mode !== input.expectedMode || !runtime.fulfilmentEnabled || !runtime.vaultReady ||
      (runtime.mode === "live" && new URL(request.url).origin !== "https://dayz-network.com")) {
      return fail(409, "Check the Store mode, checkout and Player Vault settings before publishing.");
    }
    const db = env.DB;
    const load = () => db.prepare(`SELECT p.id, p.name, p.description, p.product_type, p.fulfilment_kind,
      p.status, pr.id AS price_id, pr.unit_amount_minor FROM store_products p
      LEFT JOIN store_prices pr ON pr.product_id = p.id WHERE p.product_key = ? LIMIT 2`)
      .bind(design.key).all<ReviewedRow>();
    let rows = (await load()).results ?? [];
    if (!rows.length) {
      const created = await createStoreCatalogDraft(env, actor, {
        product: { productKey: design.key, name: design.name, description: design.description,
          productType: design.type, fulfilmentKind: design.kind, status: "review" },
        price: { currency: "gbp", unitAmountMinor: design.price, status: "review" },
      });
      if (!created.ok && created.status !== 409) return fail(422, "Could not save the approved design.");
      rows = (await load()).results ?? [];
    }
    const row = rows[0];
    // Previously published rows have an immutable description from the first catalogue.
    const originalCopy = tier && design.description.replace(" for your Player Vault.", " from a set of 72, for your Player Vault.");
    if (rows.length !== 1 || row.status !== "review" || row.name !== design.name ||
      (row.description !== design.description && row.description !== originalCopy) ||
      row.product_type !== design.type || row.fulfilment_kind !== design.kind || row.unit_amount_minor !== design.price) {
      return fail(409, "A different draft already uses this design key. No price was created.");
    }
    const existing = await db.prepare(`SELECT status, active FROM store_catalog_publications
      WHERE product_id = ? AND price_id = ? AND stripe_mode = ?`).bind(row.id, row.price_id, runtime.mode)
      .first<{status: string; active: number}>();
    if (existing) return existing.status === "published" && existing.active === 1
      ? { ok: true as const, status: 200, alreadyPublished: true }
      : fail(409, "An earlier publication exists. Check its status before continuing.");

    // A stable Stripe lookup key recovers a price after a timeout, even beyond the idempotency window.
    const prices = await stripeGetRequest<{data: PriceRef[]}>(env, "/prices", { "lookup_keys[0]": design.key, limit: 2 });
    if (prices.data.length > 1) return fail(409, "Multiple matching prices need review.");
    const price = prices.data[0] ?? await stripeFormRequest<PriceRef>(env, "/prices", {
      currency: "gbp", unit_amount: design.price, lookup_key: design.key,
      "product_data[name]": "DZN • " + design.name, "metadata[dzn_store_product_key]": design.key,
    }, { idempotencyKey: "dzn-release-v1-" + design.key, apiVersion: "2026-12-16.endive" });
    if (!price.id || price.lookup_key !== design.key) return fail(409, "Stripe price verification failed.");
    return await publishStoreProduct(env, actor, {
      productId: row.id, priceId: row.price_id, stripePriceId: price.id, publish: true, lifetimeLimit: tier?.cap ?? 1,
    }, { reviewedFieldKey: design.key });
  } catch {
    return fail(503, "Publication could not be confirmed. Refresh the catalogue before retrying.");
  }
}
