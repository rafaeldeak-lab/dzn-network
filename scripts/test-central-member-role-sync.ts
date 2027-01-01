import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { syncCentralMemberRoles } from "../functions/_lib/central-member-role-sync";
import type { Env } from "../functions/_lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const guild = "1504922257481531402", user = "123456789012345671", bot = "123456789012345672";
const owner = "123456789012345673", tara = "123456789012345674", verified = "123456789012345675";
const pro = "123456789012345676", botRole = "123456789012345677", staff = "123456789012345678";
const sql = new DatabaseSync(":memory:");
sql.exec(`CREATE TABLE users (id TEXT, discord_id TEXT); CREATE TABLE owner_billing_accounts
  (discord_user_id TEXT, plan_key TEXT, plan_status TEXT);
  INSERT INTO users VALUES ('u', '${user}');`);
const db = { prepare(query: string) { const statement = sql.prepare(query); return { bind(...values: unknown[]) {
  return { async all() { return { success: true, results: statement.all(...values) }; } };
} }; } } as unknown as D1Database;
const env = { DB: db, DISCORD_BOT_TOKEN: "fixture-token", DZN_MEMBER_ROLE_SYNC_ENABLED: "true",
  DZN_MEMBER_VERIFIED_ROLE_ID: verified, DZN_MEMBER_PRO_ROLE_ID: pro, DZN_MEMBER_ROLE_EXEMPT_IDS: tara } as Env;

type Scenario = {
  memberRoles?: string[]; staff?: boolean; rolePermission?: string; managed?: boolean; highRole?: boolean; changeRole?: boolean;
  wrongMember?: boolean; missingMember?: boolean; discordFailure?: boolean; changeBilling?: boolean;
};
function transport(scenario: Scenario = {}) {
  const writes: Array<{ method: string; role: string }> = [];
  let calls = 0;
  let roleReads = 0;
  let changed = false;
  const request: typeof fetch = async (input, init) => {
    calls++;
    const url = new URL(String(input));
    assert.equal(url.hostname, "discord.com");
    assert.equal(init?.redirect, "manual");
    const path = url.pathname;
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      writes.push({ method, role: path.split("/").at(-1)! });
      return new Response(null, { status: scenario.discordFailure ? 403 : 204 });
    }
    if (path.endsWith("/users/@me")) return Response.json({ id: bot, bot: true });
    if (path.endsWith(`/guilds/${guild}`)) return Response.json({ id: guild, owner_id: owner });
    if (path.endsWith(`/guilds/${guild}/roles`)) { roleReads++; return Response.json([
      { id: guild, permissions: "0", position: 0, managed: false },
      { id: verified, permissions: scenario.changeRole && roleReads > 1 ? "1024" : scenario.rolePermission ?? "0", position: scenario.highRole ? 11 : 2, managed: scenario.managed ?? false },
      { id: pro, permissions: "0", position: 3, managed: false },
      { id: botRole, permissions: String(BigInt(1) << BigInt(28)), position: 10, managed: false },
      { id: staff, permissions: String(BigInt(1) << BigInt(3)), position: 8, managed: false },
    ]); }
    if (path.endsWith(`/members/${bot}`)) return Response.json({ user: { id: bot, bot: true }, roles: [botRole] });
    if (path.endsWith(`/members/${user}`)) {
      if (scenario.missingMember) return new Response(null, { status: 404 });
      if (scenario.changeBilling && !changed) { sql.prepare("UPDATE owner_billing_accounts SET plan_status = 'canceled'").run(); changed = true; }
      return Response.json({ user: { id: scenario.wrongMember ? owner : user }, roles: scenario.staff ? [staff] : scenario.memberRoles ?? [] });
    }
    throw new Error(`Unexpected fixture request: ${path}`);
  };
  return { request, writes, get calls() { return calls; } };
}

async function run() {
  let fixture = transport();
  assert.equal(await syncCentralMemberRoles({ ...env, DZN_MEMBER_ROLE_SYNC_ENABLED: undefined } as Env, user, fixture.request), "disabled");
  assert.equal(fixture.writes.length, 0);
  assert.equal(await syncCentralMemberRoles({ ...env, DZN_MEMBER_ROLE_EXEMPT_IDS: "" } as Env, user, fixture.request), "invalid_configuration");
  assert.equal(await syncCentralMemberRoles(env, tara, fixture.request), "protected_member");

  fixture = transport();
  assert.equal(await syncCentralMemberRoles(env, user, fixture.request), "updated");
  assert.deepEqual(fixture.writes, [{ method: "PUT", role: verified }]);
  let dbCalls = 0;
  const unavailableDb = { prepare() { dbCalls++; throw new Error("unavailable"); } } as unknown as D1Database;
  fixture = transport();
  assert.equal(await syncCentralMemberRoles({ ...env, DB: unavailableDb }, user, fixture.request), "unavailable");
  assert.equal(dbCalls, 1);
  assert.equal(fixture.calls, 0);
  sql.prepare("INSERT INTO owner_billing_accounts VALUES (?, 'pro', 'active')").run(user);
  fixture = transport();
  assert.equal(await syncCentralMemberRoles(env, user, fixture.request), "updated");
  assert.deepEqual(fixture.writes, [{ method: "PUT", role: verified }, { method: "PUT", role: pro }]);
  fixture = transport({ memberRoles: [verified, pro] });
  assert.equal(await syncCentralMemberRoles(env, user, fixture.request), "unchanged");
  sql.prepare("UPDATE owner_billing_accounts SET plan_status = 'canceled'").run();
  fixture = transport({ memberRoles: [verified, pro] });
  assert.equal(await syncCentralMemberRoles(env, user, fixture.request), "updated");
  assert.deepEqual(fixture.writes, [{ method: "DELETE", role: pro }]);
  sql.prepare("DELETE FROM users WHERE discord_id = ?").run(user);
  fixture = transport({ memberRoles: [verified, pro] });
  assert.equal(await syncCentralMemberRoles(env, user, fixture.request), "updated");
  assert.deepEqual(fixture.writes, [{ method: "DELETE", role: verified }, { method: "DELETE", role: pro }]);
  sql.prepare("INSERT INTO users VALUES ('u', ?)").run(user);
  sql.prepare("UPDATE owner_billing_accounts SET plan_status = 'active'").run();
  for (const scenario of [{ rolePermission: "1024" }, { managed: true }, { highRole: true }, { changeRole: true }, { wrongMember: true }, { staff: true }, { missingMember: true }, { changeBilling: true }] as Scenario[]) {
    sql.prepare("UPDATE owner_billing_accounts SET plan_status = 'active'").run();
    fixture = transport(scenario);
    assert.notEqual(await syncCentralMemberRoles(env, user, fixture.request), "updated");
    assert.deepEqual(fixture.writes, []);
  }
  sql.prepare("UPDATE owner_billing_accounts SET plan_status = 'active'").run();
  fixture = transport({ discordFailure: true });
  assert.equal(await syncCentralMemberRoles(env, user, fixture.request), "unavailable");
  assert.equal(fixture.writes.length, 1);
  sql.prepare("INSERT INTO owner_billing_accounts VALUES (?, 'pro', 'active')").run(user);
  fixture = transport();
  assert.equal(await syncCentralMemberRoles(env, user, fixture.request), "unavailable");
  assert.deepEqual(fixture.writes, []);
  sql.close();
  console.log("Central member roles: local SQLite and simulated Discord verified, Pro, unlink and safety checks passed.");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
