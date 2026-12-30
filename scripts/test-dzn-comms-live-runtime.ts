import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { handlePushDevice, deliverMentions } from "../functions/_lib/dzn-comms-push";
import { validEndpoint } from "../functions/_lib/web-push";
import { onRequest as sendRoute } from "../functions/api/comms/messages";

import { handleConversations } from "../functions/_lib/dzn-conversations";
import { handleDznCommsMessageHistoryRequest } from "../functions/_lib/dzn-comms-read-history";
import { activeTag, chatTags, insertTag, suggestedNames, tagProblem } from "../lib/comms-mentions";
import { hmacSha256 } from "../functions/_lib/crypto";
import { handleDznCommsModeration, handleDznCommsOwnerArchive, handleDznCommsReport, handleDznCommsSelfDelete, handleDznCommsSend, moderateDznCommsBody, safeDznCommsDisplayName, runDznCommsRetention } from "../functions/_lib/dzn-comms-live";
import type { Env } from "../functions/_lib/types";

type Row = Record<string, unknown>;
type Sqlite = {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): {
    all(...values: unknown[]): Row[];
    get(...values: unknown[]): Row | undefined;
    run(...values: unknown[]): { changes: number | bigint };
  };
};

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };
const secret = "dzn-comms-runtime-test-secret-32-bytes-minimum";
const ledgerSecret = "dzn-comms-ledger-test-secret-32-bytes-minimum";
async function receiptKey(actorId: string, requestId: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`dzn-comms-receipt:${ledgerSecret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${actorId.normalize("NFKC")}\n${requestId.normalize("NFKC")}`)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE users (id TEXT PRIMARY KEY, discord_id TEXT NOT NULL UNIQUE, username TEXT, avatar TEXT);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, session_token_hash TEXT NOT NULL, expires_at TEXT NOT NULL);
    INSERT INTO users VALUES
      ('player','100','Player',NULL),
      ('other','200','Other',NULL),
      ('owner','999','Owner',NULL);
  `);
  sqlite.exec(readFileSync("migrations/0065_dzn_comms_read_history.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0071_dzn_comms_live_moderation.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0072_dzn_comms_private_rate_ledgers.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0093_dzn_comms_owner_message_archive.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0122_comms_invitations.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0123_comms_mentions.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0125_comms_mention_read.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0126_comms_push_devices.sql", "utf8"));
  const requiredTables = ["dzn_comms_channels", "dzn_comms_messages", "dzn_comms_send_receipts", "dzn_comms_reports", "dzn_comms_moderation_audit", "dzn_comms_owner_message_archive", "dzn_comms_owner_message_archive_events"];
  const installedTables = new Set(sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => String(row.name)));
  assert.deepEqual(requiredTables.filter((table) => !installedTables.has(table)), [], "Both Comms migrations must install the required tables.");
  assert.equal(sqlite.prepare("PRAGMA foreign_key_check").all().length, 0, "Comms migrations must preserve foreign-key integrity.");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_owner_message_archive").get()?.count, 0, "The owner archive migration must begin with a zero-row baseline.");
  for (const [id, token] of [["player", "player-token"], ["other", "other-token"], ["owner", "owner-token"]]) {
    sqlite.prepare("INSERT INTO sessions (id,user_id,session_token_hash,expires_at) VALUES (?,?,?,datetime('now','+1 day'))")
      .run(`session-${id}`, id, await hmacSha256(token, secret));
  }

  let failAt = -1;
  let beforeBatch: (() => void) | undefined;
  let beforeReceiptRead: (() => void) | undefined;
  const prepare = (sql: string, bindings: unknown[] = []) => {
    const execute = () => {
      if (/^\s*SELECT/i.test(sql)) return { results: sqlite.prepare(sql).all(...bindings), success: true, meta: { changes: 0 } };
      const result = sqlite.prepare(sql).run(...bindings);
      return { results: [], success: true, meta: { changes: Number(result.changes) } };
    };
    return {
      bind: (...values: unknown[]) => prepare(sql, values),
      first: async <T>() => {
        if (/FROM dzn_comms_send_receipts AS receipts/i.test(sql)) {
          const hook = beforeReceiptRead;
          beforeReceiptRead = undefined;
          hook?.();
        }
        return sqlite.prepare(sql).get(...bindings) as T | undefined ?? null;
      },
      all: async () => execute(),
      run: async () => execute(),
      execute,
    };
  };
  const db = {
    prepare,
    batch: async (statements: ReturnType<typeof prepare>[]) => {
      const hook = beforeBatch;
      beforeBatch = undefined;
      hook?.();
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((statement, index) => {
          if (index === failAt) throw new Error("Injected D1 interruption");
          return statement.execute();
        });
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = {
    DB: db,
    SESSION_SECRET: secret,
    DZN_COMMS_LEDGER_SECRET: ledgerSecret,
    DZN_COMMS_LIVE_ENABLED: "true",
    DZN_COMMS_LIVE_SCOPE: "local_test",
    DZN_COMMS_PRIVATE_GROUPS_ENABLED: "true",
    DZN_COMMS_OWNER_MODERATION_ENABLED: "true",
    DZN_COMMS_OWNER_MODERATION_SCOPE: "local_test",
    DZN_COMMS_OWNER_ARCHIVE_ENABLED: "true",
    DZN_COMMS_OWNER_ARCHIVE_SCOPE: "local_test",
    DZN_COMMS_RETENTION_ENABLED: "true",
    DZN_COMMS_RETENTION_SCOPE: "local_test",
    DZN_PLATFORM_OWNER_DISCORD_IDS: "999",
  } as unknown as Env;
  return {
    sqlite,
    env,
    failAt: (index: number) => { failAt = index; },
    beforeBatch: (hook: () => void) => { beforeBatch = hook; },
    beforeReceiptRead: (hook: () => void) => { beforeReceiptRead = hook; },
    count: (table: string) => Number(sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ?? 0),
    close: () => sqlite.close(),
  };
}

function request(path: string, token: string | null, body: unknown, origin = "http://127.0.0.1", baseUrl = "http://127.0.0.1") {
  const headers = new Headers({ origin, "content-type": "application/json" });
  if (token) headers.set("cookie", `dzn_session=${token}`);
  return new Request(`${baseUrl}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
}

function getRequest(path: string, token: string | null) {
  const headers = new Headers();
  if (token) headers.set("cookie", `dzn_session=${token}`);
  return new Request(`http://127.0.0.1${path}`, { headers });
}

function deleteRequest(path: string, token: string | null, origin = "http://127.0.0.1") {
  const headers = new Headers({ origin, "content-type": "application/json" });
  if (token) headers.set("cookie", `dzn_session=${token}`);
  return new Request(`http://127.0.0.1${path}`, { method: "DELETE", headers, body: "{}" });
}

async function payload(response: Response) {
  return await response.json() as { ok?: boolean; code?: string; message?: string; replayed?: boolean; message_id?: string };
}

async function testSendRuntime() {
  const f = await fixture();
  try {
    assert.equal((await handleDznCommsSend(request("/api/comms/messages", "player-token", {}), { ...f.env, DZN_COMMS_LEDGER_SECRET: undefined } as Env)).status, 404, "Live sending must fail closed without the dedicated ledger secret.");
    assert.equal((await handleDznCommsSend(request("/api/comms/messages", null, {}), f.env)).status, 401);
    assert.equal((await handleDznCommsSend(request("/api/comms/messages", "player-token", {}, "https://evil.example"), f.env)).status, 403);
    const ipv6Request = request("/api/comms/messages", "player-token", {}, "http://[::1]", "http://[::1]");
    assert.notEqual((await handleDznCommsSend(ipv6Request, f.env)).status, 404, "Bracketed IPv6 loopback must be accepted in local_test scope.");
    const input = { channelSlug: "global-chat", clientRequestId: "request-00000001", body: "Hello DZN" };
    const sent = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), f.env);
    assert.equal(sent.status, 201);
    assert.equal(f.count("dzn_comms_messages"), 1);
    const storedMessage = f.sqlite.prepare("SELECT expires_at FROM dzn_comms_messages WHERE id = ?").get((await payload(sent)).message_id) as { expires_at?: string } | undefined;
    assert.ok(storedMessage?.expires_at, "Accepted messages must receive an explicit expiry timestamp.");
    assert.equal(f.count("dzn_comms_send_receipts"), 1);
    const replay = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), f.env);
    assert.equal(replay.status, 200);
    assert.equal((await payload(replay)).replayed, true);
    assert.equal(f.count("dzn_comms_messages"), 1, "An idempotent retry must not duplicate the message.");
    const conflict = await handleDznCommsSend(request("/api/comms/messages", "player-token", { ...input, body: "Different" }), f.env);
    assert.equal(conflict.status, 409);
    assert.equal((await payload(conflict)).code, "REQUEST_ID_CONFLICT");
    const rotatedSessionSecret = "rotated-session-secret-32-bytes-minimum";
    f.env.SESSION_SECRET = rotatedSessionSecret;
    f.sqlite.prepare("UPDATE sessions SET session_token_hash = ? WHERE user_id = 'player'").run(await hmacSha256("player-token", rotatedSessionSecret));
    const replayAfterSessionRotation = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), f.env);
    assert.equal(replayAfterSessionRotation.status, 200, "Session-secret rotation must not invalidate a still-live Comms receipt.");
    assert.equal((await payload(replayAfterSessionRotation)).replayed, true);
    assert.equal(f.count("dzn_comms_messages"), 1, "Session-secret rotation must not duplicate an idempotent message.");
    const tooFast = await handleDznCommsSend(request("/api/comms/messages", "player-token", { ...input, clientRequestId: "request-00000002" }), f.env);
    assert.equal(tooFast.status, 429, "The five-second send guard must reject an immediate second message.");
    f.sqlite.prepare("UPDATE dzn_comms_send_slots SET accepted_at = datetime('now','-10 seconds')").run();
    const second = await handleDznCommsSend(request("/api/comms/messages", "player-token", { ...input, clientRequestId: "request-00000003" }), f.env);
    assert.equal(second.status, 201);
    const receiptKeys = f.sqlite.prepare("SELECT actor_receipt_key FROM dzn_comms_send_receipts ORDER BY created_at, id").all();
    assert.equal(receiptKeys.length, 2);
    assert.notEqual(receiptKeys[0]?.actor_receipt_key, receiptKeys[1]?.actor_receipt_key, "Separate requests from one account must not share a correlatable receipt key.");
    f.sqlite.prepare("UPDATE dzn_comms_send_slots SET accepted_at = datetime('now','-10 seconds')").run();
    const blocked = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "request-language-filter", body: "suck your mums left clit",
    }), f.env);
    assert.equal(blocked.status, 422, "Abusive language must be rejected by the send route.");
    assert.equal((await payload(blocked)).code, "LANGUAGE_FILTERED");
    assert.equal(f.count("dzn_comms_messages"), 2, "Rejected text must not create a visible chat row.");
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_messages WHERE body LIKE '%clit%'").get()?.count, 0, "Rejected text must never be retained in the message table.");
    f.sqlite.prepare("UPDATE dzn_comms_send_slots SET accepted_at = datetime('now','-10 seconds')").run();
    const hateSpeech = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "request-hate-speech", body: "nigger",
    }), f.env);
    assert.equal(hateSpeech.status, 422, "High-severity hate speech must be rejected by the send route.");
    assert.equal((await payload(hateSpeech)).code, "LANGUAGE_FILTERED");
    assert.equal(f.count("dzn_comms_messages"), 2, "Rejected hate speech must not create a visible chat row.");
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_messages WHERE body LIKE '%nigger%'").get()?.count, 0, "Rejected hate speech must never be retained in the message table.");
    f.sqlite.prepare("UPDATE dzn_comms_send_slots SET accepted_at = datetime('now','-10 seconds')").run();
    const homophobicAbuse = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "request-homophobic-abuse", body: "schwuchtel",
    }), f.env);
    assert.equal(homophobicAbuse.status, 422, "Direct homophobic abuse must be rejected by the send route.");
    assert.equal((await payload(homophobicAbuse)).code, "LANGUAGE_FILTERED");
    assert.equal(f.count("dzn_comms_messages"), 2, "Rejected homophobic abuse must not create a visible chat row.");
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_messages WHERE body LIKE '%schwuchtel%'").get()?.count, 0, "Rejected homophobic abuse must never be retained in the message table.");
    const englishOnlyInput = { channelSlug: "global-chat", clientRequestId: "request-english-only", body: "hola amigos please help me" };
    const englishOnly = await handleDznCommsSend(request("/api/comms/messages", "player-token", englishOnlyInput), f.env);
    assert.equal(englishOnly.status, 422);
    assert.deepEqual(await payload(englishOnly), { ok: false, code: "ENGLISH_ONLY", message: "DZN Comms is English-only. Please resend this message in English." });
    const englishOnlyReplay = await handleDznCommsSend(request("/api/comms/messages", "player-token", englishOnlyInput), f.env);
    assert.equal(englishOnlyReplay.status, 422);
    assert.deepEqual(await payload(englishOnlyReplay), { ok: false, code: "ENGLISH_ONLY", message: "DZN Comms is English-only. Please resend this message in English.", message_id: null, replayed: true });
    f.sqlite.prepare("UPDATE dzn_comms_send_slots SET accepted_at = datetime('now','-10 seconds')").run();
    const translated = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "request-local-translation", body: "hola amigos",
    }), f.env);
    assert.equal(translated.status, 201, "A supported foreign phrase should be converted before it is stored.");
    assert.equal(f.sqlite.prepare("SELECT body FROM dzn_comms_messages WHERE id = ?").get((await payload(translated)).message_id)?.body, "Hello, friends.");
  } finally { f.close(); }

  const splitMessage = await fixture();
  try {
    const first = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "split-message-00001", body: "f",
    }), splitMessage.env);
    assert.equal(first.status, 201, "A harmless single character may be sent.");
    splitMessage.sqlite.prepare("UPDATE dzn_comms_send_slots SET accepted_at = datetime('now','-10 seconds')").run();
    const second = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "split-message-00002", body: "uck you",
    }), splitMessage.env);
    assert.equal(second.status, 422, "Cross-message character splitting must not bypass the live send route.");
    assert.equal((await payload(second)).code, "LANGUAGE_FILTERED");
    assert.equal(splitMessage.count("dzn_comms_messages"), 1, "The completed abusive sequence must not create a visible message.");
  } finally { splitMessage.close(); }

  const replayQuota = await fixture();
  try {
    const input = { channelSlug: "global-chat", clientRequestId: "request-replay-quota", body: "Replay quota" };
    assert.equal((await handleDznCommsSend(request("/api/comms/messages", "player-token", input), replayQuota.env)).status, 201);
    for (let index = 1; index < 30; index += 1) {
      assert.equal((await handleDznCommsSend(request("/api/comms/messages", "player-token", input), replayQuota.env)).status, 200);
    }
    const limited = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), replayQuota.env);
    assert.equal(limited.status, 429, "Idempotent replays must still consume the authenticated attempt quota.");
    assert.equal((await payload(limited)).code, "RATE_LIMITED");
    assert.equal(replayQuota.count("dzn_comms_attempt_slots"), 30);
    assert.equal(replayQuota.count("dzn_comms_messages"), 1);
  } finally { replayQuota.close(); }

  const expired = await fixture();
  try {
    const playerReceiptKey = await receiptKey("player", "request-expired-1");
    expired.sqlite.prepare(`INSERT INTO dzn_comms_send_receipts
      (id,actor_receipt_key,channel_id,client_request_id,body_hash,decision,response_status,reason_code,expires_at)
      VALUES ('expired',?,'dzn-global-chat','request-expired-1','old-hash','block',422,'SPAM_BLOCKED',datetime('now','-1 day'))`).run(playerReceiptKey);
    const replaced = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "request-expired-1", body: "Fresh request after receipt expiry",
    }), expired.env);
    assert.equal(replaced.status, 201, "Expired idempotency receipts must not block a fresh request ID lifecycle.");
    assert.equal(expired.count("dzn_comms_send_receipts"), 1);
    assert.equal(expired.count("dzn_comms_messages"), 1);
  } finally { expired.close(); }

  const rollback = await fixture();
  try {
    rollback.failAt(2);
    const result = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "request-rollback-1", body: "Rollback me",
    }), rollback.env);
    assert.equal(result.status, 503);
    assert.equal((await payload(result)).code, "CHAT_STORAGE_UNAVAILABLE");
    assert.equal(rollback.count("dzn_comms_messages"), 0);
    assert.equal(rollback.count("dzn_comms_send_slots"), 0);
    assert.equal(rollback.count("dzn_comms_attempt_slots"), 1, "The authenticated attempt remains counted even when message storage fails.");
    assert.equal(rollback.count("dzn_comms_send_receipts"), 0);
  } finally { rollback.close(); }

  const raced = await fixture();
  try {
    const playerReceiptKey = await receiptKey("player", "request-race-0001");
    raced.beforeBatch(() => raced.sqlite.prepare(`INSERT INTO dzn_comms_send_receipts
      (id,actor_receipt_key,channel_id,client_request_id,body_hash,decision,response_status,reason_code,expires_at)
      VALUES ('raced',?,'dzn-global-chat','request-race-0001','different-hash','block',422,'SPAM_BLOCKED',datetime('now','+1 day'))`).run(playerReceiptKey));
    const result = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "request-race-0001", body: "Original body",
    }), raced.env);
    assert.equal(result.status, 409, "A concurrent different-body receipt must remain a conflict, not a quota error.");
    assert.equal((await payload(result)).code, "REQUEST_ID_CONFLICT");
    assert.equal(raced.count("dzn_comms_messages"), 0);
  } finally { raced.close(); }
}

