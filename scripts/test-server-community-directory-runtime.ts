import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createSession, SESSION_COOKIE } from "../functions/_lib/db";
import type { Env, PagesFunction } from "../functions/_lib/types";
import { onRequest as shareHandle } from "../functions/api/player/share-handle";
import { onRequest as playerDirectory } from "../functions/api/player/community-directory";
import { onRequest as publicDirectory } from "../functions/api/public/servers/[slug]/community-members";
import { onRequest as candidateDirectory } from "../functions/api/servers/[serverId]/community-member-candidates";
import { onRequest as ownerDirectory } from "../functions/api/servers/[serverId]/community-members";

type SqliteStatement = {
  run(...values: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...values: unknown[]): Record<string, unknown> | undefined;
  all(...values: unknown[]): Array<Record<string, unknown>>;
};
type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
};

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as { DatabaseSync: new (path: string) => SqliteDatabase };

class SqliteD1Database {
  readonly sqlite = new DatabaseSync(":memory:");

  prepare(query: string) {
    return new SqliteD1PreparedStatement(this.sqlite, query);
  }

  async batch(statements: SqliteD1PreparedStatement[]) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

class SqliteD1PreparedStatement {
  constructor(
    private readonly sqlite: SqliteDatabase,
    private readonly query: string,
    private readonly bindings: unknown[] = [],
  ) {}

  bind(...values: unknown[]) {
    return new SqliteD1PreparedStatement(this.sqlite, this.query, values);
  }

  async run() {
    const result = this.sqlite.prepare(this.query).run(...this.bindings);
    return { success: true, meta: { changes: result.changes, last_row_id: Number(result.lastInsertRowid) } };
  }

  async first<T = Record<string, unknown>>() {
    return (this.sqlite.prepare(this.query).get(...this.bindings) ?? null) as T | null;
  }

  async all<T = Record<string, unknown>>() {
    return { success: true, meta: {}, results: this.sqlite.prepare(this.query).all(...this.bindings) as T[] };
  }
}

async function main() {
const db = new SqliteD1Database();
db.sqlite.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    discord_id TEXT NOT NULL UNIQUE,
    username TEXT,
    avatar TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE discord_guilds (
    id TEXT PRIMARY KEY,
    name TEXT,
    icon_url TEXT
  );
  CREATE TABLE linked_servers (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    guild_id TEXT,
    discord_guild_id TEXT,
    public_slug TEXT,
    display_name TEXT,
    hostname TEXT,
    server_name TEXT,
    status TEXT,
    listing_visibility TEXT,
    lifecycle_status TEXT,
    merged_into_server_id TEXT
  );
  CREATE TABLE player_public_profiles (
    user_id TEXT PRIMARY KEY,
    handle TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL
  );
  CREATE TABLE player_profile_privacy_preferences (
    user_id TEXT PRIMARY KEY,
    public_profile_enabled INTEGER NOT NULL,
    show_display_name INTEGER NOT NULL
  );
  CREATE TABLE player_public_discord_identity_preferences (
    user_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL
  );
  ${require("node:fs").readFileSync("migrations/0080_server_community_directory.sql", "utf8")}
  ${require("node:fs").readFileSync("migrations/0090_server_community_member_sources.sql", "utf8")}
`);

const seed = db.sqlite.prepare.bind(db.sqlite);
seed("INSERT INTO users (id, discord_id, username, avatar) VALUES (?, ?, ?, ?)").run("owner", "100000000000000001", "Owner", null);
seed("INSERT INTO users (id, discord_id, username, avatar) VALUES (?, ?, ?, ?)").run("other-owner", "100000000000000002", "Other", null);
seed("INSERT INTO users (id, discord_id, username, avatar) VALUES (?, ?, ?, ?)").run("player", "100000000000000003", "Private Name", "avatar-hash");
seed("INSERT INTO discord_guilds (id, name, icon_url) VALUES (?, ?, ?)").run("guild", "DZN Test Community", null);
seed(`INSERT INTO linked_servers (
  id, user_id, guild_id, discord_guild_id, public_slug, display_name, server_name, status, listing_visibility, lifecycle_status
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run("server", "owner", "guild-external", "guild", "test-server", "Test Server", "Test Server", "live", "public", "active_live");
seed("INSERT INTO player_public_profiles (user_id, handle, status) VALUES (?, ?, ?)").run("player", "hidden-player", "active");
seed("INSERT INTO player_profile_privacy_preferences (user_id, public_profile_enabled, show_display_name) VALUES (?, ?, ?)").run("player", 1, 0);
seed("INSERT INTO player_public_discord_identity_preferences (user_id, enabled) VALUES (?, ?)").run("player", 1);
assert.ok(
  db.sqlite.prepare("PRAGMA index_list('server_community_members')").all().some((row) => row.name === "idx_server_community_members_user_updated"),
  "The runtime schema must expose the player consent lookup index.",
);

const env = { DB: db as unknown as D1Database, SESSION_SECRET: "community-runtime-test" } as Env;
const ownerSession = await createSession(env, "owner");
const otherSession = await createSession(env, "other-owner");
const playerSession = await createSession(env, "player");

await testSharing(db,env,playerSession.token);

const unsupportedCandidates = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  method: "DELETE",
}), env, { serverId: "server" });
assert.equal(unsupportedCandidates.status, 405, "The private candidate endpoint must reject unsupported methods.");

