import { crateDeclaration, crateDescription, crateReview, tierFor } from "../../lib/crate-editions";
import { crateMarketFor, liveCratesEnabled, reserveCrate, testCratesEnabled, uniqueDelivery } from "./crate-packs";
import { fieldDesign, matchesFieldProduct, type StoreRuntime } from "../../lib/store-field-series";
import { vaultEnabled, vaultStoreMode } from "./vault";
import { requireDb } from "./db";
import { getAppUrl, isTestStripeModeOnProductionHost, stripeFormRequest, stripeGetRequest, stripeId, type StripeEvent } from "./stripe";
import type { Env, SessionUser } from "./types";
import { STORE_DELIVERY_CONSENT_TEXT, STORE_DELIVERY_CONSENT_VERSION, STORE_DELIVERY_RECEIPT_TEXT, STORE_ITEM_CHECKOUT } from "../../lib/store-purchase-consent";

// Store Checkout uses the Endive API's filtered payment methods. Subscription billing keeps its own version.
const STORE_STRIPE_API_VERSION = "2026-11-18.endive";
const ID = /^[A-Za-z0-9_-]{3,128}$/;
const REQUEST_KEY = /^[A-Za-z0-9_-]{12,128}$/;
const STRIPE_PRICE = /^price_[A-Za-z0-9_]{3,122}$/;
const STRIPE_SESSION = /^cs_(?:test_|live_)?[A-Za-z0-9_]+$/;
const CHECKOUT_RESERVATION_SECONDS = 35 * 60;

type PublicationRow = {
  publication_id: string;
  product_id: string;
  price_id: string;
  stripe_price_id: string;
  stripe_mode: "test" | "live";
  livemode: number;
  stock_mode: "unlimited" | "finite";
  stock_limit: number | null;
  reserved_quantity: number;
  sold_quantity: number;
  lifetime_limit_per_account: number;
  product_key: string;
  name: string;
  description: string;
  product_type: string;
  fulfilment_kind: string;
  unit_amount_minor: number;
};

type OrderRow = {
  id: string;
  order_number: string;
  purchasing_user_id: string;
  publication_id: string;
  request_key: string;
  status: string;
  stripe_mode: "test" | "live";
  livemode: number;
  currency: string;
  total_amount_minor: number;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
  reservation_expires_at: string;
  checkout_url_expires_at: string | null;
  immutable_item_snapshot_json: string;
};

type CheckoutSession = {
  id: string;
  url: string | null;
  consent_collection?: { terms_of_service?: string | null } | null;
  status?: string;
  mode?: string;
  livemode?: boolean;
  client_reference_id?: string | null;
  payment_intent?: string | { id?: string } | null;
  payment_status?: string;
  amount_total?: number | null;
  currency?: string | null;
  expires_at?: number;
  metadata?: Record<string, string | null> | null;
};

export type StoreCommerceOptions = {
  createCheckout?: (params: Record<string, string | number>, idempotencyKey: string) => Promise<CheckoutSession>;
  retrieveCheckout?: (sessionId: string) => Promise<CheckoutSession>;
  now?: Date;
  createId?: () => string;
};

type StoreStripePrice = { id: string; lookup_key?: string; active?: boolean; currency?: string; unit_amount?: number | null; livemode?: boolean; type?: string };
type StorePublishOptions = { reviewedFieldKey?: string; retrievePrice?: (priceId: string) => Promise<StoreStripePrice> };
type StoreStripeReference = { id: string; livemode?: boolean; payment_intent?: unknown; metadata?: Record<string, string | null> | null };
type StoreWebhookOptions = {
  retrieveCharge?: (chargeId: string) => Promise<StoreStripeReference>;
  retrievePaymentIntent?: (paymentIntentId: string) => Promise<StoreStripeReference>;
};
type ExistingPublication = {
  id: string;
  stripe_price_id: string;
  stripe_mode: "test" | "live";
  livemode: number;
  status: string;
  active: number;
  stock_mode: string;
  stock_limit: number | null;
  lifetime_limit_per_account: number;
};

export function storeCommerceFlags(env: Env) {
  const values = env as unknown as Record<string, unknown>;
  return {
    store: flag(values.DZN_STORE_ENABLED),
    admin: flag(values.DZN_STORE_ADMIN_ENABLED),
    commerce: flag(values.DZN_STORE_COMMERCE_ENABLED),
    publicCatalog: flag(values.DZN_STORE_PUBLIC_ENABLED),
    checkout: flag(values.DZN_STORE_CHECKOUT_ENABLED),
    liveCheckout: flag(values.DZN_STORE_LIVE_CHECKOUT_ENABLED),
  };
}