async function testPrivateGroupSendRuntime() {
  const f = await fixture();
  try {
    f.sqlite.prepare(`INSERT INTO dzn_comms_channels
      (id, slug, kind, name, visibility, is_readable)
      VALUES ('private-alpha', 'private-alpha', 'private_group', 'Private Alpha', 'private_group', 1)`).run();
    f.sqlite.prepare(`INSERT INTO dzn_comms_private_group_members
      (channel_id, user_id, role, membership_state)
      VALUES ('private-alpha', 'player', 'member', 'active')`).run();

    const input = { channelSlug: "private-alpha", clientRequestId: "private-request-001", body: "Private hello" };
    const disabled = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), {
      ...f.env,
      DZN_COMMS_PRIVATE_GROUPS_ENABLED: "false",
    } as Env);
    assert.equal(disabled.status, 403, "Private groups must remain behind their dedicated server flag.");

    const nonMember = await handleDznCommsSend(request("/api/comms/messages", "other-token", {
      ...input,
      clientRequestId: "private-request-002",
    }), f.env);
    assert.equal(nonMember.status, 403, "A signed-in non-member must not send to a private group.");
    const unavailablePayload = await payload(await handleDznCommsSend(request("/api/comms/messages", "other-token", {
      ...input,
      channelSlug: "private-does-not-exist",
      clientRequestId: "private-request-003",
    }), f.env));
    assert.equal(unavailablePayload.code, "PRIVATE_GROUP_UNAVAILABLE", "Unknown and inaccessible private-group slugs must be indistinguishable.");
    assert.equal((await payload(nonMember)).code, unavailablePayload.code, "Channel existence must not be disclosed to non-members.");

    const sent = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), f.env);
    assert.equal(sent.status, 201);
    const stored = f.sqlite.prepare("SELECT channel_id, body FROM dzn_comms_messages WHERE id = ?").get((await payload(sent)).message_id);
    assert.equal(stored?.channel_id, "private-alpha");
    assert.equal(stored?.body, "Private hello");

    f.sqlite.prepare("UPDATE dzn_comms_private_group_members SET membership_state = 'removed' WHERE channel_id = 'private-alpha' AND user_id = 'player'").run();
    const replayAfterRemoval = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), f.env);
    assert.equal(replayAfterRemoval.status, 403, "Removing a member must block even an idempotent replay.");
  } finally { f.close(); }

  const replayRace = await fixture();
  try {
    replayRace.sqlite.prepare(`INSERT INTO dzn_comms_channels
      (id, slug, kind, name, visibility, is_readable)
      VALUES ('private-replay-race', 'private-replay-race', 'private_group', 'Private Replay Race', 'private_group', 1)`).run();
    replayRace.sqlite.prepare(`INSERT INTO dzn_comms_private_group_members
      (channel_id, user_id, role, membership_state)
      VALUES ('private-replay-race', 'player', 'member', 'active')`).run();
    const input = {
      channelSlug: "private-replay-race",
      clientRequestId: "private-replay-race-request",
      body: "Private replay must stay private",
    };
    const sent = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), replayRace.env);
    assert.equal(sent.status, 201);
    const originalMessageId = (await payload(sent)).message_id;

    replayRace.beforeReceiptRead(() => replayRace.sqlite.prepare(`UPDATE dzn_comms_private_group_members
      SET membership_state = 'removed', updated_at = CURRENT_TIMESTAMP
      WHERE channel_id = 'private-replay-race' AND user_id = 'player'`).run());
    const replay = await handleDznCommsSend(request("/api/comms/messages", "player-token", input), replayRace.env);
    assert.equal(replay.status, 403, "A revocation racing the receipt read must not disclose a prior private message ID.");
    assert.equal((await payload(replay)).message_id, undefined);
    assert.equal(replayRace.count("dzn_comms_messages"), 1);
    assert.equal(replayRace.sqlite.prepare("SELECT id FROM dzn_comms_messages").get()?.id, originalMessageId);
  } finally { replayRace.close(); }

  const raced = await fixture();
  try {
    raced.sqlite.prepare(`INSERT INTO dzn_comms_channels
      (id, slug, kind, name, visibility, is_readable)
      VALUES ('private-race', 'private-race', 'private_group', 'Private Race', 'private_group', 1)`).run();
    raced.sqlite.prepare(`INSERT INTO dzn_comms_private_group_members
      (channel_id, user_id, role, membership_state)
      VALUES ('private-race', 'player', 'member', 'active')`).run();
    raced.beforeBatch(() => raced.sqlite.prepare(`UPDATE dzn_comms_private_group_members
      SET membership_state = 'removed', updated_at = CURRENT_TIMESTAMP
      WHERE channel_id = 'private-race' AND user_id = 'player'`).run());

    const response = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "private-race",
      clientRequestId: "private-race-request",
      body: "This must not be stored",
    }), raced.env);
    assert.equal(response.status, 403, "A membership revocation racing the write must fail closed.");
    assert.equal((await payload(response)).code, "PRIVATE_GROUP_ACCESS_REVOKED");
    assert.equal(raced.count("dzn_comms_messages"), 0);
    assert.equal(raced.count("dzn_comms_send_receipts"), 0);
    assert.equal(raced.count("dzn_comms_send_slots"), 1, "A raced denial must not refund its accepted-send quota slot.");
  } finally { raced.close(); }

  const rejectedRace = await fixture();
  try {
    rejectedRace.sqlite.prepare(`INSERT INTO dzn_comms_channels
      (id, slug, kind, name, visibility, is_readable)
      VALUES ('private-rejected', 'private-rejected', 'private_group', 'Private Rejected', 'private_group', 1)`).run();
    rejectedRace.sqlite.prepare(`INSERT INTO dzn_comms_private_group_members
      (channel_id, user_id, role, membership_state)
      VALUES ('private-rejected', 'player', 'member', 'active')`).run();
    rejectedRace.beforeBatch(() => rejectedRace.sqlite.prepare(`UPDATE dzn_comms_private_group_members
      SET membership_state = 'blocked', updated_at = CURRENT_TIMESTAMP
      WHERE channel_id = 'private-rejected' AND user_id = 'player'`).run());

    const response = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "private-rejected",
      clientRequestId: "private-rejected-request",
      body: "discord.gg/not-allowed",
    }), rejectedRace.env);
    assert.equal(response.status, 403, "A removed member must not retain a blocked-message replay decision.");
    assert.equal(rejectedRace.count("dzn_comms_send_receipts"), 0);
    assert.equal(rejectedRace.count("dzn_comms_timeouts"), 0);
  } finally { rejectedRace.close(); }
}

