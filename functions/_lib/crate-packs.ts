import { crateTerms, fixedContents, tierFor, tierPool, type CrateTier } from "../../lib/crate-editions";
import type { Env } from "./types";

// Sandbox access cannot turn on live publication or checkout.
export function testCratesEnabled(env: Env) {
  return (env as unknown as Record<string, unknown>).DZN_CRATE_TEST_CHECKOUT_ENABLED === "true"
    && env.STRIPE_SECRET_KEY?.trim().startsWith("sk_test_") === true;
}

// This check is additional to the normal Store, live checkout, Vault mode,
// authenticated owner publication and price checks. Never gate paid receipts.
export function liveCratesEnabled(env: Env) {
  const flags = env as unknown as Record<string, unknown>;
  const enabled = (value: unknown) => ["1", "true", "yes", "on"].includes(String(value ?? "").trim().toLowerCase());
  return env.STRIPE_SECRET_KEY?.trim().startsWith("sk_live_") === true
    && enabled(flags.DZN_STORE_LIVE_CHECKOUT_ENABLED)
    && !enabled(flags.DZN_CRATE_TEST_CHECKOUT_ENABLED)
    && !enabled(flags.DZN_CRATE_LIVE_CHECKOUT_PAUSED);
}

// Use the same trusted edge data for listing, reservation and resume. Never
// accept a country, region or pack format from the buyer's headers or body.
export function crateMarketFor(request?: Request): "live" | "fixed" | "restricted" {
  if (!request || new URL(request.url).origin !== "https://dayz-network.com") return "restricted";
  const edge = (request as Request & { cf?: { country?: string; regionCode?: string } }).cf;
  const country = edge?.country;
  if (!country || !/^[A-Z]{2}$/.test(country) || ["XX", "ZZ", "CU", "IR", "KP", "SY"].includes(country)) return "restricted";
  const region = edge?.regionCode?.replace(/^(UA|RU)-/, "");
  if (country === "UA" && (!region || !/^\d{2}$/.test(region) || ["09", "14", "40", "43"].includes(region))) return "restricted";
  if (country === "RU" && region && ["CR", "SEV", "DNR", "LNR", "91", "92"].includes(region)) return "restricted";
  return ["BE", "BR", "CN"].includes(country) ? "fixed" : "live";
}

export function sampleUnique<T>(items: T[], count: number) {
  if (count > items.length) throw new Error("Incomplete supply pool");
  const picks: T[] = [];
  while (picks.length < count) {
    const limit = 0x100000000 - (0x100000000 % items.length);
    const draw = crypto.getRandomValues(new Uint32Array(1))[0];
    if (draw < limit) picks.push(items.splice(draw % items.length, 1)[0]);
  }
  return picks;
}

export function drawCrate(tier: CrateTier, remaining: string[], randomByte = crypto.getRandomValues(new Uint8Array(1))[0]) {
  const extra = tier.id === "mythic" && randomByte < 128;
  const size = remaining.length, count = extra ? 4 : 3;
  if (size < count || new Set(remaining).size !== size) throw new Error("Invalid crate pool");
  // Systematic sampling with a uniform start gives every edition count/size odds.
  // Keep the three finishes of each design adjacent in a randomly ordered ring.
  // Spacing picks at least three apart guarantees different designs until the
  // pool is nearly empty, when different finishes may be the only items left.
  const [start] = sampleUnique(remaining.map((_, i) => i), 1);
  const families = new Map<string, string[]>();
  for (const id of sampleUnique([...remaining], size)) {
    const design = id.slice(tier.key.length + 3);
    const variants = families.get(design) ?? [];
    variants.push(id);
    families.set(design, variants);
  }
  const ring = Array.from(families.values()).flat();
  const items = Array.from({ length: count }, (_, i) => ring[(start + Math.floor(i * size / count)) % size]);
  return { version: crateTerms, key: tier.key, poolSize: size, extra, items };
}