const anonymousCandidates = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates"), env, { serverId: "server" });
assert.equal(anonymousCandidates.status, 401, "The private candidate queue must require authentication.");
assert.match(anonymousCandidates.headers.get("cache-control") ?? "", /private.*no-store/, "Private candidate responses must never be cached.");

const forbiddenCandidates = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  headers: cookie(otherSession.token),
}), env, { serverId: "server" });
assert.equal(forbiddenCandidates.status, 403, "Another server owner must not read the private candidate queue.");

const missingServerCandidates = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/missing/community-member-candidates", {
  headers: cookie(ownerSession.token),
}), env, { serverId: "missing" });
assert.equal(missingServerCandidates.status, 404, "Unknown servers must not expose a candidate queue.");

const crossOriginCandidate = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  method: "POST",
  headers: { ...cookie(ownerSession.token), "content-type": "application/json", origin: "https://attacker.test" },
  body: JSON.stringify({ discord_id: "100000000000000003", username: "Private Name" }),
}), env, { serverId: "server" });
assert.equal(crossOriginCandidate.status, 403, "Candidate writes must require the website's exact origin.");

const oversizedCandidate = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  method: "POST",
  headers: { ...cookie(ownerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: JSON.stringify({ discord_id: "100000000000000003", username: "x".repeat(5000) }),
}), env, { serverId: "server" });
assert.equal(oversizedCandidate.status, 413, "Candidate request bodies must remain bounded.");

const invalidCandidate = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  method: "POST",
  headers: { ...cookie(ownerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: JSON.stringify({ discord_id: "not-a-discord-id", username: "Private Name" }),
}), env, { serverId: "server" });
assert.equal(invalidCandidate.status, 400, "Helper validation status must propagate through the candidate endpoint.");

const nullCandidate = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  method: "POST",
  headers: { ...cookie(ownerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: "null",
}), env, { serverId: "server" });
assert.equal(nullCandidate.status, 400, "JSON primitives must be rejected as invalid request bodies rather than reported as unavailable infrastructure.");

const createCandidateResponse = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  method: "POST",
  headers: { ...cookie(ownerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: JSON.stringify({ discord_id: "100000000000000003", username: "Private Name", role_label: "Member" }),
}), env, { serverId: "server" });
assert.equal(createCandidateResponse.status, 201, "The current server owner must be able to queue an exact Discord account match.");

const candidateQueueResponse = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  headers: cookie(ownerSession.token),
}), env, { serverId: "server" });
assert.equal(candidateQueueResponse.status, 200);
const candidateQueue = await candidateQueueResponse.json() as { candidates: Array<{ id: string; status: string }> };
assert.equal(candidateQueue.candidates.length, 1);
assert.equal(candidateQueue.candidates[0].status, "pending");

const rejectCandidateResponse = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  method: "PATCH",
  headers: { ...cookie(ownerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: JSON.stringify({ id: candidateQueue.candidates[0].id, action: "reject", reason: "Runtime route proof" }),
}), env, { serverId: "server" });
assert.equal(rejectCandidateResponse.status, 200, "Decision helper status must propagate through the candidate endpoint.");
assert.equal(db.sqlite.prepare("SELECT status FROM server_community_member_candidates WHERE id = ?").get(candidateQueue.candidates[0].id)?.status, "rejected");