async function testReportAndModerationRuntime() {
  const f = await fixture();
  try {
    f.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id,channel_id,author_user_id,author_display_name,body,visibility_state)
      VALUES ('message-other','dzn-global-chat','other','Other','Review this','visible')`).run();
    const reportInput = { messageId: "message-other", reason: "other" };
    const reported = await handleDznCommsReport(request("/api/comms/reports", "player-token", reportInput), f.env);
    assert.equal(reported.status, 202);
    assert.equal(f.count("dzn_comms_reports"), 1);
    const replay = await handleDznCommsReport(request("/api/comms/reports", "player-token", reportInput), f.env);
    assert.equal(replay.status, 202);
    assert.equal((await payload(replay)).replayed, true);
    assert.equal(f.count("dzn_comms_reports"), 1);
    assert.equal((await handleDznCommsModeration(request("/api/owner/comms/moderate", "other-token", {
      messageId: "message-other", action: "hide", reason: "review",
    }), f.env)).status, 403, "A non-platform owner must not moderate chat.");
    assert.equal((await handleDznCommsModeration(getRequest("/api/owner/comms/moderate", "other-token"), f.env)).status, 403, "A non-platform owner must not read the moderation queue.");
    const queue = await handleDznCommsModeration(getRequest("/api/owner/comms/moderate", "owner-token"), f.env);
    assert.equal(queue.status, 200);
    const queuePayload = await queue.json() as { reports?: Array<{ message_id: string }> };
    assert.equal(queuePayload.reports?.[0]?.message_id, "message-other", "The owner queue must expose reported messages.");
    const hidden = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId: "message-other", action: "hide", reason: "review",
    }), { ...f.env, DZN_COMMS_LIVE_ENABLED: "false" } as Env);
    assert.equal(hidden.status, 200);
    assert.equal(f.count("dzn_comms_moderation_audit"), 1);
    const noOp = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId: "message-other", action: "hide", reason: "repeat",
    }), f.env);
    assert.equal(noOp.status, 409);
    assert.equal((await payload(noOp)).code, "MODERATION_NO_CHANGE");
    assert.equal(f.count("dzn_comms_moderation_audit"), 1, "A no-op must not create a false audit row.");
    const resolved = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId: "message-other", action: "resolve_report", reason: "handled",
    }), f.env);
    assert.equal(resolved.status, 200);
    assert.equal(f.count("dzn_comms_moderation_audit"), 2);
    const resolveNoOp = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId: "message-other", action: "resolve_report", reason: "repeat",
    }), f.env);
    assert.equal(resolveNoOp.status, 409);
    assert.equal(f.count("dzn_comms_moderation_audit"), 2);
  } finally { f.close(); }

  const privateGroup = await fixture();
  try {
    privateGroup.sqlite.prepare(`INSERT INTO dzn_comms_channels
      (id, slug, kind, name, visibility, is_readable)
      VALUES ('private-report', 'private-report', 'private_group', 'Private Report', 'private_group', 1)`).run();
    privateGroup.sqlite.prepare(`INSERT INTO dzn_comms_private_group_members
      (channel_id, user_id, role, membership_state)
      VALUES ('private-report', 'player', 'member', 'active')`).run();
    privateGroup.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id, channel_id, author_user_id, author_display_name, body, visibility_state)
      VALUES ('private-message', 'private-report', 'other', 'Other', 'Private review', 'visible')`).run();

    const nonMember = await handleDznCommsReport(request("/api/comms/reports", "owner-token", {
      messageId: "private-message", reason: "other",
    }), privateGroup.env);
    assert.equal(nonMember.status, 400, "A non-member must not report or confirm a private message.");

    const reported = await handleDznCommsReport(request("/api/comms/reports", "player-token", {
      messageId: "private-message", reason: "other",
    }), privateGroup.env);
    assert.equal(reported.status, 202, "An active member may report a message in the exact private group.");
    const queue = await handleDznCommsModeration(getRequest("/api/owner/comms/moderate", "owner-token"), privateGroup.env);
    const queuePayload = await queue.json() as { reports?: Array<{ message_id: string }> };
    assert.equal(queuePayload.reports?.some((row) => row.message_id === "private-message"), true, "The platform-owner queue must include private-group reports while the flag is enabled.");
    const hidden = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId: "private-message", action: "hide", reason: "review",
    }), privateGroup.env);
    assert.equal(hidden.status, 200, "The platform owner must be able to moderate an enabled private group.");
  } finally { privateGroup.close(); }

  const privateReportRace = await fixture();
  try {
    privateReportRace.sqlite.prepare(`INSERT INTO dzn_comms_channels
      (id, slug, kind, name, visibility, is_readable)
      VALUES ('private-report-race', 'private-report-race', 'private_group', 'Private Report Race', 'private_group', 1)`).run();
    privateReportRace.sqlite.prepare(`INSERT INTO dzn_comms_private_group_members
      (channel_id, user_id, role, membership_state)
      VALUES ('private-report-race', 'player', 'member', 'active')`).run();
    privateReportRace.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id, channel_id, author_user_id, author_display_name, body, visibility_state)
      VALUES ('private-race-message', 'private-report-race', 'other', 'Other', 'Private review', 'visible')`).run();
    privateReportRace.beforeBatch(() => privateReportRace.sqlite.prepare(`UPDATE dzn_comms_private_group_members
      SET membership_state = 'removed' WHERE channel_id = 'private-report-race' AND user_id = 'player'`).run());
    const response = await handleDznCommsReport(request("/api/comms/reports", "player-token", {
      messageId: "private-race-message", reason: "other",
    }), privateReportRace.env);
    assert.equal(response.status, 403, "A membership revocation racing report storage must fail closed.");
    assert.equal(privateReportRace.count("dzn_comms_reports"), 0);
    assert.equal(privateReportRace.count("dzn_comms_report_slots"), 1, "A raced report denial must not refund its quota slot.");
  } finally { privateReportRace.close(); }

  const erased = await fixture();
  try {
    const sent = await handleDznCommsSend(request("/api/comms/messages", "other-token", {
      channelSlug: "global-chat", clientRequestId: "delete-request-0001", body: "Sensitive text to erase",
    }), erased.env);
    assert.equal(sent.status, 201);
    const messageId = (await payload(sent)).message_id!;
    erased.sqlite.prepare("UPDATE dzn_comms_send_slots SET accepted_at = datetime('now','-10 seconds')").run();
    const retained = await handleDznCommsSend(request("/api/comms/messages", "other-token", {
      channelSlug: "global-chat", clientRequestId: "retain-request-0001", body: "Retained message",
    }), erased.env);
    assert.equal(retained.status, 201);
    const retainedMessageId = (await payload(retained)).message_id!;
    erased.sqlite.prepare(`INSERT INTO dzn_comms_reports (id,message_id,reporter_user_id,reason_code)
      VALUES ('report-delete',?,'player','personal_information')`).run(messageId);
    const receiptBefore = erased.sqlite.prepare("SELECT actor_receipt_key,send_rate_key,send_minute_bucket,send_slot FROM dzn_comms_send_receipts WHERE message_id = ?").get(messageId);
    const retainedReceipt = erased.sqlite.prepare("SELECT actor_receipt_key FROM dzn_comms_send_receipts WHERE message_id = ?").get(retainedMessageId);
    const attemptKeys = erased.sqlite.prepare("SELECT DISTINCT actor_attempt_key FROM dzn_comms_attempt_slots").all();
    assert.match(String(receiptBefore?.actor_receipt_key), /^[a-f0-9]{64}$/, "Accepted sends must use a pseudonymous receipt key.");
    assert.notEqual(receiptBefore?.actor_receipt_key, retainedReceipt?.actor_receipt_key, "Receipts for one author must use unlinkable per-request keys.");
    assert.deepEqual(attemptKeys.length, 1, "One author's attempt quota must retain one pseudonymous key.");
    assert.match(String(attemptKeys[0]?.actor_attempt_key), /^[a-f0-9]{64}$/, "Attempt quotas must not retain the raw account ID.");
    assert.match(String(receiptBefore?.send_rate_key), /^[a-f0-9]{64}$/, "Accepted sends must use a pseudonymous rate key.");
    assert.ok(receiptBefore?.send_minute_bucket && receiptBefore?.send_slot, "The receipt must persist the exact allocated slot.");
    assert.equal(erased.count("dzn_comms_send_slots"), 2);
    const response = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId, action: "delete", reason: "personal information",
    }), erased.env);
    assert.equal(response.status, 200);
    const row = erased.sqlite.prepare("SELECT body,author_user_id,visibility_state FROM dzn_comms_messages WHERE id = ?").get(messageId) as Row;
    assert.equal(row.body, "Message deleted.");
    assert.equal(row.author_user_id, null);
    assert.equal(row.visibility_state, "deleted");
    assert.equal(erased.sqlite.prepare("SELECT status FROM dzn_comms_reports WHERE id = 'report-delete'").get()?.status, "resolved");
    const receiptAfter = erased.sqlite.prepare("SELECT actor_receipt_key,message_id,send_rate_key,send_minute_bucket,send_slot FROM dzn_comms_send_receipts WHERE client_request_id = 'delete-request-0001'").get();
    assert.match(String(receiptAfter?.actor_receipt_key), /^[a-f0-9]{64}$/, "Erasure may retain only the per-request replay key.");
    assert.notEqual(receiptAfter?.actor_receipt_key, retainedReceipt?.actor_receipt_key, "An erased receipt must not join to the author's retained receipts.");
    assert.equal(receiptAfter?.message_id, null, "Erasure must unlink the retained receipt from the message.");
    assert.equal(receiptAfter?.send_rate_key, null, "Erasure must clear the receipt's pseudonymous rate key.");
    assert.equal(receiptAfter?.send_minute_bucket, null, "Erasure must clear the receipt's exact rate minute.");
    assert.equal(receiptAfter?.send_slot, null, "Erasure must clear the receipt's exact rate slot.");
    assert.equal(erased.count("dzn_comms_send_slots"), 2, "Erasure must retain every pseudonymous accepted-send slot until normal retention.");
    const postErasureSend = await handleDznCommsSend(request("/api/comms/messages", "other-token", {
      channelSlug: "global-chat", clientRequestId: "after-delete-0001", body: "Immediate follow-up",
    }), erased.env);
    assert.equal(postErasureSend.status, 429, "Moderation erasure must not refund the five-second or per-minute send quota.");
  } finally { erased.close(); }

  const erasedAfterSlotExpiry = await fixture();
  try {
    erasedAfterSlotExpiry.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id,channel_id,author_user_id,author_display_name,body,visibility_state)
      VALUES ('message-delete-late','dzn-global-chat','other','Other','Old sensitive text','visible')`).run();
    erasedAfterSlotExpiry.sqlite.prepare(`INSERT INTO dzn_comms_send_receipts
      (id,actor_receipt_key,channel_id,client_request_id,body_hash,decision,response_status,message_id,created_at,expires_at)
      VALUES ('receipt-delete-late','other','dzn-global-chat','delete-late-request','hash','allow',201,'message-delete-late',datetime('now','-3 days'),datetime('now','+4 days'))`).run();
    erasedAfterSlotExpiry.sqlite.prepare(`INSERT INTO dzn_comms_send_slots (actor_rate_key,minute_bucket,slot,accepted_at)
      VALUES ('unrelated-pseudonymous-rate-key',strftime('%Y-%m-%dT%H:%M','now'),1,CURRENT_TIMESTAMP)`).run();
    const response = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId: "message-delete-late", action: "delete", reason: "personal information",
    }), erasedAfterSlotExpiry.env);
    assert.equal(response.status, 200);
    assert.equal(erasedAfterSlotExpiry.count("dzn_comms_send_slots"), 1, "Erasure must not search for or remove an unrelated pseudonymous rate slot.");
    assert.equal(erasedAfterSlotExpiry.sqlite.prepare("SELECT message_id FROM dzn_comms_send_receipts WHERE id = 'receipt-delete-late'").get()?.message_id, null, "Late erasure must still unlink the retained receipt.");
    assert.equal(erasedAfterSlotExpiry.sqlite.prepare("SELECT visibility_state FROM dzn_comms_messages WHERE id = 'message-delete-late'").get()?.visibility_state, "deleted");
  } finally { erasedAfterSlotExpiry.close(); }

  const unavailableReport = await fixture();
  try {
    unavailableReport.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id,channel_id,author_user_id,author_display_name,body,visibility_state)
      VALUES ('message-storage','dzn-global-chat','other','Other','Review this','visible')`).run();
    unavailableReport.failAt(1);
    const failed = await handleDznCommsReport(request("/api/comms/reports", "player-token", {
      messageId: "message-storage", reason: "other",
    }), unavailableReport.env);
    assert.equal(failed.status, 503);
    assert.equal((await payload(failed)).code, "REPORT_STORAGE_UNAVAILABLE");
    assert.equal(unavailableReport.count("dzn_comms_reports"), 0);
    assert.equal(unavailableReport.count("dzn_comms_report_slots"), 0);
  } finally { unavailableReport.close(); }
}

async function testRetentionRuntime() {
  const f = await fixture();
  try {
    f.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id,channel_id,author_user_id,author_display_name,body,visibility_state,expires_at)
      VALUES ('expired-message','dzn-global-chat','other','Other','Expired private text','visible','2026-01-01T00:00:00.000Z')`).run();
    f.sqlite.prepare(`INSERT INTO dzn_comms_send_receipts
      (id,actor_receipt_key,channel_id,client_request_id,body_hash,decision,response_status,expires_at)
      VALUES ('old-receipt','player','dzn-global-chat','old-request','hash','allow',201,'2026-01-01T00:00:00.000Z')`).run();
    f.sqlite.prepare(`INSERT INTO dzn_comms_reports (id,message_id,reporter_user_id,reason_code)
      VALUES ('expired-report','expired-message','player','other')`).run();
    const result = await runDznCommsRetention(f.env.DB, new Date("2026-09-24T12:00:00.000Z"));
    assert.equal(result.messagesErased, 1);
    assert.equal(result.reportsResolved, 1);
    assert.equal(result.receiptsDeleted, 1);
    const message = f.sqlite.prepare("SELECT body,author_user_id,author_display_name,visibility_state FROM dzn_comms_messages WHERE id = 'expired-message'").get();
    assert.equal(message?.body, "Message expired.");
    assert.equal(message?.author_user_id, null);
    assert.equal(message?.author_display_name, "DZN Safety");
    assert.equal(message?.visibility_state, "expired");
    assert.equal(f.sqlite.prepare("SELECT status FROM dzn_comms_reports WHERE id = 'expired-report'").get()?.status, "resolved");
  } finally { f.close(); }
}