// Only the server writes the sealed pack into the immutable order. Never return it from checkout.
// Hold the whole tier while another checkout is pending. The batch assertion also covers
// simultaneous purchases and prevents drawing a copy of an existing reserved reward.
const active = `FROM store_commerce_orders o JOIN store_commerce_order_items i ON i.order_id=o.id
  WHERE o.purchasing_user_id=? AND i.product_key=? AND o.stripe_mode=? AND o.livemode=?
  AND (o.fulfilled_at IS NOT NULL OR o.status IN ('checkout_pending','checkout_ready','paid','fulfilment_pending','fulfilled','disputed','manual_review'))`;

export async function reserveCrate(db: D1Database, buyer: string, tier: CrateTier, mode: "live" | "test", fixed = false) {
  const bindings = [buyer, tier.key, mode, Number(mode === "live")];
  const rows = await db.prepare(`SELECT o.status, o.fulfilled_at, o.immutable_item_snapshot_json AS snapshot ${active}`)
    .bind(...bindings).all<{status: string; fulfilled_at: string | null; snapshot: string}>();
  if (!rows.success || !rows.results || rows.results.length >= tier.cap) return null;
  const seen = new Set<string>();
  let priorFixed = 0;
  for (const row of rows.results ?? []) {
    if (!row.fulfilled_at) return null;
    const delivered = JSON.parse(row.snapshot).crate;
    if (delivered.fixed === true) priorFixed++;
    for (const id of delivered.items) seen.add(id);
  }
  const remaining = tierPool(tier).map(item => item.id).filter(id => !seen.has(id));
  if (remaining.length < (tier.id === "mythic" ? 4 : 3)) return null;
  const crate = fixed
    ? { version: crateTerms, key: tier.key, poolSize: remaining.length, fixed: true,
        items: fixedContents(tier, remaining, priorFixed), extra: tier.id === "mythic" && priorFixed % 2 === 1 }
    : drawCrate(tier, remaining);
  // Reject even disjoint draws if another order changed the advertised odds
  // between the read and the atomic reservation.
  const guard = db.prepare(`SELECT CASE WHEN (SELECT COUNT(*) ${active}) <> ? OR EXISTS (SELECT 1 ${active}
    AND (o.fulfilled_at IS NULL OR EXISTS (
      SELECT 1 FROM json_each(o.immutable_item_snapshot_json, '$.crate.items') WHERE value IN (SELECT value FROM json_each(?))
    ))) THEN abs(-9223372036854775808) ELSE 1 END AS available`)
    .bind(...bindings, rows.results.length, ...bindings, JSON.stringify(crate.items));
  return { crate, guard };
}

// Check again inside the fulfilment transaction. A checkout can expire while its
// webhook is in flight, releasing its reservation to a different order.
export function uniqueDelivery(db: D1Database, buyer: string, key: string, orderId: string, mode: "test" | "live") {
  const tier = tierFor(key);
  if (!tier) throw new Error("Unknown crate series");
  // A late payment can race the replacement order even with disjoint picks.
  // An unfulfilled payment under review blocks new orders, but no longer
  // holds a slot or editions against an already reserved replacement.
  const others = `${active} AND o.id<>? AND (o.fulfilled_at IS NOT NULL OR o.status<>'manual_review')`;
  const bindings = [buyer, key, mode, Number(mode === "live"), orderId];
  return db.prepare(`SELECT CASE WHEN (SELECT COUNT(*) ${others}) >= ? OR EXISTS (
    SELECT 1 ${others}
      AND EXISTS (SELECT 1 FROM json_each(o.immutable_item_snapshot_json, '$.crate.items') other
        JOIN store_commerce_orders target ON target.id=?
        JOIN json_each(target.immutable_item_snapshot_json, '$.crate.items') pick ON pick.value=other.value)
  ) THEN abs(-9223372036854775808) ELSE 1 END AS unique_delivery`)
    .bind(...bindings, tier.cap, ...bindings, orderId);
}
