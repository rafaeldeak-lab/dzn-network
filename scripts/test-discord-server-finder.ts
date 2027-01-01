import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { findPublicDiscordServers, parseServerFinderOptions, reserveDiscordFinderRead } from "../functions/_lib/discord-server-finder";
import { handleDiscordHelp } from "../functions/api/discord/interactions";

type SqliteStatement = { get(...values: (string | number)[]): Record<string, unknown> | undefined; all(...values: (string | number)[]): Record<string, unknown>[]; run(...values: (string | number)[]): unknown };
type SqliteDatabase = { exec(sql: string): void; prepare(sql: string): SqliteStatement };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => SqliteDatabase };

const command = JSON.parse(readFileSync("docs/discord/dzn-find-command.json", "utf8"));
assert.equal(command.name, "dzn-find");
assert.deepEqual(command.options.map((item: { name: string }) => item.name), ["platform", "mode", "region"]);
assert.deepEqual(parseServerFinderOptions(undefined), {});
assert.deepEqual(parseServerFinderOptions([{ name: "platform", type: 3, value: "Xbox" }]), { platform: "Xbox" });
for (const invalid of [null, {}, [{ name: "url", type: 3, value: "x" }], [{ name: "platform", type: 3, value: "Other" }],
  [{ name: "region", type: 3, value: "x".repeat(33) }], [{ name: "mode", type: 3, value: "survival" }, { name: "mode", type: 3, value: "survival" }]]) {
  assert.equal(parseServerFinderOptions(invalid), null);
}

const time = Date.parse("2026-12-31T12:34:56.000Z");
const fixture = {
  ok: true, access_level: "preview",
  servers: [
    { linked_server_id: "north", server_name: "North @everyone **one**\u202e", platform: "Xbox", server_type: "survival", public_region_label: "UK" },
    { linked_server_id: "south", server_name: "South", platform: "PlayStation", server_type: "deathmatch", public_region_label: "US" },
  ],
};

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations/0128_discord_find_budget.sql", "utf8"));
  sqlite.exec("CREATE TABLE public_api_snapshots (snapshot_key TEXT PRIMARY KEY, access_level TEXT NOT NULL, payload_json TEXT NOT NULL, generated_at TEXT NOT NULL)");
  sqlite.exec(`CREATE TABLE linked_servers (id TEXT PRIMARY KEY, display_name TEXT, hostname TEXT, server_name TEXT,
    nitrado_service_name TEXT, server_category TEXT, server_mode TEXT, server_type TEXT, platform TEXT,
    public_region_label TEXT, status TEXT, listing_visibility TEXT, lifecycle_status TEXT, merged_into_server_id TEXT, public_slug TEXT)`);
  for (const row of fixture.servers) sqlite.prepare("INSERT INTO linked_servers (id, server_name, server_type, platform, public_region_label, status) VALUES (?, ?, ?, ?, ?, 'live')")
    .run(row.linked_server_id, row.server_name, row.server_type, row.platform, row.public_region_label);
  let reads = 0;
  let writes = 0;
  const db = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      return { bind(...values: (string | number)[]) { return { async first() {
        if (sql.startsWith("SELECT")) reads++; else writes++;
        return statement.get(...values) ?? null;
      }, async all() { reads++; return { success: true, results: statement.all(...values) }; } }; } };
    },
  } as unknown as D1Database;
  function snapshot(payload: unknown = fixture, generatedAt = new Date(time).toISOString(), access = "preview") {
    sqlite.prepare("INSERT OR REPLACE INTO public_api_snapshots VALUES (?, ?, ?, ?)").run("servers:preview", access, JSON.stringify(payload), generatedAt);
  }
  return { sqlite, db, snapshot, counts: () => ({ reads, writes }) };
}

