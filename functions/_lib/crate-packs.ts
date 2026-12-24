import { crateTerms, tierPool, type CrateTier } from "../../lib/crate-editions";
import type { Env } from "./types";

// Deliberately limited to test-mode Store credentials. Live publication is not enabled.
export function testCratesEnabled(env: Env) {
  return (env as unknown as Record<string, unknown>).DZN_CRATE_TEST_CHECKOUT_ENABLED === "true"
    && env.STRIPE_SECRET_KEY?.trim().startsWith("sk_test_") === true;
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
  return { version: crateTerms, key: tier.key, poolSize: remaining.length, extra, items: sampleUnique([...remaining], extra ? 4 : 3) };
}

// Only the server writes the sealed pack into the immutable order. Never return it from checkout.
// Hold the whole tier while another checkout is pending. The batch assertion also covers
// simultaneous purchases and prevents drawing a copy of an existing reserved reward.
const active = `FROM store_commerce_orders o JOIN store_commerce_order_items i ON i.order_id=o.id
  WHERE o.purchasing_user_id=? AND i.product_key=? AND o.stripe_mode='test' AND o.livemode=0
  AND o.status IN ('checkout_pending','checkout_ready','paid','fulfilment_pending','fulfilled','disputed','manual_review')`;

export async function reserveCrate(db: D1Database, buyer: string, tier: CrateTier) {
  const rows = await db.prepare(`SELECT o.status, o.immutable_item_snapshot_json AS snapshot ${active}`)
    .bind(buyer, tier.key).all<{status: string; snapshot: string}>();
  const seen = new Set<string>();
  for (const row of rows.results ?? []) {
    if (row.status !== "fulfilled") return null;
    for (const id of JSON.parse(row.snapshot).crate.items) seen.add(id);
  }
  const remaining = tierPool(tier).map(item => item.id).filter(id => !seen.has(id));
  if (remaining.length < (tier.id === "mythic" ? 4 : 3)) return null;
  const crate = drawCrate(tier, remaining);
  const guard = db.prepare(`SELECT CASE WHEN EXISTS (SELECT 1 ${active}
    AND (o.status <> 'fulfilled' OR EXISTS (
      SELECT 1 FROM json_each(o.immutable_item_snapshot_json, '$.crate.items') WHERE value IN (SELECT value FROM json_each(?))
    ))) THEN abs(-9223372036854775808) ELSE 1 END AS available`)
    .bind(buyer, tier.key, JSON.stringify(crate.items));
  return { crate, guard };
}
