import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { getOwnerPaymentEvidence, type OwnerServerRow } from "../functions/_lib/owner-console";
import type { Env } from "../functions/_lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => { exec(sql: string): void; close(): void; prepare(sql: string): { get(...args: string[]): Record<string, unknown> | undefined } } };
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(`
  CREATE TABLE linked_servers(id TEXT, user_id TEXT, guild_id TEXT);
  CREATE TABLE users(id TEXT, discord_id TEXT);
  CREATE TABLE owner_billing_accounts(discord_user_id TEXT, stripe_customer_id TEXT, stripe_subscription_id TEXT);
  CREATE TABLE server_subscriptions(guild_id TEXT, owner_discord_id TEXT, stripe_customer_id TEXT, stripe_subscription_id TEXT);
  CREATE TABLE billing_webhook_receipts(discord_user_id TEXT, stripe_customer_id TEXT, stripe_subscription_id TEXT, stripe_mode TEXT, outcome TEXT, event_type TEXT, committed_at TEXT, event_id TEXT);
  INSERT INTO linked_servers VALUES ('synthetic-server','owner','guild');
  INSERT INTO users VALUES ('owner','discord-fixture');
  INSERT INTO owner_billing_accounts VALUES ('discord-fixture','cus_fixture','sub_current');
  INSERT INTO server_subscriptions VALUES ('guild','discord-fixture','cus_fixture','sub_current');
  INSERT INTO billing_webhook_receipts VALUES
    ('discord-fixture','cus_fixture','sub_current','live','applied','invoice.paid','2026-10-01','a'),
    ('discord-fixture','cus_fixture','sub_current','live','applied','invoice.payment_failed','2026-10-02','b'),
    ('discord-fixture','cus_fixture','sub_prior','live','applied','invoice.paid','2026-10-03','c'),
    ('discord-fixture','cus_fixture','sub_current','test','applied','invoice.paid','2026-10-04','d'),
    ('discord-fixture','cus_fixture','sub_current','live','superseded','invoice.paid','2026-10-05','e'),
    ('another-owner','cus_fixture','sub_current','live','applied','invoice.paid','2026-10-06','f'),
    ('discord-fixture','cus_fixture','sub_current','live','applied','checkout.session.completed','2026-10-07','g');
`);
const env = { DB: { prepare: (sql: string) => ({
  bind: (...params: string[]) => ({ first: async () => sqlite.prepare(sql).get(...params) ?? null }),
}) } } as unknown as Env;
const server = {
  id: "synthetic-server",
  billing: { source: "server", accountPresent: true, subscriptionReferencePresent: true },
} as OwnerServerRow;

async function main() {
  const failed = await getOwnerPaymentEvidence(env, server);
  assert.deepEqual(failed, { status: "payment_failure_recorded", recordedAt: "2026-10-02" });
  sqlite.exec("INSERT INTO billing_webhook_receipts VALUES ('discord-fixture','cus_fixture','sub_current','live','applied','invoice.payment_succeeded','2026-10-08','h')");
  const paid = await getOwnerPaymentEvidence(env, server);
  assert.deepEqual(paid, { status: "invoice_recorded", recordedAt: "2026-10-08" });
  assert.doesNotMatch(JSON.stringify(paid), /cus_|sub_|discord-fixture/);
  sqlite.exec("UPDATE server_subscriptions SET stripe_subscription_id = 'sub_prior'");
  assert.equal((await getOwnerPaymentEvidence(env, server)).status, "no_receipt");
  assert.equal((await getOwnerPaymentEvidence(env, { ...server, billing: { ...server.billing, source: "owner" } })).status, "invoice_recorded");
  assert.equal((await getOwnerPaymentEvidence(env, { ...server, id: "unrelated" })).status, "no_receipt");
  sqlite.exec("DROP TABLE billing_webhook_receipts");
  assert.equal((await getOwnerPaymentEvidence(env, server)).status, "unavailable");
  sqlite.close();
  console.log("Owner payment evidence is exact, live-only, and redacted.");
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