async function testOwnerArchiveAndSelfDeleteRuntime() {
  const f = await fixture();
  try {
    const sent = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "archive-delete-request-01", body: "Keep this for the safety archive",
    }), f.env);
    assert.equal(sent.status, 201);
    const messageId = (await payload(sent)).message_id!;
    assert.equal(f.count("dzn_comms_owner_message_archive"), 1, "An enabled archive must capture an accepted message before it can be deleted.");
    assert.equal(f.sqlite.prepare("SELECT original_body FROM dzn_comms_owner_message_archive WHERE message_id = ?").get(messageId)?.original_body, "Keep this for the safety archive");
    assert.equal(f.sqlite.prepare("SELECT author_user_id FROM dzn_comms_messages WHERE id = ?").get(messageId)?.author_user_id, "player");
    const reported = await handleDznCommsReport(request("/api/comms/reports", "other-token", { messageId, reason: "other" }), f.env);
    assert.equal(reported.status, 202, "A member can report a message before its author self-deletes it.");
    assert.equal((await handleDznCommsSelfDelete(deleteRequest(`/api/comms/messages/${messageId}`, "other-token"), f.env, messageId)).status, 404, "Another member cannot delete a message they do not own.");
    const deleted = await handleDznCommsSelfDelete(deleteRequest(`/api/comms/messages/${messageId}`, "player-token"), f.env, messageId);
    assert.equal(deleted.status, 200, await deleted.text());
    const publicRow = f.sqlite.prepare("SELECT body,author_user_id,visibility_state FROM dzn_comms_messages WHERE id = ?").get(messageId) as Row;
    assert.equal(publicRow.body, "Message deleted.");
    assert.equal(publicRow.author_user_id, null);
    assert.equal(publicRow.visibility_state, "deleted");
    const archivedRow = f.sqlite.prepare("SELECT original_body,deletion_kind,deleted_by_user_id FROM dzn_comms_owner_message_archive WHERE message_id = ?").get(messageId) as Row;
    assert.equal(archivedRow.original_body, "Keep this for the safety archive");
    assert.equal(archivedRow.deletion_kind, "self_deleted");
    assert.equal(archivedRow.deleted_by_user_id, "player");
    assert.equal(f.count("dzn_comms_owner_message_archive_events"), 2, "The archive must record both send and self-delete events.");
    const reportedDeletionQueue = await handleDznCommsModeration(getRequest("/api/owner/comms/moderate", "owner-token"), f.env);
    assert.equal(reportedDeletionQueue.status, 200);
    const reportedDeletion = (await reportedDeletionQueue.json() as { reports?: Array<{ message_id: string; author_display_name: string; body: string; body_source: string }> }).reports?.find((item) => item.message_id === messageId);
    assert.equal(reportedDeletion?.author_display_name, "Player", "An open report must retain the archived author after its author self-deletes the public message.");
    assert.equal(reportedDeletion?.body, "Keep this for the safety archive", "An open report must retain the private original after its author self-deletes the public message.");
    assert.equal(reportedDeletion?.body_source, "archive", "The moderation queue must mark a restored private original clearly.");
    const staleModeratorDelete = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId, action: "delete", reason: "stale moderator retry",
    }), f.env);
    assert.equal(staleModeratorDelete.status, 409, "A moderator delete must fail after a member already self-deleted the message.");
    assert.equal(f.sqlite.prepare("SELECT status FROM dzn_comms_reports WHERE message_id = ?").get(messageId)?.status, "open", "A failed moderator delete must not silently resolve the open report.");
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_moderation_audit WHERE message_id = ? AND action = 'delete'").get(messageId)?.count, 0, "A failed moderator delete must not write a moderation audit row.");
    f.sqlite.exec("DELETE FROM dzn_comms_send_slots; DELETE FROM dzn_comms_attempt_slots;");
    const literalSent = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "archive-literal-placeholder-01", body: "Message deleted.",
    }), f.env);
    assert.equal(literalSent.status, 201);
    const literalMessageId = (await payload(literalSent)).message_id!;
    assert.equal(f.sqlite.prepare("SELECT original_body FROM dzn_comms_owner_message_archive WHERE message_id = ?").get(literalMessageId)?.original_body, "Message deleted.", "Visible messages that match a system placeholder still need their original body archived.");
    f.sqlite.exec("DELETE FROM dzn_comms_send_slots; DELETE FROM dzn_comms_attempt_slots;");
    const racingSent = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "archive-racing-delete-01", body: "Concurrent self-delete safety check",
    }), f.env);
    assert.equal(racingSent.status, 201);
    const racingMessageId = (await payload(racingSent)).message_id!;
    const racingDeletes = await Promise.all([
      handleDznCommsSelfDelete(deleteRequest(`/api/comms/messages/${racingMessageId}`, "player-token"), f.env, racingMessageId),
      handleDznCommsSelfDelete(deleteRequest(`/api/comms/messages/${racingMessageId}`, "player-token"), f.env, racingMessageId),
    ]);
    assert.equal(racingDeletes.filter((response) => response.status === 200).length, 1, "Only one concurrent self-delete can succeed.");
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_owner_message_archive_events WHERE message_id = ? AND action = 'self_deleted'").get(racingMessageId)?.count, 1, "A failed concurrent self-delete must not record a false archive event.");
    for (const transition of ["hidden", "expired"] as const) {
      f.sqlite.exec("DELETE FROM dzn_comms_send_slots; DELETE FROM dzn_comms_attempt_slots;");
      const transitionedSent = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
        channelSlug: "global-chat", clientRequestId: `archive-${transition}-race-01`, body: `${transition} race safety check`,
      }), f.env);
      assert.equal(transitionedSent.status, 201);
      const transitionedMessageId = (await payload(transitionedSent)).message_id!;
      f.beforeBatch(() => {
        if (transition === "hidden") {
          f.sqlite.prepare("UPDATE dzn_comms_messages SET visibility_state = 'hidden' WHERE id = ?").run(transitionedMessageId);
          return;
        }
        f.sqlite.prepare(`UPDATE dzn_comms_messages
          SET body = 'Message expired.', author_user_id = NULL, author_display_name = 'DZN Safety',
              author_role_label = 'System', visibility_state = 'expired'
          WHERE id = ?`).run(transitionedMessageId);
      });
      const transitionedDelete = await handleDznCommsSelfDelete(deleteRequest(`/api/comms/messages/${transitionedMessageId}`, "player-token"), f.env, transitionedMessageId);
      assert.equal(transitionedDelete.status, 409, `A ${transition} transition that wins the race must reject self-delete.`);
      const archiveTransition = f.sqlite.prepare("SELECT deleted_at,deleted_by_user_id,deletion_kind FROM dzn_comms_owner_message_archive WHERE message_id = ?").get(transitionedMessageId) as Row;
      assert.equal(archiveTransition.deleted_at, null, `A ${transition} transition must not record a deletion time.`);
      assert.equal(archiveTransition.deleted_by_user_id, null, `A ${transition} transition must not record a false deleter.`);
      assert.equal(archiveTransition.deletion_kind, null, `A ${transition} transition must not create a false self-delete archive record.`);
      assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_owner_message_archive_events WHERE message_id = ? AND action = 'self_deleted'").get(transitionedMessageId)?.count, 0, `A ${transition} transition must not create a self-delete archive event.`);
    }
    f.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id,channel_id,author_user_id,author_display_name,author_role_label,body,visibility_state)
      VALUES ('moderator-retry-message','dzn-global-chat','other','Other','Member','Keep this deletion attribution','visible')`).run();
    f.sqlite.prepare(`INSERT INTO dzn_comms_owner_message_archive
      (message_id,channel_id,author_user_id,author_display_name,author_role_label,original_body,sent_at,retained_until)
      VALUES ('moderator-retry-message','dzn-global-chat','other','Other','Member','Keep this deletion attribution',CURRENT_TIMESTAMP,datetime('now','+30 days'))`).run();
    const moderatorDelete = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId: "moderator-retry-message", action: "delete", reason: "personal information",
    }), f.env);
    assert.equal(moderatorDelete.status, 200, await moderatorDelete.text());
    const originalDeletion = f.sqlite.prepare("SELECT deleted_at,deleted_by_user_id,deletion_kind FROM dzn_comms_owner_message_archive WHERE message_id = 'moderator-retry-message'").get() as Row;
    const originalDeletionEventCount = f.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_owner_message_archive_events WHERE message_id = 'moderator-retry-message' AND action = 'moderator_deleted'").get()?.count;
    const moderatorRetry = await handleDznCommsModeration(request("/api/owner/comms/moderate", "owner-token", {
      messageId: "moderator-retry-message", action: "delete", reason: "retry should not overwrite attribution",
    }), f.env);
    assert.equal(moderatorRetry.status, 409);
    assert.deepEqual(f.sqlite.prepare("SELECT deleted_at,deleted_by_user_id,deletion_kind FROM dzn_comms_owner_message_archive WHERE message_id = 'moderator-retry-message'").get(), originalDeletion, "A stale retry must not overwrite the original deletion attribution.");
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_comms_owner_message_archive_events WHERE message_id = 'moderator-retry-message' AND action = 'moderator_deleted'").get()?.count, originalDeletionEventCount, "A stale retry must not add a false deletion event.");
    assert.equal((await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive?filter=deleted&query=safety", "other-token"), f.env)).status, 403, "Only a platform owner can search archived messages.");
    const archiveResponse = await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive?filter=deleted&query=safety%20archive", "owner-token"), f.env);
    assert.equal(archiveResponse.status, 200);
    const archive = await archiveResponse.json() as { rows?: Array<{ message_id: string; original_body: string; sent_at: string; deleted_at: string; current_visibility_state: string }> };
    assert.deepEqual(archive.rows, [{ message_id: messageId, channel_slug: "global-chat", channel_name: "Global Chat", edited_body:null, reported_body:null, author_display_name: "Player", author_role_label: "Member", original_body: "Keep this for the safety archive", sent_at: archive.rows?.[0]?.sent_at, deleted_at: archive.rows?.[0]?.deleted_at, deletion_kind: "self_deleted", deleted_by_name: "Player", current_visibility_state: "deleted" }]);
    f.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id,channel_id,author_user_id,author_display_name,author_role_label,body,visibility_state)
      VALUES ('hidden-archive-message','dzn-global-chat','other','Other','Member','Hidden archive evidence','hidden')`).run();
    f.sqlite.prepare(`INSERT INTO dzn_comms_owner_message_archive
      (message_id,channel_id,author_user_id,author_display_name,author_role_label,original_body,sent_at,retained_until)
      VALUES ('hidden-archive-message','dzn-global-chat','other','Other','Member','Hidden archive evidence',CURRENT_TIMESTAMP,datetime('now','+30 days'))`).run();
    const hiddenArchiveResponse = await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive?filter=hidden&query=hidden%20archive", "owner-token"), f.env);
    assert.equal(hiddenArchiveResponse.status, 200);
    const hiddenArchive = await hiddenArchiveResponse.json() as { rows?: Array<{ message_id: string; sent_at: string; current_visibility_state: string }> };
    assert.deepEqual(hiddenArchive.rows, [{ message_id: "hidden-archive-message", channel_slug: "global-chat", channel_name: "Global Chat", edited_body:null, reported_body:null, author_display_name: "Other", author_role_label: "Member", original_body: "Hidden archive evidence", sent_at: hiddenArchive.rows?.[0]?.sent_at, deleted_at: null, deletion_kind: null, deleted_by_name: null, current_visibility_state: "hidden" }]);
    const visibleArchiveResponse = await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive?filter=visible&query=hidden%20archive", "owner-token"), f.env);
    assert.equal(visibleArchiveResponse.status, 200);
    assert.deepEqual((await visibleArchiveResponse.json() as { rows?: unknown[] }).rows, [], "Hidden content must not appear under the visible archive filter.");
    const archivedRowsBeforeRetention = f.count("dzn_comms_owner_message_archive");
    f.sqlite.prepare("UPDATE dzn_comms_owner_message_archive SET retained_until = '2026-01-01T00:00:00.000Z'").run();
    const retention = await runDznCommsRetention(f.env.DB, new Date("2026-09-24T12:00:00.000Z"));
    assert.equal(retention.ownerArchiveReportsResolved, 1, "Retention must resolve an open report before deleting its retained original.");
    assert.equal(f.sqlite.prepare("SELECT status FROM dzn_comms_reports WHERE message_id = ?").get(messageId)?.status, "resolved", "An expired self-deleted message must not leave an unevaluable open report behind.");
    assert.equal(retention.ownerArchiveRowsDeleted, archivedRowsBeforeRetention, "The retention runner must remove every expired original message archive.");
    assert.equal(f.count("dzn_comms_owner_message_archive"), 0);
  } finally { f.close(); }
}