async function main() {
  const test = database();
  test.snapshot();
  test.sqlite.prepare("UPDATE linked_servers SET public_slug = ? WHERE id = ?").run("north-current", "north");
  const found = await findPublicDiscordServers({ platform: "Xbox", mode: "survival", region: "uk" }, test.db, time);
  assert.match(found, /`North everyone one`/);
  assert.match(found, /https:\/\/dayz-network\.com\/servers\/profile\?slug=north-current/);
  assert.doesNotMatch(found, /@everyone|South|\*\*one\*\*|\u202e/);
  assert.match(found, /snapshot from 2026-12-31 12:34 UTC/);
  test.sqlite.prepare("UPDATE linked_servers SET listing_visibility = 'hidden' WHERE id = ?").run("north");
  const hidden = await findPublicDiscordServers({}, test.db, time);
  assert.doesNotMatch(hidden, /North|north-current/);
  test.sqlite.prepare("UPDATE linked_servers SET listing_visibility = 'public', server_name = ? WHERE id = ?").run("Current name https://example.com", "north");
  const renamed = await findPublicDiscordServers({}, test.db, time);
  assert.match(renamed, /Current name/); assert.doesNotMatch(renamed, /North|example\.com/);
  test.sqlite.prepare("UPDATE linked_servers SET public_slug = ? WHERE id = ?").run("https://evil.test/path", "north");
  const unsafeSlug = await findPublicDiscordServers({}, test.db, time);
  assert.match(unsafeSlug, /Current name/); assert.doesNotMatch(unsafeSlug, /evil\.test|north-current/);
  test.sqlite.prepare("UPDATE linked_servers SET public_slug = ? WHERE id = ?").run("north-new", "north");
  const reslugged = await findPublicDiscordServers({}, test.db, time);
  assert.match(reslugged, /slug=north-new/); assert.doesNotMatch(reslugged, /north-current/);
  test.sqlite.prepare("UPDATE linked_servers SET merged_into_server_id = ? WHERE id = ?").run("other", "north");
  assert.doesNotMatch(await findPublicDiscordServers({}, test.db, time), /Current name/);
  assert.match(await findPublicDiscordServers({ region: "nowhere" }, test.db, time), /No public listings match/);
  assert.match(await findPublicDiscordServers({}, undefined, time), /temporarily unavailable/);
  for (const [payload, date, access] of [
    [{ ...fixture, access_level: "full" }, new Date(time).toISOString(), "preview"],
    [{ ...fixture, error: "failed" }, new Date(time).toISOString(), "preview"],
    ["x".repeat(512 * 1024 + 1), new Date(time).toISOString(), "preview"],
    [fixture, "invalid-date", "preview"],
    [fixture, new Date(time - 25 * 60 * 60 * 1000).toISOString(), "preview"],
    [fixture, new Date(time + 6 * 60 * 1000).toISOString(), "preview"],
    [fixture, new Date(time).toISOString(), "full"],
  ] as const) {
    const item = database(); item.snapshot(payload, date, access);
    assert.match(await findPublicDiscordServers({}, item.db, time), /temporarily unavailable/);
  }
  const missingBudget = database(); missingBudget.snapshot(); missingBudget.sqlite.exec("DELETE FROM discord_find_budget");
  assert.match(await findPublicDiscordServers({}, missingBudget.db, time), /busy/);
  assert.equal(missingBudget.counts().reads, 0);
  const visibilityUnavailable = database(); visibilityUnavailable.snapshot(); visibilityUnavailable.sqlite.exec("DROP TABLE linked_servers");
  assert.match(await findPublicDiscordServers({}, visibilityUnavailable.db, time), /temporarily unavailable/);
  assert.match(await findPublicDiscordServers({}, {} as D1Database, time), /temporarily unavailable/);

  const bounded = database();
  const largeRows = Array.from({ length: 5 }, (_, index) => ({ linked_server_id: `long${index}`, public_slug: "cached-should-not-be-used" }));
  for (const [index, row] of largeRows.entries()) {
    bounded.sqlite.prepare("INSERT INTO linked_servers (id, server_name, server_type, platform, public_region_label, status, public_slug) VALUES (?, ?, ?, ?, ?, 'live', ?)")
      .run(row.linked_server_id, "N".repeat(200), "M".repeat(200), "Xbox", "R".repeat(200), `${index}${"a".repeat(89)}`);
  }
  bounded.snapshot({ ok: true, access_level: "preview", servers: largeRows });
  const longReply = await findPublicDiscordServers({}, bounded.db, time);
  assert.equal((longReply.match(/View profile:/g) ?? []).length, 5);
  assert.ok(longReply.length <= 2000, "Discord messages must fit the interaction limit");
  assert.doesNotMatch(longReply, /cached-should-not-be-used/);

  // Concurrent calls share a single durable SQLite budget: rejected calls never read the directory.
  const concurrent = database(); concurrent.snapshot();
  const replies = await Promise.all(Array.from({ length: 100 }, () => findPublicDiscordServers({}, concurrent.db, time)));
  assert.equal(replies.filter((r) => r.includes("snapshot from")).length, 60);
  assert.equal(concurrent.counts().reads, 120);
  assert.equal(concurrent.counts().writes, 100);
  assert.equal(await reserveDiscordFinderRead(concurrent.db, time + 60 * 60 * 1000), true);
  assert.equal(await reserveDiscordFinderRead(concurrent.db, time), false, "clock rollback must fail closed");
  const daily = database();
  const midnight = Date.parse("2026-12-31T00:00:00Z");
  for (let hour = 0; hour < 10; hour++) {
    for (let n = 0; n < 60; n++) assert.equal(await reserveDiscordFinderRead(daily.db, midnight + hour * 3600000), true);
  }
  assert.equal(await reserveDiscordFinderRead(daily.db, midnight + 10 * 3600000), false);
  assert.equal(await reserveDiscordFinderRead(daily.db, midnight + 24 * 3600000), true);

  const app = "123456789012345678";
  const key = generateKeyPairSync("ed25519");
  const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  const raw = JSON.stringify({ application_id: app, type: 2, data: { name: "dzn-find", type: 1, options: [{ name: "platform", type: 3, value: "Xbox" }] } });
  const ts = String(Math.floor(Date.now() / 1000));
  const signed = () => new Request("https://example.test/api/discord/interactions", { method: "POST", headers: {
    "x-signature-timestamp": ts, "x-signature-ed25519": sign(null, Buffer.from(ts + raw), key.privateKey).toString("hex"),
  }, body: raw });
  const interaction = database(); interaction.snapshot(fixture, new Date().toISOString());
  const reply = await handleDiscordHelp(signed(), app, publicKey, interaction.db);
  assert.equal(reply.status, 200);
  const body = await reply.json() as { data: { flags: number; content: string; allowed_mentions: unknown } };
  assert.equal(body.data.flags, 68);
  assert.deepEqual(body.data.allowed_mentions, { parse: [] });
  assert.match(body.data.content, /`North everyone one`/);
  assert.doesNotMatch(body.data.content, /South/);
  const before = interaction.counts();
  const unsigned = await handleDiscordHelp(new Request("https://example.test", { method: "POST", body: raw }), app, publicKey, interaction.db);
  assert.equal(unsigned.status, 401);
  assert.deepEqual(interaction.counts(), before, "unsigned requests must not use the database");
  console.log("Discord server finder: signed private reply, public snapshot, atomic budget, expiry and failures passed.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