// Read-only. The public catalogue also expires orders and must not be used here.
export async function storeRuntime(env: Env, request: Request, productIds: string[]): Promise<StoreRuntime> {
  const flags = storeCommerceFlags(env);
  const mode = configuredStripeMode(env);
  const publicCatalogEnabled = flags.store && flags.commerce && flags.publicCatalog;
  const checkoutEnabled = checkoutAccess(env).ok && !isTestStripeModeOnProductionHost(env, request);
  let publications: StoreRuntime["publications"] = null;
  let ledgerReady = false;
  let vaultReady = false;
  if (flags.commerce && mode) {
    try {
      const db = requireDb(env);
      const tables = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
        AND name IN ('store_commerce_events','store_commerce_orders','store_commerce_order_items',
          'store_commerce_entitlements','store_commerce_fulfilments','store_commerce_receipts',
          'dzn_vault_grants','dzn_vault_showcases')`).all<{name: string}>();
      const names = new Set((tables.results ?? []).map(row => row.name));
      ledgerReady = [...names].filter(name => name.startsWith("store_commerce_")).length === 6;
      vaultReady = ledgerReady && names.size === 8 && vaultEnabled(env) && vaultStoreMode(env) === mode;
      publications = productIds.length ? (await db.prepare(`SELECT product_id, price_id, status,
        CASE WHEN status = 'published' AND active = 1 AND
          (stock_mode = 'unlimited' OR reserved_quantity + sold_quantity < stock_limit) THEN 1 ELSE 0 END AS available
        FROM store_catalog_publications WHERE stripe_mode = ? AND product_id IN (SELECT value FROM json_each(?))`)
        .bind(mode, JSON.stringify(productIds)).all<NonNullable<StoreRuntime["publications"]>[number]>()).results ?? null : [];
    } catch { publications = null; }
  } else if (!flags.commerce) publications = [];
  return { mode, publicCatalogEnabled, checkoutEnabled, paymentsEnabled: checkoutEnabled,
    fulfilmentEnabled: ledgerReady && checkoutEnabled, vaultReady, publications };
}

function deliverable(env: Env, row: {product_key: string; product_type: string; fulfilment_kind: string; unit_amount_minor: number}) {
  const tier = tierFor(row.product_key);
  if (tier) {
    const mode = configuredStripeMode(env);
    return !!mode && vaultEnabled(env) && vaultStoreMode(env) === mode
      && (mode === "test" ? testCratesEnabled(env) : liveCratesEnabled(env) && checkoutAccess(env).ok)
      && row.product_type === "calling_card_pack" && row.fulfilment_kind === "cosmetic_entitlement" && row.unit_amount_minor === tier.price;
  }
  if (row.product_key.startsWith("dzn-case-")) return false;
  const design = fieldDesign(row.product_key);
  if (!design) return !row.product_key.startsWith("dzn-field-") && row.product_type === "supporter_pack" && row.fulfilment_kind === "supporter_card";
  const mode = configuredStripeMode(env);
  return matchesFieldProduct(row.product_key, row.product_type, row.fulfilment_kind) && row.unit_amount_minor === design.price
    && !!mode && vaultEnabled(env) && vaultStoreMode(env) === mode;
}

export async function publishStoreProduct(
  env: Env,
  actor: SessionUser,
  input: { productId?: unknown; priceId?: unknown; stripePriceId?: unknown; stockLimit?: unknown; lifetimeLimit?: unknown; publish?: unknown },
  options: StorePublishOptions = {},
) {
  const flags = storeCommerceFlags(env);
  if (!flags.store || !flags.admin || !flags.commerce) return failure(404, "STORE_COMMERCE_DISABLED", "Store commerce management is not enabled.");
  const productId = identifier(input.productId);
  const priceId = identifier(input.priceId);
  const stripePriceId = text(input.stripePriceId);
  const stockLimit = optionalInteger(input.stockLimit, 1, 1_000_000);
  const suppliedLifetimeLimit = input.lifetimeLimit !== undefined && input.lifetimeLimit !== null && input.lifetimeLimit !== "";
  const lifetimeLimit = suppliedLifetimeLimit ? optionalInteger(input.lifetimeLimit, 1, 1000) : 1;
  const active = flag(input.publish);
  if (!productId || !priceId || !stripePriceId || !STRIPE_PRICE.test(stripePriceId) || lifetimeLimit === null) {
    return failure(400, "INVALID_PUBLICATION", "Choose a valid draft, Stripe Price, stock limit, and purchase limit.");
  }
  if (input.stockLimit !== undefined && input.stockLimit !== null && stockLimit === null) {
    return failure(400, "INVALID_STOCK_LIMIT", "Stock must be unlimited or a whole number between 1 and 1000000.");
  }
  const id = `store_publication_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  try {
    const draftPrice = await requireDb(env).prepare(`SELECT pr.currency, pr.unit_amount_minor, p.product_key, p.product_type, p.fulfilment_kind
      FROM store_prices pr JOIN store_products p ON p.id = pr.product_id
      WHERE pr.id = ? AND pr.product_id = ?`)
      .bind(priceId, productId).first<{ currency: string; unit_amount_minor: number; product_key: string; product_type: string; fulfilment_kind: string }>();
    if (!draftPrice) return failure(404, "DRAFT_NOT_FOUND", "The Store draft price could not be found.");
    const design = fieldDesign(draftPrice.product_key) ?? tierFor(draftPrice.product_key);
    if (!deliverable(env, draftPrice) || (design && (options.reviewedFieldKey !== design.key || lifetimeLimit !== (tierFor(design.key)?.cap ?? 1) || stockLimit !== null))) {
      return failure(422, "FULFILMENT_NOT_AVAILABLE", "Check the artwork, product type, approved price and Player Vault delivery settings.");
    }
    const retrievePrice = options.retrievePrice ?? ((providerId) => stripeGetRequest<StoreStripePrice>(env, `/prices/${encodeURIComponent(providerId)}`));
    let providerPrice: StoreStripePrice;
    try { providerPrice = await retrievePrice(stripePriceId); }
    catch { return failure(503, "STRIPE_PRICE_UNAVAILABLE", "The Stripe Price could not be verified. Nothing was published."); }
    const key = text((env as unknown as Record<string, unknown>).STRIPE_SECRET_KEY);
    const expectedLive = key?.startsWith("sk_live_") === true;
    if ((design && providerPrice.lookup_key !== design.key) || providerPrice.id !== stripePriceId || providerPrice.active !== true || providerPrice.currency?.toLowerCase() !== draftPrice.currency ||
      providerPrice.unit_amount !== draftPrice.unit_amount_minor || providerPrice.type !== "one_time" || providerPrice.livemode !== expectedLive) {
      return failure(422, "STRIPE_PRICE_MISMATCH", "The Stripe Price must be active, one-time, in GBP, and exactly match the reviewed draft and Stripe mode.");
    }
    const db = requireDb(env);
    const stripeMode = expectedLive ? "live" : "test";
    const existing = await db.prepare(`SELECT id, stripe_price_id, stripe_mode, livemode, status, active, stock_mode, stock_limit,
      lifetime_limit_per_account FROM store_catalog_publications WHERE product_id = ? AND price_id = ? AND stripe_mode = ? LIMIT 1`)
      .bind(productId, priceId, stripeMode).first<ExistingPublication>();
    if (existing) {
      const requestedStockMode = stockLimit === null ? "unlimited" : "finite";
      const sameContract = existing.stripe_price_id === stripePriceId && existing.stripe_mode === stripeMode
        && Boolean(existing.livemode) === expectedLive && existing.stock_mode === requestedStockMode
        && existing.stock_limit === stockLimit && existing.lifetime_limit_per_account === lifetimeLimit;
      if (!sameContract) return failure(409, "PUBLICATION_CONTRACT_CHANGED", "The approved publication cannot be changed. Archive it through a separately audited owner action.");
      if (!active || existing.active === 1 || existing.status !== "approved") {
        return failure(409, "PUBLICATION_EXISTS", "That Store publication already exists in its current state.");
      }
      const activated = await db.prepare(`UPDATE store_catalog_publications
        SET status = 'published', active = 1, published_at = ?, updated_at = ?
        WHERE id = ? AND status = 'approved' AND active = 0`)
        .bind(now, now, existing.id).run();
      if (changes(activated) !== 1) return failure(409, "PUBLICATION_STATE_CHANGED", "The publication changed before it could be activated.");
      return { ok: true as const, status: 200 as const,
        publication: { id: existing.id, productId, priceId, active: true, stockLimit, lifetimeLimit } };
    }
    await db.prepare(`INSERT INTO store_catalog_publications (
      id, product_id, price_id, stripe_price_id, stripe_mode, livemode, status, active, stock_mode, stock_limit,
      lifetime_limit_per_account, published_by_user_id, published_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, productId, priceId, stripePriceId, stripeMode, expectedLive ? 1 : 0, active ? "published" : "approved", active ? 1 : 0,
        stockLimit === null ? "unlimited" : "finite", stockLimit, lifetimeLimit, actor.id, active ? now : null, now, now).run();
    return { ok: true as const, status: 201 as const, publication: { id, productId, priceId, active, stockLimit, lifetimeLimit } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/UNIQUE constraint failed/i.test(message)) return failure(409, "PUBLICATION_EXISTS", "That draft or Stripe Price is already published.");
    return failure(422, "PUBLICATION_REJECTED", "The draft did not satisfy the Store publication safety contract.");
  }
}

export async function listPublishedStore(env: Env, request?: Request) {
  const flags = storeCommerceFlags(env);
  if (!flags.store || !flags.commerce || !flags.publicCatalog) return failure(404, "STORE_NOT_AVAILABLE", "The Store is not open yet.");
  const db = requireDb(env);
  await expireAbandonedStoreOrders(db, new Date());
  const stripeMode = configuredStripeMode(env);
  const result = await db.prepare(`SELECT
      pub.id AS publication_id, p.product_key, p.name, p.description, p.product_type, p.fulfilment_kind,
      pr.currency, pr.unit_amount_minor, pub.stock_mode, pub.stock_limit, pub.reserved_quantity,
      pub.sold_quantity, pub.lifetime_limit_per_account
    FROM store_catalog_publications pub
    JOIN store_products p ON p.id = pub.product_id
    JOIN store_prices pr ON pr.id = pub.price_id
    WHERE pub.active = 1 AND pub.status = 'published' AND pub.stripe_mode = ?
      AND (pub.stock_mode = 'unlimited' OR pub.reserved_quantity + pub.sold_quantity < pub.stock_limit)
    ORDER BY pub.published_at DESC, pub.id DESC`).bind(stripeMode ?? "unconfigured").all<PublicationRow>();
  const available = (result.results ?? []).filter(row => deliverable(env, row));
  const crates = available.filter(row => tierFor(row.product_key));
  const crateMode = !crates.length ? null : stripeMode === "live" ? crateMarketFor(request) : stripeMode;
  const crateOffers = crateMode === "restricted" ? [] : crateMode === "fixed"
    ? crates.map(row => ({ ...row, description: "Fixed cosmetics for your Player Vault. Review the exact editions before payment." }))
    : crates.map(row => ({ ...row, description: crateDescription(tierFor(row.product_key)!) }));
  return { ok: true as const, status: 200 as const, products: available.filter(row => !tierFor(row.product_key)),
    crateMode, crateOffers, checkoutEnabled: checkoutAccess(env).ok };
}

// A saved offer is not consent. Only a verified, paid Checkout event can confirm delivery.
const CRATE_CHECKOUT = {
  version: "stripe-crate-v1",
  message: crateDeclaration + " I request immediate delivery and understand I lose my right to cancel when delivery starts, where applicable. " +
    "[Terms](https://dayz-network.com/terms#supply-crates) · [Refunds](https://dayz-network.com/refunds#supply-crates)",
} as const;

export async function createOrResumeStoreCheckout(
  env: Env,
  request: Request,
  user: SessionUser,
  input: { publicationId?: unknown; requestKey?: unknown; digitalDeliveryConsent?: unknown; crateOffer?: unknown; crateConsent?: unknown; crateEligibility?: unknown },
  options: StoreCommerceOptions = {},
) {
  const access = checkoutAccess(env);
  if (!access.ok) return access;
  const market = access.livemode ? crateMarketFor(request) : "test";
  const publicationId = identifier(input.publicationId);
  const requestKey = text(input.requestKey);
  if (!publicationId || !requestKey || !REQUEST_KEY.test(requestKey)) return failure(400, "INVALID_ORDER_REQUEST", "Choose a valid product and retry key.");
  const crateRequested = typeof input.crateOffer === "string" && input.crateOffer.length > 0;
  if (input.crateEligibility !== undefined || input.crateConsent !== undefined || (crateRequested && input.digitalDeliveryConsent !== undefined)) {
    return failure(409, "CRATE_ELIGIBILITY", "Reload the Vault to confirm eligibility at Stripe Checkout.");
  }
  if (crateRequested && market === "restricted") return failure(403, "CRATE_REGION", "Paid crates are unavailable for this location.");
  if (input.digitalDeliveryConsent !== undefined) return failure(400, "REFRESH_STORE", "Refresh the Store to confirm delivery on Stripe.");
  const db = requireDb(env);
  const now = options.now ?? new Date();
  await expireAbandonedStoreOrders(db, now);
  let order = await db.prepare("SELECT * FROM store_commerce_orders WHERE purchasing_user_id = ? AND request_key = ? LIMIT 1")
    .bind(user.id, requestKey).first<OrderRow>();
  if (order && (order.publication_id !== publicationId || !canResumeCheckout(order, crateRequested))) {
    return failure(409, "ORDER_CONSENT_RESTART_REQUIRED", "This earlier checkout cannot be resumed. Please wait for it to expire before starting again.");
  }
  if (order && order.status !== "checkout_pending" && !(order.status === "checkout_ready" && order.stripe_checkout_session_id)) {
    return failure(409, "ORDER_EXPIRED", "That checkout attempt has ended. Start a new checkout for the item.");
  }

  if (!order) {
    const publication = await readPublication(db, publicationId, true);
    if (!publication) {
      order = await db.prepare("SELECT * FROM store_commerce_orders WHERE purchasing_user_id = ? AND request_key = ? LIMIT 1")
        .bind(user.id, requestKey).first<OrderRow>();
      if (!order) return failure(404, "PRODUCT_NOT_AVAILABLE", "That Store item is not currently available.");
    }
    if (!order && publication) {
      if (!deliverable(env, publication)) return failure(409, "PRODUCT_PAUSED", "Delivery is unavailable for this item.");
      if (publication.stripe_mode !== access.mode || Boolean(publication.livemode) !== access.livemode) {
        return failure(409, "PUBLICATION_MODE_CHANGED", "That Store item is not published for the active Stripe mode.");
      }
      const purchased = await db.prepare(`SELECT COUNT(*) AS total FROM store_commerce_orders
        WHERE purchasing_user_id = ? AND publication_id = ? AND status IN (
          'checkout_pending','checkout_ready','paid','fulfilment_pending','fulfilled','disputed','manual_review'
        )`)
        .bind(user.id, publicationId).first<{ total: number }>();
      if (Number(purchased?.total ?? 0) >= publication.lifetime_limit_per_account) {
        order = await db.prepare("SELECT * FROM store_commerce_orders WHERE purchasing_user_id = ? AND request_key = ? LIMIT 1")
          .bind(user.id, requestKey).first<OrderRow>();
        if (!order) return failure(409, "PURCHASE_LIMIT_REACHED", "This account has already reached the purchase limit for that item.");
      }
      if (!order) {
        const orderId = `store_order_${createId(options)}`;
        const itemId = `store_item_${createId(options)}`;
        const orderNumber = `DZN-${now.toISOString().slice(0, 10).replaceAll("-", "")}-${createId(options).slice(0, 10).toUpperCase()}`;
        const tier = tierFor(publication.product_key);
        if (!tier && crateRequested) return failure(400, "INVALID_ORDER_REQUEST", "Choose this item in the Store.");
        if (tier && (!crateRequested || isTestStripeModeOnProductionHost(env, request))) {
          return failure(403, "CRATE_REVIEW_REQUIRED", "Refresh your Vault to see the current offer.");
        }
        const pack = tier ? await reserveCrate(db, user.id, tier, access.mode, market === "fixed") : null;
        if (tier && !pack) return failure(409, "CRATE_UNAVAILABLE", "Finish your earlier checkout or choose another tier.");
        const review = tier && pack ? crateReview(tier, pack.crate.poolSize, market === "fixed" ? pack.crate.items : undefined) : null;
        if (tier && (!review || review.consent !== input.crateOffer)) {
          return failure(409, "CRATE_REVIEW_REQUIRED", "Refresh your Vault and confirm the current offer.");
        }
        const snapshot = JSON.stringify({
          productKey: publication.product_key, name: publication.name,
          productType: publication.product_type, fulfilmentKind: publication.fulfilment_kind,
          publicationId, accountBound: true, noCompetitiveAdvantage: true,
          ...(pack ? { crate: pack.crate, crateReview: review, crateCheckout: CRATE_CHECKOUT } : { itemCheckout: STORE_ITEM_CHECKOUT }),
        });
        const checkoutExpiresAt = Math.floor(now.getTime() / 1000) + CHECKOUT_RESERVATION_SECONDS;
        try {
          const writes = await db.batch([
            ...(pack ? [pack.guard] : []),
            db.prepare(`INSERT INTO store_commerce_orders (id, order_number, purchasing_user_id, publication_id,
              request_key, status, stripe_mode, livemode, subtotal_amount_minor, tax_amount_minor,
              total_amount_minor, immutable_item_snapshot_json, reservation_expires_at, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, 'checkout_pending', ?, ?, ?, 0, ?, ?, ?, ?, ?)`)
              .bind(orderId, orderNumber, user.id, publicationId, requestKey, access.mode, access.livemode ? 1 : 0,
                publication.unit_amount_minor, publication.unit_amount_minor, snapshot,
                new Date(checkoutExpiresAt * 1000).toISOString(), now.toISOString(), now.toISOString()),
            db.prepare(`INSERT INTO store_commerce_order_items (id, order_id, product_id, price_id, product_key,
              product_name, fulfilment_kind, unit_amount_minor, total_amount_minor)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
              .bind(itemId, orderId, publication.product_id, publication.price_id, publication.product_key,
                publication.name, publication.fulfilment_kind, publication.unit_amount_minor, publication.unit_amount_minor),
          ]);
          if (writes.some((result) => !result.success)) throw new Error("Store order write failed");
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          order = await db.prepare("SELECT * FROM store_commerce_orders WHERE purchasing_user_id = ? AND request_key = ? LIMIT 1")
            .bind(user.id, requestKey).first<OrderRow>();
          if (!order) {
            if (pack && /integer overflow/i.test(message)) return failure(409, "CRATE_REVIEW_REQUIRED", "Your available rewards changed. Refresh and review the current offer.");
            if (/sold out/i.test(message)) return failure(409, "PRODUCT_SOLD_OUT", "That Store item has just sold out.");
            if (/purchase limit/i.test(message)) return failure(409, "PURCHASE_LIMIT_REACHED", "This account has already reached the purchase limit for that item.");
            return failure(503, "ORDER_WRITE_FAILED", "The order could not be safely recorded.");
          }
        }
        order ??= await db.prepare("SELECT * FROM store_commerce_orders WHERE id = ?").bind(orderId).first<OrderRow>();
      }
    }
  }
  if (!order) return failure(503, "ORDER_UNAVAILABLE", "The order could not be loaded.");
  if (order.publication_id !== publicationId || !canResumeCheckout(order, crateRequested)) {
    return failure(409, "ORDER_CONSENT_RESTART_REQUIRED", "This earlier checkout cannot be resumed. Please wait for it to expire before starting again.");
  }
  if (order.stripe_mode !== access.mode || Boolean(order.livemode) !== access.livemode) {
    return failure(409, "ORDER_MODE_CHANGED", "This order was prepared for a different Stripe mode and cannot be reused.");
  }
  if (order.status !== "checkout_pending" && !(order.stripe_checkout_session_id && order.status === "checkout_ready")) {
    return failure(409, "ORDER_EXPIRED", "That checkout attempt has ended. Start a new checkout for the item.");
  }
  const publication = await readPublication(db, order.publication_id, false);
  if (!publication || !deliverable(env, publication)) return failure(409, "PRODUCT_PAUSED", "That Store item is no longer available.");
  if (publication.stripe_mode !== access.mode || Boolean(publication.livemode) !== access.livemode) {
    return failure(409, "PUBLICATION_MODE_CHANGED", "That Store item is not published for the active Stripe mode.");
  }
  const orderTier = tierFor(publication.product_key);
  if (orderTier) {
    const snapshot = JSON.parse(order.immutable_item_snapshot_json);
    if ((snapshot.crate?.fixed === true) !== (market === "fixed")) {
      return failure(409, "ORDER_CONSENT_RESTART_REQUIRED", "The crate format has changed. Wait for the previous checkout to expire and review the new offer.");
    }
    const review = crateReview(orderTier, snapshot.crate?.poolSize, market === "fixed" ? snapshot.crate.items : undefined);
    if (!review || input.crateOffer !== review.consent || snapshot.crateReview?.consent !== review.consent ||
        snapshot.crateReview?.terms !== review.terms || isTestStripeModeOnProductionHost(env, request)) {
      return failure(403, "CRATE_REVIEW_REQUIRED", "Refresh your Vault to see the current offer.");
    }
  }
  if (order.stripe_checkout_session_id && order.status === "checkout_ready") return resumeCheckout(env, order, options);
  const appUrl = getAppUrl(env, request);
  const checkoutExpiresAt = Math.floor(new Date(order.reservation_expires_at).getTime() / 1000);
  const params: Record<string, string | number> = {
    mode: "payment",
    "line_items[0][price]": publication.stripe_price_id,
    "line_items[0][quantity]": 1,
    "allowed_payment_method_types[0]": "card",
    ...(orderTier && access.livemode ? { "payment_method_options[card][request_three_d_secure]": "any" } : {}),
    "consent_collection[terms_of_service]": "required",
    "custom_text[terms_of_service_acceptance][message]": orderTier ? CRATE_CHECKOUT.message : STORE_ITEM_CHECKOUT.message,
    "adaptive_pricing[enabled]": "false",
    client_reference_id: order.id,
    "metadata[dzn_store_order_id]": order.id,
    "metadata[dzn_store_user_id]": user.id,
    "payment_intent_data[description]": STORE_DELIVERY_RECEIPT_TEXT,
    "payment_intent_data[metadata][dzn_store_order_id]": order.id,
    "payment_intent_data[metadata][dzn_store_user_id]": user.id,
    expires_at: checkoutExpiresAt,
    success_url: tierFor(publication.product_key) ? `${appUrl}/player/cabinet?drop=${encodeURIComponent(order.id)}#crates`
      : `${appUrl}/store?store=success&order=${encodeURIComponent(order.id)}`,
    cancel_url: orderTier ? `${appUrl}/player/cabinet#crates` : `${appUrl}/store?store=cancelled&order=${encodeURIComponent(order.id)}`,
  };
  const createCheckout = options.createCheckout ?? ((body, key) => stripeFormRequest<CheckoutSession>(env, "/checkout/sessions", body, { idempotencyKey: key, apiVersion: STORE_STRIPE_API_VERSION }));
  let session: CheckoutSession;
  try { session = await createCheckout(params, `dzn-store-${order.id}`); }
  catch { return failure(503, "CHECKOUT_RETRY_REQUIRED", "Checkout could not be confirmed. Retry this order; a duplicate payment will not be created."); }
  const valid = validateCheckoutSession(session, order, access.livemode, checkoutExpiresAt);
  if (!valid.ok) return valid;
  const updated = await db.prepare(`UPDATE store_commerce_orders SET stripe_checkout_session_id = ?, status = 'checkout_ready',
    checkout_url_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'checkout_pending' AND stripe_checkout_session_id IS NULL`)
    .bind(session.id, new Date((session.expires_at ?? 0) * 1000).toISOString(), now.toISOString(), order.id).run();
  if (changes(updated) !== 1) return failure(503, "CHECKOUT_SAVE_FAILED", "Checkout was created but could not be safely attached. Retry the same order.");
  return checkoutSuccess(order, session);
}

