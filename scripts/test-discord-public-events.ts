import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { getDiscordPublicEvents } from "../functions/_lib/discord-public-events";
import { handleDiscordHelp } from "../functions/api/discord/interactions";
import { discordPublicEventUrl } from "../functions/_lib/discord-event-url";
import { eventUrl } from "../components/events/competition-view";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync("migrations/0128_discord_find_budget.sql", "utf8"));
sql.exec("CREATE TABLE competitive_events (id TEXT PRIMARY KEY,name TEXT,status TEXT,visibility TEXT,starts_at TEXT,ends_at TEXT,slug TEXT)");
const db = { prepare(query: string) { const stmt = sql.prepare(query); return { bind(...values: unknown[]) { return {
  async first() { return stmt.get(...values) ?? null; }, async all() { return { success: true, results: stmt.all(...values) }; },
}; } }; } } as unknown as D1Database;
const now = Date.now(), future = new Date(now + 86400000).toISOString(), past = new Date(now - 86400000).toISOString();
const insert = sql.prepare("INSERT INTO competitive_events (id,name,status,visibility,starts_at,ends_at) VALUES (?,?,?,?,?,?)");
async function main() {
  assert.equal(discordPublicEventUrl("public-event"), `https://dayz-network.com${eventUrl("public-event")}`);
  for (const slug of [null, "", "event&view=bracket", "../private", "@everyone", "a".repeat(121)]) {
    assert.equal(discordPublicEventUrl(slug), null);
  }
  assert.match(await getDiscordPublicEvents(db, now), /No public live or upcoming events/);
  insert.run("1", "Public Event @everyone", "upcoming", "public", future, null);
  insert.run("2", "PRIVATE NAME", "upcoming", "private", future, null);
  insert.run("3", "DRAFT NAME", "draft", "public", future, null);
  insert.run("4", "ENDED NAME", "live", "public", past, past);
  insert.run("5", "PAST NAME", "upcoming", "public", past, null);
  insert.run("6", "FULL EVENT", "full", "public", future, null);
  insert.run("7", "OLD FULL", "full", "public", past, null);
  insert.run("8", "LIVE WITHOUT TIME", "live", "public", null, null);
  sql.exec("UPDATE competitive_events SET slug='public-event' WHERE id='1'; UPDATE competitive_events SET slug='private-event' WHERE id='2'; UPDATE competitive_events SET slug='unsafe&event=other' WHERE id='8'");
  const reply = await getDiscordPublicEvents(db, now);
  assert.match(reply, /Public Event everyone — Upcoming/);
  assert.match(reply, /https:\/\/dayz-network\.com\/events\/tournaments\?event=public-event/);
  assert.doesNotMatch(reply, /private-event|unsafe&event=other/);
  assert.match(reply, /FULL EVENT — Full/);
  assert.doesNotMatch(reply, /@everyone|PRIVATE NAME|DRAFT NAME|ENDED NAME|PAST NAME|OLD FULL/);
  assert.match(reply, / UTC/);
  const seconds = Math.floor(Date.parse(future) / 1000);
  assert.ok(reply.includes(`<t:${seconds}:F>`) && reply.includes(`<t:${seconds}:R>`), "valid times should use Discord's local and relative formats");
  assert.match(reply, /LIVE WITHOUT TIME — Live · Start time not listed/);
  const app = "123456789012345677", key = generateKeyPairSync("ed25519");
  const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  function signed(options?: unknown) {
    const raw = JSON.stringify({ application_id: app, type: 2, data: { type: 1, name: "dzn-events", ...(options === undefined ? {} : { options }) } });
    const ts = String(Math.floor(Date.now() / 1000));
    return new Request("https://example.test", { method: "POST", body: raw, headers: { "x-signature-timestamp": ts,
      "x-signature-ed25519": sign(null, Buffer.from(ts + raw), key.privateKey).toString("hex") } });
  }
  const response = await handleDiscordHelp(signed(), app, publicKey, db);
  assert.equal(response.status, 200);
  const body = await response.json() as { data: { flags: number; content: string; allowed_mentions: unknown } };
  assert.equal(body.data.flags, 68); assert.deepEqual(body.data.allowed_mentions, { parse: [] });
  assert.match(body.data.content, /Public Event/); assert.doesNotMatch(body.data.content, /PRIVATE NAME|@everyone/);
  assert.equal((await handleDiscordHelp(signed([{ name: "other", value: "x" }]), app, publicKey, db)).status, 400);
  assert.equal((await handleDiscordHelp(new Request("https://example.test", { method: "POST", body: "{}" }), app, publicKey, db)).status, 401);
  sql.exec("UPDATE discord_find_budget SET hour_used = 60");
  assert.match(await getDiscordPublicEvents(db, now), /busy/);
  assert.match(await getDiscordPublicEvents(), /temporarily unavailable/);
  console.log("Discord events: public-only, current events, sanitisation, private replies and shared budget passed.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
