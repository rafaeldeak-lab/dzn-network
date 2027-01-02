import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { claimDiscordHealthAlertTick, publishDiscordServerHealthAlert } from "../functions/_lib/discord-server-health-alerts";
import type { Env } from "../functions/_lib/types";

// Measures the actual alert code against local workerd/D1 only; no live account is queried.
async function main() {
  const mf = new Miniflare({ modules: true, script: "export default {fetch(){return new Response('ok')}}", compatibilityDate: "2026-05-13", d1Databases: ["DB"], d1Persist: false });
  try {
    const local = await mf.getD1Database("DB");
    const schema = `CREATE TABLE linked_servers (id TEXT PRIMARY KEY, user_id TEXT, guild_id TEXT, discord_guild_id TEXT, server_name TEXT, server_status TEXT, status TEXT, lifecycle_status TEXT, merged_into_server_id TEXT);
      CREATE TABLE discord_guilds (id TEXT PRIMARY KEY, guild_id TEXT, owner_user_id TEXT);
      CREATE TABLE dzn_server_status_evidence (server_id TEXT PRIMARY KEY, server_status_confirmed_at TEXT);`;
    for (const statement of `${schema}\n${readFileSync("migrations/0129_discord_server_health_alerts.sql", "utf8")}`.replace(/^\s*--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean)) {
      await local.prepare(statement).run();
    }
    const guild = "123456789012345671", channelId = "123456789012345672", now = new Date("2027-01-02T12:00:00.000Z");
    const stamp = now.toISOString();
    await local.prepare("INSERT INTO discord_guilds VALUES ('guild', ?, 'owner')").bind(guild).run();
    await local.prepare("INSERT INTO linked_servers VALUES ('s','owner',?,'guild','Fixture','started','live','active_live',NULL)").bind(guild).run();
    await local.prepare("INSERT INTO dzn_server_status_evidence VALUES ('s', ?)").bind(stamp).run();
    await local.prepare("INSERT INTO discord_server_health_alerts VALUES ('s','owner',?,?,1,'rev',?)").bind(guild, channelId, stamp).run();
    let reads = 0, writes = 0, statements = 0;
    const track = (result: D1Result) => {
      const read = result.meta.rows_read, written = result.meta.rows_written;
      assert.equal(typeof read, "number", "local D1 must report rows read");
      assert.equal(typeof written, "number", "local D1 must report rows written");
      statements++; reads += Number(read); writes += Number(written);
    };
    const db = { prepare(query: string) { return { bind(...args: unknown[]) { const stmt = local.prepare(query).bind(...args); return {
      async first() { const result = await stmt.all(); track(result); return result.results[0] ?? null; },
      async all() { const result = await stmt.all(); track(result); return result; },
      async run() { const result = await stmt.run(); track(result); return result; },
    }; } }; } } as unknown as D1Database;
    const env = { DB: db, DISCORD_BOT_TOKEN: "fixture", DZN_DISCORD_HEALTH_ALERTS_ENABLED: "true" } as Env;
    const options = { now, verify: async () => ({ channel_id: channelId, channel_type: "text", permission_source: "guild_roles", can_view: true, can_send: true, can_embed: true, can_read_history: true, can_post: true }) as never,
      request: (async () => Response.json({ id: "123456789012345673", channel_id: channelId })) as typeof fetch };
    const sample = async (name: string, action: () => Promise<unknown>) => {
      reads = 0; writes = 0; statements = 0; const result = await action();
      console.log(JSON.stringify({ scenario: name, statements, rows_read: reads, rows_written: writes, result }));
      return result;
    };
    assert.equal(await sample("scheduled_claim", () => claimDiscordHealthAlertTick(env, now)), true);
    assert.equal((await sample("baseline", () => publishDiscordServerHealthAlert(env, options)) as { reason?: string }).reason, "online_baseline_recorded");
    assert.equal((await sample("no_change", () => publishDiscordServerHealthAlert(env, options)) as { reason?: string }).reason, "no_confirmed_transition");
    await local.prepare("UPDATE linked_servers SET server_status='stopped' WHERE id='s'").run();
    assert.equal((await sample("confirmed_offline_simulated_discord", () => publishDiscordServerHealthAlert(env, options)) as { status?: string }).status, "sent");
    await local.prepare("UPDATE linked_servers SET server_status='started' WHERE id='s'").run();
    assert.equal((await sample("confirmed_recovery_simulated_discord", () => publishDiscordServerHealthAlert(env, options)) as { status?: string }).status, "sent");
    const sequence = "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<1000)";
    await local.prepare(`${sequence} INSERT INTO linked_servers SELECT printf('fixture-%04d',x),'owner',?,'guild','Fixture','started','live','active_live',NULL FROM n`).bind(guild).run();
    await local.prepare(`${sequence} INSERT INTO dzn_server_status_evidence SELECT printf('fixture-%04d',x),? FROM n`).bind(stamp).run();
    await local.prepare(`${sequence} INSERT INTO discord_server_health_alerts SELECT printf('fixture-%04d',x),'owner',?,?,1,'rev',? FROM n`).bind(guild, channelId, stamp).run();
    await local.prepare(`${sequence} INSERT INTO discord_server_health_alert_state SELECT printf('fixture-%04d',x),'rev','online',?,'baseline',? FROM n`).bind(stamp, stamp).run();
    assert.equal((await sample("no_change_1001_servers", () => publishDiscordServerHealthAlert(env, options)) as { reason?: string }).reason, "no_confirmed_transition");
    assert.ok(reads < 350, "local idle scans should not scale with the full list of opted-in servers");
    await local.prepare("UPDATE linked_servers SET server_status='stopped' WHERE id IN ('fixture-0026','fixture-0050')").run();
    const next = new Date(now.getTime() + 15 * 60_000);
    await local.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=? WHERE server_id IN ('fixture-0026','fixture-0050')").bind(next.toISOString()).run();
    assert.equal(await claimDiscordHealthAlertTick(env, next), true);
    assert.equal((await publishDiscordServerHealthAlert(env, { ...options, now: next })).status, "sent");
    const later = new Date(now.getTime() + 30 * 60_000);
    await local.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=? WHERE server_id='fixture-0050'").bind(later.toISOString()).run();
    assert.equal(await claimDiscordHealthAlertTick(env, later), true);
    assert.equal((await publishDiscordServerHealthAlert(env, { ...options, now: later })).status, "sent", "remaining servers must get a turn on the next tick");
    await local.prepare("UPDATE linked_servers SET server_status='stopped' WHERE id IN ('fixture-0051','fixture-0060')").run();
    const blocked = new Date(now.getTime() + 45 * 60_000);
    await local.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=? WHERE server_id IN ('fixture-0051','fixture-0060')").bind(blocked.toISOString()).run();
    assert.equal(await claimDiscordHealthAlertTick(env, blocked), true);
    assert.equal((await publishDiscordServerHealthAlert(env, { ...options, now: blocked, verify: async () => null })).reason, "destination_not_verified");
    const following = new Date(now.getTime() + 60 * 60_000);
    await local.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=? WHERE server_id='fixture-0060'").bind(following.toISOString()).run();
    assert.equal(await claimDiscordHealthAlertTick(env, following), true);
    assert.equal((await publishDiscordServerHealthAlert(env, { ...options, now: following })).status, "sent", "an inaccessible destination must not starve other servers");
    console.log("Local workerd/D1 measurements only; Discord responses are simulated and account charges are not capped.");
  } finally { await mf.dispose(); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
