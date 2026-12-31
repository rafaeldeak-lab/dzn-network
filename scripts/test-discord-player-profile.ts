import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { getDiscordPlayerProfile } from "../functions/_lib/discord-player-profile";
import { handleDiscordHelp } from "../functions/api/discord/interactions";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync("migrations/0128_discord_find_budget.sql", "utf8"));
sql.exec(`CREATE TABLE users (id TEXT, discord_id TEXT); CREATE TABLE player_public_profiles (user_id TEXT, handle TEXT, status TEXT);
  CREATE TABLE player_profile_privacy_preferences (user_id TEXT, public_profile_enabled INTEGER);`);
const id = "123456789012345678", other = "123456789012345679";
sql.prepare("INSERT INTO users VALUES (?, ?), (?, ?)").run("u1", id, "u2", other);
sql.exec("INSERT INTO player_public_profiles VALUES ('u1','my-player','active'),('u2','private-player','active'); INSERT INTO player_profile_privacy_preferences VALUES ('u1',1),('u2',0)");
const db = { prepare(query: string) { const stmt = sql.prepare(query); return { bind(...values: unknown[]) { return {
  async first() { return stmt.get(...values) ?? null; }, async all() { return { success: true, results: stmt.all(...values) }; },
}; } }; } } as unknown as D1Database;

async function main() {
  assert.match(await getDiscordPlayerProfile(id, db), /https:\/\/dayz-network\.com\/players\/my-player/);
  assert.doesNotMatch(await getDiscordPlayerProfile(other, db), /private-player/);
  sql.exec("UPDATE player_public_profiles SET status='disabled' WHERE user_id='u1'");
  assert.match(await getDiscordPlayerProfile(id, db), /do not have a published/);
  sql.exec("UPDATE player_public_profiles SET status='active',handle='bad>\n@everyone' WHERE user_id='u1'");
  assert.match(await getDiscordPlayerProfile(id, db), /temporarily unavailable/);
  sql.exec("UPDATE player_public_profiles SET handle='my-player' WHERE user_id='u1'");
  const key = generateKeyPairSync("ed25519"), app = "123456789012345677";
  const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  function signed(member: unknown, options?: unknown) {
    const raw = JSON.stringify({ application_id: app, type: 2, member, data: { type: 1, name: "dzn-profile", ...(options === undefined ? {} : { options }) } });
    const ts = String(Math.floor(Date.now() / 1000));
    return new Request("https://example.test", { method: "POST", headers: { "x-signature-timestamp": ts,
      "x-signature-ed25519": sign(null, Buffer.from(ts + raw), key.privateKey).toString("hex") }, body: raw });
  }
  const response = await handleDiscordHelp(signed({ user: { id } }), app, publicKey, db);
  assert.equal(response.status, 200);
  const body = await response.json() as { data: { flags: number; content: string; allowed_mentions: unknown } };
  assert.equal(body.data.flags, 68); assert.deepEqual(body.data.allowed_mentions, { parse: [] });
  assert.match(body.data.content, /players\/my-player/); assert.doesNotMatch(body.data.content, /private-player/);
  assert.equal((await handleDiscordHelp(signed({}, undefined), app, publicKey, db)).status, 400);
  assert.equal((await handleDiscordHelp(signed({ user: { id } }, [{ name: "player", value: other }]), app, publicKey, db)).status, 400);
  assert.equal((await handleDiscordHelp(new Request("https://example.test", { method: "POST", body: "{}" }), app, publicKey, db)).status, 401);
  sql.exec("UPDATE discord_find_budget SET hour_used = 60");
  assert.match(await getDiscordPlayerProfile(id, db), /busy/);
  assert.match(await getDiscordPlayerProfile(id), /temporarily unavailable/);
  console.log("Discord player profiles: caller identity, public consent, private replies and shared budget passed.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
