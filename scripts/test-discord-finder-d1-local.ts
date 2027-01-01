import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";

// Runs the built Pages worker with a local in-memory D1 database and synthetic identities.
async function main() {
  const appId = "123456789012345678";
  const key = generateKeyPairSync("ed25519");
  const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  const mf = new Miniflare({ modules: true, scriptPath: "out/_worker.js", compatibilityDate: "2026-05-13", d1Databases: ["DB"], d1Persist: false,
    bindings: { DZN_DISCORD_INTERACTIONS_APP_ID: appId, DZN_DISCORD_INTERACTIONS_PUBLIC_KEY: publicKey } });
  try {
    const db = await mf.getD1Database("DB");
    const migration = readFileSync("migrations/0128_discord_find_budget.sql", "utf8").replace(/^--.*$/gm, "");
    for (const sql of migration.split(";").map((value) => value.trim()).filter(Boolean)) await db.prepare(sql).run();
    await db.prepare("CREATE TABLE public_api_snapshots (snapshot_key TEXT PRIMARY KEY, access_level TEXT NOT NULL, payload_json TEXT NOT NULL, generated_at TEXT NOT NULL)").run();
    await db.prepare(`CREATE TABLE linked_servers (id TEXT PRIMARY KEY, display_name TEXT, hostname TEXT, server_name TEXT,
      nitrado_service_name TEXT, server_category TEXT, server_mode TEXT, server_type TEXT, platform TEXT,
      public_region_label TEXT, status TEXT, listing_visibility TEXT, lifecycle_status TEXT, merged_into_server_id TEXT, public_slug TEXT)`).run();
    await db.prepare("INSERT INTO linked_servers (id, server_name, server_type, platform, public_region_label, status, public_slug) VALUES ('fixture', 'Fixture Server', 'survival', 'Xbox', 'UK', 'live', 'fixture-server')").run();
    const payload = { ok: true, access_level: "preview", servers: [{ linked_server_id: "fixture", server_name: "Fixture Server", platform: "Xbox", server_type: "survival", public_region_label: "UK" }] };
    await db.prepare("INSERT INTO public_api_snapshots VALUES (?, ?, ?, ?)").bind("servers:preview", "preview", JSON.stringify(payload), new Date().toISOString()).run();
    const raw = JSON.stringify({ application_id: appId, type: 2, data: { type: 1, name: "dzn-find", options: [{ type: 3, name: "platform", value: "Xbox" }] } });
    const invoke = () => {
      const timestamp = String(Math.floor(Date.now() / 1000));
      return mf.dispatchFetch("https://example.test/api/discord/interactions", { method: "POST", body: raw, headers: {
        "x-signature-timestamp": timestamp, "x-signature-ed25519": sign(null, Buffer.from(timestamp + raw), key.privateKey).toString("hex"),
      } });
    };
    const first = await invoke();
    assert.equal(first.status, 200);
    const reply = await first.json() as { data: { flags: number; content: string } };
    assert.equal(reply.data.flags, 68); assert.match(reply.data.content, /Fixture Server/); assert.match(reply.data.content, /slug=fixture-server/);
    await db.prepare("UPDATE linked_servers SET listing_visibility = 'hidden' WHERE id = 'fixture'").run();
    const hidden = await invoke();
    assert.doesNotMatch((await hidden.json() as { data: { content: string } }).data.content, /Fixture Server|slug=fixture-server/);
    const row = await db.prepare("SELECT day_used, hour_used FROM discord_find_budget WHERE id = 1").first<{ day_used: number; hour_used: number }>();
    assert.deepEqual(row, { day_used: 2, hour_used: 2 });
    const now = new Date().toISOString();
    const stats = { access_level: "preview", loggedIn: false, previewMode: true, is_locked: true, source: "live", hasAdmData: true,
      lastSuccessfulAdmImportAt: now, totals: { statsActiveServers: 2, killsTracked: 1250, totalEventsTracked: 2000 } };
    await db.prepare("INSERT INTO public_api_snapshots VALUES (?, ?, ?, ?)").bind("home-stats:preview", "preview", JSON.stringify(stats), now).run();
    const statsRaw = JSON.stringify({ application_id: appId, type: 2, data: { type: 1, name: "dzn-stats" } });
    const statsTimestamp = String(Math.floor(Date.now() / 1000));
    const statsResponse = await mf.dispatchFetch("https://example.test/api/discord/interactions", { method: "POST", body: statsRaw, headers: {
      "x-signature-timestamp": statsTimestamp, "x-signature-ed25519": sign(null, Buffer.from(statsTimestamp + statsRaw), key.privateKey).toString("hex"),
    } });
    assert.equal(statsResponse.status, 200);
    const statsBody = await statsResponse.json() as { data: { flags: number; content: string } };
    assert.equal(statsBody.data.flags, 68); assert.match(statsBody.data.content, /1,250/);
    assert.deepEqual(await db.prepare("SELECT day_used, hour_used FROM discord_find_budget WHERE id = 1").first(), { day_used: 3, hour_used: 3 });
    await db.prepare("CREATE TABLE users (id TEXT PRIMARY KEY, discord_id TEXT UNIQUE NOT NULL)").run();
    await db.prepare("CREATE TABLE player_public_profiles (user_id TEXT UNIQUE, handle TEXT, status TEXT)").run();
    await db.prepare("CREATE TABLE player_profile_privacy_preferences (user_id TEXT UNIQUE, public_profile_enabled INTEGER)").run();
    await db.prepare("INSERT INTO users VALUES ('fixture-user','123456789012345679')").run();
    await db.prepare("INSERT INTO player_public_profiles VALUES ('fixture-user','fixture-player','active')").run();
    await db.prepare("INSERT INTO player_profile_privacy_preferences VALUES ('fixture-user',1)").run();
    const profileRaw = JSON.stringify({ application_id: appId, type: 2, member: { user: { id: "123456789012345679" } }, data: { type: 1, name: "dzn-profile" } });
    const profileTimestamp = String(Math.floor(Date.now() / 1000));
    const profileResponse = await mf.dispatchFetch("https://example.test/api/discord/interactions", { method: "POST", body: profileRaw, headers: {
      "x-signature-timestamp": profileTimestamp, "x-signature-ed25519": sign(null, Buffer.from(profileTimestamp + profileRaw), key.privateKey).toString("hex"),
    } });
    assert.equal(profileResponse.status, 200);
    const profileBody = await profileResponse.json() as { data: { flags: number; content: string } };
    assert.equal(profileBody.data.flags, 68); assert.match(profileBody.data.content, /players\/fixture-player/);
    await db.prepare("UPDATE player_profile_privacy_preferences SET public_profile_enabled=0 WHERE user_id='fixture-user'").run();
    const privateResponse = await mf.dispatchFetch("https://example.test/api/discord/interactions", { method: "POST", body: profileRaw, headers: {
      "x-signature-timestamp": profileTimestamp, "x-signature-ed25519": sign(null, Buffer.from(profileTimestamp + profileRaw), key.privateKey).toString("hex"),
    } });
    assert.doesNotMatch((await privateResponse.json() as { data: { content: string } }).data.content, /fixture-player/);
    assert.deepEqual(await db.prepare("SELECT day_used, hour_used FROM discord_find_budget WHERE id = 1").first(), { day_used: 5, hour_used: 5 });
    await db.prepare("CREATE TABLE competitive_events (id TEXT PRIMARY KEY,name TEXT,status TEXT,visibility TEXT,starts_at TEXT,ends_at TEXT)").run();
    await db.prepare("INSERT INTO competitive_events VALUES ('event-1','Fixture event','upcoming','public',?,NULL)")
      .bind(new Date(Date.now() + 86400000).toISOString()).run();
    await db.prepare("INSERT INTO competitive_events VALUES ('event-2','PRIVATE EVENT','upcoming','private',?,NULL)")
      .bind(new Date(Date.now() + 86400000).toISOString()).run();
    const eventRaw = JSON.stringify({ application_id: appId, type: 2, data: { type: 1, name: "dzn-events" } });
    const eventTimestamp = String(Math.floor(Date.now() / 1000));
    const eventResponse = await mf.dispatchFetch("https://example.test/api/discord/interactions", { method: "POST", body: eventRaw, headers: {
      "x-signature-timestamp": eventTimestamp, "x-signature-ed25519": sign(null, Buffer.from(eventTimestamp + eventRaw), key.privateKey).toString("hex"),
    } });
    assert.equal(eventResponse.status, 200);
    const eventBody = await eventResponse.json() as { data: { flags: number; content: string } };
    assert.equal(eventBody.data.flags, 68); assert.match(eventBody.data.content, /Fixture event/); assert.doesNotMatch(eventBody.data.content, /PRIVATE EVENT/);
    assert.deepEqual(await db.prepare("SELECT day_used, hour_used FROM discord_find_budget WHERE id = 1").first(), { day_used: 6, hour_used: 6 });
    await db.prepare("UPDATE discord_find_budget SET hour_used = 60 WHERE id = 1").run();
    const limited = await invoke();
    assert.equal(limited.status, 200);
    assert.match((await limited.json() as { data: { content: string } }).data.content, /busy right now/);
    await db.prepare("DROP TABLE discord_find_budget").run();
    const unavailable = await invoke();
    assert.equal(unavailable.status, 200);
    assert.match((await unavailable.json() as { data: { content: string } }).data.content, /temporarily unavailable/);
    console.log("Packaged Pages worker: synthetic signed command, local D1 reservation, exhaustion and missing-budget failure passed.");
  } finally { await mf.dispose(); }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