async function testOwnerArchivePagination() {
  const f = await fixture();
  try {
    const insertMessage = f.sqlite.prepare(`INSERT INTO dzn_comms_messages
      (id,channel_id,author_user_id,author_display_name,author_role_label,body,visibility_state,created_at)
      VALUES (?,?,?,?,?,?,?,?)`);
    const insertArchive = f.sqlite.prepare(`INSERT INTO dzn_comms_owner_message_archive
      (message_id,channel_id,author_user_id,author_display_name,author_role_label,original_body,sent_at,retained_until)
      VALUES (?,?,?,?,?,?,?,?)`);
    for (let index = 0; index < 101; index += 1) {
      const id = `archive-page-${String(index).padStart(3, "0")}`;
      const sentAt = new Date(Date.UTC(2026, 8, 1, 0, index, 0)).toISOString();
      insertMessage.run(id, "dzn-global-chat", "player", "Player", "Member", `Archive page ${index}`, "visible", sentAt);
      insertArchive.run(id, "dzn-global-chat", "player", "Player", "Member", `Archive page ${index}`, sentAt, "2099-01-01T00:00:00.000Z");
    }
    const firstResponse = await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive?filter=visible&query=archive%20page", "owner-token"), f.env);
    assert.equal(firstResponse.status, 200);
    const first = await firstResponse.json() as { rows?: Array<{ message_id: string }>; page?: { has_more?: boolean; next_cursor?: string | null } };
    assert.equal(first.rows?.length, 50, "The archive must return a bounded first page.");
    assert.equal(first.page?.has_more, true);
    assert.equal(typeof first.page?.next_cursor, "string");
    const secondResponse = await handleDznCommsOwnerArchive(getRequest(`/api/owner/comms/archive?filter=visible&query=archive%20page&cursor=${encodeURIComponent(first.page?.next_cursor ?? "")}`, "owner-token"), f.env);
    assert.equal(secondResponse.status, 200);
    const second = await secondResponse.json() as { rows?: Array<{ message_id: string }>; page?: { has_more?: boolean; next_cursor?: string | null } };
    assert.equal(second.rows?.length, 50, "The continuation cursor must return the next stable page.");
    assert.equal(second.page?.has_more, true);
    const thirdResponse = await handleDznCommsOwnerArchive(getRequest(`/api/owner/comms/archive?filter=visible&query=archive%20page&cursor=${encodeURIComponent(second.page?.next_cursor ?? "")}`, "owner-token"), f.env);
    assert.equal(thirdResponse.status, 200);
    const third = await thirdResponse.json() as { rows?: Array<{ message_id: string }>; page?: { has_more?: boolean; next_cursor?: string | null } };
    assert.equal(third.rows?.length, 1, "The final archive page must expose retained records beyond the initial 100.");
    assert.equal(third.page?.has_more, false);
    assert.equal(third.page?.next_cursor, null);
    const returnedIds = [...(first.rows ?? []), ...(second.rows ?? []), ...(third.rows ?? [])].map((row) => row.message_id);
    assert.equal(new Set(returnedIds).size, 101, "Archive cursor pages must not duplicate or omit matching records.");
    assert.equal((await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive?cursor=not-a-valid-cursor", "owner-token"), f.env)).status, 400, "Malformed archive cursors must be rejected.");
  } finally { f.close(); }
}

async function testOwnerArchiveRequiresRetention() {
  const f = await fixture();
  try {
    f.env.DZN_COMMS_RETENTION_ENABLED = "false";
    const sent = await handleDznCommsSend(request("/api/comms/messages", "player-token", {
      channelSlug: "global-chat", clientRequestId: "archive-without-retention-01", body: "Visible without archive retention",
    }), f.env);
    assert.equal(sent.status, 201);
    assert.equal(f.count("dzn_comms_owner_message_archive"), 0, "The owner archive must not retain message bodies while its retention safeguard is disabled.");
    const messageId = (await payload(sent)).message_id!;
    assert.equal((await handleDznCommsSelfDelete(deleteRequest(`/api/comms/messages/${messageId}`, "player-token"), f.env, messageId)).status, 404);
    assert.equal((await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive", "owner-token"), f.env)).status, 404);
    const queue = await handleDznCommsModeration(getRequest("/api/owner/comms/moderate", "owner-token"), f.env);
    assert.equal((await queue.json() as { archive_available?: boolean }).archive_available, false, "The moderation UI must not promise archive retention when it is unavailable.");
  } finally {
    f.close();
  }
}

function testOwnerArchiveUiRejectsStaleSearches() {
  const source = readFileSync("components/owner/dzn-comms-moderation-page.tsx", "utf8");
  assert.match(source, /new AbortController\(\)/, "A new archive request must cancel the superseded request.");
  assert.match(source, /archiveAbortController\.current\?\.abort\(\)/, "Archive filter changes must abort an in-flight older search.");
  assert.match(source, /archiveAbortController\.current !== controller/, "Only the latest archive response may update the owner workspace.");
  assert.match(source, /if \(!append\) \{\s*setArchive\(\[\]\);\s*setArchiveNextCursor\(null\);\s*setArchiveError\(null\);\s*\}/, "A new filter or search must clear the prior archive page and cursor while it refreshes.");
  assert.match(source, /setArchiveError\("The message archive could not be refreshed\. Try again\."\)/, "A failed latest archive request must be shown to the owner instead of becoming an unhandled rejection.");
  assert.match(source, /response\.status === 401 \|\| response\.status === 403/, "Unauthorized archive responses must be shown explicitly instead of looking like an empty search.");
  assert.match(source, /archive\.length === 0 \? \(archiveError \? null : <p/, "An archive refresh failure must not render as a false no-results state.");
}

function testPrivateLedgerMigrationRuntime() {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(`PRAGMA foreign_keys = ON;
      CREATE TABLE users (id TEXT PRIMARY KEY, discord_id TEXT NOT NULL UNIQUE, username TEXT, avatar TEXT);
      INSERT INTO users VALUES ('legacy-player','100','Legacy Player',NULL);`);
    sqlite.exec(readFileSync("migrations/0065_dzn_comms_read_history.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0071_dzn_comms_live_moderation.sql", "utf8"));
    sqlite.exec(`INSERT INTO dzn_comms_send_receipts
        (id,actor_user_id,channel_id,client_request_id,body_hash,decision,response_status,expires_at)
        VALUES ('legacy-receipt','legacy-player','dzn-global-chat','legacy-request','hash','block',422,datetime('now','-1 day'));
      INSERT INTO dzn_comms_send_slots (actor_user_id,minute_bucket,slot,accepted_at)
        VALUES ('legacy-player','2026-09-24T12:00',1,'2026-09-24T12:00:00.000Z');
      INSERT INTO dzn_comms_attempt_slots (actor_user_id,minute_bucket,slot)
        VALUES ('legacy-player','2026-09-24T12:00',1), ('legacy-player','2026-09-24T12:00',2);`);
    sqlite.exec(readFileSync("migrations/0072_dzn_comms_private_rate_ledgers.sql", "utf8"));
    const receiptColumns = new Set(sqlite.prepare("PRAGMA table_info(dzn_comms_send_receipts)").all().map((row) => String(row.name)));
    const slotColumns = new Set(sqlite.prepare("PRAGMA table_info(dzn_comms_send_slots)").all().map((row) => String(row.name)));
    const attemptColumns = new Set(sqlite.prepare("PRAGMA table_info(dzn_comms_attempt_slots)").all().map((row) => String(row.name)));
    assert.equal(receiptColumns.has("actor_user_id"), false, "The upgraded receipt ledger must drop the raw account ID column.");
    assert.equal(slotColumns.has("actor_user_id"), false, "The upgraded accepted-send ledger must drop the raw account ID column.");
    assert.equal(attemptColumns.has("actor_user_id"), false, "The upgraded attempt ledger must drop the raw account ID column.");
    const receipt = sqlite.prepare("SELECT actor_receipt_key FROM dzn_comms_send_receipts WHERE id = 'legacy-receipt'").get();
    const slot = sqlite.prepare("SELECT actor_rate_key FROM dzn_comms_send_slots").get();
    const attempts = sqlite.prepare("SELECT actor_attempt_key FROM dzn_comms_attempt_slots ORDER BY slot").all();
    assert.match(String(receipt?.actor_receipt_key), /^[a-f0-9]{64}$/);
    assert.match(String(slot?.actor_rate_key), /^[a-f0-9]{64}$/);
    assert.equal(attempts.length, 2);
    assert.match(String(attempts[0]?.actor_attempt_key), /^[a-f0-9]{64}$/);
    assert.equal(attempts[0]?.actor_attempt_key, attempts[1]?.actor_attempt_key, "Migration must preserve one actor's existing attempt quota grouping.");
    assert.equal(sqlite.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally { sqlite.close(); }
}

function testPrivateLedgerMigrationRejectsUnexpiredReceipts() {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(`PRAGMA foreign_keys = ON;
      CREATE TABLE users (id TEXT PRIMARY KEY, discord_id TEXT NOT NULL UNIQUE, username TEXT, avatar TEXT);
      INSERT INTO users VALUES ('replay-player','100','Replay Player',NULL);`);
    sqlite.exec(readFileSync("migrations/0065_dzn_comms_read_history.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0071_dzn_comms_live_moderation.sql", "utf8"));
    sqlite.exec(`INSERT INTO dzn_comms_send_receipts
        (id,actor_user_id,channel_id,client_request_id,body_hash,decision,response_status,expires_at)
        VALUES ('active-receipt','replay-player','dzn-global-chat','replay-request','hash','allow',201,datetime('now','+1 day'));`);
    assert.throws(
      () => sqlite.exec(readFileSync("migrations/0072_dzn_comms_private_rate_ledgers.sql", "utf8")),
      /constraint failed/i,
      "The privacy migration must fail closed while a legacy replay or conflict decision is still valid.",
    );
    const receiptColumns = new Set(sqlite.prepare("PRAGMA table_info(dzn_comms_send_receipts)").all().map((row) => String(row.name)));
    assert.equal(receiptColumns.has("actor_user_id"), true, "The receipt guard must fail before rebuilding the legacy ledger.");
    assert.equal(receiptColumns.has("actor_receipt_key"), false);
    assert.equal(sqlite.prepare("SELECT count(*) AS total FROM dzn_comms_send_receipts WHERE id = 'active-receipt'").get()?.total, 1, "A guarded cutover must preserve the reachable legacy receipt.");
  } finally {
    sqlite.close();
  }
}

function testPrivateLedgerMigrationRejectsActiveQuotas() {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(`PRAGMA foreign_keys = ON;
      CREATE TABLE users (id TEXT PRIMARY KEY, discord_id TEXT NOT NULL UNIQUE, username TEXT, avatar TEXT);
      INSERT INTO users VALUES ('active-player','100','Active Player',NULL);`);
    sqlite.exec(readFileSync("migrations/0065_dzn_comms_read_history.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0071_dzn_comms_live_moderation.sql", "utf8"));
    sqlite.exec(`INSERT INTO dzn_comms_attempt_slots (actor_user_id,minute_bucket,slot)
        VALUES ('active-player',strftime('%Y-%m-%dT%H:%M','now'),1);
      INSERT INTO dzn_comms_send_slots (actor_user_id,minute_bucket,slot,accepted_at)
        VALUES ('active-player',strftime('%Y-%m-%dT%H:%M','now'),1,CURRENT_TIMESTAMP);`);
    assert.throws(
      () => sqlite.exec(readFileSync("migrations/0072_dzn_comms_private_rate_ledgers.sql", "utf8")),
      /constraint failed/i,
      "The privacy migration must fail closed while legacy quotas are still enforceable.",
    );
    const attemptColumns = new Set(sqlite.prepare("PRAGMA table_info(dzn_comms_attempt_slots)").all().map((row) => String(row.name)));
    assert.equal(attemptColumns.has("actor_user_id"), true, "A guarded failure must happen before rebuilding the legacy ledger.");
    assert.equal(attemptColumns.has("actor_attempt_key"), false);
  } finally {
    sqlite.close();
  }
}

function testAutomaticLanguageFilter() {
  assert.equal(moderateDznCommsBody("A friendly patrol report").decision, "allow");
  assert.deepEqual(moderateDznCommsBody("Damn"), { decision: "allow", code: "MESSAGE_ALLOWED", body: "Damn" }, "Everyday mild language must not be blocked.");
  for (const body of ["bloody hell", "This is crap", "Bollocks, that was close", "Bugger, I missed the shot", "I was pissed after the raid"]) {
    assert.equal(moderateDznCommsBody(body).decision, "allow", `Everyday mild wording must stay allowed: ${body}`);
  }
  for (const body of ["piss off", "sod off", "bugger off", "you're talking bollocks"]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `Targeted mild abuse must stay blocked: ${body}`);
  }
  assert.equal(moderateDznCommsBody("Read the rules at https://dayz-network.com/terms").decision, "allow", "First-party DZN links remain usable.");
  for (const link of ["example.xyz/test", "example.co.uk", "example.fr", "example.today", "https://dayz-network.com.example.com", "fake.pages.dev"]) {
    assert.equal(moderateDznCommsBody(link).code, "EXTERNAL_LINK_BLOCKED");
  }
  assert.equal(moderateDznCommsBody("Join 192.168.0.1:2302 on version 1.26").decision, "allow", "Numeric game server addresses and version numbers remain usable.");
  assert.equal(moderateDznCommsBody("Preview the site at https://dzn-network.pages.dev").decision, "allow", "DZN's Pages preview alias remains usable.");
  assert.deepEqual(moderateDznCommsBody("Check this out: https://example.com/news"), { decision: "block", code: "EXTERNAL_LINK_BLOCKED", body: "" }, "External links must be blocked before a user can redirect chat members.");
  assert.deepEqual(moderateDznCommsBody("Join us at discord.gg/example"), { decision: "block", code: "EXTERNAL_LINK_BLOCKED", body: "" }, "Discord invite links remain blocked.");
  assert.deepEqual(moderateDznCommsBody("Email me at player@example.com"), { decision: "block", code: "PERSONAL_INFO_BLOCKED", body: "" }, "Email addresses must not be posted in chat.");
  assert.deepEqual(moderateDznCommsBody("Call me on 07123 456789"), { decision: "block", code: "PERSONAL_INFO_BLOCKED", body: "" }, "UK phone numbers must not be posted in chat.");
  assert.equal(moderateDznCommsBody("Server is 193.12.15.21:2302").decision, "allow", "A public game server address must not be mistaken for a phone number.");
  assert.deepEqual(moderateDznCommsBody("password: hunter2-secret"), { decision: "block", code: "SECRET_DETECTED", body: "" }, "Labeled credentials must be blocked without storing their text.");
  assert.equal(safeDznCommsDisplayName("Damn"), "Damn", "Mild language in a chat name should remain intact.");
  assert.equal(safeDznCommsDisplayName("f.u.c.k"), "DZN Player", "Unsafe display names must be replaced with a neutral label.");
  assert.equal(moderateDznCommsBody("Sorry about that.", { recentBodies: ["fuck"] }).decision, "allow", "A past blocked word must not keep blocking later harmless messages.");
  assert.equal(moderateDznCommsBody("ck", { recentBodies: ["f", "u"] }).decision, "block", "Check all three fragments in order.");
  assert.equal(moderateDznCommsBody("pussy", { recentBodies: ["you", "are a"] }).decision, "block", "Check a directed insult spread over three messages.");
  assert.equal(moderateDznCommsBody("Thanks for the help.", { recentBodies: ["fu", "ck"] }).decision, "allow", "A match confined to older fragments cannot block new text.");
  assert.equal(moderateDznCommsBody("uck", { recentBodies: ["f", "back at spawn"] }).decision, "allow", "Do not join fragments across an intervening message.");
  assert.equal(moderateDznCommsBody("Gay pride event details are available in the DZN Updates feed.").decision, "allow", "Identity terms must not be treated as abuse without a hostile context.");
  assert.equal(moderateDznCommsBody("Your gay teammate is welcome.").decision, "allow", "Possessive identity references must not be treated as abuse without hostile context.");
  assert.equal(moderateDznCommsBody("Lesbian, gay, bi, trans and queer members are welcome here.").decision, "allow", "Neutral identity and inclusion language must remain allowed.");
  assert.equal(moderateDznCommsBody("gayhead").decision, "block", "Compound identity harassment must be rejected.");
  assert.equal(moderateDznCommsBody("g@y-head").decision, "block", "Leetspeak and punctuation must not bypass compound identity harassment checks.");
  assert.equal(moderateDznCommsBody("I am a gay boy.").decision, "allow", "Neutral identity references must not be treated as compound harassment.");
  assert.equal(moderateDznCommsBody("ginger knob").decision, "block", "Targeted compound harassment must be rejected.");
  assert.equal(moderateDznCommsBody("Dick is joining the squad.").decision, "allow", "A player name must not be treated as profanity without hostile context.");
  assert.equal(moderateDznCommsBody("Dick, move left.").decision, "allow", "An in-game instruction to a player must not be treated as an insult.");
  assert.equal(moderateDznCommsBody("Cock the rifle before entering.").decision, "allow", "A weapon-handling instruction must not be treated as sexual harassment.");
  assert.equal(moderateDznCommsBody("Homo sapiens is our species.").decision, "allow", "A biological reference must not be treated as identity abuse.");
  assert.equal(moderateDznCommsBody("Pussy willow is a plant.").decision, "allow", "A plant name must not be treated as profanity.");
  assert.equal(moderateDznCommsBody("She explained that como estas means how are you.").decision, "allow", "An English explanation of a foreign phrase must remain allowed.");
  assert.equal(moderateDznCommsBody("Use por favor when asking politely.").decision, "allow", "An English usage explanation must remain allowed.");
  assert.equal(moderateDznCommsBody("She explained that Привет means hello.").decision, "allow", "An English explanation of a native-script phrase must remain allowed.");
  assert.equal(moderateDznCommsBody("hola amigos word").decision, "block", "A foreign-language post must not bypass the filter by appending an English keyword.");
  assert.deepEqual(moderateDznCommsBody("hola amigos"), { decision: "allow", code: "MESSAGE_TRANSLATED", body: "Hello, friends." }, "A supported phrase must be converted to English before it is retained.");
  assert.deepEqual(moderateDznCommsBody("Bonjour tout le monde!"), { decision: "allow", code: "MESSAGE_TRANSLATED", body: "Hello, everyone." }, "Punctuation must not prevent a supported phrase from being converted.");
  assert.deepEqual(moderateDznCommsBody("hola."), { decision: "allow", code: "MESSAGE_TRANSLATED", body: "Hello." }, "Terminal punctuation must not prevent a supported phrase from being converted.");
  assert.deepEqual(moderateDznCommsBody("szia"), { decision: "allow", code: "MESSAGE_TRANSLATED", body: "Hello." }, "Supported short foreign greetings must be converted before they are retained.");
  assert.deepEqual(moderateDznCommsBody("hogy vagy?"), { decision: "allow", code: "MESSAGE_TRANSLATED", body: "How are you?" }, "Supported Hungarian phrases must be converted before they are retained.");
  assert.equal(moderateDznCommsBody("h.o.m.o").decision, "block", "Punctuation must not bypass the identity-abuse filter.");
  assert.equal(moderateDznCommsBody("Homo sapiens f.u.c.k you").decision, "block", "A benign biological reference must not disable the rest of the safety filter.");
  const filtered = moderateDznCommsBody("This is bullshit");
  assert.deepEqual(filtered, { decision: "block", code: "LANGUAGE_FILTERED", body: "" });
  assert.equal(moderateDznCommsBody("What the f.u.c.k happened?").decision, "block", "Punctuation must not bypass the language filter.");
  assert.equal(moderateDznCommsBody("He keeps f.u.c.king about.").decision, "block", "Obfuscated profanity suffixes must not bypass the language filter.");
  for (const body of ["f.u.c.ki.n.g", "f.u.c.ke.r", "s.h.i.t.t.y", "s.h.i.th.e.a.d"]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `Separated profanity suffixes must not bypass the language filter: ${body}`);
  }
  for (const body of [
    "a.r.s.e.h.o.l.e",
    "b.a.s.t.a.r.d",
    "b.i.t.c.h",
    "b.u.l.l.s.h.1.t",
    "c.u.n.t",
    "d.i.c.k.h.e.a.d",
    "f.u.c.k",
    "m.o.t.h.e.r.f.u.c.k.e.r",
    "p.r.i.c.k",
    "s.h.i.t",
    "w.a.n.k.e.r",
    "f.a.g.g.o.t",
    "c.l.i.t",
    "c.o.c.k",
  ]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `Separated profanity must not bypass the language filter: ${body}`);
  }
  for (const body of ["_f_u_c_k_", "__b.i.t.c.h__"]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `Underscore-wrapped profanity must not bypass the language filter: ${body}`);
  }
  assert.equal(moderateDznCommsBody("s h 1 t happens").decision, "block", "Spaced leetspeak must not bypass the language filter.");
  assert.equal(moderateDznCommsBody("This is s.h.i.tty weather.").decision, "block", "Obfuscated profanity suffixes must not bypass the language filter.");
  for (const body of [
    "your gay",
    "your gay.",
    "your ay",
    "ur g@y",
    "you're a dick",
    "you are a dick",
    "ur a dick",
    "u r a dick",
    "That's a dick move",
    "you're a pussy",
    "you are a pussy",
    "ur a pussy",
    "you're a homo",
    "you are gay",
    "you're gay",
    "ur a faggot",
    "suck your mum",
    "suck your mums left clit",
    "nice cock",
    "what an asshole",
    "f.u.c.k off",
  ]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `Abusive language must not be accepted: ${body}`);
  }
  for (const body of ["nigger", "n1gger", "n.i.g.g.e.r", "n\u200bi\u200bg\u200bg\u200be\u200br", "nigga", "n1gga"]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `High-severity hate speech must not bypass safety controls: ${body}`);
  }
  for (const body of ["hola amigos please help", "bonjour je ne parle pas anglais", "ciao come stai oggi", "Hallo wie geht es dir heute", "privet drug pomogi", "Привет", "no hablo ingles", "je suis nouveau", "ich bin neu", "ola preciso de ajuda", "jak sie masz", "merhaba arkadaslar", "xin chao ban", "konnichiwa minna", "terima kasih semua", "kumusta kayo"]) {
    const result = moderateDznCommsBody(body);
    assert.deepEqual(result, { decision: "block", code: "ENGLISH_ONLY", body: "" }, `English-only policy must reject: ${body}`);
  }
  for (const body of ["mierda", "scheisse", "scheiße", "SCHEIẞE", "vaffanculo", "kurwa", "blyat", "hijo de puta", "puto", "gilipollas", "hurensohn", "chutiya", "siktir", "madarchod", "ssibal"]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `Common multilingual abuse must not be accepted: ${body}`);
  }
  for (const body of ["baitola", "buzerant", "ciota", "frocio", "frocia", "ibne", "joto", "marica", "maricón", "pédé", "pidoras", "poponar", "ricchione", "schwuchtel", "viado"]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `Direct homophobic abuse must not be accepted: ${body}`);
  }
  for (const body of ["m.a.r.i.c.o.n", "mar1con", "m@ricon", "p1dor", "vi4do", "s c h w u c h t e l", "p\u200be\u200bd\u200be", "r-i-c-c-h-i-o-n-e"]) {
    assert.equal(moderateDznCommsBody(body).decision, "block", `Obfuscated homophobic abuse must not be accepted: ${body}`);
  }
  assert.equal(moderateDznCommsBody("Scunthorpe convoy is online").decision, "allow", "Ordinary words must not become false positives.");
  assert.equal(moderateDznCommsBody("Take cover behind the privet hedge.").decision, "allow", "Ambiguous English words must not trigger the English-only filter.");
  assert.equal(moderateDznCommsBody("The report is filed with comment CA.").decision, "allow", "Ambiguous English abbreviations must not trigger the English-only filter.");
  assert.equal(moderateDznCommsBody("She signed off with ciao.").decision, "allow", "Borrowed greeting words inside English sentences must not trigger the English-only filter.");
  assert.equal(moderateDznCommsBody("She explained that hola means hello.").decision, "allow", "Greeting words inside an English sentence must not trigger the English-only filter.");
  assert.equal(moderateDznCommsBody("The cafe is named Bonsoir.").decision, "allow", "A borrowed greeting used as a name must not trigger the English-only filter.");
  assert.equal(moderateDznCommsBody("uck you", { recentBodies: ["f"] }).decision, "block", "Cross-message character splitting must not bypass the safety filter.");
  assert.equal(moderateDznCommsBody("uck you", { recentBodies: ["fuck ending in f"] }).decision, "block", "A prior profanity must not hide a new cross-message split attempt.");
  assert.equal(moderateDznCommsBody("yourself", { recentBodies: ["kill"] }).decision, "timeout", "A severe threat split across messages must still trigger the short timeout.");
  assert.equal(moderateDznCommsBody("vagy", { recentBodies: ["hogy"] }).decision, "block", "Cross-message foreign-language phrases must not bypass English-only enforcement.");
  assert.equal(moderateDznCommsBody("Thanks for the help.", { recentBodies: ["She explained that hola amigos means hello."] }).decision, "allow", "An earlier English explanation of a foreign phrase must not block a later English message.");
  assert.equal(moderateDznCommsBody("Please kill yourself").decision, "timeout", "Severe abuse remains the stricter timeout path.");
  assert.deepEqual(
    moderateDznCommsBody("kill yourself Привет"),
    { decision: "timeout", code: "SAFETY_TIMEOUT", body: "" },
    "Severe abuse must retain its timeout decision when language markers are also present.",
  );
}

