import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createEventEntryNotification } from "../functions/_lib/dzn-pulse";
import { dispatchPulseEventDiscord } from "../functions/_lib/pulse-discord-delivery";
import { onRequestGet, onRequestPost } from "../functions/api/dzn-pulse/preferences";
import { hmacSha256 } from "../functions/_lib/crypto";
import type { Env } from "../functions/_lib/types";

type Db = { exec(sql: string): void; close(): void; prepare(sql: string): { run(...v: unknown[]): { changes: number }; get(...v: unknown[]): Record<string, unknown> | undefined; all(...v: unknown[]): Record<string, unknown>[] } };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Db };

async function main() {
  const sqlite = new DatabaseSync(":memory:");
  const originalFetch = globalThis.fetch;
  try {
    sqlite.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, discord_id TEXT NOT NULL, username TEXT, avatar TEXT);
      CREATE TABLE sessions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, session_token_hash TEXT NOT NULL, expires_at TEXT NOT NULL);
      CREATE TABLE linked_servers(id TEXT PRIMARY KEY);
      CREATE TABLE competitive_events(id TEXT PRIMARY KEY);
      INSERT INTO users VALUES ('u1','123456789','one',NULL), ('u2','987654321','two',NULL);
      INSERT INTO linked_servers VALUES ('server1');
      INSERT INTO competitive_events VALUES ('no-preference'), ('success'), ('response-lost'), ('revoked'), ('events-disabled'), ('flag-disabled');`);
    sqlite.exec(readFileSync("migrations/0052_dzn_pulse.sql", "utf8"));
    const prepare = (sql: string, bindings: unknown[] = []) => ({
      bind: (...values: unknown[]) => prepare(sql, values),
      first: async <T>() => (sqlite.prepare(sql).get(...bindings) as T | undefined) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...bindings) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...bindings).changes) } }),
    });
    const env = { DZN_PULSE_ENABLED: "true", DZN_DISCORD_NOTIFICATIONS_ENABLED: "true",
      DISCORD_BOT_TOKEN: "synthetic-token-never-used-externally", SESSION_SECRET: "synthetic-session-secret", DB: { prepare } } as unknown as Env;
    const sessionHash = await hmacSha256("fixture-session", "synthetic-session-secret");
    sqlite.prepare("INSERT INTO sessions VALUES ('session','u1',?,'2099-01-01 00:00:00')").run(sessionHash);
    const secondSessionHash = await hmacSha256("fixture-session-2", "synthetic-session-secret");
    sqlite.prepare("INSERT INTO sessions VALUES ('session-2','u2',?,'2099-01-01 00:00:00')").run(secondSessionHash);
    const call = (method: "GET" | "POST", body?: unknown, origin = "https://dayz-network.com", cookie = "dzn_session=fixture-session") => {
      const request = new Request("https://dayz-network.com/api/dzn-pulse/preferences", { method,
        headers: { cookie, ...(method === "POST" ? { origin, "content-type": "application/json" } : {}) },
        ...(method === "POST" ? { body: JSON.stringify(body) } : {}) });
      const handler = method === "GET" ? onRequestGet : onRequestPost;
      return handler({ request, env } as Parameters<typeof handler>[0]);
    };
    assert.equal((await call("GET", undefined, "", "")).status, 401);
    assert.equal((await (await call("GET")).json() as { discord_enabled: boolean }).discord_enabled, false);
    assert.equal((await call("POST", { discord_enabled: true }, "https://other.invalid")).status, 403);
    assert.equal((await call("POST", { discord_enabled: true }, "")).status, 403);
    assert.equal((await call("POST", { discord_enabled: true, user_id: "u2" })).status, 400);
    assert.equal((await call("POST", { discord_enabled: "true" })).status, 400);
    assert.equal(sqlite.prepare("SELECT user_id FROM notification_preferences").get(), undefined);
    let requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    let loseMessage = false, revokeAfterChannel = false, relinkAfterChannel = false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input), body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      assert.equal(init?.redirect, "error");
      assert.ok(init?.signal instanceof AbortSignal);
      assert.ok(url.startsWith("https://discord.com/api/v10/"));
      requests.push({ url, body });
      if (url.endsWith("/users/@me/channels")) {
        if (revokeAfterChannel) sqlite.prepare("UPDATE notification_preferences SET discord_enabled=0 WHERE user_id='u1'").run();
        if (relinkAfterChannel) sqlite.prepare("UPDATE users SET discord_id='3333344444' WHERE id='u1'").run();
        return Response.json({ id: "1111122222" });
      }
      if (loseMessage) throw new Error("synthetic response loss");
      return Response.json({ id: "123456789" });
    }) as typeof fetch;
    const entry = (id: string) => ({ userId: "u1", serverId: "server1", eventId: id, eventName: "fixture", serverName: "fixture" });
    await createEventEntryNotification(env, entry("no-preference"));
    assert.equal(requests.length, 0, "Missing preferences must not send or enroll anyone.");
    assert.equal((await call("POST", { discord_enabled: true })).status, 200);
    assert.equal(sqlite.prepare("SELECT discord_enabled FROM notification_preferences WHERE user_id='u1'").get()?.discord_enabled, 1);
    assert.equal(sqlite.prepare("SELECT user_id FROM notification_preferences WHERE user_id='u2'").get(), undefined);
    const sent = await createEventEntryNotification(env, entry("success"));
    assert.equal(requests.length, 2);
    assert.equal(requests[0]?.body.recipient_id, "123456789");
    assert.deepEqual(requests[1]?.body.allowed_mentions, { parse: [] });
    assert.equal(sqlite.prepare("SELECT json_extract(metadata,'$.pulse_discord.status') AS status FROM user_notifications WHERE id=?").get(sent?.id)?.status, "delivered");
    await createEventEntryNotification(env, entry("success"));
    assert.equal(requests.length, 2, "Duplicate event entry must not send twice.");
    assert.equal((await dispatchPulseEventDiscord(env, { id: sent!.id, userId: "u2" })).status, "skipped", "Another user cannot receive this receipt.");
    loseMessage = true;
    const lost = await createEventEntryNotification(env, entry("response-lost"));
    assert.equal(sqlite.prepare("SELECT json_extract(metadata,'$.pulse_discord.status') AS status FROM user_notifications WHERE id=?").get(lost?.id)?.status, "unknown");
    const afterLoss = requests.length;
    await dispatchPulseEventDiscord(env, { id: lost!.id, userId: "u1" });
    assert.equal(requests.length, afterLoss, "Unknown outcomes must not be retried automatically.");
    loseMessage = false; revokeAfterChannel = true;
    const revoked = await createEventEntryNotification(env, entry("revoked"));
    assert.equal(requests.length, afterLoss + 1, "A preference revoked during delivery must prevent the message POST.");
    assert.equal(sqlite.prepare("SELECT json_extract(metadata,'$.pulse_discord.status') AS status FROM user_notifications WHERE id=?").get(revoked?.id)?.status, "skipped");
    sqlite.prepare("UPDATE notification_preferences SET discord_enabled=1 WHERE user_id='u1'").run();
    sqlite.prepare(`INSERT INTO user_notifications(id,user_id,type,title,body,dedupe_key,metadata)
      VALUES ('relink','u1','event_entry_confirmed','event','event','relink','{}')`).run();
    revokeAfterChannel = false; relinkAfterChannel = true;
    const beforeRelink = requests.length;
    assert.equal((await dispatchPulseEventDiscord(env, { id: "relink", userId: "u1" })).status, "skipped");
    assert.equal(requests.length, beforeRelink + 1, "A changed linked Discord account must not receive the message at the old account.");
    sqlite.prepare("UPDATE users SET discord_id='123456789' WHERE id='u1'").run();
    relinkAfterChannel = false;
    sqlite.prepare("UPDATE notification_preferences SET discord_enabled=1, events_enabled=0 WHERE user_id='u1'").run();
    requests = [];
    await createEventEntryNotification(env, entry("events-disabled"));
    assert.equal(requests.length, 0, "Disabled event notifications must not send.");
    assert.equal((await call("POST", { discord_enabled: false })).status, 200);
    assert.equal((await call("POST", { discord_enabled: true })).status, 200);
    assert.equal(sqlite.prepare("SELECT events_enabled FROM notification_preferences WHERE user_id='u1'").get()?.events_enabled, 0,
      "The Discord switch must not overwrite event preferences.");
    assert.equal((await call("POST", { events_enabled: true })).status, 200);
    assert.equal(sqlite.prepare("SELECT discord_enabled FROM notification_preferences WHERE user_id='u1'").get()?.discord_enabled, 1,
      "The event switch must not overwrite Discord consent.");
    sqlite.prepare(`INSERT INTO user_notifications(id,user_id,type,title,body,dedupe_key,metadata)
      VALUES ('race','u1','event_entry_confirmed','event','event','race','{}')`).run();
    revokeAfterChannel = false;
    const outcomes = await Promise.all([dispatchPulseEventDiscord(env, { id: "race", userId: "u1" }),
      dispatchPulseEventDiscord(env, { id: "race", userId: "u1" })]);
    assert.deepEqual(outcomes.map((item) => item.status).sort(), ["delivered", "skipped"]);
    assert.equal(requests.length, 2, "Concurrent dispatch attempts must produce one message.");
    sqlite.prepare(`INSERT INTO user_notifications(id,user_id,type,title,body,dedupe_key,metadata)
      VALUES ('occupied','u1','event_entry_confirmed','event','event','occupied','{"pulse_discord":"unexpected"}')`).run();
    assert.equal((await dispatchPulseEventDiscord(env, { id: "occupied", userId: "u1" })).status, "skipped");
    assert.equal(requests.length, 2, "Existing delivery metadata must fail closed, not bypass the durable claim.");
    env.DZN_DISCORD_NOTIFICATIONS_ENABLED = "false";
    assert.equal((await call("POST", { discord_enabled: true })).status, 409);
    assert.equal((await call("POST", { discord_enabled: false })).status, 200, "Users can opt out while delivery is unavailable.");
    assert.equal((await dispatchPulseEventDiscord(env, { id: "race", userId: "u1" })).reason, "disabled");
    await createEventEntryNotification(env, entry("flag-disabled"));
    const beforeReenable = requests.length;
    env.DZN_DISCORD_NOTIFICATIONS_ENABLED = "true";
    assert.equal((await call("POST", { discord_enabled: true })).status, 200);
    await createEventEntryNotification(env, entry("flag-disabled"));
    assert.equal(requests.length, beforeReenable, "Events created while delivery was off must not be sent later by a duplicate request.");
    env.DISCORD_BOT_TOKEN = "";
    assert.equal((await call("POST", { discord_enabled: true })).status, 409, "The setting must not claim delivery is available without a bot token.");
    assert.equal((await call("POST", { events_enabled: false }, "https://dayz-network.com", "dzn_session=fixture-session-2")).status, 200);
    assert.equal(sqlite.prepare("SELECT discord_enabled FROM notification_preferences WHERE user_id='u2'").get()?.discord_enabled, 0,
      "Changing event preferences must never opt a different user into Discord messages.");
    console.log("Pulse Discord opt-in delivery: passed");
  } finally { globalThis.fetch = originalFetch; sqlite.close(); }
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
