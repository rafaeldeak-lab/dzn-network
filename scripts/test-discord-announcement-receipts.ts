import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { recordDiscordServerAnnouncementEvent } from "../functions/_lib/discord-server-announcements";
import type { Env } from "../functions/_lib/types";

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...args: unknown[]): Record<string, unknown> | undefined; all(...args: unknown[]): Record<string, unknown>[]; run(...args: unknown[]): { changes: number } };
  close(): void;
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => SqliteDb };

function asD1(db: SqliteDb): Env["DB"] {
  return {
    prepare(sql: string) {
      const prepared = db.prepare(sql);
      function bind(...args: Parameters<typeof prepared.get>) {
        return {
          bind,
          async first() { return prepared.get(...args) ?? null; },
          async all() { return { success: true, results: prepared.all(...args), meta: {} }; },
          async run() { return { success: true, results: [], meta: prepared.run(...args) }; },
        };
      }
      return bind();
    },
  } as unknown as Env["DB"];
}

async function main() {
  const db = new DatabaseSync(":memory:");
  const realFetch = globalThis.fetch;
  try {
    db.exec(`
      CREATE TABLE linked_servers (id TEXT PRIMARY KEY, guild_id TEXT, server_name TEXT, public_slug TEXT,
        status TEXT, lifecycle_status TEXT, listing_visibility TEXT, public_short_description TEXT, public_description TEXT,
        public_discord_invite TEXT, public_website_url TEXT);
      CREATE TABLE server_public_cache (guild_id TEXT, public_server_name TEXT, current_player_count INT, max_player_count INT, network_rank INT);
      CREATE TABLE server_subscriptions (linked_server_id TEXT, plan_key TEXT, status TEXT);
    `);
    db.exec(readFileSync("migrations/0056_discord_server_announcements.sql", "utf8"));
    for (const id of ["one", "two", "failed", "legacy", "hidden", "parallel"]) {
      db.prepare(`INSERT INTO linked_servers VALUES (?,?,?,?,'active','active_live',?,NULL,NULL,NULL,NULL)`).run(
        id, id, `Synthetic ${id}`, id, id === "hidden" ? "hidden" : "public");
    }
    const env = {
      DB: asD1(db),
      DISCORD_BOT_TOKEN: "synthetic-test-only",
      DZN_DISCORD_SERVER_ANNOUNCEMENTS_ENABLED: "true",
      DZN_DISCORD_ADVERT_CHANNEL_ID: "10000001",
      DZN_DISCORD_SHOWCASE_CHANNEL_ID: "10000002",
    } as Env;
    let attempts = 0;
    let failNext = false;
    const deliveredByNonce = new Map<string, string>();
    globalThis.fetch = async (target, init) => {
      assert.match(String(target), /^https:\/\/discord\.com\/api\/v10\/channels\/1000000[12]\/messages$/);
      assert.equal(init?.method, "POST");
      attempts++;
      if (failNext) {
        failNext = false;
        return new Response(null, { status: 503 });
      }
      const body = JSON.parse(String(init?.body)) as { nonce?: string; enforce_nonce?: boolean };
      assert.equal(body.enforce_nonce, true);
      assert.match(body.nonce ?? "", /^[a-f0-9]{24}$/);
      const nonce = body.nonce!;
      const id = deliveredByNonce.get(nonce) ?? String(10000000 + attempts);
      deliveredByNonce.set(nonce, id);
      return Response.json({ id });
    };
    const byKey = (key: string | null) => db.prepare("SELECT * FROM discord_announcement_posts WHERE dedupe_key=?").get(key);

    // Independent event types and server IDs each get one stable real SQLite receipt.
    for (const event of [
      { eventType: "new_server", serverId: "one" },
      { eventType: "new_server", serverId: "two" },
      { eventType: "pro_showcase_thread", serverId: "one", planKey: "pro" },
      { eventType: "weekly_spotlight", serverId: "one" },
      { eventType: "server_bump", serverId: "one" },
    ] as const) {
      const before = attempts;
      const posted = await recordDiscordServerAnnouncementEvent(env, event);
      assert.equal(posted.status, "sent");
      assert.equal(attempts, before + 1);
      const receipt = byKey(posted.dedupeKey);
      assert.equal(receipt?.status, "sent");
      assert.ok(receipt?.message_id && receipt.channel_id);
      for (let replay = 0; replay < 3; replay++) {
        const skipped = await recordDiscordServerAnnouncementEvent(env, event);
        assert.equal(skipped.status, "skipped_dedupe");
        assert.equal(skipped.sent, false);
        assert.equal(attempts, before + 1);
        assert.deepEqual(byKey(posted.dedupeKey), receipt);
      }
    }

    const parallel = { eventType: "new_server", serverId: "parallel" } as const;
    const beforeParallel = deliveredByNonce.size;
    const simultaneous = await Promise.all(Array.from({ length: 4 }, () => recordDiscordServerAnnouncementEvent(env, parallel)));
    assert.equal(deliveredByNonce.size, beforeParallel + 1);
    assert.ok(simultaneous.some(result => result.sent));
    const concurrentReceipt = byKey(simultaneous[0].dedupeKey);
    assert.equal(concurrentReceipt?.status, "sent");
    assert.equal((await recordDiscordServerAnnouncementEvent(env, parallel)).status, "skipped_dedupe");
    assert.deepEqual(byKey(simultaneous[0].dedupeKey), concurrentReceipt);

    // A formerly clobbered legacy receipt still proves delivery if it retained the Discord ID.
    const legacyEvent = { eventType: "new_server", serverId: "legacy" } as const;
    const legacyPosted = await recordDiscordServerAnnouncementEvent(env, legacyEvent);
    db.prepare(`UPDATE discord_announcement_posts SET status='skipped_dedupe', channel_id=NULL WHERE dedupe_key=?`).run(legacyPosted.dedupeKey);
    const legacyReceipt = byKey(legacyPosted.dedupeKey);
    const beforeLegacy = attempts;
    assert.equal((await recordDiscordServerAnnouncementEvent(env, legacyEvent)).status, "skipped_dedupe");
    assert.equal(attempts, beforeLegacy);
    assert.deepEqual(byKey(legacyPosted.dedupeKey), legacyReceipt);

    // No configured destination must not replace a receipt, but must still block a send.
    const noRouteEvent = { eventType: "new_server", serverId: "one" } as const;
    const beforeNoRoute = await recordDiscordServerAnnouncementEvent(env, noRouteEvent);
    const goodReceipt = byKey(beforeNoRoute.dedupeKey);
    const before = attempts;
    const noRoute = { ...env, DZN_DISCORD_ADVERT_CHANNEL_ID: undefined };
    assert.equal((await recordDiscordServerAnnouncementEvent(noRoute, noRouteEvent)).status, "skipped_not_configured");
    assert.equal(attempts, before);
    assert.deepEqual(byKey(beforeNoRoute.dedupeKey), goodReceipt);

    // Fail-closed unchanged: feature off and hidden never send. A known 503 without a receipt can retry.
    assert.equal((await recordDiscordServerAnnouncementEvent({ ...env, DZN_DISCORD_SERVER_ANNOUNCEMENTS_ENABLED: "false" }, noRouteEvent)).status, "skipped_feature_disabled");
    assert.equal((await recordDiscordServerAnnouncementEvent(env, { eventType: "new_server", serverId: "hidden" })).status, "skipped_hidden_archived");
    assert.equal(attempts, before);
    const failedEvent = { eventType: "new_server", serverId: "failed" } as const;
    failNext = true;
    const rejected = await recordDiscordServerAnnouncementEvent(env, failedEvent);
    assert.equal(rejected.status, "failed");
    assert.equal(byKey(rejected.dedupeKey)?.message_id, null);
    const retried = await recordDiscordServerAnnouncementEvent(env, failedEvent);
    assert.equal(retried.status, "sent");
    assert.ok(byKey(retried.dedupeKey)?.message_id);
    assert.equal(attempts, before + 2);
    console.log("Discord announcement receipt and replay regressions passed (real SQLite, mocked Discord).");
  } finally {
    globalThis.fetch = realFetch;
    db.close();
  }
}
void main().catch((error) => { console.error(error); process.exitCode = 1; });
