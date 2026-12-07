import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { readLifetimeListingViews } from "../functions/_lib/listing-views";
import { formatLifetimeListingViews, preserveLifetimeListingViews } from "../lib/listing-view-display";

type Sqlite = {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): { all(...bindings: string[]): Array<Record<string, unknown>>; run(...bindings: string[]): unknown };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

async function main() {
  const db = new DatabaseSync(":memory:");
  const migration = readFileSync("migrations/0117_listing_view_totals.sql", "utf8");
  const env = { DB: {
    prepare(sql: string) {
      return { bind(...bindings: string[]) { return { async all() { return { results: db.prepare(sql).all(...bindings) }; } }; } };
    },
  } as unknown as D1Database };
  const read = (...ids: string[]) => readLifetimeListingViews(env, ids);
  try {
    db.exec("CREATE TABLE linked_servers (id TEXT PRIMARY KEY, nitrado_service_id TEXT, merged_into_server_id TEXT, listing_visibility TEXT)");
    db.exec(readFileSync("migrations/0049_promotion_analytics.sql", "utf8"));
    db.exec(`INSERT INTO linked_servers VALUES
      ('current',' SERVICE-NZ ',NULL,'public'),('duplicate','service-nz',NULL,'public'),
      ('old-child',NULL,'duplicate','hidden'),('unrelated','other-service',NULL,'public'),
      ('empty',NULL,NULL,'public');`);
    const add = (id: string, server: string, date = "2026-06-10T12:00:00.000Z") =>
      db.prepare("INSERT INTO promotion_impressions VALUES(?, ?, NULL, 'fixture', ?)").run(id, server, date);
    add("a", "current"); add("b", "current"); add("c", "duplicate");
    add("d", "old-child"); add("e", "unrelated");
    assert.equal((await read("current")).get("current"), undefined, "missing migration is unavailable, never zero");
    db.exec(migration);
    const baseline = await read("current", "duplicate", "unrelated", "empty", "unknown");
    assert.deepEqual(Object.fromEntries(baseline), { current: 4, duplicate: 4, empty: 0, unrelated: 1 });
    db.exec(migration);
    assert.equal((await read("current")).get("current"), 4, "replaying migration cannot backfill twice");

    db.exec("UPDATE linked_servers SET listing_visibility='hidden' WHERE id='duplicate'");
    db.exec("DELETE FROM linked_servers WHERE id='duplicate'");
    db.exec("DELETE FROM promotion_impressions WHERE occurred_at < '2026-12-01'");
    assert.equal((await read("current")).get("current"), 4, "visibility, removed aliases, and raw-history retention cannot reset lifetime count");
    add("f", "current", "2026-12-07T22:00:00.000Z");
    assert.equal((await read("current")).get("current"), 5);
    assert.throws(() => add("f", "current"), "duplicate event IDs cannot increment twice");
    assert.equal((await read("current")).get("current"), 5);

    db.exec("INSERT INTO linked_servers VALUES ('replacement','service-nz',NULL,'public')");
    assert.equal((await read("replacement")).get("replacement"), 5);
    db.exec("UPDATE linked_servers SET merged_into_server_id='replacement' WHERE id='current'");
    const merged = await read("replacement", "unrelated");
    assert.deepEqual(Object.fromEntries(merged), { replacement: 5, unrelated: 1 }, "explicit merges do not count the same history twice");
    db.exec("DELETE FROM linked_servers WHERE id='current'");
    add("g", "replacement", "2026-12-07T22:01:00.000Z");
    assert.equal((await read("replacement")).get("replacement"), 6);
    db.exec("INSERT INTO linked_servers VALUES ('new-canonical',NULL,NULL,'public')");
    db.exec("UPDATE linked_servers SET merged_into_server_id='new-canonical', nitrado_service_id=NULL WHERE id='replacement'");
    assert.equal((await read("new-canonical")).get("new-canonical"), 6, "merging into a new ID without a service key retains aliases of the old listing");
    add("h", "new-canonical", "2026-12-07T22:02:00.000Z");
    assert.equal((await read("new-canonical")).get("new-canonical"), 7);
    assert.equal(preserveLifetimeListingViews(348, 347), 348);
    assert.equal(preserveLifetimeListingViews(348, null), 348);
    assert.equal(preserveLifetimeListingViews(348, 349), 349);
    assert.equal(preserveLifetimeListingViews(null, 0), 0);
    assert.equal(formatLifetimeListingViews(null), "Unavailable");
    assert.equal(formatLifetimeListingViews(1001), "1,001");
    const ownerPage = readFileSync("components/onboarding/server-settings-page.tsx", "utf8");
    assert.match(ownerPage, /label="All-time listing views".*formatLifetimeListingViews\(analytics\?\.viewsAllTime\)/);
    assert.match(ownerPage, /label="Impressions 7d"/);
    assert.match(ownerPage, /data\.server\?\.id !== serverId/);
    const analytics = readFileSync("functions/_lib/server-promotions.ts", "utf8");
    assert.match(analytics, /readLifetimeListingViews\(env, \[normalizedServerId\]\)/);
    assert.match(analytics, /viewsAllTime: lifetimeViews\.get\(normalizedServerId\) \?\? null/);
  } finally {
    db.close();
  }
  console.log("Lifetime listing views: backfill, retention, lineage, new counts, display and owner/public parity passed.");
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