function canResumeCheckout(order: OrderRow, crateRequested: boolean) {
  try {
    const snapshot = JSON.parse(order.immutable_item_snapshot_json);
    if (crateRequested || snapshot.crate || snapshot.crateCheckout) {
      return crateRequested && !!snapshot.crate && !!tierFor(snapshot.productKey)
        && snapshot.crateCheckout?.version === CRATE_CHECKOUT.version && snapshot.crateCheckout.message === CRATE_CHECKOUT.message;
    }
    if (snapshot.itemCheckout) {
      return !tierFor(snapshot.productKey) && snapshot.itemCheckout.version === STORE_ITEM_CHECKOUT.version
        && snapshot.itemCheckout.message === STORE_ITEM_CHECKOUT.message && snapshot.itemCheckout.receiptText === STORE_ITEM_CHECKOUT.receiptText;
    }
    // Honour previously accepted orders only if their original Stripe session already exists.
    const consent = snapshot.digitalDeliveryConsent;
    return !!order.stripe_checkout_session_id && consent?.version === STORE_DELIVERY_CONSENT_VERSION && consent.text === STORE_DELIVERY_CONSENT_TEXT && consent.receiptText === STORE_DELIVERY_RECEIPT_TEXT
      && typeof consent.acceptedAt === "string" && Number.isFinite(Date.parse(consent.acceptedAt));
  } catch {
    return false;
  }
}

