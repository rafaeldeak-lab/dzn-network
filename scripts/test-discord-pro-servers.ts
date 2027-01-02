import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { getDiscordProServers } from "../functions/_lib/discord-pro-servers";
import { handleDiscordHelp } from "../functions/api/discord/interactions";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync("migrations/0128_discord_find_budget.sql", "utf8"));
sql.exec(`CREATE TABLE users (id TEXT, discord_id TEXT); CREATE TABLE owner_billing_accounts (discord_user_id TEXT, plan_key TEXT, plan_status TEXT);
  CREATE TABLE discord_guilds (id TEXT, guild_id TEXT, owner_user_id TEXT);
  CREATE TABLE linked_servers (id TEXT, user_id TEXT, guild_id TEXT, discord_guild_id TEXT, server_name TEXT, status TEXT, merged_into_server_id TEXT, lifecycle_status TEXT, server_status TEXT);
  CREATE TABLE dzn_server_status_evidence (server_id TEXT PRIMARY KEY, server_status_confirmed_at TEXT NOT NULL);`);
const pro = "123456789012345671", free = "123456789012345672", guild = "123456789012345673", otherGuild = "123456789012345674";
sql.prepare("INSERT INTO users VALUES (?, ?), (?, ?)").run("u1", pro, "u2", free);
sql.prepare("INSERT INTO owner_billing_accounts VALUES (?, 'pro', 'active'), (?, 'free', 'free')").run(pro, free);
sql.prepare("INSERT INTO discord_guilds VALUES ('g1', ?, 'u1'), ('g2', ?, 'u1'), ('g3', ?, 'u2')").run(guild, otherGuild, guild);
sql.prepare("INSERT INTO linked_servers VALUES (?, ?, ?, ?, ?, 'live', NULL, 'active_live', 'started'), (?, ?, ?, ?, ?, 'live', NULL, 'active_live', 'started'), (?, ?, ?, ?, ?, 'live', NULL, 'active_live', 'started')")
  .run("s1", "u1", guild, "g1", "Safe server", "s2", "u1", otherGuild, "g2", "Other guild secret", "s3", "u2", guild, "g3", "Other owner secret");