const anonymousPlayer = await invoke(playerDirectory, new Request("https://dzn.test/api/player/community-directory"), env);
assert.equal(anonymousPlayer.status, 401, "Player directory reads must require authentication.");

const anonymousOwner = await invoke(ownerDirectory, new Request("https://dzn.test/api/servers/server/community-members"), env, { serverId: "server" });
assert.equal(anonymousOwner.status, 401, "Owner directory reads must require authentication.");

const forbiddenOwner = await invoke(ownerDirectory, new Request("https://dzn.test/api/servers/server/community-members", {
  headers: cookie(otherSession.token),
}), env, { serverId: "server" });
assert.equal(forbiddenOwner.status, 403, "A different server owner must not manage this directory.");

// Exercise the actual owner endpoint with two servers and distinct privacy settings.
db.sqlite.exec(`
  ALTER TABLE player_profile_privacy_preferences ADD COLUMN show_gameplay_summary INTEGER DEFAULT 1;
  CREATE TABLE player_profiles (id TEXT PRIMARY KEY, player_id TEXT, linked_server_id TEXT, discord_id TEXT, player_name TEXT);
  CREATE TABLE player_game_identity_links (user_id TEXT, discord_id TEXT, linked_server_id TEXT, player_profile_id TEXT, player_id TEXT, status TEXT, revoked_at TEXT);
  INSERT INTO player_profiles VALUES
    ('west', 'game-west', 'server', NULL, 'CoastScout'),
    ('east', 'game-east', 'second-server', '100000000000000003', 'OtherServerOnly'),
    ('old', 'game-old', 'server', '100000000000000003', 'RevokedName'),
    ('clash', 'game-clash', 'server', '100000000000000002', 'ConflictingName');
  INSERT INTO player_game_identity_links VALUES
    ('player','100000000000000003','server','west','game-west','active',NULL),
    ('player','100000000000000003','server','old','game-old','revoked','2026-11-01'),
    ('player','100000000000000003','server','clash','game-clash','active',NULL);
`);
const picker = (query = "", token: string | null = ownerSession.token) =>
  invoke(ownerDirectory, new Request("https://dzn.test/api/servers/server/community-members?picker=1&" + query, {
    headers: token ? cookie(token) : {},
  }), env, { serverId: "server" });
async function options(query = "") {
  const response = await picker(query);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  return response.json() as Promise<{ players: Array<{ handle: string; gamertags: string | null; saved: boolean }>; more: boolean }>;
}
assert.equal((await picker("", null)).status, 401);
assert.equal((await picker("", otherSession.token)).status, 403);
assert.equal((await picker("page=-1")).status, 400);
assert.equal((await picker("q=" + "x".repeat(65))).status, 400);
assert.deepEqual((await options("q=coast")).players, [
  { handle: "hidden-player", display_name: null, gamertags: "CoastScout", saved: false },
]);
for (const name of ["Private Name", "OtherServerOnly", "RevokedName", "ConflictingName", "%", "_"]) {
  assert.deepEqual((await options("q=" + encodeURIComponent(name))).players, []);
}
db.sqlite.exec("UPDATE player_profile_privacy_preferences SET show_gameplay_summary = 0");
assert.deepEqual((await options("q=coast")).players, []);
assert.equal((await options("q=%40hidden-player")).players[0].gamertags, null);
db.sqlite.exec("UPDATE player_profile_privacy_preferences SET show_gameplay_summary = 1, public_profile_enabled = 0");
assert.deepEqual((await options()).players, []);
db.sqlite.exec("UPDATE player_profile_privacy_preferences SET public_profile_enabled = 1; UPDATE player_public_profiles SET status = 'disabled'");
assert.deepEqual((await options()).players, []);
db.sqlite.exec("UPDATE player_public_profiles SET status = 'active'");
for (let i = 0; i < 27; i++) {
  seed("INSERT INTO users (id, discord_id, username) VALUES (?, ?, ?)").run("member-" + i, "discord-" + i, "Survivor " + i);
  seed("INSERT INTO player_public_profiles VALUES (?, ?, 'active')").run("member-" + i, "alpha-" + i);
  seed("INSERT INTO player_profile_privacy_preferences VALUES (?, 1, 1, 1)").run("member-" + i);
}
db.sqlite.exec("INSERT INTO player_profiles VALUES ('direct', 'game-direct', 'server', 'discord-5', 'DirectTag')");
const first = await options();
const second = await options("page=1");
assert.equal(first.more, true);
assert.equal(second.more, false);
assert.equal(new Set([...first.players, ...second.players].map(row => row.handle)).size, 28);
assert.deepEqual(first.players.slice(0, 2).map(row => row.gamertags), ["DirectTag", "CoastScout"]);
assert.equal((await options("q=survivor%2026")).players[0].handle, "alpha-26");
assert.equal((await options("q=directtag")).players[0].handle, "alpha-5");