export async function reconcileStoreWebhook(env: Env, event: StripeEvent, rawBody: string, options: StoreWebhookOptions = {}) {
  const db = requireDb(env);
  if (!event?.id || !event.type || !event.data?.object) throw new Error("Invalid Store webhook event");
  const existing = await db.prepare("SELECT id FROM store_commerce_events WHERE stripe_event_id = ?").bind(event.id).first();
  if (existing) return { duplicate: true };
  const object = event.data.object;
  const metadata = record(object.metadata);
  let orderId = identifier(metadata.dzn_store_order_id ?? object.client_reference_id);
  let paymentIntentId = stripeId(object.payment_intent);
  let order = orderId
    ? await db.prepare("SELECT * FROM store_commerce_orders WHERE id = ?").bind(orderId).first<OrderRow>()
    : paymentIntentId
      ? await db.prepare("SELECT * FROM store_commerce_orders WHERE stripe_payment_intent_id = ?").bind(paymentIntentId).first<OrderRow>()
      : null;
  if (!order && !orderId && event.type.startsWith("charge.dispute.")) {
    const resolved = await resolveDisputeReferences(env, object, event.livemode === true, options);
    orderId = resolved.orderId;
    paymentIntentId = resolved.paymentIntentId;
    order = orderId
      ? await db.prepare("SELECT * FROM store_commerce_orders WHERE id = ?").bind(orderId).first<OrderRow>()
      : paymentIntentId
        ? await db.prepare("SELECT * FROM store_commerce_orders WHERE stripe_payment_intent_id = ?").bind(paymentIntentId).first<OrderRow>()
        : null;
  }
  // Existing sessions from before hosted confirmation retain their original delivery agreement.
  const snapshot = order && JSON.parse(order.immutable_item_snapshot_json);
  const hostedCheckout = snapshot?.crateCheckout ?? snapshot?.itemCheckout;
  const confirmationKey = snapshot?.crateCheckout ? "crateConfirmation" : "itemConfirmation";
  let confirmed = false;
  const eventLive = event.livemode === true;
  const disputeId = event.type.startsWith("charge.dispute.") ? stripeId(object.id) : null;
  const disputeOutcome = event.type === "charge.dispute.closed" ? text(object.status) : null;
  const favorableDisputeClose = disputeOutcome === "won" || disputeOutcome === "warning_closed";
  const completionAfterFavorableClose = order?.status === "manual_review" && event.type === "checkout.session.completed"
    ? Boolean(await db.prepare(`SELECT 1 AS found FROM store_commerce_events
        WHERE order_id = ? AND event_type = 'charge.dispute.closed'
          AND json_extract(safe_summary_json, '$.dispute.outcome') IN ('won','warning_closed')
        LIMIT 1`).bind(order.id).first<{ found: number }>())
    : false;
  let processingStatus: "processed" | "ignored" | "manual_review" = "ignored";
  const statements = [] as D1PreparedStatement[];
  let checkingCrate = false;
  const now = new Date().toISOString();
  const eventId = `store_event_${crypto.randomUUID()}`;
  if (order && Boolean(order.livemode) !== eventLive) {
    processingStatus = "manual_review";
    const paymentStatus = text(object.payment_status);
    const paidPaymentIntent = paymentStatus === "paid" ? stripeId(object.payment_intent) : null;
    statements.push(db.prepare(`UPDATE store_commerce_orders
      SET status = 'manual_review', stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, ?),
        paid_at = CASE WHEN ? = 'paid' THEN COALESCE(paid_at, ?) ELSE paid_at END, updated_at = ?
      WHERE id = ? AND status IN ('checkout_pending','checkout_ready','expired','paid','fulfilment_pending','fulfilled','disputed')`)
      .bind(paidPaymentIntent, paymentStatus, now, now, order.id));
  }
  else if (order && event.type === "checkout.session.completed"
    && (["checkout_ready", "expired"].includes(order.status) || completionAfterFavorableClose
      || (hostedCheckout && order.status === "disputed"))) {
    const amount = Number(object.amount_total);
    const paymentStatus = text(object.payment_status);
    const sessionId = stripeId(object.id);
    if (!sessionId || (hostedCheckout && (record(object.consent).terms_of_service !== "accepted"
      || !paymentIntentId || (order.stripe_payment_intent_id && order.stripe_payment_intent_id !== paymentIntentId)))
      || sessionId !== order.stripe_checkout_session_id || paymentStatus !== "paid" || amount !== order.total_amount_minor || text(object.currency)?.toLowerCase() !== "gbp") {
      processingStatus = "manual_review";
      const paidPaymentIntent = paymentStatus === "paid" ? stripeId(object.payment_intent) : null;
      statements.push(db.prepare(`UPDATE store_commerce_orders
        SET status = 'manual_review', stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, ?),
          paid_at = CASE WHEN ? = 'paid' THEN COALESCE(paid_at, ?) ELSE paid_at END, updated_at = ?
        WHERE id = ? AND status IN ('checkout_ready','expired')`)
        .bind(paidPaymentIntent, paymentStatus, now, now, order.id));
    } else if (order.status === "disputed") {
      // Record the verified payment in this event, but defer any grant to a favourable close.
      confirmed = true;
      processingStatus = "processed";
    } else {
      confirmed = Boolean(hostedCheckout);
      const publication = await db.prepare(`SELECT stock_mode, stock_limit, reserved_quantity, sold_quantity
        FROM store_catalog_publications WHERE id = ?`).bind(order.publication_id).first<{
          stock_mode: string; stock_limit: number | null; reserved_quantity: number; sold_quantity: number;
        }>();
      const lateStockConflict = order.status === "expired" && publication?.stock_mode === "finite"
        && Number(publication.reserved_quantity) + Number(publication.sold_quantity) >= Number(publication.stock_limit);
      if (lateStockConflict) {
        processingStatus = "manual_review";
        statements.push(db.prepare(`UPDATE store_commerce_orders
          SET status = 'manual_review', stripe_payment_intent_id = ?, paid_at = ?, updated_at = ?
          WHERE id = ? AND status = 'expired'`).bind(stripeId(object.payment_intent), now, now, order.id));
      } else {
        processingStatus = "processed";
        const paymentIntent = stripeId(object.payment_intent);
        const fulfilmentId = `store_fulfilment_${crypto.randomUUID()}`;
        const productKey = await orderProductKey(db, order.id);
        const entitlementKey = `dzn_store_${productKey}_${order.id}`;
        if (tierFor(productKey)) {
          checkingCrate = true;
          statements.push(uniqueDelivery(db, order.purchasing_user_id, productKey, order.id, order.stripe_mode));
        }
        statements.push(
          db.prepare(`UPDATE store_commerce_orders SET status = 'fulfilled', stripe_payment_intent_id = ?, paid_at = ?, fulfilled_at = ?, updated_at = ?
            WHERE id = ? AND (status IN ('checkout_ready','expired') OR (status = 'manual_review'
              AND EXISTS (SELECT 1 FROM store_commerce_events
                WHERE order_id = store_commerce_orders.id AND event_type = 'charge.dispute.closed'
                  AND json_extract(safe_summary_json, '$.dispute.outcome') IN ('won','warning_closed'))))`)
            .bind(paymentIntent, now, now, now, order.id),
          db.prepare(`INSERT INTO store_commerce_fulfilments (id, order_id, purchasing_user_id, fulfilment_kind,
            status, entitlement_key, granted_at, created_at, updated_at)
            SELECT ?, o.id, o.purchasing_user_id, i.fulfilment_kind, 'completed', ?, ?, ?, ?
            FROM store_commerce_orders o JOIN store_commerce_order_items i ON i.order_id = o.id
            WHERE o.id = ? AND o.status = 'fulfilled' AND o.stripe_payment_intent_id = ?`)
            .bind(fulfilmentId, entitlementKey, now, now, now, order.id, paymentIntent),
          db.prepare(`INSERT INTO store_commerce_entitlements (id, fulfilment_id, order_id, purchasing_user_id,
            product_key, fulfilment_kind, entitlement_key, status, granted_at, created_at, updated_at)
            SELECT ?, ?, o.id, o.purchasing_user_id, i.product_key, i.fulfilment_kind, ?, 'active', ?, ?, ?
            FROM store_commerce_orders o JOIN store_commerce_order_items i ON i.order_id = o.id
            WHERE o.id = ? AND o.status = 'fulfilled' AND o.stripe_payment_intent_id = ?`)
            .bind(`store_entitlement_${crypto.randomUUID()}`, fulfilmentId, entitlementKey, now, now, now, order.id, paymentIntent),
          db.prepare(`INSERT INTO store_commerce_receipts (id, receipt_number, order_id, purchasing_user_id,
            subtotal_amount_minor, tax_amount_minor, total_amount_minor, seller_snapshot_json, issued_at, updated_at)
            SELECT ?, ?, id, purchasing_user_id, subtotal_amount_minor, tax_amount_minor, total_amount_minor, ?, ?, ?
            FROM store_commerce_orders WHERE id = ? AND status = 'fulfilled' AND stripe_payment_intent_id = ?`)
            .bind(`store_receipt_${crypto.randomUUID()}`, `DZN-R-${crypto.randomUUID().slice(0, 12).toUpperCase()}`, sellerSnapshot(env), now, now, order.id, paymentIntent),
        );
      }
    }
  } else if (order && event.type === "checkout.session.expired") {
    processingStatus = "processed";
    statements.push(
      db.prepare("UPDATE store_commerce_orders SET status = 'expired', updated_at = ? WHERE id = ? AND status IN ('checkout_pending','checkout_ready')").bind(now, order.id),
    );
  } else if (order && event.type === "charge.dispute.closed" && favorableDisputeClose && hostedCheckout &&
    !await db.prepare(`SELECT 1 FROM store_commerce_events WHERE order_id = ? AND event_type = 'checkout.session.completed'
      AND livemode = ? AND json_extract(safe_summary_json, ?) = ? AND json_extract(safe_summary_json, ?) = 1 LIMIT 1`)
      .bind(order.id, order.livemode, `$.${confirmationKey}.version`, hostedCheckout.version, `$.${confirmationKey}.accepted`).first()) {
    // A dispute can arrive before Checkout. Wait for the matching signed completion.
    processingStatus = "manual_review";
    statements.push(db.prepare(`UPDATE store_commerce_orders SET status = 'manual_review', updated_at = ?
      WHERE id = ? AND status IN ('checkout_pending','checkout_ready','paid','fulfilment_pending','expired','disputed')`).bind(now, order.id));
  } else if (order && event.type === "charge.dispute.closed" && favorableDisputeClose) {
    const existingFulfilment = await db.prepare("SELECT id FROM store_commerce_fulfilments WHERE order_id = ?")
      .bind(order.id).first<{ id: string }>();
    processingStatus = ["disputed", "fulfilled"].includes(order.status) ? "processed" : "manual_review";
      const paymentIntent = stripeId(object.payment_intent) ?? order.stripe_payment_intent_id;
      const fulfilmentId = existingFulfilment?.id ?? `store_fulfilment_${crypto.randomUUID()}`;
      const productKey = await orderProductKey(db, order.id);
      const entitlementKey = `dzn_store_${productKey}_${order.id}`;
      if (tierFor(productKey)) {
        checkingCrate = true;
        statements.push(uniqueDelivery(db, order.purchasing_user_id, productKey, order.id, order.stripe_mode));
      }
      statements.push(
        db.prepare(`UPDATE store_commerce_orders SET status = 'fulfilled', stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, ?),
          paid_at = COALESCE(paid_at, ?), fulfilled_at = COALESCE(fulfilled_at, ?), updated_at = ?
          WHERE id = ? AND status = 'disputed'`).bind(paymentIntent, now, now, now, order.id),
        db.prepare(`INSERT INTO store_commerce_fulfilments (id, order_id, purchasing_user_id, fulfilment_kind,
          status, entitlement_key, granted_at, created_at, updated_at)
          SELECT ?, o.id, o.purchasing_user_id, i.fulfilment_kind, 'completed', ?, ?, ?, ?
          FROM store_commerce_orders o JOIN store_commerce_order_items i ON i.order_id = o.id
          WHERE o.id = ? AND o.status = 'fulfilled'
            AND NOT EXISTS (SELECT 1 FROM store_commerce_fulfilments WHERE order_id = o.id)`)
          .bind(fulfilmentId, entitlementKey, now, now, now, order.id),
        db.prepare(`INSERT INTO store_commerce_entitlements (id, fulfilment_id, order_id, purchasing_user_id,
          product_key, fulfilment_kind, entitlement_key, status, granted_at, created_at, updated_at)
          SELECT ?, f.id, o.id, o.purchasing_user_id, i.product_key, i.fulfilment_kind, f.entitlement_key, 'active', ?, ?, ?
          FROM store_commerce_orders o JOIN store_commerce_order_items i ON i.order_id = o.id
          JOIN store_commerce_fulfilments f ON f.order_id = o.id
          WHERE o.id = ? AND o.status = 'fulfilled'
            AND NOT EXISTS (SELECT 1 FROM store_commerce_entitlements WHERE order_id = o.id)`)
          .bind(`store_entitlement_${crypto.randomUUID()}`, now, now, now, order.id),
        db.prepare(`INSERT INTO store_commerce_receipts (id, receipt_number, order_id, purchasing_user_id,
          subtotal_amount_minor, tax_amount_minor, total_amount_minor, seller_snapshot_json, issued_at, updated_at)
          SELECT ?, ?, id, purchasing_user_id, subtotal_amount_minor, tax_amount_minor, total_amount_minor, ?, ?, ?
          FROM store_commerce_orders WHERE id = ? AND status = 'fulfilled'
            AND NOT EXISTS (SELECT 1 FROM store_commerce_receipts WHERE order_id = ?)`)
          .bind(`store_receipt_${crypto.randomUUID()}`, `DZN-R-${crypto.randomUUID().slice(0, 12).toUpperCase()}`,
            sellerSnapshot(env), now, now, order.id, order.id),
        db.prepare(`UPDATE store_commerce_fulfilments SET status = 'completed', reversed_at = NULL, updated_at = ?
          WHERE order_id = ? AND status = 'reversed'
            AND EXISTS (SELECT 1 FROM store_commerce_orders WHERE id = ? AND status = 'fulfilled')`).bind(now, order.id, order.id),
        db.prepare(`UPDATE store_commerce_entitlements SET status = 'active', reversed_at = NULL, updated_at = ?
          WHERE order_id = ? AND status = 'reversed'
            AND EXISTS (SELECT 1 FROM store_commerce_orders WHERE id = ? AND status = 'fulfilled')`).bind(now, order.id, order.id),
        db.prepare(`UPDATE store_commerce_receipts SET status = 'issued', updated_at = ?
          WHERE order_id = ? AND status = 'void'
            AND EXISTS (SELECT 1 FROM store_commerce_orders WHERE id = ? AND status = 'fulfilled')`).bind(now, order.id, order.id),
      );
      if (processingStatus === "manual_review") {
        statements.push(db.prepare(`UPDATE store_commerce_orders SET status = 'manual_review', updated_at = ?
          WHERE id = ? AND status IN ('checkout_pending','checkout_ready','paid','fulfilment_pending','expired')`).bind(now, order.id));
      }
  } else if (order && event.type === "charge.dispute.closed" && order.status === "disputed") {
    processingStatus = "processed";
  } else if (order && (event.type === "charge.refunded" || event.type === "charge.dispute.created")) {
    const fullReversal = event.type === "charge.refunded"
      ? object.refunded === true && Number(object.amount_refunded) >= order.total_amount_minor
      : Number(object.amount) >= order.total_amount_minor;
    processingStatus = fullReversal ? "processed" : "manual_review";
    if (fullReversal && event.type === "charge.dispute.created" && order.status === "refunded") {
      processingStatus = "processed";
    } else if (!fullReversal) {
      statements.push(db.prepare("UPDATE store_commerce_orders SET status = 'manual_review', updated_at = ? WHERE id = ?").bind(now, order.id));
    } else {
    const nextStatus = event.type === "charge.refunded" ? "refunded" : "disputed";
    const favorableCloseGuard = event.type === "charge.dispute.created"
      ? ` AND NOT EXISTS (SELECT 1 FROM store_commerce_events
          WHERE order_id = ? AND event_type = 'charge.dispute.closed'
            AND json_extract(safe_summary_json, '$.dispute.id') = ?
            AND json_extract(safe_summary_json, '$.dispute.outcome') IN ('won','warning_closed'))`
      : "";
    const orderUpdate = db.prepare(`UPDATE store_commerce_orders SET status = ?, stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, ?),
        refunded_at = CASE WHEN ? = 'refunded' THEN ? ELSE refunded_at END, updated_at = ? WHERE id = ?${favorableCloseGuard}`);
    statements.push(
      event.type === "charge.dispute.created"
        ? orderUpdate.bind(nextStatus, paymentIntentId, nextStatus, now, now, order.id, order.id, disputeId)
        : orderUpdate.bind(nextStatus, paymentIntentId, nextStatus, now, now, order.id),
      db.prepare(`UPDATE store_commerce_fulfilments SET status = 'reversed', reversed_at = ?, updated_at = ?
        WHERE order_id = ? AND status = 'completed'
          AND EXISTS (SELECT 1 FROM store_commerce_orders WHERE id = ? AND status = ?)`)
        .bind(now, now, order.id, order.id, nextStatus),
      db.prepare(`UPDATE store_commerce_entitlements SET status = 'reversed', reversed_at = ?, updated_at = ?
        WHERE order_id = ? AND status = 'active'
          AND EXISTS (SELECT 1 FROM store_commerce_orders WHERE id = ? AND status = ?)`)
        .bind(now, now, order.id, order.id, nextStatus),
      db.prepare(`UPDATE store_commerce_receipts SET status = ?, updated_at = ? WHERE order_id = ?
        AND EXISTS (SELECT 1 FROM store_commerce_orders WHERE id = ? AND status = ?)`)
        .bind(nextStatus === "refunded" ? "refunded" : "void", now, order.id, order.id, nextStatus),
    );
    }
  }
  const safeSummary = JSON.stringify({ eventType: event.type, orderLinked: Boolean(order), livemode: eventLive,
    ...(confirmed ? { [confirmationKey]: { version: hostedCheckout.version, source: "stripe_checkout", accepted: true } } : {}),
    dispute: disputeId ? { id: disputeId, outcome: disputeOutcome } : null,
    providerReferences: { session: Boolean(stripeId(object.id)), paymentIntent: Boolean(paymentIntentId) } });
  statements.unshift(db.prepare(`INSERT INTO store_commerce_events (id, stripe_event_id, order_id, event_type, livemode,
    raw_body_sha256, processing_status, safe_summary_json, received_at, processed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(eventId, event.id, order?.id ?? null, event.type, eventLive ? 1 : 0, await sha256(rawBody), processingStatus, safeSummary, now, now));
  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    const overlap = checkingCrate && /integer overflow/i.test(String(error));
    const wonDisputeWithoutFulfilment = order?.status === "disputed" && event.type === "charge.dispute.closed"
      && favorableDisputeClose
      && !(await db.prepare("SELECT id FROM store_commerce_fulfilments WHERE order_id = ?").bind(order.id).first());
    const restorationPublication = wonDisputeWithoutFulfilment
      ? await db.prepare(`SELECT stock_mode, stock_limit, reserved_quantity, sold_quantity
          FROM store_catalog_publications WHERE id = ?`).bind(order!.publication_id).first<{
          stock_mode: string; stock_limit: number | null; reserved_quantity: number; sold_quantity: number;
        }>()
      : null;
    const restorationCapacityWasTaken = restorationPublication?.stock_mode === "finite"
      && Number(restorationPublication.reserved_quantity) + Number(restorationPublication.sold_quantity)
        >= Number(restorationPublication.stock_limit);
    if (wonDisputeWithoutFulfilment && (restorationCapacityWasTaken || overlap)) {
      processingStatus = "manual_review";
      const fallback = await db.batch([
        db.prepare(`INSERT INTO store_commerce_events (id, stripe_event_id, order_id, event_type, livemode,
          raw_body_sha256, processing_status, safe_summary_json, received_at, processed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(eventId, event.id, order!.id, event.type, eventLive ? 1 : 0, await sha256(rawBody), processingStatus, safeSummary, now, now),
        db.prepare("UPDATE store_commerce_orders SET status = 'manual_review', updated_at = ? WHERE id = ? AND status = 'disputed'")
          .bind(now, order!.id),
      ]);
      if (fallback.some((result) => !result.success)) throw error;
      return { duplicate: false, processingStatus };
    }
    const latePaidSession = order?.status === "expired" && event.type === "checkout.session.completed";
    const publication = latePaidSession
      ? await db.prepare(`SELECT stock_mode, stock_limit, reserved_quantity, sold_quantity
        FROM store_catalog_publications WHERE id = ?`).bind(order!.publication_id).first<{
          stock_mode: string; stock_limit: number | null; reserved_quantity: number; sold_quantity: number;
        }>()
      : null;
    const capacityWasTaken = publication?.stock_mode === "finite"
      && Number(publication.reserved_quantity) + Number(publication.sold_quantity) >= Number(publication.stock_limit);
    if (!(latePaidSession && capacityWasTaken) && !(overlap && event.type === "checkout.session.completed")) throw error;
    processingStatus = "manual_review";
    const fallback = await db.batch([
      db.prepare(`INSERT INTO store_commerce_events (id, stripe_event_id, order_id, event_type, livemode,
        raw_body_sha256, processing_status, safe_summary_json, received_at, processed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(eventId, event.id, order!.id, event.type, eventLive ? 1 : 0, await sha256(rawBody), processingStatus, safeSummary, now, now),
      db.prepare(`UPDATE store_commerce_orders
        SET status = 'manual_review', stripe_payment_intent_id = ?, paid_at = ?, updated_at = ?
        WHERE id = ? AND status IN ('expired','checkout_ready')`).bind(stripeId(object.payment_intent), now, now, order!.id),
    ]);
    if (fallback.some((result) => !result.success)) throw error;
    return { duplicate: false, processingStatus };
  }
  if (results.some((result) => !result.success)) throw new Error("Store webhook reconciliation failed");
  return { duplicate: false, processingStatus };
}

export async function listStorePurchases(env: Env, user: SessionUser) {
  const db = requireDb(env);
  const mode = configuredStripeMode(env);
  const history = db.prepare(`SELECT o.id, o.order_number, o.status, o.currency, o.total_amount_minor,
    o.created_at, o.paid_at, o.fulfilled_at, i.product_name, i.fulfilment_kind,
    r.receipt_number, r.status AS receipt_status, r.issued_at,
    e.entitlement_key, e.status AS entitlement_status, e.granted_at AS entitlement_granted_at
    FROM store_commerce_orders o JOIN store_commerce_order_items i ON i.order_id = o.id
    LEFT JOIN store_commerce_receipts r ON r.order_id = o.id
    LEFT JOIN store_commerce_entitlements e ON e.order_id = o.id
    WHERE o.purchasing_user_id = ? ORDER BY o.created_at DESC LIMIT 100`).bind(user.id);
  // A permanent unlock can be older than the latest 100 checkout attempts.
  const ownership = db.prepare(`SELECT DISTINCT e.product_key
    FROM store_commerce_entitlements e
    JOIN store_commerce_orders o ON o.id = e.order_id AND o.purchasing_user_id = e.purchasing_user_id
    WHERE e.purchasing_user_id = ? AND e.status = 'active' AND e.reversed_at IS NULL
      AND o.status = 'fulfilled' AND o.stripe_mode = ? AND o.livemode = ?`)
    .bind(user.id, mode, mode === "live" ? 1 : 0);
  const [result, owned] = await db.batch<Record<string, unknown>>([history, ownership]);
  return { ok: true as const, purchases: result.results ?? [],
    ownedProductKeys: (owned.results ?? []).map(row => row.product_key).filter(key => typeof key === "string") };
}

async function expireAbandonedStoreOrders(db: D1Database, now: Date) {
  await db.prepare(`UPDATE store_commerce_orders SET status = 'expired', updated_at = ?
    WHERE status IN ('checkout_pending','checkout_ready')
      AND ((status = 'checkout_pending' AND reservation_expires_at <= ?)
        OR (status = 'checkout_ready' AND checkout_url_expires_at IS NOT NULL AND checkout_url_expires_at <= ?))`)
    .bind(now.toISOString(), now.toISOString(), now.toISOString()).run();
}

async function orderProductKey(db: D1Database, orderId: string) {
  const row = await db.prepare("SELECT product_key FROM store_commerce_order_items WHERE order_id = ?")
    .bind(orderId).first<{ product_key: string }>();
  if (!row?.product_key) throw new Error("Store order item is missing");
  return row.product_key;
}

async function resolveDisputeReferences(
  env: Env,
  object: Record<string, unknown>,
  livemode: boolean,
  options: StoreWebhookOptions,
) {
  let paymentIntentId = stripeId(object.payment_intent);
  let orderId: string | null = null;
  const chargeId = stripeId(object.charge);
  if (!paymentIntentId && chargeId) {
    const retrieveCharge = options.retrieveCharge
      ?? ((id: string) => stripeGetRequest<StoreStripeReference>(env, `/charges/${encodeURIComponent(id)}`));
    const charge = await retrieveCharge(chargeId);
    if (charge.id !== chargeId || charge.livemode !== livemode) throw new Error("Store dispute Charge did not match the signed event");
    orderId = identifier(record(charge.metadata).dzn_store_order_id);
    paymentIntentId = stripeId(charge.payment_intent);
  }
  if (!orderId && paymentIntentId) {
    const retrievePaymentIntent = options.retrievePaymentIntent
      ?? ((id: string) => stripeGetRequest<StoreStripeReference>(env, `/payment_intents/${encodeURIComponent(id)}`));
    const paymentIntent = await retrievePaymentIntent(paymentIntentId);
    if (paymentIntent.id !== paymentIntentId || paymentIntent.livemode !== livemode) {
      throw new Error("Store dispute PaymentIntent did not match the signed event");
    }
    orderId = identifier(record(paymentIntent.metadata).dzn_store_order_id);
  }
  return { orderId, paymentIntentId };
}

async function readPublication(db: D1Database, publicationId: string, requireAvailableStock: boolean) {
  return db.prepare(`SELECT pub.id AS publication_id, pub.product_id, pub.price_id, pub.stripe_price_id, pub.stripe_mode, pub.livemode,
    pub.stock_mode, pub.stock_limit, pub.reserved_quantity, pub.sold_quantity, pub.lifetime_limit_per_account,
    p.product_key, p.name, p.description, p.product_type, p.fulfilment_kind, pr.unit_amount_minor
    FROM store_catalog_publications pub JOIN store_products p ON p.id = pub.product_id
    JOIN store_prices pr ON pr.id = pub.price_id
    WHERE pub.id = ? AND pub.active = 1 AND pub.status = 'published'
      AND (? = 0 OR pub.stock_mode = 'unlimited' OR pub.reserved_quantity + pub.sold_quantity < pub.stock_limit)
    LIMIT 1`).bind(publicationId, requireAvailableStock ? 1 : 0).first<PublicationRow>();
}

function checkoutAccess(env: Env) {
  const flags = storeCommerceFlags(env);
  if (!flags.store || !flags.commerce || !flags.publicCatalog || !flags.checkout) return failure(403, "STORE_CHECKOUT_DISABLED", "Store checkout is not open yet.");
  const mode = configuredStripeMode(env);
  if (!mode) return failure(503, "STRIPE_NOT_READY", "Store checkout is not configured.");
  const webhookSecret = text((env as unknown as Record<string, unknown>).STRIPE_STORE_WEBHOOK_SECRET);
  if (!webhookSecret?.startsWith("whsec_")) {
    return failure(503, "STORE_WEBHOOK_NOT_READY", "Store checkout is paused until its payment webhook is configured.");
  }
  if (mode === "live" && (!flags.liveCheckout || !liveStorePrerequisites(env))) {
    return failure(403, "LIVE_CHECKOUT_PAUSED", "Live Store checkout is paused until its seller, webhook, and production URL checks pass.");
  }
  return { ok: true as const, mode, livemode: mode === "live" };
}

function configuredStripeMode(env: Env): "test" | "live" | null {
  const secret = text((env as unknown as Record<string, unknown>).STRIPE_SECRET_KEY);
  return secret?.startsWith("sk_live_") ? "live" : secret?.startsWith("sk_test_") ? "test" : null;
}

async function resumeCheckout(env: Env, order: OrderRow, options: StoreCommerceOptions) {
  const retrieve = options.retrieveCheckout ?? ((id) => stripeGetRequest<CheckoutSession>(env, `/checkout/sessions/${encodeURIComponent(id)}`));
  let session: CheckoutSession;
  try { session = await retrieve(order.stripe_checkout_session_id!); }
  catch { return failure(503, "CHECKOUT_RETRY_REQUIRED", "The existing checkout could not be confirmed. Please retry."); }
  const valid = validateCheckoutSession(session, order, Boolean(order.livemode));
  return valid.ok ? checkoutSuccess(order, session) : valid;
}

function validateCheckoutSession(session: CheckoutSession, order: OrderRow, livemode: boolean, expectedExpiresAt?: number) {
  let url: URL;
  try { url = new URL(session.url ?? ""); } catch { return failure(503, "INVALID_CHECKOUT_SESSION", "Stripe returned an invalid checkout session."); }
  const snapshot = JSON.parse(order.immutable_item_snapshot_json);
  if (!STRIPE_SESSION.test(session.id) || session.mode !== "payment" || session.status !== "open" || session.livemode !== livemode ||
    session.client_reference_id !== order.id || session.metadata?.dzn_store_order_id !== order.id ||
    (order.stripe_checkout_session_id && order.stripe_checkout_session_id !== session.id) ||
    ((snapshot.crateCheckout || snapshot.itemCheckout) && session.consent_collection?.terms_of_service !== "required") ||
    url.protocol !== "https:" || url.hostname !== "checkout.stripe.com" || url.username || url.password || url.port ||
    !Number.isSafeInteger(session.expires_at) || Number(session.expires_at) <= Math.floor(Date.now() / 1000) ||
    (expectedExpiresAt !== undefined && session.expires_at !== expectedExpiresAt)) {
    return failure(503, "INVALID_CHECKOUT_SESSION", "Stripe returned a checkout session that did not match this order.");
  }
  return { ok: true as const };
}

function checkoutSuccess(order: OrderRow, session: CheckoutSession) {
  return { ok: true as const, status: 200 as const, order: { id: order.id, orderNumber: order.order_number,
    status: "checkout_ready", totalAmountMinor: order.total_amount_minor, currency: order.currency }, checkout: { url: session.url!, expiresAt: session.expires_at! } };
}

function sellerSnapshot(env: Env) {
  const values = env as unknown as Record<string, unknown>;
  return JSON.stringify({ sellerName: text(values.DZN_BILLING_SELLER_NAME) ?? "DZN Network",
    supportEmail: text(values.DZN_BILLING_SUPPORT_EMAIL) ?? null });
}

function liveStorePrerequisites(env: Env) {
  const values = env as unknown as Record<string, unknown>;
  const webhookSecret = text(values.STRIPE_STORE_WEBHOOK_SECRET);
  const sellerName = text(values.DZN_BILLING_SELLER_NAME);
  const supportEmail = text(values.DZN_BILLING_SUPPORT_EMAIL);
  const appUrl = text(values.DZN_APP_URL ?? values.NEXT_PUBLIC_APP_URL);
  if (!webhookSecret?.startsWith("whsec_") || !sellerName || !supportEmail || !appUrl) return false;
  try {
    const url = new URL(appUrl);
    return url.protocol === "https:" && url.hostname === "dayz-network.com" && !url.username && !url.password && !url.port;
  } catch { return false; }
}

function failure(status: 400 | 403 | 404 | 409 | 422 | 503, error: string, message: string) {
  return { ok: false as const, status, error, message };
}
function createId(options: StoreCommerceOptions) { return options.createId ? options.createId() : crypto.randomUUID(); }
function identifier(value: unknown) { const item = text(value); return item && ID.test(item) ? item : null; }
function text(value: unknown) { if (typeof value !== "string") return null; const item = value.trim(); return item || null; }
function flag(value: unknown) { return value === true || ["1", "true", "yes", "on"].includes(String(value ?? "").trim().toLowerCase()); }
function optionalInteger(value: unknown, min: number, max: number) { if (value === undefined || value === null || value === "") return null; const number = Number(value); return Number.isInteger(number) && number >= min && number <= max ? number : null; }
function changes(result: D1Result) { return Number(result.meta?.changes ?? result.meta?.rows_written ?? 0); }
function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
async function sha256(value: string) { const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)); return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join(""); }
