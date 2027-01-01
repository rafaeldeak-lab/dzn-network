import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { getDiscordMemberAccess } from "../functions/_lib/discord-member-access";
import { handleDiscordHelp } from "../functions/api/discord/interactions";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec(readFileSync("migrations/0128_discord_find_budget.sql", "utf8"));
sql.exec(`CREATE TABLE users (id TEXT, discord_id TEXT);
  CREATE TABLE owner_billing_accounts (discord_user_id TEXT, plan_key TEXT, plan_status TEXT);`);
const own = "123456789012345678", other = "123456789012345679", unlinked = "123456789012345680";
sql.prepare("INSERT INTO users VALUES (?, ?), (?, ?)").run("u1", own, "u2", other);
sql.prepare("INSERT INTO owner_billing_accounts VALUES (?, ?, ?)").run(other, "pro", "active");
const db = { prepare(query: string) { const stmt = sql.prepare(query); return { bind(...values: unknown[]) { return {
  async first() { return stmt.get(...values) ?? null; }, async all() { return { success: true, results: stmt.all(...values) }; },
}; } }; } } as unknown as D1Database;

async function main() {
  assert.match(await getDiscordMemberAccess(own, db), /No active paid owner plan/);
  assert.match(await getDiscordMemberAccess(other, db), /Pro owner plan/);
  assert.match(await getDiscordMemberAccess(unlinked, db), /not linked yet/);
  sql.prepare("UPDATE owner_billing_accounts SET plan_status = ? WHERE discord_user_id = ?").run("canceled", other);
  assert.match(await getDiscordMemberAccess(other, db), /No active paid owner plan/);
  sql.prepare("UPDATE owner_billing_accounts SET plan_status = ? WHERE discord_user_id = ?").run("unknown", other);
  assert.match(await getDiscordMemberAccess(other, db), /temporarily unavailable/);
  sql.prepare("UPDATE owner_billing_accounts SET plan_status = ? WHERE discord_user_id = ?").run("active", other);
  sql.prepare("INSERT INTO owner_billing_accounts VALUES (?, ?, ?)").run(other, "pro", "active");
  assert.match(await getDiscordMemberAccess(other, db), /temporarily unavailable/);
  sql.prepare("DELETE FROM owner_billing_accounts WHERE discord_user_id = ?").run(other);
  sql.prepare("INSERT INTO owner_billing_accounts VALUES (?, ?, ?)").run(other, "pro", "active");
  const key = generateKeyPairSync("ed25519"), wrongKey = generateKeyPairSync("ed25519"), app = "123456789012345677";
  const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  function request(member: unknown, signer = key) {
    const raw = JSON.stringify({ application_id: app, type: 3, member, data: { component_type: 2, custom_id: "dzn-account:status", user: { id: other } } });
    const ts = String(Math.floor(Date.now() / 1000));
    return new Request("https://example.test", { method: "POST", headers: { "x-signature-timestamp": ts,
      "x-signature-ed25519": sign(null, Buffer.from(ts + raw), signer.privateKey).toString("hex") }, body: raw });
  }
  const response = await handleDiscordHelp(request({ user: { id: own } }), app, publicKey, db);
  const body = await response.json() as { type: number; data: { flags: number; content: string; allowed_mentions: unknown } };
  assert.equal(body.type, 4); assert.equal(body.data.flags, 68);
  assert.deepEqual(body.data.allowed_mentions, { parse: [] });
  assert.match(body.data.content, /No active paid owner plan/);
  assert.doesNotMatch(body.data.content, /Pro owner plan|123456789012345679/);
  assert.equal((await handleDiscordHelp(request({ user: { id: own } }, wrongKey), app, publicKey, db)).status, 401);
  assert.equal((await handleDiscordHelp(request({}), app, publicKey, db)).status, 400);
  assert.match(await getDiscordMemberAccess(own), /temporarily unavailable/);
  sql.exec("UPDATE discord_find_budget SET hour_used = 60");
  assert.match(await getDiscordMemberAccess(own, db), /busy/);
  console.log("Discord account check: signed caller, private response, plan status, failure and budget checks passed.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