async function testRecentModerationContextQueryPlan() {
  const f = await fixture();
  try {
    const plan = f.sqlite.prepare(`EXPLAIN QUERY PLAN SELECT body
      FROM dzn_comms_messages
      WHERE channel_id = ? AND author_user_id = ? AND visibility_state = 'visible'
        AND created_at >= datetime('now', '-10 minutes')
      ORDER BY created_at DESC
      LIMIT 2`).all("dzn-global-chat", "player");
    const details = plan.map((row) => String(row.detail ?? "")).join("\n");
    assert.match(details, /idx_dzn_comms_messages_visibility.*created_at>\?/i, "Recent-message moderation must use the time-ordered visible-message index.");
    assert.doesNotMatch(details, /temp b-tree/i, "Recent-message moderation must not sort retained history outside the index.");
  } finally {
    f.close();
  }
}

async function testConversations() {
  const f = await fixture();
  try {
    f.sqlite.exec("UPDATE users SET username='ich_bin' WHERE id='player'");
    f.sqlite.exec(`INSERT INTO dzn_comms_messages(id,channel_id,author_user_id,author_display_name,body,expires_at)
      VALUES ('public-other','dzn-global-chat','other','Other','Hi',datetime('now','+1 day')),
             ('public-owner','dzn-global-chat','owner','Owner','Hey',datetime('now','+1 day'))`);
    const path = "/api/comms/conversations";
    const post = (token:string, body:unknown) => handleConversations(request(path,token,body),f.env);
    const get = (token:string) => handleConversations(getRequest(path,token),f.env);
    const create = {action:"create", name:"", recipients:["public-other"]};
    assert.equal((await handleConversations(getRequest(path,null),f.env)).status,401);
    assert.equal((await handleConversations(request(path,"player-token",create,"https://example.com"),f.env)).status,403);
    assert.equal((await handleConversations(getRequest(path,"player-token"),{...f.env,DZN_COMMS_PRIVATE_GROUPS_ENABLED:"false"})).status,404);
    const {slug} = await (await post("player-token",create)).json() as {slug:string};
    assert.match(slug,/^dm-/);
    assert.equal((await post("owner-token",{action:"accept",slug})).status,404);
    const send = (user:string, channelSlug:string, body:string, extras:object={}) =>
      handleDznCommsSend(request("/api/comms/messages",user,{channelSlug,body,clientRequestId:crypto.randomUUID(),...extras}),f.env);
    assert.notEqual((await send("other-token",slug,"Not yet")).status,201);
    assert.equal((await send("player-token",slug,"Meet at camp")).status,201);
    const mid = String(f.sqlite.prepare("SELECT id FROM dzn_comms_messages WHERE body='Meet at camp'").get()?.id);
    const invite = await (await get("other-token")).text();
    assert.ok(invite.includes(slug) && !invite.includes(mid) && !invite.includes("Meet at camp"));
    assert.ok(!(await (await get("owner-token")).text()).includes(slug));
    assert.equal((await post("other-token",{action:"accept",slug})).status,200);
    assert.equal((await post("other-token",{action:"accept",slug})).status,404);
    assert.ok((await (await get("other-token")).text()).includes(mid));
    const edit = (token:string,body:string) => handleDznCommsSelfDelete(new Request(request(path,token,{body}),{method:"PATCH"}),f.env,mid);
    assert.equal((await edit("other-token","Changed")).status,404);
    assert.equal((await edit("player-token","discord.gg/invite")).status,400);
    assert.equal((await edit("player-token","Meet at base")).status,200);
    assert.equal((await send("owner-token","global-chat","Meet at base",{forwardFrom:mid})).status,404);
    assert.equal((await send("other-token","global-chat","Coming",{replyTo:mid})).status,404);
    assert.equal((await send("other-token",slug,"Coming",{replyTo:mid})).status,201);
    assert.equal(f.sqlite.prepare("SELECT source_label FROM dzn_comms_messages WHERE body='Coming'").get()?.source_label,"reply:"+mid);
    f.sqlite.exec("UPDATE dzn_comms_send_slots SET accepted_at=datetime('now','-1 minute')");
    assert.equal((await send("other-token","global-chat","Changed",{forwardFrom:mid})).status,404);
    assert.equal((await send("other-token","global-chat","Meet at base",{forwardFrom:mid})).status,201);
    assert.equal((await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive","owner-token"),f.env)).status,400);
    const report = await handleDznCommsReport(request("/api/comms/reports","other-token",{messageId:mid,reason:"other"}),f.env);
    assert.equal(report.status,202);
    assert.equal((await edit("player-token","Replacement message")).status,200);
    const queueBody = async () => {
      const res=await handleDznCommsModeration(getRequest("/api/owner/comms/moderate","owner-token"),f.env);
      return (await res.json() as {reports:Array<{message_id:string;body:string}>}).reports.find(row=>row.message_id===mid)?.body;
    };
    assert.equal(await queueBody(),"Meet at base");
    assert.equal((await handleDznCommsSelfDelete(deleteRequest("/api/comms/messages/"+mid,"player-token"),f.env,mid)).status,200);
    assert.equal(await queueBody(),"Meet at base");
    const search = await handleDznCommsOwnerArchive(getRequest("/api/owner/comms/archive?query="+slug,"owner-token"),f.env);
    const results = await search.text();
    assert.ok(results.includes("Meet at camp") && results.includes("Meet at base") && results.includes("Coming"));
    assert.equal((await post("other-token",{action:"leave",slug})).status,200);
    assert.ok(!(await (await get("other-token")).text()).includes(mid));
    assert.equal((await send("other-token","global-chat","Meet at base",{forwardFrom:mid})).status,404);
    const group = await (await post("player-token",{...create,name:"Camp",recipients:["public-other","public-owner"]})).json() as {slug:string};
    assert.match(group.slug,/^group-/);
    assert.equal((await post("owner-token",{action:"decline",slug:group.slug})).status,200);
    assert.equal((await post("owner-token",{action:"accept",slug:group.slug})).status,404);
    assert.equal((await post("other-token",{action:"accept",slug:group.slug})).status,200);
    const roster=async(token:string,channel=group.slug)=>handleConversations(getRequest(path+"?members="+channel,token),f.env);
    const people=async(token:string)=> (await (await roster(token)).json() as {roster:{role:string;name:string;key:string;self:boolean}[]}).roster;
    const change=(action:string,target?:string)=>({slug:group.slug,action,target});
    assert.equal((await roster("other-token",slug)).status,404);
    assert.equal((await roster("owner-token")).status,404,"Platform owner cannot use member tools without joining");
    assert.equal((await post("other-token",{...change("rename"),name:"Oops"})).status,404);
    assert.equal((await post("player-token",{...change("rename"),name:"discord.gg/test"})).status,400);
    assert.equal((await post("player-token",{...change("rename"),name:"North squad"})).status,200);
    assert.equal((await post("player-token",change("leave"))).status,409);
    const target=(await people("player-token")).find(person=>!person.self)!;
    assert.equal(target.role,"member");
    assert.equal((await post("player-token",change("promote",target.key))).status,200);
    assert.equal((await people("other-token")).find(p=>p.self)?.role,"moderator");
    assert.equal((await post("other-token",change("remove",(await people("player-token")).find(p=>p.self)?.key))).status,404);
    assert.equal((await post("player-token",change("demote",target.key))).status,200);
    const add={...change("invite"),recipients:["public-owner"]};
    assert.equal((await post("player-token",add)).status,409,"Decline enforces cooldown");
    f.sqlite.exec("UPDATE dzn_comms_invitations SET created_at=datetime('now','-8 days') WHERE state='declined'");
    assert.equal((await post("other-token",add)).status,404);
    assert.equal((await post("player-token",add)).status,200);
    assert.equal((await people("other-token")).length,2);
    const pending=(await people("player-token")).find(p=>p.role==="pending")!;
    assert.equal((await post("player-token",change("cancel",pending.key))).status,200);
    assert.equal((await post("owner-token",change("accept"))).status,404);
    assert.equal((await post("player-token",change("transfer",target.key))).status,200);
    assert.equal((await people("other-token")).find(p=>p.self)?.role,"owner");
    assert.equal((await post("player-token",change("remove",target.key))).status,404);
    assert.equal((await post("other-token",change("remove",(await people("player-token")).find(p=>p.self)?.key))).status,200);
    assert.equal((await roster("player-token")).status,404);
    assert.ok(!(await (await get("player-token")).text()).includes(group.slug));
    assert.equal((await post("other-token",change("leave"))).status,200);
    await runDznCommsRetention(f.env.DB,new Date(Date.now()+31*86400000));
    assert.equal(f.count("dzn_comms_invitations"),0);
    assert.equal(f.count("dzn_comms_report_snapshots"),0);
    assert.equal(f.count("dzn_comms_owner_message_archive"),0);
  } finally { f.close(); }
}

async function testMentions() {
  const draft = "Sick Website @Wa today";
  const range = activeTag(draft, 16)!;
  assert.deepEqual(suggestedNames(["w.a.r.lord.", "Other", "W.A.R.LORD.", "everyone"], range.query, []), ["w.a.r.lord."]);
  assert.deepEqual(insertTag(draft, range.start, range.end, "w.a.r.lord."), {text:"Sick Website @w.a.r.lord. today",caret:26});
  assert.deepEqual(chatTags("user@domain.com https://test/@name"), []);
  assert.equal(activeTag("user@domain", 11), null);
  assert.equal(chatTags("Hey @w.a.r.lord.!")[0].name, "w.a.r.lord.");
  for (const body of ["@everyone", "@HERE.", "@all", "＠channel", "<@&12345>", "@one @two @three", "@two @TWO", "@eve\u200bryone"]) {
    assert.ok(tagProblem(body), body);
  }
  const f=await fixture();
  try {
    const {sqlite,env}=f;
    sqlite.exec(`UPDATE users SET username='w.a.r.lord.' WHERE id='other';
      INSERT INTO users (id,discord_id,username) VALUES ('third','701','Scout'),('fourth','702','Fox');
      INSERT INTO dzn_comms_messages(id,channel_id,author_user_id,author_display_name,body,expires_at) VALUES
        ('speaker','dzn-global-chat','other','w.a.r.lord.','Hello',datetime('now','+1 day')),
        ('speaker2','dzn-global-chat','owner','Owner','Hello',datetime('now','+1 day')),
        ('speaker3','dzn-global-chat','third','Scout','Hello',datetime('now','+1 day')),
        ('speaker4','dzn-global-chat','fourth','Fox','Hello',datetime('now','+1 day'));
      INSERT INTO dzn_comms_channels(id,slug,kind,name,visibility,is_readable)
        VALUES ('private','crew','private_group','Crew','private_group',1);
      INSERT INTO dzn_comms_private_group_members(channel_id,user_id,role,membership_state)
        VALUES ('private','player','owner','active'),('private','other','member','active'),('private','third','member','blocked');`);
    const send=(body:string,channelSlug="global-chat",clientRequestId:string=crypto.randomUUID(),extras:object={})=>
      handleDznCommsSend(request("/api/comms/messages","player-token",{channelSlug,clientRequestId,body,...extras}),env);
    const advance=()=>sqlite.exec("UPDATE dzn_comms_send_slots SET accepted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 seconds')");
    const inbox=async(token:string)=>(await (await handleConversations(getRequest("/api/comms/conversations",token),env)).json() as
      {rooms:{slug:string;mention:number;latest_tag:string|null}[]}).rooms.find(r=>r.slug==="global-chat")!;
    for (const name of ["@everyone","@here","@Owner @owner","@Scout @Fox @Owner","@w.a.r","@Nobody"]) {
      assert.equal((await send(name)).status,400,name);
    }
    assert.equal((await send("@Scout","crew")).status,400,"Blocked group members cannot be tagged.");
    assert.equal((await send("@Owner","crew")).status,400,"A public contact is not a private member.");
    f.beforeBatch(()=>sqlite.exec("UPDATE dzn_comms_private_group_members SET membership_state='removed' WHERE user_id='other'"));
    assert.equal((await send("@w.a.r.lord.","crew")).status,400,"Revalidate the recipient at commit.");
    assert.equal(f.count("dzn_comms_send_slots"),0);
    sqlite.exec("UPDATE dzn_comms_private_group_members SET membership_state='active' WHERE user_id='other'");
    const id=crypto.randomUUID();
    const body="Sick Website @W.a.r.lord.";
    const first=await send(body,"global-chat",id);
    const result=await payload(first);
    assert.equal(first.status,201,JSON.stringify(result));
    assert.equal((await payload(await send(body,"global-chat",id))).replayed,true);
    assert.equal(f.count("dzn_comms_mentions"),1);
    assert.equal((await inbox("other-token")).latest_tag,result.message_id);
    assert.equal((await inbox("owner-token")).latest_tag,null);
    const path="/api/comms/messages/"+result.message_id;
    const edit=(value:string)=>handleDznCommsSelfDelete(new Request(request(path,"player-token",{body:value}),{method:"PATCH"}),env,result.message_id!);
    assert.equal((await edit("Hello @Owner")).status,400);
    assert.equal((await edit("Welcome @w.a.r.lord.")).status,200);
    advance();
    assert.equal((await send("Ping @w.a.r.lord.","crew")).status,429,"Pair cooldown spans rooms.");
    assert.equal((await handleDznCommsSelfDelete(deleteRequest(path,"player-token"),env,result.message_id!)).status,200);
    assert.equal(f.count("dzn_comms_mentions"),0);
    assert.equal((await send("Again @w.a.r.lord.")).status,429,"Deletion must not reset the cooldown.");
    assert.equal((await send("Hello @Scout @Owner")).status,201);
    advance();
    assert.equal((await send("Welcome @Fox")).status,429,"Sliding cap counts recipients, not sends.");
    assert.equal(f.count("dzn_comms_mentions"),2,"A rejected batch leaves no recipient links.");
    assert.equal((await send("We can still chat")).status,201);
    sqlite.exec("UPDATE dzn_comms_send_slots SET accepted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-61 seconds'),minute_bucket=strftime('%Y-%m-%dT%H:%M','now','-61 seconds')");
    const privateSend=await payload(await send("Nice @w.a.r.lord.","crew"));
    assert.ok(privateSend.message_id);
    advance();
    assert.equal((await send("Nice @w.a.r.lord.","global-chat",crypto.randomUUID(),{forwardFrom:privateSend.message_id})).status,201);
    assert.equal(f.count("dzn_comms_mentions"),3,"Forwarded text never creates a second notification.");
    assert.equal((await inbox("other-token")).latest_tag,null);
    assert.equal((await inbox("other-token")).mention,0);
    sqlite.exec("UPDATE dzn_comms_messages SET visibility_state='hidden' WHERE body LIKE 'Hello @%'");
    assert.equal(f.count("dzn_comms_mentions"),1);
  } finally { f.close(); }
}

async function testMentionAlerts() {
  const {sqlite,env,close}=await fixture();
  try {
    for (const migration of ["0062_player_profile_privacy_preferences","0063_player_public_profiles","0076_public_profile_discord_identity_consent"]) {
      sqlite.exec(readFileSync("migrations/"+migration+".sql","utf8"));
    }
    sqlite.exec(`INSERT INTO dzn_comms_channels(id,slug,kind,name,visibility,is_readable)
        VALUES('team','squad-room','private_group','Squad','private_group',1);
      INSERT INTO dzn_comms_private_group_members(channel_id,user_id) VALUES('team','player');
      INSERT INTO dzn_comms_messages(id,channel_id,author_user_id,author_display_name,body,created_at,expires_at) VALUES
        ('public-tag','dzn-global-chat','other','Other','Hello @Player','2026-12-28 10:00:00',datetime('now','+1 day')),
        ('private-tag','team','other','Other','Hello @Player','2026-12-28 11:00:00',datetime('now','+1 day'));
      INSERT INTO dzn_comms_mentions(message_id,recipient_user_id) VALUES('public-tag','player'),('private-tag','player');
      WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<80)
      INSERT INTO dzn_comms_messages(id,channel_id,author_user_id,author_display_name,body,created_at,expires_at)
        SELECT (CASE WHEN n<30 THEN 'a' ELSE 'z' END)||n,'dzn-global-chat','other','Other','Later',
         '2026-12-28 10:00:00',datetime('now','+1 day') FROM seq;`);
    const url="/api/comms/conversations";
    const alerts=async(token="player-token")=>(await (await handleConversations(getRequest(url,token),env)).json() as
      {mentions:{id:string;slug:string;created_at:string}[]}).mentions;
    const ack=(ids:unknown[],token:string|null="player-token",origin?:string)=>
      handleConversations(request(url,token,{action:"read-mentions",messageIds:ids},origin),env);
    const tags=await alerts();
    assert.deepEqual(Object.keys(tags[0]).sort(),["created_at","id","slug"]);
    assert.deepEqual(tags.map(t=>[t.id,t.slug]),[["private-tag","squad-room"],["public-tag","global-chat"]]);
    assert.deepEqual(await alerts("owner-token"),[]);
    assert.equal((await ack(["public-tag"],null)).status,401);
    assert.equal((await ack(["public-tag"],"player-token","https://evil.example")).status,403);
    assert.equal((await ack(["bad/id"])).status,400);
    assert.equal((await ack(Array(31).fill("public-tag"))).status,400);
    await ack(["public-tag"],"owner-token");
    assert.equal((await alerts()).length,2,"Another account cannot clear your alerts.");
    assert.equal((await ack(["public-tag"])).status,200);
    assert.equal((await ack(["public-tag"])).status,200);
    assert.deepEqual((await alerts()).map(t=>t.id),["private-tag"]);
    const history=(query:string,token:string|null="player-token")=>handleDznCommsMessageHistoryRequest(
      getRequest("/api/comms/message-history?"+query,token),env);
    const rows=async(query:string)=>(await (await history(query)).json() as {messages:{id:string;mentioned_me?:boolean}[]}).messages;
    const tag="channel=global-chat&mention=public-tag";
    assert.equal((await rows("channel=global-chat")).some(m=>m.id==="public-tag"),false);
    const jumped=await rows(tag);
    assert.equal(jumped.length,30);
    assert.equal(jumped[14]?.id,"public-tag","Equal timestamps use message IDs to keep context on both sides.");
    assert.equal(jumped[14]?.mentioned_me,true,"Reading a tag preserves the message and highlight.");
    assert.equal((await rows(tag+"&limit=1"))[0]?.id,"public-tag");
    assert.equal((await history(tag,null)).status,401);
    assert.equal((await history(tag,"other-token")).status,404);
    assert.equal((await history(tag+"&before=2026-12-29")).status,404);
    assert.equal((await history("channel=global-chat&mention=private-tag")).status,404);
    const privateTag="channel=squad-room&mention=private-tag";
    assert.equal((await history(privateTag)).status,200);
    sqlite.exec("UPDATE dzn_comms_private_group_members SET membership_state='removed'");
    assert.equal((await history(privateTag)).status,403);
    assert.deepEqual(await alerts(),[]);
    await ack(["private-tag"]);
    sqlite.exec("UPDATE dzn_comms_private_group_members SET membership_state='active'");
    assert.equal((await alerts()).length,1);
    sqlite.exec("UPDATE dzn_comms_messages SET expires_at=datetime('now','-1 second') WHERE channel_id='team'");
    assert.deepEqual(await alerts(),[]);
    assert.equal((await history(privateTag)).status,404);
    sqlite.exec("UPDATE dzn_comms_messages SET visibility_state='hidden' WHERE id='public-tag'");
    assert.equal((await history(tag)).status,404);
  } finally { close(); }
}

async function testPush() {
  const f = await fixture();
  const { env, sqlite } = f;
  const original = globalThis.fetch;
  try {
    const path = "/api/comms/push";
    const get = (token: string | null) => handlePushDevice(getRequest(path, token), env);
    const post = (input: object, token = "other-token") => handlePushDevice(request(path, token, input), env);
    assert.equal((await get("other-token")).status, 404);
    const pair = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
    const vapid = await crypto.subtle.exportKey("jwk",pair.privateKey);
    env.DZN_COMMS_PUSH_SECRET = JSON.stringify({vapid,storage:randomBytes(32).toString("base64url")});
    assert.equal((await get(null)).status,401);
    assert.equal((await handlePushDevice(request(path,"player-token",{},"https://another.example"),env)).status,403);
    const config = await (await get("other-token")).json() as { publicKey:string };
    assert.deepEqual(Object.keys(config).sort(),["device","publicKey"]);
    const receiver = createECDH("prime256v1");
    const ua = receiver.generateKeys();
    const auth = randomBytes(16);
    const endpoint = "https://fcm.googleapis.com/wp/sample-device";
    for (const value of [endpoint, "https://fcm.googleapis.com/fcm/send/abc:123", "https://web.push.apple.com/abc-12",
      "https://updates.push.services.mozilla.com/wpush/v2/test", "https://wns2-bl2p.notify.windows.com/w/?token=test"]) {
      assert.equal(validEndpoint(value),true);
    }
    const settings = {muted:false,quiet:[]};
    const subscription = {endpoint, keys:{auth:auth.toString("base64url"),p256dh:ua.toString("base64url")}};
    const input = {action:"enable",subscription,...settings};
    for (const bad of ["http://localhost/", "https://web.push.apple.com.example/123", "https://fcm.googleapis.com/other",
      "https://user@fcm.googleapis.com/wp/bad", "https://127.0.0.1/wp/no", "https://fcm.googleapis.com:876/wp/123"]) {
      assert.equal((await post({...input,subscription:{...subscription,endpoint:bad}})).status,400);
    }
    assert.equal((await post({...input,subscription:{...subscription,keys:{}}})).status,400);
    assert.equal((await post(input)).status,200);
    assert.equal((await post(input)).status,200);
    assert.equal(f.count("dzn_comms_push_devices"),1);
    const stored = JSON.stringify(sqlite.prepare("SELECT * FROM dzn_comms_push_devices").get());
    for (const item of [endpoint,subscription.keys.auth,subscription.keys.p256dh,"other-token"]) assert(!stored.includes(item));
    const sent: Request[] = [];
    let status = 201;
    globalThis.fetch = async (url,init) => { sent.push(new Request(url,init)); return new Response(null,{status}); };
    sqlite.exec("INSERT INTO dzn_comms_messages(id,channel_id,author_user_id,author_display_name,body,expires_at) VALUES ('speaker','dzn-global-chat','other','Other','Hello',datetime('now','+1 day'))");
    const message = {channelSlug:"global-chat",clientRequestId:crypto.randomUUID(),body:"Private text for @Other"};
    const send = () => request("/api/comms/messages","player-token",message);
    const pending: Promise<unknown>[] = [];
    const publish = () => sendRoute({request:send(),env,waitUntil:p=>pending.push(p),params:{},data:{},next:async()=>new Response()});
    const id = (await payload(await publish())).message_id!;
    assert.ok(id);
    await publish();
    await Promise.all(pending);
    assert.equal(sent.length,1,"Only the committed send pushes, never a receipt replay.");
    const receipt = sent[0];
    assert.equal(receipt.url,endpoint);
    assert.equal(receipt.redirect,"manual");
    assert.equal(receipt.headers.get("content-encoding"),"aes128gcm");
    const [,jwt,publicKey] = /^vapid t=([^,]+), k=(.*)$/.exec(receipt.headers.get("authorization")!)!;
    assert.equal(publicKey,config.publicKey);
    const [head,body,signature] = jwt.split(".");
    assert.equal(JSON.parse(Buffer.from(body,"base64url").toString()).aud,"https://fcm.googleapis.com");
    const verifyKey = createPublicKey({key:{kty:"EC",crv:"P-256",x:vapid.x,y:vapid.y},format:"jwk"});
    assert.ok(verify("sha256",Buffer.from(head+"."+body),{key:verifyKey,dsaEncoding:"ieee-p1363"},Buffer.from(signature,"base64url")));
    // Independent recipient implementation using Node/OpenSSL instead of sender Web Crypto.
    const record = Buffer.from(await receipt.arrayBuffer());
    assert.equal(record.readUInt32BE(16),4096);
    assert.equal(record[20],65);
    const salt = record.subarray(0,16), sender = record.subarray(21,86);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"),ua,sender]);
    const ikm = Buffer.from(hkdfSync("sha256",receiver.computeSecret(sender),auth,info,32));
    const expand = (name:string,size:number) => Buffer.from(hkdfSync("sha256",ikm,salt,"Content-Encoding: "+name+"\0",size));
    const decipher = createDecipheriv("aes-128-gcm",expand("aes128gcm",16),expand("nonce",12));
    decipher.setAuthTag(record.subarray(-16));
    const decoded = Buffer.concat([decipher.update(record.subarray(86,-16)),decipher.final()]);
    assert.equal(decoded.at(-1),2);
    assert.deepEqual(JSON.parse(decoded.subarray(0,-1).toString()),{slug:"global-chat",id});
    const push = () => deliverMentions(send(),env,id);
    await post({action:"preferences",muted:true,quiet:[]}); await push();
    await post({action:"preferences",muted:false,quiet:["global-chat"]}); await push();
    await post({action:"preferences",...settings});
    sqlite.exec("UPDATE dzn_comms_mentions SET is_read=1"); await push();
    sqlite.exec("UPDATE dzn_comms_mentions SET is_read=0; UPDATE sessions SET expires_at=datetime('now','-1 day') WHERE user_id='other'"); await push();
    sqlite.exec("UPDATE sessions SET expires_at=datetime('now','+1 day') WHERE user_id='other'");
    await post({action:"disable"},"player-token");
    assert.equal(sent.length,1,"Muted rooms, muted devices, read mentions and expired sessions stay silent.");
    assert.equal(f.count("dzn_comms_push_devices"),1);
    sqlite.exec("INSERT INTO dzn_comms_channels(id,slug,kind,name,visibility,is_readable) VALUES ('group','group-"+crypto.randomUUID()+"','private_group','Test','private_group',1)");
    sqlite.prepare("UPDATE dzn_comms_messages SET channel_id='group' WHERE id=?").run(id);
    await push();
    assert.equal(sent.length,1,"No delivery after losing private access.");
    sqlite.exec("INSERT INTO dzn_comms_private_group_members(channel_id,user_id,role,membership_state) VALUES ('group','other','member','active')");
    status=410; await push();
    assert.equal(sent.length,2);
    assert.equal(f.count("dzn_comms_push_devices"),0);
    await post(input);
    await post({action:"disable"});
    assert.equal(f.count("dzn_comms_push_devices"),0);
    await post(input);
    sqlite.exec("DELETE FROM sessions WHERE user_id='other'");
    assert.equal(f.count("dzn_comms_push_devices"),0);
    console.log("Push registration, VAPID, recipient decryption, quotas, revocation, mute, replay and logout passed.");
  } finally { globalThis.fetch=original; f.close(); }
}

async function main() {
  await testPush();
  await testMentionAlerts();
  await testMentions();
  await testConversations();
  testPrivateLedgerMigrationRejectsUnexpiredReceipts();
  testPrivateLedgerMigrationRejectsActiveQuotas();
  testPrivateLedgerMigrationRuntime();
  testAutomaticLanguageFilter();
  await testRecentModerationContextQueryPlan();
  await testSendRuntime();
  await testPrivateGroupSendRuntime();
  await testReportAndModerationRuntime();
  await testRetentionRuntime();
  await testOwnerArchiveAndSelfDeleteRuntime();
  await testOwnerArchivePagination();
  await testOwnerArchiveRequiresRetention();
  testOwnerArchiveUiRejectsStaleSearches();
  console.log("Live Comms handlers: auth, origin, idempotency, conflict, quota, rollback, report and moderation behavior passed.");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