const addResponse = await invoke(ownerDirectory, new Request("https://dzn.test/api/servers/server/community-members", {
  method: "POST",
  headers: { ...cookie(ownerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: JSON.stringify({ handle: "hidden-player", role_label: "Community member", publish: true }),
}), env, { serverId: "server" });
assert.equal(addResponse.status, 201, "The owning account must be able to add a published-profile candidate.");

assert.equal((await options("q=CoastScout")).players[0].saved, true);

const editResponse = await invoke(ownerDirectory, new Request("https://dzn.test/api/servers/server/community-members", {
  method: "POST",
  headers: { ...cookie(ownerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: JSON.stringify({ handle: "hidden-player", role_label: "Squad leader", publish: true }),
}), env, { serverId: "server" });
assert.equal(editResponse.status, 201, "Submitting an existing handle must update its managed membership.");
assert.deepEqual(
  db.sqlite.prepare("SELECT action FROM server_community_member_audit ORDER BY rowid ASC").all().map((row) => row.action),
  ["add", "update"],
  "Membership creation and later edits must remain distinguishable in the audit history.",
);

let publicPayload = await jsonPayload(await invoke(publicDirectory, new Request("https://dzn.test/api/public/servers/test-server/community-members"), env, { slug: "test-server" }));
assert.deepEqual(publicPayload.members, [], "Owner publication alone must never make a player public.");

const invitationsBefore = await jsonPayload(await invoke(playerDirectory, new Request("https://dzn.test/api/player/community-directory", {
  headers: cookie(playerSession.token),
}), env));
assert.equal(invitationsBefore.invitations.length, 1, "The player must receive the owner-created invitation.");
const memberId = String(invitationsBefore.invitations[0].id);

const approveResponse = await invoke(playerDirectory, new Request("https://dzn.test/api/player/community-directory", {
  method: "PATCH",
  headers: { ...cookie(playerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: JSON.stringify({ id: memberId, approve: true }),
}), env);
assert.equal(approveResponse.status, 200, "The invited player must be able to approve their own listing.");

publicPayload = await jsonPayload(await invoke(publicDirectory, new Request("https://dzn.test/api/public/servers/test-server/community-members"), env, { slug: "test-server" }));
assert.equal(publicPayload.members.length, 1, "Two-party consent must publish the member.");
assert.equal(publicPayload.members[0].display_name, "DZN Player", "A hidden display name must remain redacted after approval.");

const revokeResponse = await invoke(playerDirectory, new Request("https://dzn.test/api/player/community-directory", {
  method: "PATCH",
  headers: { ...cookie(playerSession.token), "content-type": "application/json", origin: "https://dzn.test" },
  body: JSON.stringify({ id: memberId, approve: false }),
}), env);
assert.equal(revokeResponse.status, 200, "The player must be able to revoke a listing.");

publicPayload = await jsonPayload(await invoke(publicDirectory, new Request("https://dzn.test/api/public/servers/test-server/community-members"), env, { slug: "test-server" }));
assert.deepEqual(publicPayload.members, [], "Revocation must remove the member from the public response immediately.");

const invitationsAfter = await jsonPayload(await invoke(playerDirectory, new Request("https://dzn.test/api/player/community-directory", {
  headers: cookie(playerSession.token),
}), env));
assert.equal(invitationsAfter.invitations.length, 1, "Revocation must not hide the record from the player's consent controls.");
assert.equal(invitationsAfter.invitations[0].member_approved_at, null, "The revoked invitation must remain visibly unapproved.");

db.sqlite.prepare("UPDATE linked_servers SET lifecycle_status = 'archived_hidden' WHERE id = 'server'").run();
const archivedResponse = await invoke(publicDirectory, new Request("https://dzn.test/api/public/servers/test-server/community-members"), env, { slug: "test-server" });
assert.equal(archivedResponse.status, 404, "An archived server directory must not remain accessible through its direct public URL.");

db.sqlite.exec("DROP TABLE server_community_member_source_audit; DROP TABLE server_community_member_candidates;");
const unavailableCandidates = await invoke(candidateDirectory, new Request("https://dzn.test/api/servers/server/community-member-candidates", {
  headers: cookie(ownerSession.token),
}), env, { serverId: "server" });
assert.equal(unavailableCandidates.status, 503, "An unavailable candidate schema must fail closed with the sanitized endpoint response.");

db.sqlite.close();
console.log("Server community directory runtime checks passed.");
}

async function testSharing(db: SqliteD1Database,env: Env,token:string) {
  const sql = (query:string) => db.sqlite.exec(query);
  sql(require("node:fs").readFileSync("migrations/0124_player_handle_shares.sql","utf8"));
  sql(`CREATE TABLE notification_preferences(user_id TEXT PRIMARY KEY,discord_enabled INTEGER);
    CREATE TABLE player_discord_community_memberships(user_id TEXT,guild_id TEXT,last_seen_at TEXT,revoked_at TEXT);
    INSERT INTO player_discord_community_memberships VALUES ('player','guild-external',CURRENT_TIMESTAMP,NULL);
    INSERT INTO notification_preferences VALUES ('owner',1),('other-owner',1);
    INSERT INTO linked_servers SELECT 'sibling',user_id,guild_id,discord_guild_id,'other-server','Second server',hostname,server_name,status,listing_visibility,lifecycle_status,merged_into_server_id FROM linked_servers WHERE id='server';`);
  const local = {...env, DISCORD_BOT_TOKEN:"fake-local-discord-bot-token",DZN_DISCORD_NOTIFICATIONS_ENABLED:"true"};
  const request = (body?:unknown, origin="https://dzn.test",session=token,environment:Env=local) =>
    invoke(shareHandle, new Request("https://dzn.test/api/player/share-handle",{
      method:body?"POST":"GET",headers:{...cookie(session),origin,"content-type":"application/json"},body:JSON.stringify(body),
    }),environment);
  const read = async () => {
    const response = await request();
    assert.equal(response.status,200);
    assert.match(response.headers.get("cache-control") ?? "",/no-store/);
    const body = await response.text();
    assert.doesNotMatch(body,/10000000000000000|Private Name|guild-external|recipient|sender_id/);
    return JSON.parse(body) as {handle:string|null;servers:{id:string;preview:string;wait:number}[]};
  };
  const orig = globalThis.fetch;
  let calls=0;
  let mode = "ok";
  globalThis.fetch=async (input,init)=>{
    calls++;
    assert.equal(init?.redirect,"error");
    const body=JSON.parse(String(init?.body));
    if(String(input).endsWith("/users/@me/channels")){
      assert.equal(body.recipient_id,"100000000000000001");
      if(mode==="opt-out") sql("UPDATE notification_preferences SET discord_enabled=0");
      return Response.json({id:"123456789",type:1,recipients:[{id:body.recipient_id}]});
    }
    assert.equal(String(input),"https://discord.com/api/v10/channels/123456789/messages");
    assert.deepEqual(body.allowed_mentions,{parse:[]});
    assert.match(body.content,/@hidden-player/);
    assert.doesNotMatch(body.content,/Private Name|discord_id|1000000000000/);
    if(mode==="timeout") throw Error("simulated interrupted POST");
    return Response.json({id:"12345"});
  };
  try {
    assert.equal((await request(undefined,undefined,"bad")).status,401);
    assert.equal((await request({}, "https://another.test")).status,403);
    assert.equal((await request(undefined,undefined,token,env)).status,503);
    const options=await read();
    assert.equal(options.servers.length,2);
    const sendTo=(id:string)=>({server:id,preview:options.servers.find(s=>s.id===id)!.preview});
    const body=sendTo("server");
    assert.equal((await request({...body,content:"@everyone"})).status,400);
    assert.equal((await request({...body,server:"sibling"})).status,409);
    for(const [change,reset] of [
      ["UPDATE notification_preferences SET discord_enabled=0","UPDATE notification_preferences SET discord_enabled=1"],
      ["UPDATE player_profile_privacy_preferences SET public_profile_enabled=0","UPDATE player_profile_privacy_preferences SET public_profile_enabled=1"],
      ["UPDATE player_public_profiles SET handle='other'","UPDATE player_public_profiles SET handle='hidden-player'"],
      ["UPDATE player_discord_community_memberships SET revoked_at=CURRENT_TIMESTAMP","UPDATE player_discord_community_memberships SET revoked_at=NULL"],
      ["UPDATE player_discord_community_memberships SET last_seen_at=datetime('now','-8 days')","UPDATE player_discord_community_memberships SET last_seen_at=CURRENT_TIMESTAMP"],
      ["UPDATE linked_servers SET listing_visibility='hidden'","UPDATE linked_servers SET listing_visibility='public'"],
      ["UPDATE linked_servers SET user_id='other-owner'","UPDATE linked_servers SET user_id='owner'"],
    ]){
      sql(change);
      assert.equal((await request(body)).status,409,change);
      sql(reset);
    }
    assert.equal(calls,0);
    const concurrent=await Promise.all([request(body),request(body)]);
    assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,429]);
    assert.equal(calls,2);
    assert.equal((await request(sendTo("sibling"))).status,429);
    assert.ok((await read()).servers.every(s=>s.wait>86000));
    sql("UPDATE player_handle_shares SET attempted_at=unixepoch()-86401");
    mode="opt-out";
    assert.equal((await request(body)).status,502);
    assert.equal(calls,3,"Check consent again after opening the DM");
    sql("UPDATE notification_preferences SET discord_enabled=1;UPDATE player_handle_shares SET attempted_at=unixepoch()-86401");
    mode="timeout";
    assert.equal((await request(body)).status,502);
    assert.equal((await request(body)).status,429);
    assert.equal(calls,5,"An uncertain message is never repeated");
    sql("UPDATE player_handle_shares SET owner_id='other-owner'");
    assert.equal((await request(body)).status,429,"Cross-owner cooldown");
    sql(`UPDATE player_handle_shares SET attempted_at=unixepoch()-720;
      INSERT INTO player_handle_shares SELECT 'more',sender_id,owner_id,server_id,attempted_at,outcome FROM player_handle_shares LIMIT 1;
      INSERT INTO player_handle_shares SELECT 'third',sender_id,owner_id,server_id,attempted_at,outcome FROM player_handle_shares LIMIT 1`);
    assert.equal((await request(body)).status,429,"Three attempts per day");
    sql("DELETE FROM player_handle_shares");
    for(let i=0;i<10;i++)sql("INSERT INTO player_handle_shares(id,sender_id,owner_id,server_id) VALUES('busy"+i+"','other-owner','owner','server')");
    assert.equal((await request(body)).status,429,"Owner inbox cap");
    assert.equal(calls,5);
    assert.equal(db.sqlite.prepare("SELECT count(*) n FROM server_community_members").get()?.n,0);
  } finally {
    globalThis.fetch=orig;
    sql("DELETE FROM linked_servers WHERE id='sibling'");
  }
}

function cookie(token: string) {
  return { cookie: `${SESSION_COOKIE}=${token}` };
}

function invoke(handler: PagesFunction, request: Request, requestEnv: Env, params: Record<string, string> = {}) {
  return handler({ request, env: requestEnv, params, waitUntil: () => undefined, next: async () => new Response(null, { status: 404 }), data: {} }) as Promise<Response>;
}

async function jsonPayload(response: Response) {
  assert.equal(response.status, 200);
  return response.json() as Promise<{
    members: Array<{ display_name: string }>;
    invitations: Array<{ id: string; member_approved_at: string | null }>;
  }>;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