const db = { prepare(query: string) { const stmt = sql.prepare(query); return { bind(...values: unknown[]) { return {
  async first() { return stmt.get(...values) ?? null; }, async all() { return { success: true, results: stmt.all(...values) }; },
}; } }; } } as unknown as D1Database;
async function main() {
  const command = JSON.parse(readFileSync("docs/discord/dzn-pro-command.json", "utf8"));
  assert.deepEqual(command, { name: "dzn-pro", type: 1, description: "See your eligible Pro servers in this Discord privately.", integration_types: [0], contexts: [0] });
  const content = await getDiscordProServers(pro, guild, "32", db);
  assert.match(content, /Safe server/); assert.doesNotMatch(content, /Other guild secret|Other owner secret/);
  assert.match(content, /Status unavailable/);
  const now = Date.now();
  sql.prepare("INSERT INTO dzn_server_status_evidence VALUES ('s1', ?)").run(new Date(now - 60_000).toISOString());
  const readStatus = () => getDiscordProServers(pro, guild, "32", db, now);
  assert.ok((await readStatus()).includes(`Last confirmed Online <t:${Math.floor((now - 60_000) / 1000)}:R>`));
  sql.exec("UPDATE linked_servers SET server_status='stopped' WHERE id='s1'");
  assert.match(await readStatus(), /Last confirmed Offline/);
  sql.exec("UPDATE linked_servers SET server_status='restarting' WHERE id='s1'");
  assert.match(await readStatus(), /Last confirmed Restarting/);
  sql.exec("UPDATE linked_servers SET server_status='unknown' WHERE id='s1'");
  assert.match(await readStatus(), /Status unavailable/);
  sql.exec("UPDATE linked_servers SET server_status='started' WHERE id='s1'");
  sql.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=? WHERE server_id='s1'").run(new Date(now - 16 * 60_000).toISOString());
  assert.match(await readStatus(), /Status unavailable/);
  sql.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=? WHERE server_id='s1'").run(new Date(now + 1_000).toISOString());
  assert.match(await readStatus(), /Status unavailable/);
  sql.exec("UPDATE dzn_server_status_evidence SET server_status_confirmed_at='invalid' WHERE server_id='s1'");
  assert.match(await readStatus(), /Status unavailable/);
  sql.exec("UPDATE linked_servers SET lifecycle_status='legacy_offline' WHERE id='s1'");
  assert.match(await readStatus(), /Legacy \/ offline \(historical\)/);
  sql.exec("UPDATE linked_servers SET lifecycle_status='active_live' WHERE id='s1'");
  assert.match(await getDiscordProServers(free, guild, "32", db), /active DZN Pro plan/);
  assert.doesNotMatch(await getDiscordProServers(free, guild, "32", db), /Other owner secret/);
  assert.match(await getDiscordProServers(pro, guild, "0", db), /permission to manage/);
  assert.match(await getDiscordProServers(pro, guild, "invalid", db), /temporarily unavailable/);
  sql.prepare("UPDATE linked_servers SET discord_guild_id='g2' WHERE id='s1'").run();
  assert.match(await getDiscordProServers(pro, guild, "32", db), /No server owned/);
  sql.prepare("UPDATE linked_servers SET discord_guild_id='g1' WHERE id='s1'").run();
  assert.match(await getDiscordProServers(pro, "123456789012345675", "32", db), /No server owned/);
  sql.prepare("UPDATE owner_billing_accounts SET plan_status = 'canceled' WHERE discord_user_id = ?").run(pro);
  assert.match(await getDiscordProServers(pro, guild, "32", db), /active DZN Pro plan/);
  sql.prepare("UPDATE owner_billing_accounts SET plan_status = 'active' WHERE discord_user_id = ?").run(pro);
  sql.prepare("UPDATE linked_servers SET status='suspended' WHERE id='s1'").run();
  assert.match(await getDiscordProServers(pro, guild, "32", db), /No server owned/);
  sql.prepare("UPDATE linked_servers SET status='active', server_name='@everyone <script>' WHERE id='s1'").run();
  const safe = await getDiscordProServers(pro, guild, "32", db); assert.doesNotMatch(safe, /@everyone|<script>/);
  const key = generateKeyPairSync("ed25519"), wrong = generateKeyPairSync("ed25519"), app = "123456789012345676";
  const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  const req = (member: unknown, guildId: unknown, signer = key) => {
    const raw = JSON.stringify({ application_id: app, guild_id: guildId, type: 3, member,
      data: { component_type: 2, custom_id: "dzn-pro:servers", user: { id: pro }, guild_id: otherGuild } });
    const ts = String(Math.floor(Date.now() / 1000));
    return new Request("https://example.test", { method: "POST", headers: { "x-signature-timestamp": ts,
      "x-signature-ed25519": sign(null, Buffer.from(ts + raw), signer.privateKey).toString("hex") }, body: raw });
  };
  const response = await handleDiscordHelp(req({ user: { id: free }, permissions: "32" }, guild), app, publicKey, db);
  const body = await response.json() as { type: number; data: { flags: number; content: string; allowed_mentions: unknown } };
  assert.equal(body.type, 4); assert.equal(body.data.flags, 68); assert.deepEqual(body.data.allowed_mentions, { parse: [] });
  assert.match(body.data.content, /active DZN Pro plan/); assert.doesNotMatch(body.data.content, /Safe server|Other guild secret/);
  const ownResponse = await handleDiscordHelp(req({ user: { id: pro }, permissions: "32" }, otherGuild), app, publicKey, db);
  const ownBody = await ownResponse.json() as { data: { flags: number; content: string } };
  assert.equal(ownBody.data.flags, 68); assert.match(ownBody.data.content, /Other guild secret/);
  assert.doesNotMatch(ownBody.data.content, /script|Other owner secret/);
  assert.equal((await handleDiscordHelp(req({ user: { id: pro } }, guild, wrong), app, publicKey, db)).status, 401);
  assert.equal((await handleDiscordHelp(req({}, guild), app, publicKey, db)).status, 400);
  assert.equal((await handleDiscordHelp(req({ user: { id: pro } }, "bad"), app, publicKey, db)).status, 400);
  const slash = (member: unknown, guildId: unknown, options?: unknown, signer = key) => {
    const raw = JSON.stringify({ application_id: app, guild_id: guildId, type: 2, member,
      data: { type: 1, name: "dzn-pro", options, user: { id: pro }, guild_id: otherGuild } });
    const ts = String(Math.floor(Date.now() / 1000));
    return new Request("https://example.test", { method: "POST", headers: { "x-signature-timestamp": ts,
      "x-signature-ed25519": sign(null, Buffer.from(ts + raw), signer.privateKey).toString("hex") }, body: raw });
  };
  const allowedSlash = await handleDiscordHelp(slash({ user: { id: pro }, permissions: "32" }, otherGuild), app, publicKey, db);
  const slashBody = await allowedSlash.json() as { data: { flags: number; content: string; allowed_mentions: unknown } };
  assert.equal(slashBody.data.flags, 68); assert.deepEqual(slashBody.data.allowed_mentions, { parse: [] });
  assert.match(slashBody.data.content, /Other guild secret/); assert.doesNotMatch(slashBody.data.content, /Other owner secret/);
  const freeSlash = await handleDiscordHelp(slash({ user: { id: free }, permissions: "32" }, guild), app, publicKey, db);
  assert.match(((await freeSlash.json()) as { data: { content: string } }).data.content, /active DZN Pro plan/);
  const memberSlash = await handleDiscordHelp(slash({ user: { id: free }, permissions: "0" }, guild), app, publicKey, db);
  assert.match(((await memberSlash.json()) as { data: { content: string } }).data.content, /permission to manage/);
  assert.equal((await handleDiscordHelp(slash({ user: { id: pro }, permissions: "32" }, guild, [{ name: "guild_id", value: otherGuild }]), app, publicKey, db)).status, 400);
  assert.equal((await handleDiscordHelp(slash({ user: { id: pro }, permissions: "32" }, guild, undefined, wrong), app, publicKey, db)).status, 401);
  assert.equal((await handleDiscordHelp(slash({ user: { id: pro }, permissions: "32" }, null), app, publicKey, db)).status, 400);
  sql.exec("UPDATE discord_find_budget SET hour_used = 60");
  assert.match(await getDiscordProServers(pro, guild, "32", db), /busy/);
  assert.match(await getDiscordProServers(pro, guild, "32"), /temporarily unavailable/);
  console.log("Discord Pro servers: plan, owner, guild, privacy and budget boundaries passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
