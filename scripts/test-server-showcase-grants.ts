import { onRequest as publicMap } from "../functions/api/public/server-map";
import assert from "node:assert/strict";
import { publicServerStatusPresentation } from "../lib/public-server-status";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import { hasXboxAdvertAccess, XBOX_ADVERT_SERVER_ID } from "../functions/_lib/server-showcase-access";
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { Miniflare } from "miniflare";
import { createSession, ensureLinkedServerMetadataColumns } from "../functions/_lib/db";
import { encryptToken } from "../functions/_lib/crypto";
import { getAdmDiscoveryIntervalMinutes, getOwnerEntitlements, upsertBillingAccount } from "../functions/_lib/plans";
import { canUseShowcaseFeature, NUKETOWN_SHOWCASE_SCOPE as scope, readServerShowcaseAccess, showcaseWriteGuard } from "../functions/_lib/server-showcase-access";
import { changeShowcaseGrant, readShowcaseGrantSupport } from "../functions/_lib/server-showcase-grants";
import { categoryPolicyForPlan, readOwnerServerSettings, updateServerCategory, updateServerListing } from "../functions/_lib/server-settings";
import { onRequest as gallery } from "../functions/api/servers/[serverId]/gallery";
import { onRequest as ownerApi } from "../functions/api/owner/server-showcase-access";
import type { Env, PagesFunction, SessionUser } from "../functions/_lib/types";
import { onRequestGet as visualGet, onRequestPut as visualPut } from "../functions/api/servers/[serverId]/visual-loadout";
import { getAvailableShowcaseBadgesForServer, resolvePublicServerVisualLoadout, resolveServerVisualLoadout, saveServerVisualLoadout, validateServerVisualLoadout } from "../functions/_lib/server-visual-loadouts";
import { getAvailableFrameVisuals, getAvailableThemeBannerVisuals } from "../lib/badges/visuals";
import { getPublicServersPayload, onRequest as publicServers, refreshPublicShowcaseSnapshot } from "../functions/api/public/servers";
import { getPublicLeaderboardsPayload } from "../functions/_lib/public-leaderboards";
import { formatPublicVisibilitySummary, publicListingPlanLabel, publicVisibilityTierLabel } from "../lib/showcase-labels";
import { getPublicAdvancedLeaderboardsPayload, getServerAdvancedShowcasePayload, queryPositionSamples } from "../functions/_lib/advanced-leaderboards";
import { onRequestGet as dashboardAdvancedStats } from "../functions/api/servers/[serverId]/dashboard/advanced-stats";
import { onRequestGet as dashboardHealth } from "../functions/api/servers/[serverId]/dashboard/health";
import { onRequestGet as admAutomationStatus } from "../functions/api/servers/[serverId]/adm/automation-status";
import { onRequestGet as admDiscoveryDebug } from "../functions/api/servers/[serverId]/adm-file-discovery/debug";
import { onRequest as advertisingBump } from "../functions/api/servers/[serverId]/advertising/bump";
import { dashboardSelectedServerAccess } from "../components/onboarding/dashboard-detail-display";
import { createServerWarChallenge, getOwnerServerWarsPayload, getServerWarOpponentOptions } from "../functions/_lib/server-wars";
import { processServerMatchmakingOptIn } from "../functions/_lib/ctf-tournaments";
import {
  getAutomationContextForLinkedServer,
  claimAutomationServerExecution,
  getDiscordPublishingContextForLinkedServer,
  getAutomationHealth,
  getDueAdmAutomationServers,
  getDueAdmDiscoveryAutomationServers,
  getDueStatusAutomationServers,
  clearStatusCheckLock,
  markStatusCheckStarted,
  queueDiscordPostUpdatesForGuild,
} from "../functions/_lib/automation";
import { getPublicCacheDebugForServer } from "../functions/_lib/public-cache";
import { dispatchDiscordPostsForGuild, dispatchQueuedDiscordPostUpdates } from "../functions/_lib/discord-posting";
import { onRequest as postingDestinations } from "../functions/api/servers/[serverId]/posting-destinations";
import { getOwnerDiscordOverview } from "../functions/_lib/owner-discord-control";
import { onRequest as runAutoPostsNow } from "../functions/api/servers/[serverId]/auto-posts/run-now";
import { importAdmTextForServer, runAdmWorkerSyncTick, runScheduledAdmSync, selectAdmWorkerServer } from "../functions/_lib/adm-sync";
import { getDueMetadataRefreshServersFast, refreshLivePlayerCountsForActiveServers } from "../functions/_lib/server-metadata";
import { createCompetitiveEvent } from "../functions/_lib/events";
import { eventCreateHostTransactionGuard, listAuthorizedEventCreationHosts, resolveAuthorizedEventCreationHost } from "../functions/_lib/event-hosts";

type Row = Record<string, unknown>;
type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): {
  run(...args: unknown[]): { changes: number }; get(...args: unknown[]): Row | undefined; all(...args: unknown[]): Row[];
} };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };
const migrationFiles = readdirSync("migrations").filter(name => name.endsWith(".sql")).sort();

class LocalD1 {
  sqlite = new DatabaseSync(":memory:");
  beforeWrite: ((sql: string) => void) | null = null;
  beforeBatch: (() => void) | null = null;
  beforeFirst: ((sql: string) => void | Promise<void>) | null = null;
  beforeAll: ((sql: string) => void) | null = null;
  afterFirst: ((sql: string, value: Row | null) => void | Promise<void>) | null = null;
  prepare(sql: string) {
    const statement = (values: unknown[] = []) => ({
      bind: (...args: unknown[]) => statement(args),
      run: async () => {
        this.beforeWrite?.(sql);
        if (/^\s*SELECT\b/i.test(sql)) return { success: true, results: this.sqlite.prepare(sql).all(...values), meta: { changes: 0 } };
        return { success: true, results: [], meta: this.sqlite.prepare(sql).run(...values) };
      },
      first: async () => {
        await this.beforeFirst?.(sql);
        const value = this.sqlite.prepare(sql).get(...values) ?? null;
        await this.afterFirst?.(sql, value);
        return value;
      },
      all: async () => {
        this.beforeAll?.(sql);
        return { success: true, results: this.sqlite.prepare(sql).all(...values) };
      },
    });
    return statement();
  }
  async batch(statements: Array<{ run(): Promise<unknown> }>) {
    this.beforeBatch?.();
    this.sqlite.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) { this.sqlite.exec("ROLLBACK"); throw error; }
  }
}

const actor: SessionUser = { id: scope.ownerUserId, discord_id: scope.ownerDiscordId, username: "Synthetic owner", avatar: null };
const other: SessionUser = { id: "other-owner", discord_id: "99990000", username: "Synthetic other", avatar: null };
const inactive = { plan_key: "pro", subscription_status: "canceled" };
const image = { url: "https://local.test/synthetic.jpg", width: 1600, height: 900, sizeBytes: 1000, mimeType: "image/jpeg" };
const proVisual = { showcaseBadges: [], profileFrameKey: "diamond", themeBannerKey: "space", animationEnabled: true };
const freeVisual = { showcaseBadges: [], profileFrameKey: "bronze", themeBannerKey: "apocalypse", animationEnabled: false };
const visualFallback = { showcaseBadges: [], profileFrame: getAvailableFrameVisuals().diamond,
  themeBanner: getAvailableThemeBannerVisuals().space, cardStyle: "premium" as const };
const originalFetch = globalThis.fetch;
let passed = 0;

async function fixture(migrate = true) {
  const db = new LocalD1();
  const env = { DB: db as unknown as D1Database, SESSION_SECRET: "local-test-only", DZN_PLATFORM_OWNER_DISCORD_IDS: scope.ownerDiscordId } as Env;
  for (const name of migrationFiles) {
    if (!migrate && name === "0069_server_showcase_grants.sql") continue;
    if (name === "0069_server_showcase_grants.sql") await ensureLinkedServerMetadataColumns(env);
    db.sqlite.exec(readFileSync(`migrations/${name}`, "utf8"));
  }
  await ensureLinkedServerMetadataColumns(env);
  for (const user of [actor, other]) db.sqlite.prepare("INSERT INTO users (id, discord_id, username) VALUES (?, ?, ?)").run(user.id, user.discord_id, user.username);
  db.sqlite.prepare("INSERT INTO discord_guilds (id, guild_id, owner_user_id, name) VALUES ('synthetic-guild', ?, ?, 'Synthetic guild')").run(scope.guildId, scope.ownerUserId);
  for (const [id, owner, service, guild] of [
    [scope.linkedServerId, scope.ownerUserId, scope.nitradoServiceId, scope.guildId],
    ["same-guild-other-server", scope.ownerUserId, "10000001", scope.guildId],
    ["same-owner-other-guild", scope.ownerUserId, "10000002", "11110000"],
    ["foreign-owner-server", other.id, "10000003", "22220000"],
  ]) db.sqlite.prepare(`INSERT INTO linked_servers (id, user_id, guild_id, discord_guild_id, nitrado_service_id, server_name,
      server_type, server_category, status, lifecycle_status, public_slug, public_description)
    VALUES (?, ?, ?, 'synthetic-guild', ?, 'NukeTown DEATHMATCH', 'deathmatch', 'deathmatch', 'live', 'active_live', ?, ?)`)
    .run(id, owner, guild, service, id, "A synthetic populated public listing for a local-only server test.");
  db.sqlite.prepare(`INSERT INTO server_subscriptions (id, guild_id, owner_discord_id, plan_key, status,
    stripe_customer_id, stripe_subscription_id, current_period_end, created_at, updated_at)
    VALUES ('synthetic-subscription', ?, ?, 'pro', 'canceled', 'cus_synthetic', 'sub_synthetic', '2026-07-18', '2026-01-01', '2026-01-01')`)
    .run(scope.guildId, scope.ownerDiscordId);
  db.sqlite.prepare("INSERT INTO server_public_cache (id, guild_id, public_server_name, current_player_count, max_player_count, server_online, server_status, last_status_update_at, updated_at) VALUES ('synthetic-public-cache', ?, 'Synthetic public server', 4, 20, 1, 'online', '2026-09-01', '2026-09-01')").run(scope.guildId);
  return { db, env };
}

async function test(name: string, run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>, migrate = true) {
  const f = await fixture(migrate);
  try { await run(f); passed++; console.log(`PASS ${name}`); }
  finally { f.db.sqlite.close(); }
}
async function grant(env: Env) {
  const requestId = randomUUID();
  const result = await changeShowcaseGrant(env, actor, { action: "grant", requestId });
  assert.equal(result.status, 200);
  return requestId;
}
function grantExpiring(db: LocalD1, seconds = 1) {
  const id = randomUUID();
  db.sqlite.prepare(`INSERT INTO server_showcase_grants (
    id, linked_server_id, owner_user_id, owner_discord_id, guild_id, nitrado_service_id,
    created_by_user_id, created_at, expires_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 second'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?))`)
    .run(id, scope.linkedServerId, scope.ownerUserId, scope.ownerDiscordId, scope.guildId,
      scope.nitradoServiceId, actor.id, `+${seconds} seconds`);
  const expiresAt = String(db.sqlite.prepare("SELECT expires_at FROM server_showcase_grants WHERE id = ?").get(id)?.expires_at);
  return { id, expiresAt };
}
function permitDuplicateSubscriptionRows(db: LocalD1) {
  db.sqlite.exec(`
    ALTER TABLE server_subscriptions RENAME TO server_subscriptions_unique_fixture;
    CREATE TABLE server_subscriptions (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      owner_discord_id TEXT NOT NULL,
      stripe_customer_id TEXT,
      stripe_subscription_id TEXT,
      stripe_price_id TEXT,
      plan_key TEXT NOT NULL DEFAULT 'starter',
      status TEXT NOT NULL DEFAULT 'inactive',
      current_period_start TEXT,
      current_period_end TEXT,
      cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO server_subscriptions SELECT * FROM server_subscriptions_unique_fixture;
    DROP TABLE server_subscriptions_unique_fixture;
  `);
}
function waitUntilAfter(iso: string) {
  const waitMs = Math.max(0, Date.parse(iso) - Date.now() + 50);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
}
function revokeSql(db: LocalD1, id: string) {
  db.sqlite.prepare("UPDATE server_showcase_grants SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), revocation_reason = 'support_correction' WHERE id = ?").run(id);
}
async function invoke(handler: PagesFunction, env: Env, user: SessionUser | null, method: string, body?: unknown, serverId: string = scope.linkedServerId, origin = "https://local.test") {
  const session = user ? await createSession(env, user.id) : null;
  const headers: Record<string, string> = { origin, "content-type": "application/json" };
  if (session) headers.cookie = `dzn_session=${session.token}`;
  return handler({ env, request: new Request("https://local.test/api/synthetic", { method, headers,
    body: method === "GET" ? undefined : JSON.stringify(body) }), params: { serverId }, waitUntil: () => {},
    next: async () => new Response(), data: {} } as Parameters<PagesFunction>[0]);
}

async function seedNitradoConnection(db: LocalD1, env: Env, linkedServerId: string, id: string) {
  const encrypted = await encryptToken("synthetic-private-token", env.TOKEN_ENCRYPTION_KEY!);
  db.sqlite.prepare(`INSERT INTO nitrado_connections
    (id, user_id, linked_server_id, encrypted_token, token_iv, token_auth_tag)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, scope.ownerUserId, linkedServerId, encrypted.encryptedToken, encrypted.iv, encrypted.authTag);
}

function mockAdmDiscoveryFetch(): typeof fetch {
  const newestAdm = "DayZServer_PS4_x64_2026-09-28_01-03-18.ADM";
  const admText = [
    "AdminLog started on 2026-09-28 at 01:03:18",
    '01:04:02 | Player "Synthetic" is connected',
  ].join("\n");
  const response = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
  return (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    if (url.hostname === "api.nitrado.net" && url.pathname.endsWith("/gameservers")) {
      return response({ data: { gameserver: {
        username: "gameserver-unit",
        game: "dayzps",
        name: "Synthetic DayZ",
        game_specific: { log_files: [`dayzps/config/${newestAdm}`] },
      } } });
    }
    if (url.hostname === "api.nitrado.net" && url.pathname.includes("/file_server/list")) {
      return response({ data: { entries: [] } });
    }
    if (url.hostname === "api.nitrado.net" && url.pathname.includes("/file_server/seek")) {
      throw new Error("synthetic seek unavailable");
    }
    if (url.hostname === "api.nitrado.net" && url.pathname.includes("/file_server/download")) {
      return new Response(admText, { status: 200, headers: { "content-type": "text/plain" } });
    }
    return response({ error: "unexpected synthetic Nitrado request" }, 404);
  }) as typeof fetch;
}

function seedPublicMedia(db: LocalD1) {
  db.sqlite.exec(`UPDATE linked_servers SET advert_banner_url = 'https://local.test/synthetic.jpg',
    owner_announcement = 'Synthetic owner announcement', fresh_wipe_promo = 'Synthetic wipe notice',
    listing_visibility = 'public', is_online = 1, server_status = 'started', map_name = 'chernarusplus'`);
  for (const server of db.sqlite.prepare("SELECT id FROM linked_servers").all()) {
    db.sqlite.prepare(`INSERT INTO server_gallery_images (id, server_id, url, width, height, size_bytes, mime_type, sort_order, created_at, updated_at)
      VALUES (?, ?, 'https://local.test/synthetic.jpg', 1600, 900, 1000, 'image/jpeg', 0, '2026-09-01', '2026-09-01')`).run(randomUUID(), server.id);
    db.sqlite.prepare(`INSERT INTO kill_events (id, linked_server_id, killer_name, victim_name, weapon, distance, occurred_at)
      VALUES (?, ?, 'Synthetic player', 'Synthetic opponent', 'Mosin9130', 150, '2026-09-01T12:00:00Z')`).run(randomUUID(), server.id);
  }
}

async function publicProfile(env: Env, id: string = scope.linkedServerId, loggedIn = true) {
  const payload = await getPublicServersPayload(env, id, loggedIn);
  assert.ok("server" in payload && payload.server, `Populated public profile required for ${id}`);
  return payload.server;
}

async function run() {
  const admAutomationStatusSource = readFileSync("functions/api/servers/[serverId]/adm/automation-status.ts", "utf8");
  assert.equal(admAutomationStatusSource.includes("{ skipSchemaEnsure: true }"), true);
  globalThis.fetch = async () => { throw new Error("Network is forbidden in showcase tests"); };
  await test("public map uses confirmed status, safe location keys and exact listing grants for both sessions", async ({db, env}) => {
    const id = scope.linkedServerId;
    const second = "same-guild-other-server";
    const now = new Date().toISOString();
    await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET listing_visibility='hidden' WHERE id='foreign-owner-server'").run();
    db.sqlite.prepare("UPDATE linked_servers SET status='pending' WHERE id NOT IN (?, ?, 'foreign-owner-server')").run(id,second);
    db.sqlite.prepare(`UPDATE linked_servers SET server_status='started', is_online=1, geo_source='geoip-consensus',
      platform='PlayStation', geo_country='United Kingdom', geo_city='London', geo_region='192.0.2.100',
      current_players=0, player_count_status='fresh', player_count_last_checked_at=? WHERE id=?`).run(now,id);
    db.sqlite.prepare(`UPDATE linked_servers SET server_status='started', geo_source='nitrado-rental-country', platform='Xbox',
      server_category='survival', geo_country='UK', geo_city='London', geo_region='192.0.2.101' WHERE id=?`).run(second);
    db.sqlite.prepare("INSERT OR REPLACE INTO dzn_server_status_evidence VALUES (?,?), (?,?)").run(id,now,second,new Date(Date.now()-960000).toISOString());
    for (const user of [null, actor]) {
      const response = await invoke(publicMap, env, user, "GET");
      assert.equal(response.status, 200);
      const body = await response.json() as { servers: import("../lib/server-map").MapServer[] };
      assert.equal(body.servers.length, 2);
      assert.doesNotMatch(JSON.stringify(body), /192\.0\.2\.|geo_|nitrado_service|guild_id|\.adm|latest_adm|private_token/i);
      const ps = body.servers.find(row => row.slug === id);
      const xbox = body.servers.find(row => row.slug === second);
      assert.deepEqual([ps?.platform,ps?.pro,ps?.location,ps?.state,ps?.players],["PSN",true,"London","Online",0]);
      assert.deepEqual([xbox?.platform,xbox?.pro,xbox?.location,xbox?.state,xbox?.mode],["Xbox",false,"United Kingdom","Unconfirmed","Official Survival"]);
    }
    db.sqlite.prepare("UPDATE linked_servers SET server_status='stopped', geo_source='geoip-unavailable' WHERE id=?").run(id);
    const offline = await (await invoke(publicMap,env,null,"GET")).json() as { servers: import("../lib/server-map").MapServer[] };
    const stopped = offline.servers.find(row => row.slug === id);
    assert.deepEqual([stopped?.state,stopped?.players,stopped?.location],["Offline",null,null]);
    assert.equal((await invoke(publicMap,env,null,"POST")).status,405);
  });
  await test("10,000 public listings use a cached city summary and bounded searchable pages", async ({ db, env }) => {
    db.sqlite.exec(`UPDATE linked_servers SET listing_visibility='hidden';
      WITH RECURSIVE sequence(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM sequence WHERE n < 10000)
      INSERT INTO linked_servers (id, user_id, guild_id, discord_guild_id, nitrado_service_id, server_name, platform,
        server_type, server_category, status, lifecycle_status, public_slug, geo_source, geo_country, geo_city, server_status)
      SELECT printf('sample-%05d',n), '${actor.id}', 'guild-'||n, 'synthetic-guild', 30000000+n, 'DayZ Arena '||n,
        CASE n%2 WHEN 1 THEN 'Xbox' ELSE 'PlayStation' END, 'survival', 'survival', 'live', 'active_live',
        printf('sample-%05d',n), 'geoip-consensus', 'UK', 'London', CASE WHEN n <= 8200 THEN 'started' ELSE 'stopped' END FROM sequence;
      INSERT INTO dzn_server_status_evidence SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ','now')
        FROM linked_servers WHERE id LIKE 'sample-%' AND id <= 'sample-09500';`);
    const previous = Object.getOwnPropertyDescriptor(globalThis, "caches");
    const saved = new Map<string, string>();
    Object.defineProperty(globalThis, "caches", { configurable: true, value: { open: async () => ({
      match: async (key: string) => saved.has(key) ? new Response(saved.get(key)) : undefined,
      put: async (key: string, response: Response) => saved.set(key, await response.text()),
    }) } });
    const fetchMap = (query: string) => invoke(ctx => publicMap({ ...ctx,
      request: new Request("https://local.test/api/public/server-map?" + query) }), env, null, "GET");
    try {
      const start = Date.now();
      const summary = await (await fetchMap("view=summary")).text();
      assert.ok(summary.length < 512 && !summary.includes("sample-"), summary.slice(0, 200));
      const body = JSON.parse(summary);
      assert.equal(body.places.length, 1);
      const [id, counts] = body.places[0];
      assert.deepEqual([id, counts.total, counts.online, counts.offline], [1, 10000, 8200, 1300]);
      assert.equal(saved.size, 2);
      const warm = Date.now();
      const page = await (await fetchMap("places=1&page=500")).text();
      console.log("London 10k, summary and last page bytes", summary.length, page.length, "local cold/warm ms", warm-start, Date.now()-warm);
      const result = JSON.parse(page);
      assert.deepEqual([result.page, result.total, result.servers.length], [500, 10000, 20]);
      assert.ok(result.servers.every((row: {state:string}) => row.state === "Unconfirmed"));
      const search = await fetchMap("places=1&q=arena+9999&platform=Xbox&mode=Official+Survival&state=Unconfirmed&page=99");
      assert.match(search.headers.get("cache-control") ?? "", /no-store/);
      const match = await search.json() as { page:number; total:number; servers:{slug:string}[] };
      assert.deepEqual([match.page, match.total, match.servers[0].slug], [1, 1, "sample-09999"]);
      for (const q of ["pro=1", "places=0", "platform=PSN&q=arena+9999"]) {
        assert.equal((await (await fetchMap(q)).json() as {total:number}).total, 0);
      }
      assert.equal((await fetchMap("places=invalid")).status, 400);
      assert.equal(saved.size, 2);
    } finally {
      if (previous) Object.defineProperty(globalThis, "caches", previous);
      else Reflect.deleteProperty(globalThis, "caches");
    }
  });
  await test("migration grants nobody and preserves billing", async ({ db, env }) => {
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_showcase_grants").get()?.n, 0);
    assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, inactive)).source, "billing");
    assert.equal(db.sqlite.prepare("SELECT status FROM server_subscriptions").get()?.status, "canceled");
  });
  await test("unapplied migration fails closed without changing billing", async ({ env }) => {
    assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, inactive)).source, "billing");
    assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, { plan_key: "premium", subscription_status: "active" })).listing.listingPlanKey, "pro");
    assert.equal((await resolveAuthorizedEventCreationHost(env, actor, scope.linkedServerId)).ok, false);
  }, false);
  await test("advertising GET stays read-only when owner billing schema is unavailable", async ({ db, env }) => {
    db.sqlite.exec("DROP TABLE owner_billing_accounts");
    const response = await invoke(advertisingBump, env, actor, "GET", undefined, "same-guild-other-server");
    assert.equal(response.status, 200);
    const body = await response.json() as { advertising: { effective_listing_plan: string; access_source: string } };
    assert.equal(body.advertising.effective_listing_plan, "free");
    assert.equal(body.advertising.access_source, "billing");
    assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'owner_billing_accounts'").get()?.count, 0);
  });
  await test("exact grant enables Pro listing without a paid subscription or account slots", async ({ db, env }) => {
    await upsertBillingAccount(env, { discordUserId: actor.discord_id, planKey: "free", planStatus: "free" });
    const entitlements = await getOwnerEntitlements(env, actor.discord_id);
    const subscription = db.sqlite.prepare("SELECT * FROM server_subscriptions").get();
    await grant(env);
    const access = await readServerShowcaseAccess(env, scope.linkedServerId, inactive);
    assert.equal(access.source, "complimentary_showcase"); assert.equal(access.billingStatus, "canceled");
    assert.equal(access.listing.listingPlanKey, "pro"); assert.equal(canUseShowcaseFeature(access, "gallery_images"), true);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").get(), subscription);
    assert.deepEqual(await getOwnerEntitlements(env, actor.discord_id), entitlements);
    for (const id of ["same-guild-other-server", "same-owner-other-guild", "foreign-owner-server", "NukeTown DEATHMATCH", scope.nitradoServiceId]) {
      const isolated = await readServerShowcaseAccess(env, id, inactive);
      assert.equal(isolated.source, "billing", id); assert.equal(canUseShowcaseFeature(isolated, "gallery_images"), false, id);
    }
  });
  await test("owner ADM diagnostics report exact complimentary automation access truthfully", async ({ db, env }) => {
    await grant(env);
    const billingBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const response = await invoke(admAutomationStatus, env, actor, "GET");
    assert.equal(response.status, 200);
    const payload = await response.json() as {
      plan: { plan_key: string; configured_plan_key: string; subscription_status: string; access_source: string };
      problem_flags: string[];
      next_action: string;
    };
    assert.deepEqual(payload.plan, {
      plan_key: "pro",
      configured_plan_key: "pro",
      subscription_status: "canceled",
      access_source: "complimentary_showcase",
      complimentary_expires_at: null,
      status_interval_minutes: 5,
      adm_discovery_interval_minutes: 10,
      adm_processing_interval_minutes: 30,
    });
    assert.ok(payload.problem_flags.includes("subscription_not_active"));
    assert.ok(payload.problem_flags.includes("complimentary_showcase_access"));
    assert.ok(!payload.problem_flags.includes("automation_access_inactive"));
    assert.doesNotMatch(payload.next_action, /paid plan/i);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), billingBefore);

    const unrelatedResponse = await invoke(admAutomationStatus, env, actor, "GET", undefined, "same-guild-other-server");
    assert.equal(unrelatedResponse.status, 200);
    const unrelated = await unrelatedResponse.json() as {
      plan: { plan_key: string; configured_plan_key: string; subscription_status: string; access_source: string };
      problem_flags: string[];
      next_action: string;
    };
    assert.equal(unrelated.plan.plan_key, "free");
    assert.equal(unrelated.plan.configured_plan_key, "pro");
    assert.equal(unrelated.plan.subscription_status, "canceled");
    assert.equal(unrelated.plan.access_source, "billing");
    assert.ok(unrelated.problem_flags.includes("automation_access_inactive"));
    assert.ok(unrelated.problem_flags.includes("adm_processing_limited_by_plan"));
    assert.ok(unrelated.problem_flags.includes("subscription_not_active"));
    assert.match(unrelated.next_action, /access or lifecycle eligibility/i);

    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'free', status = 'inactive' WHERE guild_id = ?").run(scope.guildId);
    const genuineFreeResponse = await invoke(admAutomationStatus, env, actor, "GET", undefined, "same-guild-other-server");
    assert.equal(genuineFreeResponse.status, 200);
    const genuineFree = await genuineFreeResponse.json() as {
      plan: { plan_key: string; configured_plan_key: string; subscription_status: string; access_source: string };
      problem_flags: string[];
      next_action: string;
    };
    assert.equal(genuineFree.plan.plan_key, "free");
    assert.equal(genuineFree.plan.configured_plan_key, "free");
    assert.ok(!genuineFree.problem_flags.includes("subscription_not_active"));
    assert.ok(!genuineFree.problem_flags.includes("automation_access_inactive"));
    assert.ok(genuineFree.problem_flags.includes("adm_processing_limited_by_plan"));
    assert.doesNotMatch(genuineFree.next_action, /paid plan/i);
    assert.match(genuineFree.next_action, /cron freshness/i);
  });
  await test("Discord diagnostics distinguish active jobs from unconfirmed interrupted jobs without changing them", async ({ db, env }) => {
    const now = Date.now();
    const insert = db.sqlite.prepare(`INSERT INTO automation_jobs
      (id, guild_id, job_type, post_type, status, attempts, max_attempts, run_after, created_at, updated_at)
      VALUES (?, ?, 'discord-post-update', ?, ?, 1, 5, ?, ?, ?)`);
    const rows = [
      ["queued", scope.guildId, "queued", new Date(now - 60_000).toISOString()],
      ["active", scope.guildId, "running", new Date(now - 60_000).toISOString()],
      ["old", scope.guildId, "running", new Date(now - 60 * 60_000).toISOString()],
      ["invalid", scope.guildId, "running", "invalid-date"],
      ["future", scope.guildId, "running", new Date(now + 24 * 60 * 60_000).toISOString()],
      ["reconciled", scope.guildId, "delivery_unknown", new Date(now - 60 * 60_000).toISOString()],
      ["other", "11110000", "running", new Date(now - 60 * 60_000).toISOString()],
      ["done", scope.guildId, "completed", new Date(now - 60 * 60_000).toISOString()],
    ];
    for (const [id, guildId, status, updatedAt] of rows) insert.run(id, guildId, id, status, updatedAt, updatedAt, updatedAt);
    const before = db.sqlite.prepare("SELECT id, status, updated_at FROM automation_jobs ORDER BY id").all();
    const response = await invoke(admAutomationStatus, env, actor, "GET");
    assert.equal(response.status, 200);
    const body = await response.json() as { discord: { queued_post_jobs: number; unconfirmed_post_jobs: number; queue_status: string }; problem_flags: string[] };
    assert.deepEqual(body.discord, { queued_post_jobs: 2, unconfirmed_post_jobs: 4, queue_status: "available" });
    assert.ok(body.problem_flags.includes("discord_post_jobs_unconfirmed"));
    assert.deepEqual(db.sqlite.prepare("SELECT id, status, updated_at FROM automation_jobs ORDER BY id").all(), before);

    db.beforeFirst = (sql) => { if (sql.includes("AS unconfirmed_count")) throw new Error("simulated queue read failure"); };
    const unavailable = await invoke(admAutomationStatus, env, actor, "GET");
    assert.equal(unavailable.status, 200);
    const failed = await unavailable.json() as { discord: { queue_status: string }; problem_flags: string[] };
    assert.equal(failed.discord.queue_status, "unavailable");
    assert.ok(failed.problem_flags.includes("discord_post_queue_unavailable"));
    assert.deepEqual(db.sqlite.prepare("SELECT id, status, updated_at FROM automation_jobs ORDER BY id").all(), before);
    // Reconciling an unknown outcome preserves its history without leaving an
    // active uniqueness lock. A genuinely new job can later be queued.
    const timestamp = new Date(now).toISOString();
    insert.run("new-job", scope.guildId, "reconciled", "queued", timestamp, timestamp, timestamp);
    assert.equal(db.sqlite.prepare("SELECT status FROM automation_jobs WHERE id = ?").get("reconciled")?.status, "delivery_unknown");
    assert.equal(db.sqlite.prepare("SELECT status FROM automation_jobs WHERE id = ?").get("new-job")?.status, "queued");
  });
  await test("owner ADM discovery diagnostics preserve exact-server access and guild billing cadence", async ({ db, env }) => {
    const diagnosticEnv = { ...env, TOKEN_ENCRYPTION_KEY: "synthetic-only-test-key" } as Env;
    await seedNitradoConnection(db, diagnosticEnv, scope.linkedServerId, "nitrado-nuketown");
    await seedNitradoConnection(db, diagnosticEnv, "same-guild-other-server", "nitrado-unrelated");
    await getDueStatusAutomationServers(diagnosticEnv, 10);
    await grant(diagnosticEnv);
    const beforeSubscriptions = db.sqlite.prepare("SELECT * FROM server_subscriptions ORDER BY id").all();
    const previousFetch = globalThis.fetch;
    globalThis.fetch = mockAdmDiscoveryFetch();
    try {
      const grantedResponse = await invoke(admDiscoveryDebug, diagnosticEnv, actor, "GET");
      assert.equal(grantedResponse.status, 200);
      const granted = await grantedResponse.json() as {
        selected_newest_available: { name: string } | null;
        problem_flags: string[];
        automation_access: {
          source: string;
          effective_plan_key: string;
          billing_status: string;
          discovery_persistence_plan_key: string;
        };
        current_saved_state: { last_adm_discovery_check_at: string; next_adm_discovery_due_at: string };
      };
      assert.deepEqual(granted.automation_access, {
        source: "complimentary_showcase",
        effective_plan_key: "pro",
        billing_plan_key: "pro",
        billing_status: "canceled",
        discovery_persistence_plan_key: "free",
      });
      assert.ok(granted.selected_newest_available?.name,
        `expected ADM discovery candidate: ${JSON.stringify(granted.problem_flags)}`);
      const grantedCadence = (Date.parse(granted.current_saved_state.next_adm_discovery_due_at)
        - Date.parse(granted.current_saved_state.last_adm_discovery_check_at)) / 60_000;
      assert.ok(Math.abs(grantedCadence - getAdmDiscoveryIntervalMinutes("free")) < 0.1,
        `granted cadence ${grantedCadence}: ${JSON.stringify(granted.current_saved_state)}`);

      const unrelatedResponse = await invoke(admDiscoveryDebug, diagnosticEnv, actor, "GET", undefined, "same-guild-other-server");
      assert.equal(unrelatedResponse.status, 200);
      const unrelated = await unrelatedResponse.json() as {
        automation_access: { source: string; effective_plan_key: string; discovery_persistence_plan_key: string };
        current_saved_state: { last_adm_discovery_check_at: string; next_adm_discovery_due_at: string };
      };
      assert.deepEqual(unrelated.automation_access, {
        source: "billing",
        effective_plan_key: "free",
        billing_plan_key: "pro",
        billing_status: "canceled",
        discovery_persistence_plan_key: "free",
      });
      const unrelatedCadence = (Date.parse(unrelated.current_saved_state.next_adm_discovery_due_at)
        - Date.parse(unrelated.current_saved_state.last_adm_discovery_check_at)) / 60_000;
      assert.ok(Math.abs(unrelatedCadence - getAdmDiscoveryIntervalMinutes("free")) < 0.1, `unrelated cadence ${unrelatedCadence}`);
      assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions ORDER BY id").all(), beforeSubscriptions);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
  await test("exact grant enables NukeTown Server Wars hosting without fabricating billing", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const locked = await getOwnerServerWarsPayload(env, actor, scope.linkedServerId);
    assert.equal(locked.ok, true);
    if (!locked.ok) throw new Error("Expected owner Server Wars payload");
    assert.equal(locked.access.canCreateChallenge, false);
    assert.equal(locked.access.accessSource, "billing");

    await grant(env);
    const unlocked = await getOwnerServerWarsPayload(env, actor, scope.linkedServerId);
    assert.equal(unlocked.ok, true);
    if (!unlocked.ok) throw new Error("Expected owner Server Wars payload");
    assert.equal(unlocked.access.configuredPlan, "pro");
    assert.equal(unlocked.access.effectivePlan, "pro");
    assert.equal(unlocked.access.subscriptionStatus, "canceled");
    assert.equal(unlocked.access.accessSource, "complimentary_showcase");
    assert.equal(unlocked.access.canCreateChallenge, true);

    const opponents = await getServerWarOpponentOptions(env, actor, scope.linkedServerId, "NukeTown", "deathmatch_war");
    assert.equal(opponents.ok, true);
    if (!opponents.ok) throw new Error("Expected Server Wars opponents");
    assert.ok(opponents.servers.some(server => server.id === "foreign-owner-server"));

    const created = await createServerWarChallenge(env, actor, scope.linkedServerId, {
      opponentServerId: "foreign-owner-server",
      rulesetKey: "deathmatch_war",
      title: "NukeTown exact grant challenge",
    });
    assert.equal(created.ok, true);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_war_events").get()?.n, 1);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_war_participants").get()?.n, 2);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_war_challenges").get()?.n, 1);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);

    const unrelated = await getOwnerServerWarsPayload(env, actor, "same-guild-other-server");
    assert.equal(unrelated.ok, true);
    if (!unrelated.ok) throw new Error("Expected unrelated owner Server Wars payload");
    assert.equal(unrelated.access.accessSource, "billing");
    assert.equal(unrelated.access.canCreateChallenge, false);
  });
  await test("exact grant enables only NukeTown official event hosting without fabricating billing", async ({ db, env }) => {
    const creatorEnv = { ...env, DZN_PLATFORM_CREATOR_DISCORD_ID: scope.ownerDiscordId } as Env;
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const locked = await resolveAuthorizedEventCreationHost(creatorEnv, actor, scope.linkedServerId);
    assert.equal(locked.ok, false);

    await grant(creatorEnv);
    const hosts = await listAuthorizedEventCreationHosts(creatorEnv, actor);
    assert.equal(hosts.ok, true);
    if (!hosts.ok) throw new Error("Expected event host inventory");
    assert.deepEqual(hosts.hosts.map((host) => [host.id, host.event_access_source]), [[scope.linkedServerId, "complimentary_showcase"]]);
    const resolved = await resolveAuthorizedEventCreationHost(creatorEnv, actor, scope.linkedServerId);
    assert.equal(resolved.ok, true);
    if (!resolved.ok) throw new Error("Expected exact event host resolution");
    const guard = await eventCreateHostTransactionGuard(creatorEnv, actor, resolved.server);
    const allowed = await creatorEnv.DB.prepare(`SELECT CASE WHEN EXISTS (SELECT 1 FROM linked_servers WHERE ${guard.sql}) THEN 1 ELSE 0 END AS allowed`).bind(...guard.values).first<{ allowed: number }>();
    assert.equal(allowed?.allowed, 1, JSON.stringify({ values: guard.values }));

    const created = await createCompetitiveEvent(creatorEnv, actor, {
      hosting_server_id: scope.linkedServerId,
      name: "NukeTown Complimentary Cup",
      event_type: "community_cup",
      status: "registration_open",
      visibility: "public",
    });
    assert.equal(created.ok, true, JSON.stringify({
      created,
      events: db.sqlite.prepare("SELECT count(*) AS n FROM competitive_events").get()?.n,
      registrations: db.sqlite.prepare("SELECT count(*) AS n FROM competitive_event_servers").get()?.n,
      activity: db.sqlite.prepare("SELECT count(*) AS n FROM competitive_event_activity").get()?.n,
    }));
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM competitive_events").get()?.n, 1);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM competitive_event_servers").get()?.n, 1);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);

    const unrelated = await resolveAuthorizedEventCreationHost(creatorEnv, actor, "same-guild-other-server");
    assert.equal(unrelated.ok, false);
  });
  await test("Xbox advert receives Free tracking only on its original rental, never guild or owner access", async ({ db, env }) => {
    const id = XBOX_ADVERT_SERVER_ID;
    const service = "synthetic-advert";
    db.sqlite.prepare("UPDATE discord_guilds SET is_owner = 1 WHERE guild_id = ?").run(scope.guildId);
    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'starter' WHERE guild_id = ?").run(scope.guildId);
    db.sqlite.prepare(`UPDATE linked_servers SET id = ?, game = 'dayzxb', platform = 'Xbox',
      nitrado_service_id = ? WHERE id = 'same-guild-other-server'`).run(id, service);
    const claim = () => claimAutomationServerExecution(env, { id, access_source: "advert_free" });
    assert.equal((await claim()).ok, false, "a different owner/rental tuple fails even on the pinned ID");
    // Stand in for the private routing fingerprint for just this synthetic tuple.
    const tuple = JSON.stringify([actor.id, scope.guildId, service]);
    const fingerprint = readFileSync("functions/_lib/private-xbox.ts", "utf8").match(/const ownerGuildRental = "([^"]+)"/)?.[1];
    assert.ok(fingerprint);
    const original = crypto.subtle.digest.bind(crypto.subtle);
    const digest = mock.method(crypto.subtle, "digest", async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
      if (algorithm === "SHA-256" && new TextDecoder().decode(data) === tuple) {
        return Uint8Array.from(Buffer.from(fingerprint, "base64url")).buffer;
      }
      return original(algorithm, data);
    });
    try {
      assert.ok(await hasXboxAdvertAccess(env, id));
      assert.equal((await claim()).ok, true);
      for (const otherId of [scope.linkedServerId, "same-owner-other-guild", "foreign-owner-server"]) {
        assert.equal((await claimAutomationServerExecution(env, { id: otherId, access_source: "advert_free" })).ok, false);
      }
      const selectors = [
        await getDueStatusAutomationServers(env, 10), await getDueMetadataRefreshServersFast(env, 10),
        await getDueAdmDiscoveryAutomationServers(env, 10), await getDueAdmAutomationServers(env, 10, 600000),
      ];
      for (const rows of selectors) {
        const matching = rows.filter(row => row.guild_id === scope.guildId);
        assert.deepEqual(matching.map(r => [r.id, r.plan_key, r.subscription_status, r.access_source]), [[id, "free", "free", "advert_free"]]);
      }
      const selected = await selectAdmWorkerServer(env, "free-advert");
      assert.deepEqual([selected?.id, selected?.plan_key, selected?.access_source], [id, "free", "advert_free"]);
      db.sqlite.exec("SAVEPOINT rental_swap");
      try {
        grantExpiring(db, 300);
        // The original rental is valid during the scope lookup but changes
        // before the single-row query. Neither this nor later ticks may starve the other server.
        db.beforeFirst = async sql => {
          if (!sql.includes("WITH complimentary_automation_entitlements")) return;
          db.beforeFirst = null;
          db.sqlite.prepare("UPDATE linked_servers SET nitrado_service_id='replacement' WHERE id=?").run(id);
        };
        const first = await selectAdmWorkerServer(env, "free-advert");
        assert.equal((await claim()).ok, false);
        assert.equal(first?.id, scope.linkedServerId);
        assert.equal((await selectAdmWorkerServer(env, "free-advert"))?.id, scope.linkedServerId);
        assert.equal(await selectAdmWorkerServer(env, "free-advert", { linkedServerId: id, force: true }), null);
        assert.deepEqual((await getDueMetadataRefreshServersFast(env, 1)).map(row => row.id), [scope.linkedServerId]);
      } finally {
        db.beforeFirst = null;
        db.sqlite.exec("ROLLBACK TO rental_swap; RELEASE rental_swap");
      }
      const context = await getAutomationContextForLinkedServer(env, id);
      assert.equal(context?.showcaseAccess.billingStatus, "canceled");
      assert.equal(context?.showcaseAccess.grantId, null);
      assert.equal(context?.showcaseAccess.listing.listingPlanKey, "free");
      assert.equal((await getDiscordPublishingContextForLinkedServer(env, id))?.discordPublishingEligible, false);
      const status = await invoke(admAutomationStatus, env, actor, "GET", undefined, id);
      assert.equal(status.status, 200);
      const result = await status.json() as { plan: { plan_key: string; access_source: string; subscription_status: string }; problem_flags: string[] };
      assert.equal(result.plan.plan_key, "free");
      assert.equal(result.plan.access_source, "advert_free");
      assert.equal(result.plan.subscription_status, "canceled");
      assert.ok(!result.problem_flags.includes("automation_access_inactive"));
      const debug = await getPublicCacheDebugForServer(env, id);
      assert.equal(debug.plan_key, "free");
      assert.ok(!debug.problem_flags.includes("subscription_not_active"));
      const health = await getAutomationHealth(env);
      assert.equal(health.due_server_diagnostics.find(row => row.linked_server_id === id)?.plan_key, "free");
      const trialHealth = await invoke(dashboardHealth, env, actor, "GET", undefined, id);
      assert.equal(trialHealth.status, 200);
      assert.equal((await trialHealth.json() as { current_plan: string }).current_plan, "free");
      const tick = await runAdmWorkerSyncTick({ ...env, MOCK_NITRADO: "true" }, {
        skipMetadataRefresh: true, maxRuntimeMs: 5_000,
      });
      assert.equal(tick.selected_linked_server_id, id);
      const state = db.sqlite.prepare(`SELECT last_adm_discovery_check_at, next_adm_discovery_due_at,
        last_adm_pull_at, next_adm_pull_due_at FROM server_sync_state WHERE guild_id = ?`).get(scope.guildId);
      const minutes = (next: unknown, last: unknown) => Math.round((Date.parse(String(next)) - Date.parse(String(last))) / 60_000);
      assert.equal(minutes(state?.next_adm_discovery_due_at, state?.last_adm_discovery_check_at), 60);
      assert.equal(minutes(state?.next_adm_pull_due_at, state?.last_adm_pull_at), 1440);
      assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_showcase_grants").get()?.n, 0);
      assert.equal(db.sqlite.prepare("SELECT status FROM server_subscriptions WHERE guild_id=?").get(scope.guildId)?.status, "canceled");
      for (const [column, replacement] of [["nitrado_service_id","replacement"],["user_id",other.id],["guild_id","other"],["status","deleted"],["platform","PSN"],["lifecycle_status","archived_hidden"],["merged_into_server_id",scope.linkedServerId]]) {
        db.sqlite.exec("SAVEPOINT changed_scope");
        db.sqlite.prepare(`UPDATE linked_servers SET ${column}=? WHERE id=?`).run(replacement,id);
        assert.equal((await claim()).ok, false, column);
        db.sqlite.exec("ROLLBACK TO changed_scope; RELEASE changed_scope");
      }
      db.sqlite.prepare("UPDATE server_subscriptions SET status='active' WHERE guild_id=?").run(scope.guildId);
      assert.equal((await claim()).ok, false);
      assert.equal((await getAutomationContextForLinkedServer(env, id))?.accessSource, "billing");
    } finally { digest.mock.restore(); }
  });
  await test("exact grant schedules only NukeTown status and ADM work without fabricating billing", async ({ db, env }) => {
    assert.equal((await getDueStatusAutomationServers(env, 10)).some((row) => row.id === scope.linkedServerId), false);
    const materialSubscriptions = () => db.sqlite.prepare(`SELECT id, guild_id, owner_discord_id, stripe_customer_id,
      stripe_subscription_id, stripe_price_id, plan_key, status, current_period_start, current_period_end,
      cancel_at_period_end, created_at FROM server_subscriptions ORDER BY id`).all();
    const subscriptionBefore = materialSubscriptions();
    await grant(env);
    const status = await getDueStatusAutomationServers(env, 10);
    const fastStatus = await getDueMetadataRefreshServersFast(env, 10);
    const discovery = await getDueAdmDiscoveryAutomationServers(env, 10);
    const adm = await getDueAdmAutomationServers(env, 10, 10 * 60 * 1000);
    for (const [kind, rows] of [["status", status], ["fast status", fastStatus], ["discovery", discovery], ["adm", adm]] as const) {
      const matching = rows.filter((row) => row.guild_id === scope.guildId);
      assert.deepEqual(matching.map((row) => row.id), [scope.linkedServerId], kind);
      assert.equal(matching[0]?.plan_key, "pro", kind);
      assert.equal(matching[0]?.subscription_status, "active", kind);
      assert.equal(matching[0]?.access_source, "complimentary_showcase", kind);
    }
    const worker = await selectAdmWorkerServer(env, "showcase-scheduler-test");
    assert.equal(worker?.id, scope.linkedServerId);
    assert.equal(worker?.access_source, "complimentary_showcase");
    assert.equal(worker?.plan_key, "pro");
    assert.deepEqual(materialSubscriptions(), subscriptionBefore);
  });
  await test("genuine Free servers receive Free scheduler coverage while canceled Pro remains excluded", async ({ db, env }) => {
    const canceledStatus = await getDueStatusAutomationServers(env, 10);
    assert.equal(canceledStatus.some((row) => row.guild_id === scope.guildId), false);

    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'free', status = 'inactive' WHERE guild_id = ?").run(scope.guildId);
    const expectedIds = [scope.linkedServerId, "same-guild-other-server"].sort();
    const selectors = [
      ["status", await getDueStatusAutomationServers(env, 10)],
      ["fast status", await getDueMetadataRefreshServersFast(env, 10)],
      ["discovery", await getDueAdmDiscoveryAutomationServers(env, 10)],
      ["adm", await getDueAdmAutomationServers(env, 10, 10 * 60 * 1000)],
    ] as const;
    for (const [kind, rows] of selectors) {
      const matching = rows.filter((row) => row.guild_id === scope.guildId);
      assert.deepEqual(matching.map((row) => row.id).sort(), expectedIds, kind);
      assert.ok(matching.every((row) => row.plan_key === "free"), kind);
      assert.ok(matching.every((row) => row.subscription_status === "inactive"), kind);
      assert.ok(matching.every((row) => row.access_source === "billing"), kind);
    }
    const health = await getAutomationHealth(env);
    assert.ok(health.due_metadata_jobs >= 2);
    assert.ok(health.due_adm_discovery_jobs >= 2);
    assert.ok(health.due_adm_jobs >= 2);
    assert.ok(health.due_server_diagnostics
      .filter((row) => row.guild_id === scope.guildId)
      .every((row) => row.skipped_reason !== "no_active_subscription"));
    const cacheDebug = await getPublicCacheDebugForServer(env, scope.linkedServerId);
    assert.equal(cacheDebug.plan_due_state.skipped_reason, null);
    assert.ok(!cacheDebug.problem_flags.includes("subscription_not_active"));
  });
  await test("transferred servers cannot inherit the former owner's paid automation identity", async ({ db, env }) => {
    db.sqlite.prepare(`INSERT INTO server_subscriptions (id, guild_id, owner_discord_id, stripe_customer_id,
      stripe_subscription_id, stripe_price_id, plan_key, status, current_period_start, current_period_end,
      cancel_at_period_end, created_at, updated_at)
      VALUES ('transferred-subscription', '11110000', ?, 'cus_previous', 'sub_previous', 'price_previous',
        'pro', 'active', '2026-09-01', '2026-10-01', 1, '2026-09-01', '2026-09-01')`).run(actor.discord_id);
    db.sqlite.prepare("UPDATE linked_servers SET user_id = ? WHERE id = 'same-owner-other-guild'").run(other.id);

    await getDueStatusAutomationServers(env, 10);

    const subscription = db.sqlite.prepare(`SELECT owner_discord_id, stripe_customer_id, stripe_subscription_id,
      stripe_price_id, plan_key, status, current_period_start, current_period_end, cancel_at_period_end
      FROM server_subscriptions WHERE guild_id = '11110000'`).get();
    assert.deepEqual({ ...subscription }, {
      owner_discord_id: other.discord_id,
      stripe_customer_id: null,
      stripe_subscription_id: null,
      stripe_price_id: null,
      plan_key: "free",
      status: "inactive",
      current_period_start: null,
      current_period_end: null,
      cancel_at_period_end: 0,
    });
    const due = await getDueStatusAutomationServers(env, 10);
    const transferred = due.find((row) => row.id === "same-owner-other-guild");
    assert.equal(transferred?.plan_key, "free");
    assert.equal(transferred?.subscription_status, "inactive");
  });
  await test("transferred servers replace former billing when the new owner has a Free account", async ({ db, env }) => {
    await upsertBillingAccount(env, { discordUserId: other.discord_id, planKey: "free", planStatus: "free" });
    db.sqlite.prepare(`INSERT INTO server_subscriptions (id, guild_id, owner_discord_id, stripe_customer_id,
      stripe_subscription_id, stripe_price_id, plan_key, status, current_period_start, current_period_end,
      cancel_at_period_end, created_at, updated_at)
      VALUES ('transferred-subscription', '11110000', ?, 'cus_previous', 'sub_previous', 'price_previous',
        'pro', 'active', '2026-09-01', '2026-10-01', 1, '2026-09-01', '2026-09-01')`).run(actor.discord_id);
    db.sqlite.prepare("UPDATE linked_servers SET user_id = ? WHERE id = 'same-owner-other-guild'").run(other.id);

    await getDueStatusAutomationServers(env, 10);

    const subscription = db.sqlite.prepare(`SELECT owner_discord_id, stripe_customer_id, stripe_subscription_id,
      stripe_price_id, plan_key, status, current_period_start, current_period_end, cancel_at_period_end
      FROM server_subscriptions WHERE guild_id = '11110000'`).get();
    assert.deepEqual({ ...subscription }, {
      owner_discord_id: other.discord_id,
      stripe_customer_id: null,
      stripe_subscription_id: null,
      stripe_price_id: null,
      plan_key: "free",
      status: "free",
      current_period_start: null,
      current_period_end: null,
      cancel_at_period_end: 0,
    });
  });
  await test("Free metadata refresh honors the configured status cadence", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'free', status = 'inactive' WHERE guild_id = ?").run(scope.guildId);
    await getDueStatusAutomationServers(env, 10);
    db.sqlite.prepare(`UPDATE server_sync_state SET next_status_check_due_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 minutes'),
      status_sync_started_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE guild_id = ?`).run(scope.guildId);
    db.sqlite.prepare(`UPDATE linked_servers SET player_count_last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes'),
      player_count_status = 'fresh' WHERE guild_id = ?`).run(scope.guildId);
    const early = await getDueMetadataRefreshServersFast(env, 10, 60_000);
    assert.equal(early.some((row) => row.guild_id === scope.guildId), false);
    db.sqlite.prepare("UPDATE server_sync_state SET next_status_check_due_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute') WHERE guild_id = ?").run(scope.guildId);
    const due = await getDueMetadataRefreshServersFast(env, 10, 60_000);
    assert.deepEqual(due.filter((row) => row.guild_id === scope.guildId).map((row) => row.id).sort(),
      [scope.linkedServerId, "same-guild-other-server"].sort());
  });
  await test("paid fast player-count claims preserve cadence while blocking duplicate and retry races", async ({ db, env }) => {
    await grant(env);
    await getDueStatusAutomationServers(env, 10);
    const now = Date.now();
    const stalePlayerCountAt = new Date(now - 5 * 60 * 1000).toISOString();
    const staleBefore = new Date(now - 60_000).toISOString();
    const statusDueLater = new Date(now + 30 * 60 * 1000).toISOString();
    const retryLater = new Date(now + 5 * 60 * 1000).toISOString();
    const freshPlayerCountAt = new Date(now).toISOString();

    db.sqlite.prepare(`UPDATE server_sync_state SET
      currently_checking_status = 0,
      status_sync_started_at = NULL,
      next_status_check_due_at = ?,
      next_retry_after = NULL
      WHERE guild_id = ?`).run(statusDueLater, scope.guildId);
    db.sqlite.prepare("UPDATE linked_servers SET player_count_last_checked_at = ? WHERE id = ?")
      .run(stalePlayerCountAt, scope.linkedServerId);

    const first = await markStatusCheckStarted(env, scope.guildId, {
      stalePlayerCountRefresh: { linkedServerId: scope.linkedServerId, before: staleBefore },
    });
    assert.equal(first.acquired, true, "paid fast refresh should not wait for the slower status cadence");
    await clearStatusCheckLock(env, scope.guildId, first.startedAt);

    db.sqlite.prepare("UPDATE linked_servers SET player_count_last_checked_at = ? WHERE id = ?")
      .run(freshPlayerCountAt, scope.linkedServerId);
    const duplicate = await markStatusCheckStarted(env, scope.guildId, {
      stalePlayerCountRefresh: { linkedServerId: scope.linkedServerId, before: staleBefore },
    });
    assert.equal(duplicate.acquired, false, "a refreshed player count must reject a duplicate fast claim");

    db.sqlite.prepare("UPDATE linked_servers SET player_count_last_checked_at = ? WHERE id = ?")
      .run(stalePlayerCountAt, scope.linkedServerId);
    db.sqlite.prepare("UPDATE server_sync_state SET next_retry_after = ? WHERE guild_id = ?")
      .run(retryLater, scope.guildId);
    const backoff = await markStatusCheckStarted(env, scope.guildId, {
      stalePlayerCountRefresh: { linkedServerId: scope.linkedServerId, before: staleBefore },
    });
    assert.equal(backoff.acquired, false, "retry backoff must reject a duplicate fast claim");
  });
  await test("complimentary ADM worker records Pro discovery and pull cadence", async ({ db, env }) => {
    await getDueStatusAutomationServers(env, 10);
    await runScheduledAdmSync({ ...env, MOCK_NITRADO: "true" }, { maxServers: 1, refreshMetadata: false });
    await grant(env);
    const result = await runAdmWorkerSyncTick({ ...env, MOCK_NITRADO: "true" }, {
      linkedServerId: scope.linkedServerId,
      force: true,
      skipMetadataRefresh: true,
      maxRuntimeMs: 5_000,
    });
    assert.equal(result.selected_linked_server_id, scope.linkedServerId);
    const state = db.sqlite.prepare(`SELECT last_adm_discovery_check_at, next_adm_discovery_due_at,
      last_adm_pull_at, next_adm_pull_due_at FROM server_sync_state WHERE guild_id = ?`).get(scope.guildId);
    assert.ok(state?.last_adm_discovery_check_at && state.next_adm_discovery_due_at);
    assert.ok(state?.last_adm_pull_at && state.next_adm_pull_due_at);
    const discoveryMinutes = (Date.parse(String(state.next_adm_discovery_due_at)) - Date.parse(String(state.last_adm_discovery_check_at))) / 60_000;
    const pullMinutes = (Date.parse(String(state.next_adm_pull_due_at)) - Date.parse(String(state.last_adm_pull_at))) / 60_000;
    assert.ok(discoveryMinutes >= 9.9 && discoveryMinutes <= 10.1, `discovery cadence ${discoveryMinutes}`);
    assert.ok(pullMinutes >= 29.9 && pullMinutes <= 30.1, `pull cadence ${pullMinutes}`);
  });
  await test("revoked grant removes NukeTown from every scheduler selector", async ({ env }) => {
    const grantId = await grant(env);
    await changeShowcaseGrant(env, actor, { action: "revoke", grantId, reason: "support_correction" });
    assert.equal((await getDueStatusAutomationServers(env, 10)).some((row) => row.id === scope.linkedServerId), false);
    assert.equal((await getDueMetadataRefreshServersFast(env, 10)).some((row) => row.id === scope.linkedServerId), false);
    assert.equal((await getDueAdmDiscoveryAutomationServers(env, 10)).some((row) => row.id === scope.linkedServerId), false);
    assert.equal((await getDueAdmAutomationServers(env, 10, 10 * 60 * 1000)).some((row) => row.id === scope.linkedServerId), false);
    assert.notEqual((await selectAdmWorkerServer(env, "revoked-showcase-scheduler-test"))?.id, scope.linkedServerId);
  });
  await test("Official Survival profile ranks completed time for this server only and locks guest rows", async ({ db, env }) => {
    await grant(env);
    const id = scope.linkedServerId;
    db.sqlite.prepare("UPDATE linked_servers SET server_type = 'SURVIVAL', server_category = 'survival' WHERE id IN (?, 'foreign-owner-server')").run(id);
    const add = db.sqlite.prepare("INSERT INTO player_profiles (id, linked_server_id, player_id, player_name, total_time_alive_seconds, deaths) VALUES (?,?,?,?,?,3)");
    add.run(randomUUID(), id, "local-1", "Alpine", 9057);
    add.run(randomUUID(), id, "local-2", "Valley", 0);
    add.run(randomUUID(), "foreign-owner-server", "other-1", "OtherCamp", 99999);
    const profile = await publicProfile(env);
    assert.deepEqual(profile.survival_leaderboard?.map(p => [p.rank, p.player_name, p.total_time_alive_seconds, p.deaths, p.kd_label]),
      [[1, "Alpine", 9057, 3, "Awaiting data"]]);
    assert.deepEqual(profile.top_players, profile.survival_leaderboard);
    const guest = await publicProfile(env, id, false);
    assert.deepEqual(guest.survival_leaderboard, []);
    assert.deepEqual(guest.top_players, []);
    assert.equal(JSON.stringify(guest).includes("Alpine"), false);
  });
  await test("both directories use leaderboard positions by server ID even with a shared guild and paid spotlight", async ({ db, env }) => {
    await grant(env);
    const ids = ["foreign-owner-server", "same-guild-other-server", "same-owner-other-guild", scope.linkedServerId];
    const kill = db.sqlite.prepare(`INSERT INTO kill_events (id, linked_server_id, killer_name, victim_name, distance, occurred_at)
      VALUES (?, ?, 'Synthetic attacker', 'Synthetic victim', 140, '2026-09-19T00:00:00Z')`);
    for (const [i, id] of ids.entries()) {
      for (let j = i; j < ids.length; j++) kill.run(randomUUID(), id);
    }
    db.sqlite.prepare("UPDATE server_public_cache SET network_rank = 93").run();
    const checkRanks = async () => {
      const board = await getPublicLeaderboardsPayload(env, true, { directory: "servers" });
      const ranks = new Map(board.top_servers.map(s => [s.server_id, s.rank]));
      assert.equal(ranks.size, 4);
      for (const loggedIn of [false, true]) {
        const payload = await getPublicServersPayload(env, null, loggedIn);
        assert.ok("servers" in payload);
        assert.equal(payload.servers.length, 4);
        for (const server of payload.servers) {
          assert.equal(server.rank, ranks.get(server.linked_server_id));
          assert.equal(server.stats?.rank, server.rank);
          if (!loggedIn) {
            assert.equal(server.is_locked, true);
            assert.equal(server.score_breakdown, null);
            assert.equal(server.kd, null);
            assert.deepEqual(server.top_players, []);
            assert.equal(server.public_discord_invite, null);
          }
        }
      }
      return ranks;
    };
    assert.equal((await checkRanks()).get(scope.linkedServerId), 4);
    for (let i = 0; i < 6; i++) kill.run(randomUUID(), scope.linkedServerId);
    assert.equal((await checkRanks()).get(scope.linkedServerId), 1);
  });
  await test("missing platform uses only the linked console log and never publishes the name", async ({ db, env }) => {
    await grant(env);
    const id = scope.linkedServerId;
    const psFile = "DayZServer_PS4_x64_2026-09-01_11-22-33.ADM";
    const xboxFile = "DayZServer_X1_x64_2026-09-01_11-22-33.ADM";
    db.sqlite.prepare("UPDATE linked_servers SET platform = NULL WHERE id = ?").run(id);
    db.sqlite.prepare("INSERT INTO adm_sync_state (id, linked_server_id, last_processed_file) VALUES (?, ?, ?)").run(randomUUID(), id, psFile);
    for (const loggedIn of [false, true]) {
      const profile = await publicProfile(env, id, loggedIn);
      assert.equal(profile.platform, "PlayStation");
      assert.equal(JSON.stringify(profile).includes(psFile), false);
      const listing = await getPublicServersPayload(env, null, loggedIn);
      assert.ok("servers" in listing);
      assert.equal(listing.servers.find(row => row.linked_server_id === id)?.platform, "PlayStation");
      assert.equal(JSON.stringify(listing).includes(psFile), false);
    }
    db.sqlite.prepare("UPDATE adm_sync_state SET latest_adm_file = ? WHERE linked_server_id = ?").run(xboxFile, id);
    assert.equal((await publicProfile(env)).platform, "Xbox");
    db.sqlite.prepare("UPDATE linked_servers SET platform = 'PSN' WHERE id = ?").run(id);
    assert.equal((await publicProfile(env)).platform, "PlayStation");
  });
  await test("scheduled Nitrado status survives missing players and stays scoped to its service", async ({ db, env }) => {
    await grant(env);
    await getDueStatusAutomationServers(env, 10);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'pending' WHERE id != ?").run(scope.linkedServerId);
    const scheduled = { ...env, TOKEN_ENCRYPTION_KEY: "synthetic-only-test-key" };
    await seedNitradoConnection(db, scheduled, scope.linkedServerId, "status-fixture");
    const check = async (state: string, players: number | null, service: string = scope.nitradoServiceId) => {
      db.sqlite.prepare("UPDATE server_sync_state SET next_status_check_due_at = NULL WHERE guild_id = ?").run(scope.guildId);
      db.sqlite.prepare("UPDATE linked_servers SET player_count_last_checked_at = NULL WHERE id = ?").run(scope.linkedServerId);
      const calls: string[] = [];
      globalThis.fetch = async (input) => {
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
        calls.push(path);
        if (path.endsWith("/games/players")) return players === null ? new Response(null, { status: 503 }) :
          Response.json({ data: { players: Array.from({ length: players }, () => ({ online: true })) } });
        if (state === "timeout") throw new Error("synthetic timeout");
        return Response.json({ status: "success", data: { gameserver: {
          service_id: service, status: state, online: false, slots: 20,
        } } });
      };
      try {
        await refreshLivePlayerCountsForActiveServers(scheduled, {
          maxServers: 1, queueDiscordUpdates: false, patchHomeStats: false, skipAutomationMaintenance: true,
        });
      } finally { globalThis.fetch = originalFetch; }
      assert.deepEqual(calls.sort(), ["", "/games/players"].map(suffix => "/services/" + scope.nitradoServiceId + "/gameservers" + suffix));
      assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM dzn_server_status_evidence WHERE server_id != ?").get(scope.linkedServerId)?.n, 0);
      return publicProfile(env);
    };
    const busy = await check("started", 3);
    assert.equal(busy.current_players, 3);
    assert.equal(publicServerStatusPresentation(busy).label, "Online");
    assert.equal(publicServerStatusPresentation(await check("started", 0)).label, "Online");
    assert.equal(publicServerStatusPresentation(await check("stopped", null)).label, "Offline");
    assert.equal(db.sqlite.prepare("SELECT last_server_restart_at FROM server_sync_state WHERE guild_id = ?").get(scope.guildId)?.last_server_restart_at, null);
    const reboot = await check("restarting", null);
    assert.equal(reboot.is_online, false);
    assert.equal(publicServerStatusPresentation(reboot).label, "Restarting");
    assert.equal(publicServerStatusPresentation(await publicProfile(env, scope.linkedServerId, false)).label, "Restarting");
    assert.ok(db.sqlite.prepare("SELECT last_server_restart_at FROM server_sync_state WHERE guild_id = ?").get(scope.guildId)?.last_server_restart_at);
    const expired = new Date(Date.now() - 16 * 60_000).toISOString();
    db.sqlite.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at = ?").run(expired);
    for (const state of ["timeout", "unknown", "wrong-service"]) {
      const unrelated = await check(state === "wrong-service" ? "started" : state, 4, state === "wrong-service" ? "99999999" : scope.nitradoServiceId);
      assert.equal(unrelated.server_status_confirmed_at, expired);
      assert.equal(unrelated.current_players, 4);
      assert.equal(publicServerStatusPresentation(unrelated).label, "Status unavailable");
    }
    assert.equal(publicServerStatusPresentation(await check("started", 2)).label, "Online");
  });
  await test("metadata scheduler rechecks a selected grant before Nitrado work", async ({ db, env }) => {
    await getDueStatusAutomationServers(env, 10);
    const grantId = await grant(env);
    let revoked = false;
    db.beforeFirst = (sql) => {
      if (revoked || !sql.includes("WITH active_grant AS")) return;
      revoked = true;
      db.beforeFirst = null;
      revokeSql(db, grantId);
    };
    const result = await refreshLivePlayerCountsForActiveServers({ ...env, MOCK_NITRADO: "true" }, {
      maxServers: 1,
      queueDiscordUpdates: false,
      patchHomeStats: false,
    });
    assert.equal(revoked, true);
    assert.equal(result.succeeded, 0);
    assert.equal(result.failed, 0);
    assert.equal(result.skipped, 1);
    assert.equal(result.results[0]?.phase, "access_recheck");
  });
  await test("metadata scheduler claims access at the final Nitrado boundary", async ({ db, env }) => {
    const grantId = await grant(env);
    const before = db.sqlite.prepare(`SELECT current_players, max_players, player_count_last_checked_at,
      metadata_last_checked_at FROM linked_servers WHERE id = ?`).get(scope.linkedServerId);
    let accessReads = 0;
    db.beforeFirst = (sql) => {
      if (!sql.includes("WITH active_grant AS")) return;
      accessReads += 1;
      if (accessReads !== 2) return;
      db.beforeFirst = null;
      revokeSql(db, grantId);
    };
    const result = await refreshLivePlayerCountsForActiveServers({ ...env, MOCK_NITRADO: "true" }, {
      maxServers: 1,
      queueDiscordUpdates: false,
      patchHomeStats: false,
    });
    assert.equal(accessReads, 2);
    assert.equal(result.succeeded, 0);
    assert.equal(result.failed, 0);
    assert.equal(result.skipped, 1);
    assert.equal(result.results[0]?.phase, "execution_claim");
    assert.deepEqual(db.sqlite.prepare(`SELECT current_players, max_players, player_count_last_checked_at,
      metadata_last_checked_at FROM linked_servers WHERE id = ?`).get(scope.linkedServerId), before);
  });
  await test("ADM worker rechecks a selected grant before Nitrado work", async ({ db, env }) => {
    await getDueStatusAutomationServers(env, 10);
    const grantId = await grant(env);
    let revoked = false;
    db.afterFirst = (sql) => {
      if (revoked || !sql.includes("eligible AS")) return;
      revoked = true;
      db.afterFirst = null;
      revokeSql(db, grantId);
    };
    const result = await runAdmWorkerSyncTick({ ...env, MOCK_NITRADO: "true" }, {
      linkedServerId: scope.linkedServerId,
      force: true,
      maxRuntimeMs: 5_000,
    });
    assert.equal(revoked, true);
    assert.equal(result.selected_linked_server_id, null);
    assert.equal(result.skipped_not_due, 1);
    assert.match(result.message, /access changed/i);
  });
  await test("ADM worker claims access at the final Nitrado boundary", async ({ db, env }) => {
    await getDueStatusAutomationServers(env, 10);
    const grantId = await grant(env);
    let accessReads = 0;
    db.beforeFirst = (sql) => {
      if (!sql.includes("WITH active_grant AS")) return;
      accessReads += 1;
      if (accessReads !== 2) return;
      db.beforeFirst = null;
      revokeSql(db, grantId);
    };
    const result = await runAdmWorkerSyncTick({ ...env, MOCK_NITRADO: "true" }, {
      linkedServerId: scope.linkedServerId,
      force: true,
      skipMetadataRefresh: true,
      maxRuntimeMs: 5_000,
    });
    assert.equal(accessReads, 2);
    assert.equal(result.selected_linked_server_id, scope.linkedServerId);
    assert.equal(result.failed, 0);
    assert.equal(result.skipped_not_due, 1);
    assert.match(result.message, /access changed/i);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM adm_import_jobs WHERE server_id = ?").get(scope.linkedServerId)?.n, 0);
  });
  await test("paid scheduler selection remains available before migration 0069", async ({ env }) => {
    await upsertBillingAccount(env, { discordUserId: actor.discord_id, planKey: "pro", planStatus: "active" });
    const status = await getDueStatusAutomationServers(env, 10);
    assert.ok(status.some((row) => row.id === scope.linkedServerId));
    assert.ok(status.every((row) => row.access_source === "billing"));
  }, false);
  await test("Free scheduler selection remains available before migration 0069", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'free', status = 'inactive' WHERE guild_id = ?").run(scope.guildId);
    const status = await getDueStatusAutomationServers(env, 10);
    assert.deepEqual(status.filter((row) => row.guild_id === scope.guildId).map((row) => row.id).sort(),
      [scope.linkedServerId, "same-guild-other-server"].sort());
    assert.ok(status.every((row) => row.access_source === "billing"));
  }, false);
  await test("revoked exact grant rolls back official event creation", async ({ db, env }) => {
    const creatorEnv = { ...env, DZN_PLATFORM_CREATOR_DISCORD_ID: scope.ownerDiscordId } as Env;
    const grantId = await grant(creatorEnv);
    db.beforeBatch = () => revokeSql(db, grantId);
    const created = await createCompetitiveEvent(creatorEnv, actor, {
      hosting_server_id: scope.linkedServerId,
      name: "Revoked NukeTown Cup",
      event_type: "community_cup",
      status: "registration_open",
      visibility: "public",
    });
    db.beforeBatch = null;
    assert.equal(created.ok, false);
    assert.equal(created.error, "HOST_AUTHORIZATION_CHANGED");
    for (const table of ["competitive_events", "competitive_event_servers", "competitive_event_activity"]) {
      assert.equal(db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, 0, table);
    }
  });
  await test("duplicate billing inserted after complimentary resolution rolls back official event creation", async ({ db, env }) => {
    const creatorEnv = { ...env, DZN_PLATFORM_CREATOR_DISCORD_ID: scope.ownerDiscordId } as Env;
    permitDuplicateSubscriptionRows(db);
    await grant(creatorEnv);
    db.beforeBatch = () => {
      db.beforeBatch = null;
      db.sqlite.prepare(`INSERT INTO server_subscriptions (id, guild_id, owner_discord_id, plan_key, status,
        stripe_customer_id, stripe_subscription_id, current_period_end, created_at, updated_at)
        VALUES ('racing-duplicate-subscription', ?, ?, 'starter', 'canceled',
          'cus_racing_duplicate', 'sub_racing_duplicate', '2026-07-18', '2026-01-01', '2026-01-01')`)
        .run(scope.guildId, scope.ownerDiscordId);
    };
    const created = await createCompetitiveEvent(creatorEnv, actor, {
      hosting_server_id: scope.linkedServerId,
      name: "Duplicate Billing Race Cup",
      event_type: "community_cup",
      status: "registration_open",
      visibility: "public",
    });
    assert.equal(created.ok, false);
    assert.equal(created.error, "HOST_AUTHORIZATION_CHANGED");
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_subscriptions WHERE guild_id = ?").get(scope.guildId)?.n, 2);
    for (const table of ["competitive_events", "competitive_event_servers", "competitive_event_activity"]) {
      assert.equal(db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, 0, table);
    }
  });
  await test("exact grant enables only NukeTown CTF matchmaking without fabricating billing", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const locked = await processServerMatchmakingOptIn(env, scope.linkedServerId);
    assert.equal(locked.ok, false);
    assert.equal(locked.status, "plan_locked");

    await grant(env);
    const queued = await processServerMatchmakingOptIn(env, scope.linkedServerId);
    assert.equal(queued.ok, true);
    if (!queued.ok) throw new Error("Expected exact grant CTF matchmaking access");
    assert.equal(queued.plan_key, "pro");
    assert.equal(queued.access_source, "complimentary_showcase");
    assert.equal(db.sqlite.prepare("SELECT is_searching_for_match FROM linked_servers WHERE id = ?").get(scope.linkedServerId)?.is_searching_for_match, 1);

    const unrelated = await processServerMatchmakingOptIn(env, "same-guild-other-server");
    assert.equal(unrelated.ok, false);
    assert.equal(unrelated.status, "plan_locked");
    assert.equal(db.sqlite.prepare("SELECT is_searching_for_match FROM linked_servers WHERE id = ?").get("same-guild-other-server")?.is_searching_for_match, 0);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("inactive paid labels preserve Free Discord posts without unlocking Pro posts", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "pro", ["basic_status_embed"], "ambiguous-free-test", {
      linkedServerId: scope.linkedServerId,
    }), 0);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "pro", ["basic_status_embed"], "free-baseline-test", {
      linkedServerId: scope.linkedServerId,
    }), 1);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "pro", ["priority_status_embed"], "inactive-pro-test", {
      linkedServerId: scope.linkedServerId,
    }), 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM automation_jobs WHERE job_type = 'discord-post-update'").get()?.n, 1);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("exact grant enables only NukeTown Discord queue access without fabricating billing", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const locked = await getAutomationContextForLinkedServer(env, scope.linkedServerId);
    assert.equal(locked?.planKey, "pro");
    assert.equal(locked?.subscriptionStatus, "canceled");
    assert.equal(locked?.accessSource, "billing");
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "pro", ["priority_status_embed"], "canceled-pro-test", {
      linkedServerId: scope.linkedServerId,
    }), 0);

    await grant(env);
    const unlocked = await getAutomationContextForLinkedServer(env, scope.linkedServerId);
    assert.equal(unlocked?.planKey, "pro");
    assert.equal(unlocked?.subscriptionStatus, "active");
    assert.equal(unlocked?.accessSource, "complimentary_showcase");
    const ambiguousResponse = await invoke(postingDestinations, env, actor, "GET");
    assert.equal(ambiguousResponse.status, 200);
    const ambiguousPayload = await ambiguousResponse.json() as { post_type_options: Array<{ key: string; allowed_by_plan: boolean }> };
    assert.equal(ambiguousPayload.post_type_options.find((option) => option.key === "priority_status_embed")?.allowed_by_plan, false);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["priority_status_embed"], "ambiguous-grant-test", {
      linkedServerId: scope.linkedServerId,
    }), 0);
    assert.equal((await invoke(runAutoPostsNow, env, actor, "POST", {})).status, 403);

    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    assert.equal((await invoke(runAutoPostsNow, env, actor, "POST", {})).status, 200);
    const queued = await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["priority_status_embed"], "exact-grant-test", {
      linkedServerId: scope.linkedServerId,
    });
    assert.equal(queued, 1);

    const dispatched = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
    assert.equal(dispatched.ok, true);
    assert.equal(dispatched.results[0]?.status, "skipped_disabled");
    assert.equal(dispatched.results[0]?.reason, "No saved posting destination exists.");

    const unrelated = await getAutomationContextForLinkedServer(env, "same-guild-other-server");
    assert.equal(unrelated?.accessSource, "billing");
    assert.equal(unrelated?.subscriptionStatus, "canceled");
    const unrelatedQueued = await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["priority_status_embed"], "unrelated-test", {
      linkedServerId: "same-guild-other-server",
    });
    assert.equal(unrelatedQueued, 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM automation_jobs WHERE job_type = 'discord-post-update'").get()?.n, 1);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("grant-backed manual ADM import reaches scoped Discord queueing", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    const result = await importAdmTextForServer(env, {
      linkedServerId: scope.linkedServerId,
      filename: "DayZServer_PS4_x64_2026-09-24_05-20-00.ADM",
      admText: '05:20:01 | Player "SyntheticVictim" (DEAD) (id=VICTIM_ID pos=<6400, 9000, 10>) killed by Player "SyntheticKiller" (id=KILLER_ID pos=<6401, 9001, 10>) with M4-A1 from 12.5 meters',
      source: "manual_paste",
    });
    assert.equal(result.ok, true);
    assert.equal(result.written_kills, 1);
    assert.equal(result.discord_jobs_queued > 0, true);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM automation_jobs WHERE job_type = 'discord-post-update'").get()?.n, result.discord_jobs_queued);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("exact grant unlocks destination controls and eligible due posts cannot be starved", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();

    const response = await invoke(postingDestinations, env, actor, "GET");
    assert.equal(response.status, 200);
    const payload = await response.json() as { post_type_options: Array<{ key: string; allowed_by_plan: boolean; listing_plan_key: string }> };
    const priorityStatus = payload.post_type_options.find((option) => option.key === "priority_status_embed");
    assert.equal(priorityStatus?.allowed_by_plan, true);
    assert.equal(priorityStatus?.listing_plan_key, "pro");

    for (let index = 0; index < 9; index += 1) {
      db.sqlite.prepare(`INSERT INTO server_posting_destinations (
        id, guild_id, post_type, discord_channel_id, enabled, created_by_discord_id, created_at, updated_at
      ) VALUES (?, ?, 'priority_status_embed', ?, 1, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`)
        .run(`ineligible-${String(index).padStart(2, "0")}`, `ineligible-guild-${index}`, `9000000${index}`, actor.discord_id);
    }
    db.sqlite.prepare(`INSERT INTO server_posting_destinations (
      id, guild_id, post_type, discord_channel_id, enabled, created_by_discord_id, created_at, updated_at
    ) VALUES (?, ?, 'priority_status_embed', '99999999', 1, ?, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
      .run("zz-eligible", scope.guildId, actor.discord_id);

    let destinationScanPages = 0;
    db.beforeAll = (sql) => {
      if (/FROM server_posting_destinations AS destinations/.test(sql)) destinationScanPages += 1;
    };
    const firstTick = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
    db.beforeAll = null;
    assert.equal(firstTick.ok, true);
    assert.equal(firstTick.processed, 0);
    assert.equal(destinationScanPages, 2);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_posting_state WHERE guild_id = '__dzn_internal__'").get()?.n, 1);
    const cursorPayload = db.sqlite.prepare("SELECT last_payload_hash FROM server_posting_state WHERE guild_id = '__dzn_internal__'").get()?.last_payload_hash;
    assert.deepEqual(JSON.parse(String(cursorPayload)), { destinationId: "ineligible-07" });
    assert.equal((await getOwnerDiscordOverview(env)).lastPostAttempt, null);

    const resumedTick = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
    assert.equal(resumedTick.ok, true);
    assert.equal(resumedTick.processed, 1);
    assert.equal(resumedTick.results[0]?.guild_id, scope.guildId);
    assert.equal(resumedTick.results[0]?.status, "no_message_id");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("exact grant outranks active Starter only for NukeTown Discord dispatch", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'starter', status = 'active'").run();
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.sqlite.prepare(`INSERT INTO server_posting_destinations (
      id, guild_id, post_type, discord_channel_id, enabled, created_by_discord_id, created_at, updated_at
    ) VALUES (?, ?, 'priority_status_embed', '99999999', 1, ?, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
      .run(randomUUID(), scope.guildId, actor.discord_id);

    const dispatched = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
    assert.equal(dispatched.processed, 1);
    assert.equal(dispatched.results[0]?.guild_id, scope.guildId);
    assert.equal(dispatched.results[0]?.status, "no_message_id");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("ambiguous grant preserves active Starter Discord access", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'starter', status = 'active'").run();
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    await grant(env);

    const response = await invoke(postingDestinations, env, actor, "GET");
    assert.equal(response.status, 200);
    const payload = await response.json() as { post_type_options: Array<{ key: string; allowed_by_plan: boolean; listing_plan_key: string }> };
    const basic = payload.post_type_options.find((option) => option.key === "basic_status_embed");
    const priority = payload.post_type_options.find((option) => option.key === "priority_status_embed");
    assert.equal(basic?.allowed_by_plan, true);
    assert.equal(basic?.listing_plan_key, "starter");
    assert.equal(priority?.allowed_by_plan, false);
    assert.equal((await invoke(runAutoPostsNow, env, actor, "POST", {})).status, 200);

    const saved = await invoke(postingDestinations, env, actor, "POST", {
      post_type: "basic_status_embed",
      discord_channel_id: "99999999",
      enabled: true,
    });
    assert.equal(saved.status, 200);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "pro", ["basic_status_embed"], "starter-fallback", {
      linkedServerId: scope.linkedServerId,
    }), 1);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "pro", ["priority_status_embed"], "grant-still-ambiguous", {
      linkedServerId: scope.linkedServerId,
    }), 0);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("revoked grant cannot commit a posting destination save", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    await getAutomationContextForLinkedServer(env, scope.linkedServerId);
    db.beforeBatch = () => revokeSql(db, grantId);
    const response = await invoke(postingDestinations, env, actor, "POST", {
      post_type: "priority_status_embed",
      discord_channel_id: "99999999",
      enabled: true,
    });
    db.beforeBatch = null;
    assert.equal(response.status, 403);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_posting_destinations WHERE guild_id = ?").get(scope.guildId)?.n, 0);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("a newly eligible same-guild server blocks the atomic destination save", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.beforeBatch = () => db.sqlite.prepare("UPDATE linked_servers SET status = 'live', lifecycle_status = 'active_live' WHERE id = 'same-guild-other-server'").run();
    const response = await invoke(postingDestinations, env, actor, "POST", {
      post_type: "priority_status_embed",
      discord_channel_id: "99999999",
      enabled: true,
    });
    db.beforeBatch = null;
    assert.equal(response.status, 403);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_posting_destinations WHERE guild_id = ?").get(scope.guildId)?.n, 0);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("inactive billing cannot race an ambiguous Free destination save", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.beforeBatch = () => db.sqlite.prepare("UPDATE linked_servers SET status = 'live', lifecycle_status = 'active_live' WHERE id = 'same-guild-other-server'").run();
    const response = await invoke(postingDestinations, env, actor, "POST", {
      post_type: "basic_status_embed",
      discord_channel_id: "99999999",
      enabled: true,
    });
    db.beforeBatch = null;
    assert.equal(response.status, 403);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_posting_destinations WHERE guild_id = ?").get(scope.guildId)?.n, 0);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("revoked grant blocks a Discord test immediately before delivery", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    await getAutomationContextForLinkedServer(env, scope.linkedServerId);
    let revoked = false;
    db.beforeFirst = (sql) => {
      if (revoked || !/SELECT discord_message_id FROM server_posting_state/.test(sql)) return;
      revoked = true;
      revokeSql(db, grantId);
    };
    const response = await invoke(postingDestinations, env, actor, "POST", {
      action: "test",
      channel_id: "99999999",
      test_post_type: "priority_status_embed",
      discord_webhook_url: "https://discord.com/api/webhooks/12345678/local-test-token",
    });
    db.beforeFirst = null;
    assert.equal(response.status, 200);
    const payload = await response.json() as { test_post: { ok: boolean; mode: string } };
    assert.equal(revoked, true);
    assert.equal(payload.test_post.ok, false);
    assert.equal(payload.test_post.mode, "access_revoked");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("Starter fallback preserves a grouped basic test after grant revocation", async ({ db, env }) => {
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    let changed = false;
    db.beforeFirst = (sql) => {
      if (changed || !/SELECT discord_message_id FROM server_posting_state/.test(sql)) return;
      changed = true;
      revokeSql(db, grantId);
      db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'starter', status = 'active'").run();
    };
    const response = await invoke(postingDestinations, env, actor, "POST", {
      action: "test",
      channel_id: "99999999",
      test_post_type: "basic_status_embed",
      discord_webhook_url: "https://discord.com/api/webhooks/12345678/local-test-token",
    });
    db.beforeFirst = null;
    assert.equal(response.status, 200);
    const payload = await response.json() as { test_post: { ok: boolean; mode: string } };
    assert.equal(changed, true);
    assert.equal(payload.test_post.ok, false);
    assert.equal(payload.test_post.mode, "not_configured");
  });
  await test("Starter fallback preserves a basic save test after grant revocation", async ({ db, env }) => {
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    let changed = false;
    db.beforeFirst = (sql) => {
      if (changed || !/SELECT discord_message_id FROM server_posting_state/.test(sql)) return;
      changed = true;
      revokeSql(db, grantId);
      db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'starter', status = 'active'").run();
    };
    const response = await invoke(postingDestinations, env, actor, "POST", {
      post_type: "basic_status_embed",
      discord_channel_id: "99999999",
      discord_webhook_url: "https://discord.com/api/webhooks/12345678/local-test-token",
      enabled: true,
      send_test_post: true,
    });
    db.beforeFirst = null;
    assert.equal(response.status, 200);
    const payload = await response.json() as { test_post: { ok: boolean; mode: string } };
    assert.equal(changed, true);
    assert.equal(payload.test_post.ok, false);
    assert.equal(payload.test_post.mode, "not_configured");
  });
  await test("revoked exact grant blocks a previously queued Discord publish", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["priority_status_embed"], "revoke-test", {
      linkedServerId: scope.linkedServerId,
    }), 1);
    revokeSql(db, grantId);
    const dispatched = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
    assert.equal(dispatched.results[0]?.status, "skipped_plan_locked");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("queued grant delivery revalidates immediately before Discord send", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.sqlite.prepare(`INSERT INTO server_posting_destinations (
      id, guild_id, post_type, discord_channel_id, enabled, created_by_discord_id, created_at, updated_at
    ) VALUES ('queued-delivery', ?, 'priority_status_embed', '99999999', 1, ?, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
      .run(scope.guildId, actor.discord_id);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["priority_status_embed"], "queued-race-test", {
      linkedServerId: scope.linkedServerId,
    }), 1);
    let revoked = false;
    db.beforeFirst = (sql) => {
      if (revoked || !/SELECT discord_message_id, last_payload_hash, last_edited_at, last_dispatch_status FROM server_posting_state/.test(sql)) return;
      revoked = true;
      revokeSql(db, grantId);
    };
    const dispatched = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
    db.beforeFirst = null;
    assert.equal(revoked, true);
    assert.equal(dispatched.results[0]?.status, "skipped_plan_locked");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("timed-out bot create does not risk a second message", async ({ db, env }) => {
    env.DISCORD_BOT_TOKEN = "synthetic-bot-token";
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.sqlite.prepare(`INSERT INTO server_posting_destinations (
      id, guild_id, post_type, discord_channel_id, enabled, created_by_discord_id, created_at, updated_at
    ) VALUES ('bot-timeout-retry', ?, 'priority_status_embed', '99999999', 1, ?,
      '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
      .run(scope.guildId, actor.discord_id);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["priority_status_embed"], "bot-timeout-retry", {
      linkedServerId: scope.linkedServerId,
    }), 1);

    const previousFetch = globalThis.fetch;
    const nonces: string[] = [];
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { nonce?: string; enforce_nonce?: boolean };
      assert.equal(body.enforce_nonce, true);
      nonces.push(body.nonce ?? "");
      if (nonces.length === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted", "AbortError")), { once: true });
        });
      }
      return new Response(JSON.stringify({ id: "reconciled-message" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      const startedAt = Date.now();
      const timedOut = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1, deadlineMs: 500 });
      assert.ok(Date.now() - startedAt < 800, "Discord request must stay inside the remaining dispatch budget.");
      assert.equal(timedOut.failed, 1);
      assert.equal(db.sqlite.prepare("SELECT status FROM automation_jobs WHERE job_type = 'discord-post-update'").get()?.status, "queued");
      assert.notEqual(db.sqlite.prepare("SELECT last_dispatch_status FROM server_posting_state WHERE guild_id = ?").get(scope.guildId)?.last_dispatch_status, "webhook_delivery_ambiguous");

      db.sqlite.prepare("UPDATE automation_jobs SET run_after = '2026-01-01T00:00:00.000Z' WHERE job_type = 'discord-post-update'").run();
      const retried = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
      assert.equal(retried.sent, 0);
      assert.equal(retried.results[0]?.status, "skipped_unchanged");
      assert.equal(db.sqlite.prepare("SELECT status FROM automation_jobs WHERE job_type = 'discord-post-update'").get()?.status, "completed");
      assert.equal(nonces.length, 1);
    } finally {
      globalThis.fetch = previousFetch;
      revokeSql(db, grantId);
    }
  });
  await test("upstream errors after a create never trigger a replacement", async ({ db, env }) => {
    env.DISCORD_BOT_TOKEN = "synthetic-bot-token";
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.sqlite.prepare(`INSERT INTO server_posting_destinations (
      id, guild_id, post_type, discord_channel_id, enabled, created_by_discord_id, created_at, updated_at
    ) VALUES ('bot-timeout-stop', ?, 'priority_status_embed', '99999999', 1, ?,
      '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
      .run(scope.guildId, actor.discord_id);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["priority_status_embed"], "bot-timeout-stop", {
      linkedServerId: scope.linkedServerId,
    }), 1);

    const previousFetch = globalThis.fetch;
    const nonces: string[] = [];
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { nonce?: string };
      nonces.push(body.nonce ?? "");
      return new Response("upstream error", { status: 502 });
    };
    try {
      const first = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
      assert.equal(first.failed, 1);
      assert.equal(db.sqlite.prepare("SELECT last_dispatch_status FROM server_posting_state WHERE guild_id = ?").get(scope.guildId)?.last_dispatch_status, "bot_delivery_ambiguous");

      db.sqlite.prepare("UPDATE automation_jobs SET run_after = '2026-01-01T00:00:00.000Z' WHERE job_type = 'discord-post-update'").run();
      db.sqlite.prepare("UPDATE server_public_cache SET current_player_count = 8").run();
      const suppressed = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
      assert.equal(suppressed.failed, 0);
      assert.equal(suppressed.results[0]?.status, "skipped_unchanged");
      assert.equal(nonces.length, 1, "Changed data must not replace an unconfirmed create.");
    } finally {
      globalThis.fetch = previousFetch;
      revokeSql(db, grantId);
    }
  });
  await test("forced dispatch cannot publish an unimplemented admin event feed", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'pro', status = 'active' WHERE guild_id = ?").run(scope.guildId);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.sqlite.prepare(`INSERT INTO server_posting_destinations
      (id, guild_id, post_type, discord_channel_id, discord_webhook_url, enabled, created_by_discord_id, created_at, updated_at)
      VALUES ('admin-feed', ?, 'admin_logs_embed', '99999999', 'https://discord.com/api/webhooks/12345678/local-test-token', 1, ?, '2026-09-01', '2026-09-01')`)
      .run(scope.guildId, actor.discord_id);
    const previousFetch = globalThis.fetch;
    let sent = 0;
    globalThis.fetch = async () => { sent += 1; return Response.json({ id: 'test' }); };
    try {
      const result = await dispatchDiscordPostsForGuild(env, scope.guildId, { maxJobs: 5, force: true });
      assert.equal(result.posted, 0);
      assert.equal(sent, 0);
      assert.equal(result.results[0]?.status, "skipped_no_data");
    } finally { globalThis.fetch = previousFetch; }
  });
  await test("Starter edits one real-data status and never receives Pro recap", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'starter', status = 'active' WHERE guild_id = ?").run(scope.guildId);
    for (const [id, type] of [["a-starter-status", "basic_status_embed"], ["b-pro-recap", "weekly_recap"]]) {
      db.sqlite.prepare(`INSERT INTO server_posting_destinations
        (id, guild_id, post_type, discord_channel_id, discord_webhook_url, enabled, created_by_discord_id, created_at, updated_at)
        VALUES (?, ?, ?, '99999999', 'https://discord.com/api/webhooks/12345678/local-test-token', 1, ?, '2026-09-01', '2026-09-01')`)
        .run(id, scope.guildId, type, actor.discord_id);
    }
    const original = globalThis.fetch;
    const methods: string[] = [];
    globalThis.fetch = async (_input, init) => {
      methods.push(init?.method ?? "GET");
      return Response.json({ id: "starter-existing-message" });
    };
    const dispatch = () => dispatchDiscordPostsForGuild(env, scope.guildId, { maxJobs: 25 });
    const ageStatus = (minutes: number) => db.sqlite.prepare("UPDATE server_posting_state SET last_edited_at = ? WHERE guild_id = ?")
      .run(new Date(Date.now() - minutes * 60_000).toISOString(), scope.guildId);
    try {
      const firstRuns = await Promise.all([dispatch(), dispatch()]);
      assert.equal(firstRuns.reduce((count, result) => count + result.sent, 0), 1);
      assert.deepEqual(methods, ["POST"], "Overlapping runs create one message, with no Starter recap.");
      ageStatus(8);
      db.sqlite.prepare("UPDATE server_posting_state SET last_payload_hash = ? WHERE guild_id = ?").run("a".repeat(64), scope.guildId);
      assert.match((await dispatch()).results[0]?.reason ?? "", /baseline without editing Discord/);
      assert.deepEqual(methods, ["POST"]);
      db.sqlite.prepare("UPDATE server_public_cache SET last_status_update_at = '2026-09-02'").run();
      assert.equal((await dispatch()).results[0]?.status, "skipped_unchanged");
      db.sqlite.prepare("UPDATE server_public_cache SET current_player_count = 8").run();
      ageStatus(6);
      assert.equal((await dispatch()).posted, 0, "Starter must stay quiet before seven minutes.");
      ageStatus(8);
      const changed = await dispatch();
      assert.equal(changed.edited, 1);
      assert.equal(changed.results[0]?.message_id, "starter-existing-message");
      assert.deepEqual(methods, ["POST", "PATCH"]);
    } finally { globalThis.fetch = original; }
  });
  const minute = 60 * 1000;
  for (const [digest, period, tooEarly] of [
    ["daily_summary_embed", 24 * 60, 24 * 60 - 1],
    ["weekly_recap", 7 * 24 * 60, 2 * 24 * 60],
  ] as const) {
    await test(`${digest} honors cadence for scheduled delivery and owner bulk refresh`, async ({ db, env }) => {
      db.sqlite.prepare("UPDATE server_subscriptions SET status = 'active' WHERE guild_id = ?").run(scope.guildId);
      db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
      db.sqlite.prepare(`INSERT INTO server_posting_destinations (
        id, guild_id, post_type, discord_channel_id, discord_webhook_url, enabled, created_by_discord_id, created_at, updated_at
      ) VALUES ('digest-destination', ?, ?, '99999999', 'https://discord.com/api/webhooks/12345678/local-test-token',
        1, ?, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
        .run(scope.guildId, digest, actor.discord_id);
      const oldEdit = new Date(Date.now() - tooEarly * minute).toISOString();
      db.sqlite.prepare(`INSERT INTO server_posting_state (
        id, guild_id, post_type, discord_channel_id, discord_message_id, last_edited_at, last_payload_hash, created_at, updated_at
      ) VALUES ('digest-state', ?, ?, '99999999', 'existing-message', ?, 'old-hash', ?, ?)`)
        .run(scope.guildId, digest, oldEdit, oldEdit, oldEdit);

      const previousFetch = globalThis.fetch;
      const discordCalls: Array<[string, string | undefined]> = [];
      globalThis.fetch = async (input, init) => {
        discordCalls.push([String(input), init?.method]);
        return new Response("{}");
      };

      try {
        const queueDaily = async () => {
          if (digest === "daily_summary_embed") {
            assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "pro", [digest], "digest-cadence-test"), 1);
          }
        };
        const runDigestDispatch = async () => {
          const result = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
          // A prior one-job scan may resume past our only weekly destination.
          return digest === "weekly_recap" && result.processed === 0
            ? dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 })
            : result;
        };
        await queueDaily();
        const early = await runDigestDispatch();
        if (digest === "daily_summary_embed") assert.equal(early.results[0]?.status, "skipped_not_due");
        else assert.equal(early.processed, 0);
        const bulkEarly = await dispatchDiscordPostsForGuild(env, scope.guildId, { maxJobs: 1, force: true });
        assert.equal(bulkEarly.results[0]?.status, "skipped_not_due");
        assert.deepEqual(discordCalls, []);
        assert.equal(db.sqlite.prepare("SELECT last_edited_at FROM server_posting_state WHERE id = 'digest-state'").get()?.last_edited_at, oldEdit);

        db.sqlite.prepare("UPDATE server_posting_state SET last_edited_at = ? WHERE id = 'digest-state'")
          .run(new Date(Date.now() - (period + 1) * minute).toISOString());
        await queueDaily();
        const due = await runDigestDispatch();
        assert.equal(due.results[0]?.status, "edited");
        assert.deepEqual(discordCalls, [
          ["https://discord.com/api/webhooks/12345678/local-test-token/messages/existing-message", "PATCH"],
        ]);
        assert.equal(due.results[0]?.message_id, "existing-message");
        assert.equal((await dispatchDiscordPostsForGuild(env, scope.guildId, { maxJobs: 1, force: true })).posted, 0);

        db.sqlite.prepare("UPDATE server_posting_state SET last_edited_at = ? WHERE id = 'digest-state'")
          .run(new Date(Date.now() - (period + 1) * minute).toISOString());
        db.sqlite.prepare("UPDATE server_public_cache SET last_status_update_at = '2026-09-02', last_adm_update_at = '2026-09-02'").run();
        await queueDaily();
        const unchanged = await runDigestDispatch();
        assert.equal(unchanged.results[0]?.status, "skipped_unchanged");
        assert.equal(discordCalls.length, 1);

        await queueDaily();
        let downgraded = false;
        db.beforeFirst = (sql) => {
          if (downgraded || !sql.includes("SELECT discord_message_id, last_payload_hash, last_edited_at, last_dispatch_status FROM server_posting_state")) return;
          downgraded = true;
          db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'starter' WHERE guild_id = ?").run(scope.guildId);
        };
        const locked = await runDigestDispatch();
        db.beforeFirst = null;
        assert.equal(downgraded, true);
        assert.equal(locked.results[0]?.status, "skipped_plan_locked");
        assert.equal(discordCalls.length, 1);

        db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'pro' WHERE guild_id = ?").run(scope.guildId);
        assert.equal((await dispatchDiscordPostsForGuild(env, "11110000", { maxJobs: 1, force: true })).posted, 0);
        await queueDaily();
        let archived = false;
        db.beforeFirst = (sql) => {
          if (archived || !sql.includes("SELECT discord_message_id, last_payload_hash, last_edited_at, last_dispatch_status FROM server_posting_state")) return;
          archived = true;
          db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = ?").run(scope.linkedServerId);
        };
        const ineligible = await runDigestDispatch();
        db.beforeFirst = null;
        assert.equal(archived, true);
        assert.equal(ineligible.results[0]?.status, "skipped_plan_locked");
        assert.equal(discordCalls.length, 1);

        db.sqlite.prepare("UPDATE linked_servers SET status = 'live', lifecycle_status = 'active_live' WHERE id = ?").run(scope.linkedServerId);
        await queueDaily();
        let disabled = false;
        db.beforeFirst = (sql) => {
          if (disabled || !sql.includes("SELECT enabled, discord_webhook_url FROM server_posting_destinations")) return;
          disabled = true;
          db.sqlite.prepare("UPDATE server_posting_destinations SET enabled = 0 WHERE id = 'digest-destination'").run();
        };
        const optOut = await runDigestDispatch();
        assert.equal(disabled, true);
        assert.equal(optOut.results[0]?.status, "skipped_disabled");
        assert.equal(discordCalls.length, 1);
      } finally {
        globalThis.fetch = previousFetch;
        db.beforeFirst = null;
      }
    });
  }
  await test("Free-compatible delivery rerenders after grant revocation", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.sqlite.prepare(`INSERT INTO server_posting_destinations (
      id, guild_id, post_type, discord_channel_id, discord_webhook_url, enabled,
      created_by_discord_id, created_at, updated_at
    ) VALUES ('queued-free-delivery', ?, 'basic_status_embed', '99999999',
      'https://discord.com/api/webhooks/12345678/local-test-token', 1, ?,
      '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
      .run(scope.guildId, actor.discord_id);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["basic_status_embed"], "queued-free-race-test", {
      linkedServerId: scope.linkedServerId,
    }), 1);
    let revoked = false;
    db.beforeFirst = (sql) => {
      if (revoked || !/SELECT discord_message_id, last_payload_hash, last_edited_at, last_dispatch_status FROM server_posting_state/.test(sql)) return;
      revoked = true;
      revokeSql(db, grantId);
    };
    const forbiddenFetch = globalThis.fetch;
    let sentBody = "";
    globalThis.fetch = async (_input, init) => {
      sentBody = String(init?.body ?? "");
      return new Response(JSON.stringify({ id: "synthetic-message" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      const dispatched = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
      assert.equal(dispatched.results[0]?.status, "sent");
    } finally {
      globalThis.fetch = forbiddenFetch;
      db.beforeFirst = null;
    }
    assert.equal(revoked, true);
    assert.match(sentBody, /Plan: FREE/);
    assert.doesNotMatch(sentBody, /Plan: PRO/);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("queued Free delivery revalidates single-server scope", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    db.sqlite.prepare(`INSERT INTO server_posting_destinations (
      id, guild_id, post_type, discord_channel_id, discord_webhook_url, enabled,
      created_by_discord_id, created_at, updated_at
    ) VALUES ('queued-free-scope', ?, 'basic_status_embed', '99999999',
      'https://discord.com/api/webhooks/12345678/local-test-token', 1, ?,
      '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
      .run(scope.guildId, actor.discord_id);
    assert.equal(await queueDiscordPostUpdatesForGuild(env, scope.guildId, "free", ["basic_status_embed"], "queued-free-scope-test", {
      linkedServerId: scope.linkedServerId,
    }), 1);
    let scopeChanged = false;
    db.beforeFirst = (sql) => {
      if (scopeChanged || !/SELECT discord_message_id, last_payload_hash, last_edited_at, last_dispatch_status FROM server_posting_state/.test(sql)) return;
      scopeChanged = true;
      db.sqlite.prepare("UPDATE linked_servers SET status = 'active', lifecycle_status = 'active_live' WHERE id = 'same-guild-other-server'").run();
    };
    const dispatched = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
    db.beforeFirst = null;
    assert.equal(scopeChanged, true);
    assert.equal(dispatched.results[0]?.status, "skipped_plan_locked");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("scheduled delivery reapplies Free cadence after grant revocation", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    const lastEditedAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    db.sqlite.prepare(`INSERT INTO server_posting_destinations (
      id, guild_id, post_type, discord_channel_id, discord_webhook_url, enabled,
      created_by_discord_id, created_at, updated_at
    ) VALUES ('scheduled-cadence', ?, 'basic_status_embed', '99999999',
      'https://discord.com/api/webhooks/12345678/local-test-token', 1, ?,
      '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
      .run(scope.guildId, actor.discord_id);
    db.sqlite.prepare(`INSERT INTO server_posting_state (
      id, guild_id, post_type, discord_channel_id, discord_message_id, last_edited_at,
      last_payload_hash, created_at, updated_at
    ) VALUES ('scheduled-cadence-state', ?, 'basic_status_embed', '99999999',
      'existing-message', ?, 'old-hash', ?, ?)`)
      .run(scope.guildId, lastEditedAt, lastEditedAt, lastEditedAt);
    let revoked = false;
    db.beforeFirst = (sql) => {
      if (revoked || !/SELECT discord_message_id, last_payload_hash, last_edited_at, last_dispatch_status FROM server_posting_state/.test(sql)) return;
      revoked = true;
      revokeSql(db, grantId);
    };
    const dispatched = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 1 });
    db.beforeFirst = null;
    assert.equal(revoked, true);
    assert.equal(dispatched.results[0]?.status, "skipped_not_due");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("scheduled delivery revalidates a cached grant before every Discord send", async ({ db, env }) => {
    const subscriptionBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'archived', lifecycle_status = 'archived_hidden' WHERE id = 'same-guild-other-server'").run();
    for (const [id, postType, channelId] of [
      ["delivery-a", "priority_status_embed", "99999991"],
      ["delivery-b", "leaderboard_embed", "99999992"],
    ]) {
      db.sqlite.prepare(`INSERT INTO server_posting_destinations (
        id, guild_id, post_type, discord_channel_id, enabled, created_by_discord_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 1, ?, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
        .run(id, scope.guildId, postType, channelId, actor.discord_id);
    }
    let stateReads = 0;
    db.beforeFirst = (sql) => {
      if (!/SELECT discord_message_id, last_payload_hash, last_edited_at, last_dispatch_status FROM server_posting_state/.test(sql)) return;
      stateReads += 1;
      if (stateReads === 2) revokeSql(db, grantId);
    };
    const dispatched = await dispatchQueuedDiscordPostUpdates(env, { maxJobs: 2 });
    db.beforeFirst = null;
    assert.equal(stateReads, 2);
    assert.equal(dispatched.results[0]?.status, "no_message_id");
    assert.equal(dispatched.results[1]?.status, "skipped_plan_locked");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), subscriptionBefore);
  });
  await test("revoked exact grant rolls back the CTF matchmaking opt-in", async ({ db, env }) => {
    const grantId = await grant(env);
    db.beforeBatch = () => revokeSql(db, grantId);
    const result = await processServerMatchmakingOptIn(env, scope.linkedServerId);
    db.beforeBatch = null;
    assert.equal(result.ok, false);
    assert.equal(result.status, "plan_locked");
    assert.equal(db.sqlite.prepare("SELECT is_searching_for_match FROM linked_servers WHERE id = ?").get(scope.linkedServerId)?.is_searching_for_match, 0);
    assert.equal(db.sqlite.prepare("SELECT status FROM server_subscriptions").get()?.status, "canceled");
  });
  await test("mid-batch exact grant expiry rolls back the CTF matchmaking opt-in", async ({ db, env }) => {
    const { expiresAt } = grantExpiring(db, 1);
    let waited = false;
    db.beforeWrite = (sql) => {
      if (waited || !/UPDATE linked_servers SET is_searching_for_match/.test(sql)) return;
      waited = true;
      waitUntilAfter(expiresAt);
    };
    const result = await processServerMatchmakingOptIn(env, scope.linkedServerId);
    db.beforeWrite = null;
    assert.equal(waited, true);
    assert.equal(result.ok, false);
    assert.equal(result.status, "plan_locked");
    assert.equal(db.sqlite.prepare("SELECT is_searching_for_match FROM linked_servers WHERE id = ?").get(scope.linkedServerId)?.is_searching_for_match, 0);
    assert.equal(db.sqlite.prepare("SELECT status FROM server_subscriptions").get()?.status, "canceled");
  });
  await test("revoked exact grant rolls back the complete Server Wars challenge write", async ({ db, env }) => {
    const grantId = await grant(env);
    db.beforeBatch = () => revokeSql(db, grantId);
    const result = await createServerWarChallenge(env, actor, scope.linkedServerId, {
      opponentServerId: "foreign-owner-server",
      rulesetKey: "deathmatch_war",
      title: "Revoked grant challenge",
    });
    db.beforeBatch = null;
    assert.equal(result.ok, false);
    assert.equal(result.status, 403);
    assert.equal(result.error, "plan_locked");
    for (const table of ["server_war_events", "server_war_participants", "server_war_challenges"]) {
      assert.equal(db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, 0, table);
    }
    assert.equal(db.sqlite.prepare("SELECT status FROM server_subscriptions").get()?.status, "canceled");
  });
  await test("mid-batch exact grant expiry rolls back every Server Wars write", async ({ db, env }) => {
    const { expiresAt } = grantExpiring(db, 1);
    let waited = false;
    db.beforeWrite = (sql) => {
      if (waited || !/INSERT INTO server_war_events/.test(sql)) return;
      waited = true;
      waitUntilAfter(expiresAt);
    };
    const result = await createServerWarChallenge(env, actor, scope.linkedServerId, {
      opponentServerId: "foreign-owner-server",
      rulesetKey: "deathmatch_war",
      title: "Expiring grant challenge",
    });
    db.beforeWrite = null;
    assert.equal(waited, true);
    assert.equal(result.ok, false);
    assert.equal(result.status, 403);
    assert.equal(result.error, "plan_locked");
    for (const table of ["server_war_events", "server_war_participants", "server_war_challenges"]) {
      assert.equal(db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, 0, table);
    }
    assert.equal(db.sqlite.prepare("SELECT status FROM server_subscriptions").get()?.status, "canceled");
  });
  await test("Server Wars dashboard labels complimentary access truthfully", async ({ env }) => {
    await grant(env);
    const payload = await getOwnerServerWarsPayload(env, actor, scope.linkedServerId);
    assert.equal(payload.ok, true);
    if (!payload.ok) throw new Error("Expected owner Server Wars payload");
    assert.equal(payload.access.accessSource, "complimentary_showcase");
    const dashboardSource = readFileSync("components/onboarding/dashboard.tsx", "utf8");
    assert.match(dashboardSource, /accessSource === "complimentary_showcase"[\s\S]*Pro \(complimentary\)/);
  });
  await test("active paid Pro takes precedence over a matching complimentary grant", async ({ db, env }) => {
    const grantId = await grant(env);
    db.sqlite.prepare("UPDATE server_subscriptions SET status = 'active'").run();

    for (const planKey of ["pro", "premium", "network", "partner"]) {
      const access = await readServerShowcaseAccess(env, scope.linkedServerId, {
        plan_key: planKey,
        subscription_status: "active",
      });
      assert.equal(access.source, "billing", planKey);
      assert.equal(access.grantId, null, planKey);
      assert.equal(access.listing.listingPlanKey, "pro", planKey);
    }

    const advanced = await (await invoke(dashboardAdvancedStats, env, actor, "GET")).json() as {
      access: { source: string; subscriptionActive: boolean };
    };
    assert.equal(advanced.access.source, "billing");
    assert.equal(advanced.access.subscriptionActive, true);

    const health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as {
      server_access: { source: string };
    };
    assert.equal(health.server_access.source, "billing");

    const advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as {
      advertising: { access_source: string };
    };
    assert.equal(advertising.advertising.access_source, "billing");

    let revoked = false;
    db.beforeWrite = (sql) => {
      if (revoked || !/INSERT INTO server_listing_events/.test(sql)) return;
      revoked = true;
      revokeSql(db, grantId);
    };
    const bumpResponse = await invoke(advertisingBump, env, actor, "POST", {});
    db.beforeWrite = null;
    assert.equal(revoked, true);
    assert.equal(bumpResponse.status, 200);
    assert.equal((await bumpResponse.json() as { server_access: { source: string } }).server_access.source, "billing");
  });
  await test("exact grant unlocks bounded owner analytics and weekly bumps without changing billing", async ({ db, env }) => {
    seedPublicMedia(db);
    const billingBefore = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    await grant(env);

    const advanced = await getServerAdvancedShowcasePayload(env, scope.linkedServerId, { ownerScoped: true, overlayLimit: 220 });
    assert.ok(advanced);
    assert.equal(advanced.access.source, "complimentary_showcase");
    assert.equal(advanced.access.effectivePlan, "pro");
    assert.equal(advanced.access.subscriptionActive, false);
    assert.equal(advanced.access.dashboardAnalytics, true);
    assert.ok(advanced.boards.every(board => !board.locked));

    const advancedResponse = await invoke(dashboardAdvancedStats, env, actor, "GET");
    assert.equal(advancedResponse.status, 200);
    assert.match(advancedResponse.headers.get("cache-control") ?? "", /no-store/);
    assert.doesNotMatch(advancedResponse.headers.get("cache-control") ?? "", /max-age/);
    assert.equal(advancedResponse.headers.get("pragma"), "no-cache");
    const advancedBody = await advancedResponse.json() as { available: boolean; access: { source: string; subscriptionActive: boolean } };
    assert.equal(advancedBody.available, true);
    assert.equal(advancedBody.access.source, "complimentary_showcase");
    assert.equal(advancedBody.access.subscriptionActive, false);

    const healthResponse = await invoke(dashboardHealth, env, actor, "GET");
    assert.equal(healthResponse.status, 200);
    const healthBody = await healthResponse.json() as {
      current_plan: string;
      configured_plan: string;
      subscription_status: string;
      server_access: { source: string; effectiveListingPlan: string };
      plan_limits: { status_interval_minutes: number; adm_discovery_interval_minutes: number; adm_processing_interval_minutes: number };
      warnings: string[];
    };
    assert.equal(healthBody.current_plan, "free");
    assert.equal(healthBody.configured_plan, "pro");
    assert.equal(healthBody.subscription_status, "canceled");
    assert.equal(healthBody.server_access.source, "complimentary_showcase");
    assert.equal(healthBody.server_access.effectiveListingPlan, "pro");
    assert.deepEqual(healthBody.plan_limits, { status_interval_minutes: 60, adm_discovery_interval_minutes: 60, adm_processing_interval_minutes: 1440 });
    assert.equal(healthBody.warnings.includes("subscription_not_active"), true);

    const advertisingResponse = await invoke(advertisingBump, env, actor, "GET");
    assert.equal(advertisingResponse.status, 200);
    const advertisingBody = await advertisingResponse.json() as {
      advertising: { access_source: string; effective_listing_plan: string; bump_cooldown_days: number; included_bumps_per_month: number };
      server_access: { source: string };
    };
    assert.equal(advertisingBody.advertising.access_source, "complimentary_showcase");
    assert.equal(advertisingBody.advertising.effective_listing_plan, "pro");
    assert.equal(advertisingBody.advertising.bump_cooldown_days, 7);
    assert.equal(advertisingBody.advertising.included_bumps_per_month, 2);
    assert.equal(advertisingBody.server_access.source, "complimentary_showcase");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), billingBefore);
  });
  await test("owner analytics resolve only the exact server authorized by id", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE linked_servers SET public_slug = ? WHERE id = ?")
      .run("same-guild-public", "same-guild-other-server");
    db.sqlite.prepare("UPDATE linked_servers SET user_id = ?, public_slug = ? WHERE id = ?")
      .run(other.id, "same-guild-other-server", scope.linkedServerId);

    const response = await invoke(dashboardAdvancedStats, env, actor, "GET", undefined, "same-guild-other-server");
    assert.equal(response.status, 200);
    const body = await response.json() as { server: { id: string } };
    assert.equal(body.server.id, "same-guild-other-server");
  });
  await test("complimentary bump starts a fresh period when owner billing dates are stale", async ({ db, env }) => {
    await upsertBillingAccount(env, {
      discordUserId: actor.discord_id,
      planKey: "free",
      planStatus: "free",
      currentPeriodStart: "2026-06-18T00:00:00.000Z",
      currentPeriodEnd: "2026-07-18T00:00:00.000Z",
    });
    await grant(env);
    const billingBefore = db.sqlite.prepare("SELECT * FROM owner_billing_accounts WHERE discord_user_id = ?").get(actor.discord_id);
    db.sqlite.prepare(`INSERT INTO server_advertising_state (
        linked_server_id, owner_discord_id, last_bumped_at, next_bump_at,
        bump_count_current_period, bump_period_start, bump_period_end, updated_at
      ) VALUES (?, ?, '2026-06-01T00:00:00.000Z', '2026-06-08T00:00:00.000Z', 2,
        '2026-06-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z')`)
      .run(scope.linkedServerId, actor.discord_id);

    const originalNow = Date.now;
    let now = originalNow();
    Date.now = () => now;
    try {
      const bumpResponse = await invoke(advertisingBump, env, actor, "POST", {});
      assert.equal(bumpResponse.status, 200);
      const bump = await bumpResponse.json() as {
        advertising: { bump_count_current_period: number; bump_period_start: string; bump_period_end: string };
      };
      assert.equal(bump.advertising.bump_count_current_period, 1);
      assert.ok(Date.parse(bump.advertising.bump_period_start) <= now);
      assert.ok(Date.parse(bump.advertising.bump_period_end) > now);

      now += 7 * 24 * 60 * 60 * 1000;
      const samePeriodResponse = await invoke(advertisingBump, env, actor, "POST", {});
      assert.equal(samePeriodResponse.status, 200);
      const samePeriod = await samePeriodResponse.json() as typeof bump;
      assert.equal(samePeriod.advertising.bump_count_current_period, 2);
      assert.equal(samePeriod.advertising.bump_period_start, bump.advertising.bump_period_start);
      assert.equal(samePeriod.advertising.bump_period_end, bump.advertising.bump_period_end);

      now = Date.parse(bump.advertising.bump_period_end) + 1000;
      const rolloverResponse = await invoke(advertisingBump, env, actor, "POST", {});
      assert.equal(rolloverResponse.status, 200);
      const rollover = await rolloverResponse.json() as typeof bump;
      assert.equal(rollover.advertising.bump_count_current_period, 1);
      assert.ok(Date.parse(rollover.advertising.bump_period_start) > Date.parse(bump.advertising.bump_period_start));
      assert.ok(Date.parse(rollover.advertising.bump_period_end) > Date.parse(bump.advertising.bump_period_end));

      const readResponse = await invoke(advertisingBump, env, actor, "GET");
      assert.equal(readResponse.status, 200);
      const read = await readResponse.json() as typeof bump;
      const readState = Object.fromEntries(Object.entries(read.advertising).filter(([key]) => !key.endsWith("_observed_at")));
      const rolloverState = Object.fromEntries(Object.entries(rollover.advertising).filter(([key]) => !key.endsWith("_observed_at")));
      assert.deepEqual(readState, rolloverState);
      assert.deepEqual(
        db.sqlite.prepare("SELECT * FROM owner_billing_accounts WHERE discord_user_id = ?").get(actor.discord_id),
        billingBefore,
      );
    } finally {
      Date.now = originalNow;
    }
  });
  await test("advanced labels match the selected category even with stale detected metadata", async ({ db, env }) => {
    seedPublicMedia(db);
    const deathmatch = scope.linkedServerId;
    const survival = "same-guild-other-server";
    db.sqlite.prepare("UPDATE linked_servers SET server_category = 'pve' WHERE id NOT IN (?, ?)").run(deathmatch, survival);
    db.sqlite.prepare("UPDATE linked_servers SET server_mode = 'PVP / PVE' WHERE id = ?").run(deathmatch);
    db.sqlite.prepare("UPDATE linked_servers SET server_category = 'survival', server_mode = 'PVP' WHERE id = ?").run(survival);
    for (const id of [deathmatch, survival]) {
      db.sqlite.prepare(`INSERT INTO kill_events (id, linked_server_id, killer_name, victim_name, distance, occurred_at)
        VALUES (?, ?, 'Synthetic attacker', 'Synthetic victim', 140, '2026-09-19T00:00:00Z')`).run(`mode-${id}`, id);
    }
    for (const [mode, id, type] of [["deathmatch", deathmatch, "DEATHMATCH"], ["survival", survival, "SURVIVAL"]] as const) {
      const payload = await getPublicAdvancedLeaderboardsPayload(env, { mode });
      const rows = payload.boards.flatMap(board => board.rows);
      assert.ok(rows.length > 0, `Expected advanced results for ${mode}`);
      for (const row of rows) {
        assert.equal(row.serverId, id);
        assert.equal(row.serverMode, type);
      }
      assert.equal((await getServerAdvancedShowcasePayload(env, id))?.server.mode, type);
    }
  });
  await test("exact grant highlights only NukeTown without changing global advanced ranks beyond the metadata window", async ({ db, env }) => {
    seedPublicMedia(db);
    for (let index = 0; index < 501; index += 1) {
      db.sqlite.prepare(`INSERT INTO linked_servers (id, user_id, guild_id, discord_guild_id, nitrado_service_id,
        server_name, server_type, server_category, status, lifecycle_status, public_slug, listing_visibility)
        VALUES (?, ?, 'extra-guild', 'synthetic-guild', ?, 'Synthetic extra', 'deathmatch', 'deathmatch',
          'live', 'active_live', ?, 'public')`)
        .run(`extra-${index}`, actor.id, `extra-service-${index}`, `extra-${index}`);
    }
    db.sqlite.prepare("UPDATE linked_servers SET rowid = 10000 WHERE id = ?").run(scope.linkedServerId);
    assert.ok(Number(db.sqlite.prepare("SELECT count(*) AS count FROM linked_servers").get()?.count) > 500);
    db.sqlite.exec(`WITH ranked_free_servers AS (
        SELECT id, nitrado_service_id
        FROM linked_servers
        WHERE id LIKE 'extra-%'
        ORDER BY id
        LIMIT 1
      ), event_numbers(event_number) AS (VALUES (1), (2), (3))
      INSERT INTO build_events (id, linked_server_id, nitrado_service_id, player_name, event_type,
        source_adm_file, source_line_number, occurred_at, raw_line)
      SELECT 'higher-free-build-' || ranked_free_servers.id || '-' || event_numbers.event_number,
        ranked_free_servers.id, ranked_free_servers.nitrado_service_id, 'Synthetic free builder', 'built',
        'synthetic.ADM', event_numbers.event_number, '2026-09-19T00:00:00Z', 'synthetic'
      FROM ranked_free_servers CROSS JOIN event_numbers;`);
    for (const [id, serverId, serviceId] of [
      ["nuketown-build", scope.linkedServerId, scope.nitradoServiceId],
      ["neighbor-build", "same-guild-other-server", "10000001"],
    ]) {
      db.sqlite.prepare(`INSERT INTO build_events (id, linked_server_id, nitrado_service_id, player_name, event_type,
        source_adm_file, source_line_number, occurred_at, raw_line)
        VALUES (?, ?, ?, 'Synthetic builder', 'built', 'synthetic.ADM', 1, '2026-09-19T00:00:00Z', 'synthetic')`)
        .run(id, serverId, serviceId);
    }
    for (const [id, x, y, occurredAt] of [
      ["nuketown-window-position-1", 1000, 1000, "2026-09-19T00:00:00Z"],
      ["nuketown-window-position-2", 1100, 1100, "2026-09-19T00:10:00Z"],
    ] as const) {
      db.sqlite.prepare(`INSERT INTO player_events
        (id, linked_server_id, player_name, event_type, position_x, position_y, occurred_at)
        VALUES (?, ?, 'NukeTown window explorer', 'player_position', ?, ?, ?)`)
        .run(id, scope.linkedServerId, x, y, occurredAt);
    }
    const before = await getPublicAdvancedLeaderboardsPayload(env, { limit: 20 });
    await grant(env);
    const payload = await getPublicAdvancedLeaderboardsPayload(env, { limit: 19 });
    for (const metricKey of ["build_score", "balanced_activity_score"]) {
      const beforeBoard = before.boards.find((candidate) => candidate.metricKey === metricKey);
      const board = payload.boards.find((candidate) => candidate.metricKey === metricKey);
      assert.ok(beforeBoard, `${metricKey} pre-grant board required`);
      assert.ok(board, `${metricKey} board required`);
      const competitiveProjection = (rows: typeof board.rows) => rows.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([key]) => key !== "isPremiumShowcase")));
      assert.deepEqual(
        competitiveProjection(board.rows),
        competitiveProjection(beforeBoard.rows.slice(0, 19)),
        `${metricKey} ranks and values must not change with presentation access`,
      );
      const nuketown = board.rows.find((row) => row.serverId === scope.linkedServerId);
      assert.ok(nuketown, `NukeTown must appear on ${metricKey}`);
      assert.equal(nuketown.isPremiumShowcase, true, metricKey);
      assert.equal(board.rows.find((row) => row.serverId === "same-guild-other-server")?.isPremiumShowcase ?? false, false, `${metricKey} grant must remain exact-server`);
      if (metricKey === "build_score") {
        const higherFree = board.rows.find((row) => row.serverId?.startsWith("extra-"));
        assert.ok(higherFree, "higher-scoring Free server must remain ranked");
        assert.ok(higherFree.rank < nuketown.rank, "presentation access must not outrank a higher-scoring Free server");
        assert.equal(higherFree.isPremiumShowcase, false);
      }
    }
    for (const metricKey of ["most_travelled_server", "most_on_foot_distance", "map_exploration_percent"]) {
      assert.equal(payload.boards.some((board) => board.metricKey === metricKey), false, metricKey);
    }
    assert.match(payload.notes.join(" "), /durable plan-neutral aggregates/i);
  });
  await test("owner analytics use only durable headline totals and bounded event samples", async ({ db, env }) => {
    seedPublicMedia(db);
    await grant(env);
    db.sqlite.prepare(`INSERT INTO server_stats (
      id, linked_server_id, total_kills, total_deaths, total_joins, total_disconnects, unique_players, last_event_at
    ) VALUES ('durable-stats', ?, 1, 1, 2, 1, 1, '2026-09-19T00:00:00Z')`).run(scope.linkedServerId);
    const eventQueries: string[] = [];
    const wrappedDb = { prepare(sql: string) {
      if (/\bFROM\s+(?:kill_events|player_events|build_events)\b/i.test(sql)) eventQueries.push(sql);
      return db.prepare(sql);
    } } as unknown as D1Database;
    const payload = await getServerAdvancedShowcasePayload({ ...env, DB: wrappedDb }, scope.linkedServerId, { ownerScoped: true });
    assert.ok(payload);
    assert.ok(eventQueries.length > 0);
    const lifetimeCountQueries = eventQueries.filter(sql => /AS\s+player_events[\s\S]+AS\s+build_events/i.test(sql));
    const sampledQueries = eventQueries.filter(sql => !lifetimeCountQueries.includes(sql));
    assert.equal(lifetimeCountQueries.length, 0, "Request-time analytics must not count full raw event history.");
    assert.equal(payload.summary.eventsTracked, null, "Partial durable counters must not be presented as a complete event total.");
    assert.ok(payload.notes.some(note => note.includes("dedicated durable aggregate")));
    assert.ok(sampledQueries.every(sql => /\bLIMIT\s+\?/i.test(sql)), "Every request-time event row query must be hard bounded");
    assert.ok(sampledQueries.every(sql => /ORDER BY rowid DESC[\s\S]+LIMIT \?/i.test(sql)), "Every bounded event sample must select newest imported rows first");
    assert.match(eventQueries.join("\n"), /FROM player_events[\s\S]+WHERE linked_server_id = \?[\s\S]+ORDER BY rowid DESC[\s\S]+LIMIT \?/, "Position sampling must bound selected-server rows before testing coordinate fields.");
  });
  await test("sparse position history stays inside the newest fixed row window", async ({ db, env }) => {
    db.sqlite.prepare(`INSERT INTO player_events
      (id, linked_server_id, player_name, event_type, position_x, position_y, occurred_at)
      VALUES ('old-coordinate', ?, 'Old explorer', 'player_position', 1000, 1000, '2026-01-01T00:00:00Z')`).run(scope.linkedServerId);
    db.sqlite.exec(`WITH RECURSIVE sequence(value) AS (
        SELECT 1 UNION ALL SELECT value + 1 FROM sequence WHERE value < 8001
      )
      INSERT INTO player_events (id, linked_server_id, player_name, event_type, occurred_at)
      SELECT 'coordinate-less-' || value, '${scope.linkedServerId}', 'Active player', 'player_connected', '2026-09-19T00:00:00Z'
      FROM sequence;`);
    const samples = await queryPositionSamples(env, { linkedServerId: scope.linkedServerId, limit: 6000 });
    assert.equal(samples.some(sample => sample.playerName === "Old explorer"), false);
  });
  await test("unrelated server imports do not evict selected-server positions", async ({ db, env }) => {
    db.sqlite.prepare(`INSERT INTO player_events
      (id, linked_server_id, player_name, event_type, position_x, position_y, occurred_at)
      VALUES ('target-coordinate', ?, 'Target explorer', 'player_position', 1000, 1000, '2026-01-01T00:00:00Z')`).run(scope.linkedServerId);
    db.sqlite.exec(`WITH RECURSIVE sequence(value) AS (
        SELECT 1 UNION ALL SELECT value + 1 FROM sequence WHERE value < 8001
      )
      INSERT INTO player_events (id, linked_server_id, player_name, event_type, occurred_at)
      SELECT 'unrelated-event-' || value, 'same-guild-other-server', 'Other player', 'player_connected', '2026-09-19T00:00:00Z'
      FROM sequence;`);
    const samples = await queryPositionSamples(env, { linkedServerId: scope.linkedServerId, limit: 6000 });
    assert.equal(samples.some(sample => sample.playerName === "Target explorer"), true);
  });
  await test("bounded analytics include newest rows without fabricating a lifetime event total", async ({ db, env }) => {
    db.sqlite.exec("UPDATE server_subscriptions SET status = 'active'");
    db.sqlite.prepare(`INSERT INTO server_stats (
      id, linked_server_id, total_kills, total_deaths, total_joins, total_disconnects, unique_players, last_event_at
    ) VALUES ('large-durable-stats', ?, 6001, 6001, 2001, 1, 2, '2026-09-19T00:00:00Z')`).run(scope.linkedServerId);
    db.sqlite.exec(`WITH RECURSIVE sequence(value) AS (
        SELECT 1 UNION ALL SELECT value + 1 FROM sequence WHERE value < 6000
      )
      INSERT INTO kill_events (id, linked_server_id, killer_name, victim_name, distance, occurred_at)
      SELECT 'old-kill-' || value, '${scope.linkedServerId}', 'Older player', 'Synthetic victim', 45, '2026-01-01T00:00:00Z'
      FROM sequence;
      WITH RECURSIVE sequence(value) AS (
        SELECT 1 UNION ALL SELECT value + 1 FROM sequence WHERE value < 2000
      )
      INSERT INTO player_events (id, linked_server_id, player_name, event_type, position_x, position_y, occurred_at)
      SELECT 'old-position-' || value, '${scope.linkedServerId}', 'Older explorer', 'player_position', 1000, 1000, '2026-01-01T00:00:00Z'
      FROM sequence;`);
    db.sqlite.prepare(`INSERT INTO kill_events (id, linked_server_id, killer_name, victim_name, distance, occurred_at)
      VALUES ('newest-kill', ?, 'Newest player', 'Synthetic victim', 2000, '2026-09-19T00:00:00Z')`).run(scope.linkedServerId);
    db.sqlite.prepare(`INSERT INTO player_events (id, linked_server_id, player_name, event_type, position_x, position_y, occurred_at)
      VALUES ('newest-position', ?, 'Newest explorer', 'player_position', 5000, 5000, '2026-09-19T00:00:00Z')`).run(scope.linkedServerId);
    db.sqlite.prepare(`INSERT INTO build_events (id, linked_server_id, nitrado_service_id, player_name, event_type,
      source_adm_file, source_line_number, occurred_at, raw_line)
      VALUES ('newest-build', ?, ?, 'Newest builder', 'built', 'synthetic.ADM', 1, '2026-09-19T00:00:00Z', 'synthetic')`)
      .run(scope.linkedServerId, scope.nitradoServiceId);

    const payload = await getServerAdvancedShowcasePayload(env, scope.linkedServerId);
    assert.ok(payload);
    const longest = payload.boards.find(board => board.metricKey === "server_longest_kills");
    assert.equal(longest?.rows[0]?.playerName, "Newest player");
    assert.equal(payload.summary.eventsTracked, null);
    assert.ok(payload.notes.some(note => note.includes("dedicated durable aggregate")));
    const samples = await queryPositionSamples(env, { linkedServerId: scope.linkedServerId, limit: 6000 });
    assert.equal(samples.some(sample => sample.occurredAt === "2026-09-19T00:00:00Z"), true);
  });
  await test("bounded fallback preserves freshness for kill-only data", async ({ db, env }) => {
    db.sqlite.exec("UPDATE server_subscriptions SET status = 'active'");
    db.sqlite.prepare(`INSERT INTO kill_events (id, linked_server_id, killer_name, victim_name, distance, occurred_at)
      VALUES ('freshness-kill', ?, 'Fresh player', 'Synthetic victim', 50, '2026-09-19T12:00:00Z')`).run(scope.linkedServerId);
    const payload = await getServerAdvancedShowcasePayload(env, scope.linkedServerId);
    assert.ok(payload);
    assert.equal(payload.summary.kills, 1);
    assert.equal(payload.summary.lastUpdatedAt, "2026-09-19T12:00:00Z");
  });
  await test("locked owner analytics never reconstruct raw event history", async ({ db, env }) => {
    const wrappedDb = { prepare(sql: string) {
      if (/\bFROM\s+(?:kill_events|player_events|build_events)\b/i.test(sql)) {
        throw new Error("Locked analytics attempted a raw event query");
      }
      return db.prepare(sql);
    } } as unknown as D1Database;
    const payload = await getServerAdvancedShowcasePayload({ ...env, DB: wrappedDb }, scope.linkedServerId, { ownerScoped: true });
    assert.ok(payload);
    assert.equal(payload.access.dashboardAnalytics, false);
    assert.equal(payload.summary.eventsTracked, null);
    assert.ok(payload.notes.some(note => note.includes("exact lifetime event total is unavailable")));
    assert.ok(payload.boards.every(board => board.locked && board.rows.length === 0));
  });
  await test("revoked complimentary grant cannot commit a queued weekly bump", async ({ db, env }) => {
    const grantId = await grant(env);
    let revoked = false;
    db.beforeWrite = (sql) => {
      if (!revoked && /INSERT INTO server_listing_events/.test(sql)) {
        revoked = true;
        revokeSql(db, grantId);
      }
    };
    const response = await invoke(advertisingBump, env, actor, "POST", {});
    db.beforeWrite = null;
    const body = await response.json() as { code?: string };
    assert.equal(revoked, true);
    assert.equal(response.status, 409);
    assert.equal(body.code, "access_changed");
    assert.equal(db.sqlite.prepare("SELECT COALESCE(bump_count_current_period, 0) AS count FROM server_advertising_state WHERE linked_server_id = ?").get(scope.linkedServerId)?.count ?? 0, 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM server_ad_bump_events WHERE linked_server_id = ?").get(scope.linkedServerId)?.count, 0);
  });
  await test("expired complimentary grant uses the database clock at the protected bump write", async ({ db, env }) => {
    const { expiresAt } = grantExpiring(db);
    const OriginalDate = globalThis.Date;
    const skewedNow = OriginalDate.parse(expiresAt) - 500;
    class SkewedDate extends OriginalDate {
      constructor(value?: string | number | Date) {
        super(value === undefined ? skewedNow : value instanceof OriginalDate ? value.getTime() : value);
      }
      static now() { return skewedNow; }
    }
    let expired = false;
    db.beforeFirst = (sql) => {
      if (expired || !/INSERT INTO server_advertising_state/.test(sql)) return;
      expired = true;
      waitUntilAfter(expiresAt);
      globalThis.Date = SkewedDate as DateConstructor;
    };
    try {
      const response = await invoke(advertisingBump, env, actor, "POST", {});
      const body = await response.json() as { code?: string };
      assert.equal(response.status, 409, JSON.stringify(body));
      assert.equal(expired, true);
      assert.equal(body.code, "access_changed");
      assert.equal(db.sqlite.prepare("SELECT COALESCE(bump_count_current_period, 0) AS count FROM server_advertising_state WHERE linked_server_id = ?").get(scope.linkedServerId)?.count ?? 0, 0);
      assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM server_ad_bump_events WHERE linked_server_id = ?").get(scope.linkedServerId)?.count, 0);
    } finally {
      db.beforeFirst = null;
      globalThis.Date = OriginalDate;
    }
  });
  await test("paid downgrade cannot create or commit a queued weekly bump", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'pro', status = 'active'").run();
    let downgraded = false;
    db.beforeWrite = (sql) => {
      if (!downgraded && /INSERT INTO server_listing_events/.test(sql)) {
        downgraded = true;
        db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = 'starter', status = 'canceled'").run();
      }
    };
    const response = await invoke(advertisingBump, env, actor, "POST", {}, "same-guild-other-server");
    db.beforeWrite = null;
    const body = await response.json() as { code?: string };
    assert.equal(downgraded, true);
    assert.equal(response.status, 409);
    assert.equal(body.code, "access_changed");
    assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM server_advertising_state WHERE linked_server_id = ?").get("same-guild-other-server")?.count, 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM server_ad_bump_events WHERE linked_server_id = ?").get("same-guild-other-server")?.count, 0);
  });
  await test("transferred owner cannot create or commit a queued Free bump", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET owner_discord_id = ?, plan_key = 'pro', status = 'active'").run(other.discord_id);
    await upsertBillingAccount(env, { discordUserId: actor.discord_id, planKey: "free", planStatus: "free" });
    let transferred = false;
    db.beforeWrite = (sql) => {
      if (!transferred && /INSERT INTO server_listing_events/.test(sql)) {
        transferred = true;
        db.sqlite.prepare("UPDATE linked_servers SET user_id = ? WHERE id = ?").run(other.id, "same-guild-other-server");
      }
    };
    const response = await invoke(advertisingBump, env, actor, "POST", {}, "same-guild-other-server");
    db.beforeWrite = null;
    const body = await response.json() as { code?: string };
    assert.equal(transferred, true);
    assert.equal(response.status, 409);
    assert.equal(body.code, "access_changed");
    assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM server_advertising_state WHERE linked_server_id = ?").get("same-guild-other-server")?.count, 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM server_ad_bump_events WHERE linked_server_id = ?").get("same-guild-other-server")?.count, 0);
  });
  await test("changed lifecycle cannot create or commit a queued Free bump", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET owner_discord_id = ?, plan_key = 'starter', status = 'canceled'").run(actor.discord_id);
    let lifecycleChanged = false;
    db.beforeWrite = (sql) => {
      if (!lifecycleChanged && /INSERT INTO server_listing_events/.test(sql)) {
        lifecycleChanged = true;
        db.sqlite.prepare("UPDATE linked_servers SET lifecycle_status = 'archived_hidden' WHERE id = ?").run("same-guild-other-server");
      }
    };
    const response = await invoke(advertisingBump, env, actor, "POST", {}, "same-guild-other-server");
    db.beforeWrite = null;
    const body = await response.json() as { code?: string };
    assert.equal(lifecycleChanged, true);
    assert.equal(response.status, 409);
    assert.equal(body.code, "access_changed");
    assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM server_advertising_state WHERE linked_server_id = ?").get("same-guild-other-server")?.count, 0);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS count FROM server_ad_bump_events WHERE linked_server_id = ?").get("same-guild-other-server")?.count, 0);
  });
  await test("successful bump response is newer than an overlapping pre-write read", async ({ db, env }) => {
    await grant(env);
    type AdvertisingRead = { generated_at: string; advertising: { bump_count_current_period: number } };
    const observed: { read?: AdvertisingRead } = {};
    const wrappedDb = { prepare(sql: string) {
      const statement = db.prepare(sql);
      if (!/UPDATE server_advertising_state[\s\S]+RETURNING/.test(sql)) return statement;
      const wrap = (current: ReturnType<LocalD1["prepare"]>): ReturnType<LocalD1["prepare"]> => ({
        bind: (...values: unknown[]) => wrap(current.bind(...values)),
        run: () => current.run(),
        all: () => current.all(),
        first: async () => {
          await new Promise(resolve => setTimeout(resolve, 20));
          const response = await invoke(advertisingBump, env, actor, "GET");
          observed.read = await response.json() as AdvertisingRead;
          return current.first();
        },
      });
      return wrap(statement);
    } } as unknown as D1Database;
    const response = await invoke(advertisingBump, { ...env, DB: wrappedDb }, actor, "POST", {});
    const body = await response.json() as { generated_at: string; advertising: { bump_count_current_period: number } };
    assert.equal(response.status, 200);
    assert.ok(observed.read);
    assert.equal(observed.read.advertising.bump_count_current_period, 0);
    assert.equal(body.advertising.bump_count_current_period, 1);
    assert.ok(Date.parse(body.generated_at) >= Date.parse(observed.read.generated_at));
  });
  await test("a delayed advertising GET cannot outrank a newer access snapshot", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET status = 'active'").run();
    type AdvertisingRead = {
      generated_at: string;
      advertising: { effective_listing_plan: string };
    };
    const observed: { fresh?: AdvertisingRead } = {};
    db.afterFirst = async (sql) => {
      if (!sql.includes("SELECT * FROM server_advertising_state")) return;
      db.afterFirst = null;
      await new Promise(resolve => setTimeout(resolve, 20));
      db.sqlite.prepare("UPDATE server_subscriptions SET status = 'canceled'").run();
      observed.fresh = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
      await new Promise(resolve => setTimeout(resolve, 20));
    };

    const stale = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
    assert.ok(observed.fresh);
    assert.equal(stale.advertising.effective_listing_plan, "pro");
    assert.equal(observed.fresh.advertising.effective_listing_plan, "free");
    assert.ok(Date.parse(stale.generated_at) < Date.parse(observed.fresh.generated_at));
  });
  await test("health access observed after advertising wins an overlapping revocation", async ({ db, env }) => {
    const grantId = await grant(env);
    type AccessRead = {
      generated_at: string;
      server_access: {
        source: "billing" | "complimentary_showcase";
        effectiveListingPlan: string;
        billingObservedAt: string;
        showcaseGrantObservedAt: string;
      };
    };
    type AdvertisingRead = {
      generated_at: string;
      advertising: {
        access_source: "billing" | "complimentary_showcase";
        effective_listing_plan: string;
        billing_observed_at: string;
        showcase_grant_observed_at: string;
      };
    };
    const observed: { advertising?: AdvertisingRead } = {};
    db.beforeFirst = async (sql) => {
      if (!sql.includes("FROM server_showcase_grants AS grant_row")) return;
      db.beforeFirst = null;
      observed.advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
      await new Promise(resolve => setTimeout(resolve, 20));
      revokeSql(db, grantId);
    };

    const health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as AccessRead;
    assert.ok(observed.advertising);
    assert.equal(observed.advertising.advertising.access_source, "complimentary_showcase");
    assert.equal(health.server_access.source, "billing");
    assert.ok(Date.parse(health.server_access.showcaseGrantObservedAt) >
      Date.parse(observed.advertising.advertising.showcase_grant_observed_at));
    assert.deepEqual(dashboardSelectedServerAccess({
      healthAccess: health.server_access,
      healthGeneratedAt: health.generated_at,
      advertisingAccess: observed.advertising.advertising,
      advertisingGeneratedAt: observed.advertising.generated_at,
      serverDisplayPlan: null,
    }), { source: "billing", effectivePlan: "free" });
  });
  await test("advertising access observed after health wins an overlapping revocation", async ({ db, env }) => {
    const grantId = await grant(env);
    type AccessRead = {
      generated_at: string;
      server_access: {
        source: "billing" | "complimentary_showcase";
        effectiveListingPlan: string;
        billingObservedAt: string;
        showcaseGrantObservedAt: string;
      };
    };
    type AdvertisingRead = {
      generated_at: string;
      advertising: {
        access_source: "billing" | "complimentary_showcase";
        effective_listing_plan: string;
        billing_observed_at: string;
        showcase_grant_observed_at: string;
      };
    };
    const observed: { health?: AccessRead } = {};
    db.beforeFirst = async (sql) => {
      if (!sql.includes("FROM server_showcase_grants AS grant_row")) return;
      db.beforeFirst = null;
      observed.health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as AccessRead;
      await new Promise(resolve => setTimeout(resolve, 20));
      revokeSql(db, grantId);
    };

    const advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
    assert.ok(observed.health);
    assert.equal(observed.health.server_access.source, "complimentary_showcase");
    assert.equal(advertising.advertising.access_source, "billing");
    assert.ok(Date.parse(advertising.advertising.showcase_grant_observed_at) >
      Date.parse(observed.health.server_access.showcaseGrantObservedAt));
    assert.deepEqual(dashboardSelectedServerAccess({
      healthAccess: observed.health.server_access,
      healthGeneratedAt: observed.health.generated_at,
      advertisingAccess: advertising.advertising,
      advertisingGeneratedAt: advertising.generated_at,
      serverDisplayPlan: null,
    }), { source: "billing", effectivePlan: "free" });
  });
  await test("an advertising response cannot revive a grant revoked after its access read", async ({ db, env }) => {
    const grantId = await grant(env);
    type AccessRead = {
      generated_at: string;
      server_access: {
        source: "billing" | "complimentary_showcase";
        effectiveListingPlan: string;
        billingObservedAt: string;
        showcaseGrantObservedAt: string;
      };
    };
    type AdvertisingRead = {
      generated_at: string;
      advertising: {
        access_source: "billing" | "complimentary_showcase";
        effective_listing_plan: string;
        billing_observed_at: string;
        showcase_grant_observed_at: string;
      };
    };
    const observed: { health?: AccessRead } = {};
    db.beforeFirst = async (sql) => {
      if (!sql.includes("SELECT * FROM server_advertising_state")) return;
      db.beforeFirst = null;
      await new Promise(resolve => setTimeout(resolve, 20));
      revokeSql(db, grantId);
      observed.health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as AccessRead;
      await new Promise(resolve => setTimeout(resolve, 20));
    };

    const advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
    assert.ok(observed.health);
    assert.equal(advertising.advertising.access_source, "complimentary_showcase");
    assert.equal(observed.health.server_access.source, "billing");
    assert.ok(Date.parse(advertising.generated_at) < Date.parse(observed.health.generated_at));
    assert.ok(Date.parse(observed.health.server_access.showcaseGrantObservedAt) >
      Date.parse(advertising.advertising.showcase_grant_observed_at));
    assert.deepEqual(dashboardSelectedServerAccess({
      healthAccess: observed.health.server_access,
      healthGeneratedAt: observed.health.generated_at,
      advertisingAccess: advertising.advertising,
      advertisingGeneratedAt: advertising.generated_at,
      serverDisplayPlan: null,
    }), { source: "billing", effectivePlan: "free" });
  });
  await test("a health response cannot revive billing canceled after its server read", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET status = 'active'").run();
    type AccessRead = {
      generated_at: string;
      server_access: {
        source: "billing";
        effectiveListingPlan: string;
        billingObservedAt: string;
        showcaseGrantObservedAt: string;
      };
    };
    type AdvertisingRead = {
      generated_at: string;
      advertising: {
        access_source: "billing";
        effective_listing_plan: string;
        billing_observed_at: string;
        showcase_grant_observed_at: string;
      };
    };
    const observed: { advertising?: AdvertisingRead } = {};
    db.beforeFirst = async (sql) => {
      if (!sql.includes("FROM nitrado_file_read_attempts")) return;
      db.beforeFirst = null;
      await new Promise(resolve => setTimeout(resolve, 20));
      db.sqlite.prepare("UPDATE server_subscriptions SET status = 'canceled'").run();
      observed.advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
      await new Promise(resolve => setTimeout(resolve, 20));
    };

    const health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as AccessRead;
    assert.ok(observed.advertising);
    assert.equal(health.server_access.effectiveListingPlan, "pro");
    assert.equal(observed.advertising.advertising.effective_listing_plan, "free");
    assert.ok(Date.parse(health.generated_at) >= Date.parse(observed.advertising.generated_at));
    assert.ok(Date.parse(observed.advertising.advertising.billing_observed_at) >
      Date.parse(health.server_access.billingObservedAt));
    assert.deepEqual(dashboardSelectedServerAccess({
      healthAccess: health.server_access,
      healthGeneratedAt: health.generated_at,
      advertisingAccess: observed.advertising.advertising,
      advertisingGeneratedAt: observed.advertising.generated_at,
      serverDisplayPlan: null,
    }), { source: "billing", effectivePlan: "free" });
  });
  await test("newer complimentary access outranks a delayed stale paid health snapshot", async ({ db, env }) => {
    await grant(env);
    db.sqlite.prepare("UPDATE server_subscriptions SET status = 'active'").run();
    type AccessRead = {
      generated_at: string;
      server_access: {
        source: "billing" | "complimentary_showcase";
        effectiveListingPlan: string;
        billingObservedAt: string;
        showcaseGrantObservedAt: string;
      };
    };
    type AdvertisingRead = {
      generated_at: string;
      advertising: {
        access_source: "billing" | "complimentary_showcase";
        effective_listing_plan: string;
        billing_observed_at: string;
        showcase_grant_observed_at: string;
      };
    };
    const observed: { advertising?: AdvertisingRead } = {};
    db.afterFirst = async (sql) => {
      if (!sql.includes("COALESCE(server_subscriptions.plan_key, owner_billing_accounts.plan_key) AS plan_key")) return;
      db.afterFirst = null;
      await new Promise(resolve => setTimeout(resolve, 20));
      db.sqlite.prepare("UPDATE server_subscriptions SET status = 'canceled'").run();
      observed.advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
      await new Promise(resolve => setTimeout(resolve, 20));
    };

    const health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as AccessRead;
    assert.ok(observed.advertising);
    assert.equal(health.server_access.source, "billing");
    assert.equal(observed.advertising.advertising.access_source, "complimentary_showcase");
    assert.ok(Date.parse(observed.advertising.advertising.billing_observed_at) >
      Date.parse(health.server_access.billingObservedAt));
    assert.equal(health.server_access.showcaseGrantObservedAt, health.server_access.billingObservedAt);
    assert.deepEqual(dashboardSelectedServerAccess({
      healthAccess: health.server_access,
      healthGeneratedAt: health.generated_at,
      advertisingAccess: observed.advertising.advertising,
      advertisingGeneratedAt: observed.advertising.generated_at,
      serverDisplayPlan: null,
    }), { source: "complimentary_showcase", effectivePlan: "pro" });
  });
  await test("the final billing snapshot sees a higher-priority subscription inserted during fallback reads", async ({ db, env }) => {
    const subscription = db.sqlite.prepare("SELECT * FROM server_subscriptions").get()!;
    await upsertBillingAccount(env, {
      discordUserId: actor.discord_id,
      planKey: "free",
      planStatus: "free",
    });
    db.sqlite.exec("DELETE FROM server_subscriptions");
    type AccessRead = {
      generated_at: string;
      server_access: {
        source: "billing";
        effectiveListingPlan: string;
        billingObservedAt: string;
      };
    };
    type AdvertisingRead = {
      generated_at: string;
      advertising: {
        access_source: "billing";
        effective_listing_plan: string;
        billing_observed_at: string;
      };
    };
    const observed: { health?: AccessRead } = {};
    db.beforeFirst = async (sql) => {
      if (!sql.includes("LEFT JOIN owner_billing_accounts ON owner_billing_accounts.discord_user_id = ?")) return;
      db.beforeFirst = null;
      await new Promise(resolve => setTimeout(resolve, 20));
      const columns = Object.keys(subscription);
      db.sqlite.prepare(`INSERT INTO server_subscriptions (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`)
        .run(...Object.values({ ...subscription, status: "active" }));
      observed.health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as AccessRead;
    };

    const advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
    assert.ok(observed.health);
    assert.equal(advertising.advertising.effective_listing_plan, "pro");
    assert.equal(observed.health.server_access.effectiveListingPlan, "pro");
    assert.ok(Date.parse(advertising.advertising.billing_observed_at) >=
      Date.parse(observed.health.server_access.billingObservedAt));
    assert.deepEqual(dashboardSelectedServerAccess({
      healthAccess: observed.health.server_access,
      healthGeneratedAt: observed.health.generated_at,
      advertisingAccess: advertising.advertising,
      advertisingGeneratedAt: advertising.generated_at,
      serverDisplayPlan: null,
    }), { source: "billing", effectivePlan: "pro" });
  });
  await test("a delayed health query result keeps its database snapshot observation", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET status = 'active'").run();
    type AccessRead = {
      generated_at: string;
      server_access: {
        source: "billing";
        effectiveListingPlan: string;
        billingObservedAt: string;
      };
    };
    type AdvertisingRead = {
      generated_at: string;
      advertising: {
        access_source: "billing";
        effective_listing_plan: string;
        billing_observed_at: string;
      };
    };
    const observed: { advertising?: AdvertisingRead } = {};
    db.afterFirst = async (sql) => {
      if (!sql.includes("COALESCE(server_subscriptions.plan_key, owner_billing_accounts.plan_key) AS plan_key")) return;
      db.afterFirst = null;
      await new Promise(resolve => setTimeout(resolve, 20));
      db.sqlite.prepare("UPDATE server_subscriptions SET status = 'canceled'").run();
      observed.advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
      await new Promise(resolve => setTimeout(resolve, 20));
    };

    const health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as AccessRead;
    assert.ok(observed.advertising);
    assert.equal(health.server_access.effectiveListingPlan, "pro");
    assert.equal(observed.advertising.advertising.effective_listing_plan, "free");
    assert.ok(Date.parse(observed.advertising.advertising.billing_observed_at) >
      Date.parse(health.server_access.billingObservedAt));
    assert.deepEqual(dashboardSelectedServerAccess({
      healthAccess: health.server_access,
      healthGeneratedAt: health.generated_at,
      advertisingAccess: observed.advertising.advertising,
      advertisingGeneratedAt: observed.advertising.generated_at,
      serverDisplayPlan: null,
    }), { source: "billing", effectivePlan: "free" });
  });
  await test("the final billing snapshot sees an owner fallback canceled during the request", async ({ db, env }) => {
    db.sqlite.exec("DELETE FROM server_subscriptions");
    await upsertBillingAccount(env, {
      discordUserId: actor.discord_id,
      planKey: "pro",
      planStatus: "active",
    });
    db.sqlite.exec("DELETE FROM server_subscriptions");
    type AccessRead = {
      generated_at: string;
      server_access: {
        source: "billing";
        effectiveListingPlan: string;
        billingObservedAt: string;
      };
    };
    type AdvertisingRead = {
      generated_at: string;
      advertising: {
        access_source: "billing";
        effective_listing_plan: string;
        billing_observed_at: string;
      };
    };
    const observed: { health?: AccessRead } = {};
    db.afterFirst = async (sql) => {
      if (!sql.includes("AS server_subscription_status")) return;
      db.afterFirst = null;
      await new Promise(resolve => setTimeout(resolve, 20));
      observed.health = await (await invoke(dashboardHealth, env, actor, "GET")).json() as AccessRead;
      await new Promise(resolve => setTimeout(resolve, 20));
      db.sqlite.prepare("UPDATE owner_billing_accounts SET plan_status = 'canceled', updated_at = ? WHERE discord_user_id = ?")
        .run(new Date().toISOString(), actor.discord_id);
    };

    const advertising = await (await invoke(advertisingBump, env, actor, "GET")).json() as AdvertisingRead;
    assert.ok(observed.health);
    assert.equal(observed.health.server_access.effectiveListingPlan, "pro");
    assert.equal(advertising.advertising.effective_listing_plan, "free");
    assert.ok(Date.parse(advertising.advertising.billing_observed_at) >
      Date.parse(observed.health.server_access.billingObservedAt));
    assert.deepEqual(dashboardSelectedServerAccess({
      healthAccess: observed.health.server_access,
      healthGeneratedAt: observed.health.generated_at,
      advertisingAccess: advertising.advertising,
      advertisingGeneratedAt: advertising.generated_at,
      serverDisplayPlan: null,
    }), { source: "billing", effectivePlan: "free" });
  });
  await test("a queued grant read evaluates expiry at the database snapshot", async ({ db, env }) => {
    const createdAt = new Date(Date.now() - 1_000).toISOString();
    const expiresAt = new Date(Date.now() + 100).toISOString();
    db.sqlite.prepare(`INSERT INTO server_showcase_grants (
      id, linked_server_id, owner_user_id, owner_discord_id, guild_id, nitrado_service_id,
      created_by_user_id, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), scope.linkedServerId, scope.ownerUserId, scope.ownerDiscordId, scope.guildId,
        scope.nitradoServiceId, actor.id, createdAt, expiresAt);
    db.beforeFirst = async (sql) => {
      if (!sql.includes("WITH active_grant AS")) return;
      db.beforeFirst = null;
      await new Promise(resolve => setTimeout(resolve, 150));
    };

    const response = await invoke(advertisingBump, env, actor, "GET");
    const body = await response.json() as {
      advertising: {
        access_source: "billing" | "complimentary_showcase";
        showcase_grant_observed_at: string;
      };
    };
    assert.equal(response.status, 200);
    assert.equal(body.advertising.access_source, "billing");
    assert.ok(Date.parse(body.advertising.showcase_grant_observed_at) >= Date.parse(expiresAt));
  });
  await test("concurrent grants create one immutable grant and one audit event", async ({ db, env }) => {
    const results = await Promise.all(Array.from({ length: 8 }, () => changeShowcaseGrant(env, actor, { action: "grant", requestId: randomUUID() })));
    assert.ok(results.every(result => result.status === 200));
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_showcase_grants").get()?.n, 1);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_showcase_grant_audit").get()?.n, 1);
    assert.throws(() => db.sqlite.exec("UPDATE server_showcase_grants SET plan_key = 'premium'"));
    assert.throws(() => db.sqlite.exec("DELETE FROM server_showcase_grants"));
    assert.throws(() => db.sqlite.exec("DELETE FROM server_showcase_grant_audit"));
    assert.throws(() => db.sqlite.exec("UPDATE server_showcase_grant_audit SET reason = 'changed'"));
    assert.throws(() => db.sqlite.exec("UPDATE server_showcase_grants SET revoked_at = '2026-09-12'"));
  });
  await test("database constraints reject grants for every changed scope field", async ({ db, env }) => {
    const id = await grant(env); revokeSql(db, id);
    const row = db.sqlite.prepare("SELECT * FROM server_showcase_grants").get()!;
    for (const field of ["linked_server_id", "owner_user_id", "owner_discord_id", "guild_id", "nitrado_service_id", "plan_key", "purpose"]) {
      const invalid = { ...row, id: randomUUID(), revoked_at: null, revoked_by_user_id: null, revocation_reason: null, [field]: "different" };
      const columns = Object.keys(invalid);
      assert.throws(() => db.sqlite.prepare(`INSERT INTO server_showcase_grants (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`)
        .run(...Object.values(invalid)), /CHECK constraint/, field);
    }
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_showcase_grants").get()?.n, 1);
  });
  await test("unexpected database failures never silently enable or fall back access", async ({ env }) => {
    const failedDb = { prepare: () => { throw new Error("Synthetic database unavailable"); } } as unknown as D1Database;
    await assert.rejects(readServerShowcaseAccess({ ...env, DB: failedDb }, scope.linkedServerId, inactive), /database unavailable/);
  });
  await test("revocation is reasoned, idempotent and cannot revive the original request", async ({ db, env }) => {
    const id = await grant(env);
    assert.equal((await changeShowcaseGrant(env, actor, { action: "revoke", grantId: id, reason: "owner_request" })).status, 200);
    assert.equal((await changeShowcaseGrant(env, actor, { action: "revoke", grantId: id, reason: "owner_request" })).status, 200);
    assert.equal((await changeShowcaseGrant(env, actor, { action: "grant", requestId: id })).status, 409);
    assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, inactive)).source, "billing");
    const events = db.sqlite.prepare("SELECT action, actor_user_id, reason FROM server_showcase_grant_audit ORDER BY sequence").all();
    assert.deepEqual(events.map(row => row.action), ["granted", "revoked"]);
    assert.equal(events[1].actor_user_id, actor.id); assert.equal(events[1].reason, "owner_request");
  });
  for (const [field, value] of [["user_id", other.id], ["guild_id", "different-guild"], ["nitrado_service_id", "different-service"],
    ["status", "suspended"], ["status", "deleted"], ["status", "merged"], ["merged_into_server_id", "other-server"]]) {
    await test(`association invalidation: ${field}=${value}`, async ({ db, env }) => {
      await grant(env);
      const before = db.sqlite.prepare(`SELECT ${field} AS value FROM linked_servers WHERE id = ?`).get(scope.linkedServerId)?.value;
      db.sqlite.prepare(`UPDATE linked_servers SET ${field} = ? WHERE id = ?`).run(value, scope.linkedServerId);
      assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, inactive)).source, "billing");
      db.sqlite.prepare(`UPDATE linked_servers SET ${field} = ? WHERE id = ?`).run(before, scope.linkedServerId);
      assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, inactive)).source, "billing");
      assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_showcase_grant_audit").get()?.n, 2);
    });
  }
  await test("owner Discord change invalidates grant even after changing back", async ({ db, env }) => {
    await grant(env); db.sqlite.prepare("UPDATE users SET discord_id = 'changed-discord' WHERE id = ?").run(actor.id);
    db.sqlite.prepare("UPDATE users SET discord_id = ? WHERE id = ?").run(actor.discord_id, actor.id);
    assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, inactive)).source, "billing");
  });
  await test("inactive lifecycle and pending verification cannot activate or resolve grant", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE linked_servers SET lifecycle_status = 'archived_hidden' WHERE id = ?").run(scope.linkedServerId);
    assert.equal((await changeShowcaseGrant(env, actor, { action: "grant", requestId: randomUUID() })).status, 409);
    db.sqlite.prepare("UPDATE linked_servers SET lifecycle_status = 'active_live' WHERE id = ?").run(scope.linkedServerId);
    await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'pending' WHERE id = ?").run(scope.linkedServerId);
    assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, inactive)).source, "billing");
  });
  await test("expiration and future grants fail closed", async ({ db, env }) => {
    for (const [createdAt, expiresAt] of [["2020-01-01", "2020-02-01"], ["2999-01-01", null]]) {
      const id = randomUUID();
      db.sqlite.prepare(`INSERT INTO server_showcase_grants (id, linked_server_id, owner_user_id, owner_discord_id, guild_id,
        nitrado_service_id, created_by_user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, scope.linkedServerId, scope.ownerUserId, scope.ownerDiscordId, scope.guildId, scope.nitradoServiceId, actor.id, createdAt, expiresAt);
      assert.equal((await readServerShowcaseAccess(env, scope.linkedServerId, inactive)).source, "billing");
      revokeSql(db, id);
    }
  });
  await test("audit failure rolls back grant and revocation atomically", async ({ db, env }) => {
    db.sqlite.exec("CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON server_showcase_grant_audit BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END;");
    await assert.rejects(grant(env), /synthetic audit failure/);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_showcase_grants").get()?.n, 0);
    db.sqlite.exec("DROP TRIGGER synthetic_audit_failure"); const id = await grant(env);
    db.sqlite.exec("CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON server_showcase_grant_audit BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END;");
    await assert.rejects(changeShowcaseGrant(env, actor, { action: "revoke", grantId: id, reason: "support_correction" }), /synthetic audit failure/);
    assert.equal(db.sqlite.prepare("SELECT revoked_at FROM server_showcase_grants").get()?.revoked_at, null);
  });
  await test("owner API requires platform authority, same origin and exact confirmation", async ({ db, env }) => {
    assert.equal((await invoke(ownerApi, env, null, "GET")).status, 401);
    assert.equal((await invoke(ownerApi, env, other, "GET")).status, 403);
    assert.equal((await changeShowcaseGrant(env, other, { action: "grant", requestId: randomUUID() })).status, 403);
    const body = { action: "grant", requestId: randomUUID(), confirmation: `grant:${scope.linkedServerId}` };
    assert.equal((await invoke(ownerApi, env, actor, "POST", body, scope.linkedServerId, "https://foreign.test")).status, 403);
    assert.equal((await invoke(ownerApi, env, actor, "POST", { ...body, confirmation: "grant:other" })).status, 400);
    assert.equal((await invoke(ownerApi, env, actor, "POST", { ...body, unused: "x".repeat(3000) })).status, 413);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_showcase_grants").get()?.n, 0);
    const response = await invoke(ownerApi, env, actor, "POST", body); assert.equal(response.status, 200);
    const read = await invoke(ownerApi, env, actor, "GET"); assert.match(read.headers.get("cache-control")!, /no-store/);
    const payload = await read.json() as { effectiveGrantId: string; audit: Row[] };
    assert.equal(payload.effectiveGrantId, body.requestId); assert.equal(payload.audit.length, 1);
    assert.doesNotMatch(JSON.stringify(payload), /stripe|token|secret|password/i);
  });
  await test("support history remains accessible beyond the first page", async ({ db, env }) => {
    for (let i = 0; i < 27; i++) { const id = await grant(env); revokeSql(db, id); }
    const first = await readShowcaseGrantSupport(env, actor);
    const page1 = first.payload as { audit: Row[]; nextAuditCursor: number };
    assert.equal(page1.audit.length, 50); assert.ok(page1.nextAuditCursor > 0);
    const second = await readShowcaseGrantSupport(env, actor, page1.nextAuditCursor);
    const page2 = second.payload as { audit: Row[]; nextAuditCursor: number | null };
    assert.equal(page2.audit.length, 4); assert.equal(page2.nextAuditCursor, null);
    assert.equal(new Set([...page1.audit, ...page2.audit].map(row => row.sequence)).size, 54);
    assert.equal((await readShowcaseGrantSupport(env, actor, -1)).status, 400);
  });
  await test("actual gallery endpoints enforce exact ownership, limits and revocation", async ({ db, env }) => {
    assert.equal((await invoke(gallery, env, null, "GET")).status, 401);
    assert.equal((await invoke(gallery, env, other, "GET")).status, 404);
    assert.equal((await invoke(gallery, env, actor, "PUT", { images: [image] })).status, 403);
    const id = await grant(env);
    const read = await invoke(gallery, env, actor, "GET"); const payload = await read.json() as { canPublishGallery: boolean; serverAccess: Row };
    assert.equal(payload.canPublishGallery, true); assert.equal(payload.serverAccess.source, "complimentary_showcase");
    assert.equal((await invoke(gallery, env, actor, "PUT", { images: [image] })).status, 200);
    assert.equal((await invoke(gallery, env, actor, "PUT", { images: [image] }, "same-guild-other-server")).status, 403);
    assert.equal((await invoke(gallery, env, actor, "PUT", { images: [{ ...image, mimeType: "text/html" }] })).status, 400);
    revokeSql(db, id);
    assert.equal((await invoke(gallery, env, actor, "PUT", { images: [] })).status, 403);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_gallery_images").get()?.n, 1);
  });
  await test("gallery keeps original images when grant is revoked between read and write", async ({ db, env }) => {
    const id = await grant(env);
    assert.equal((await invoke(gallery, env, actor, "PUT", { images: [image] })).status, 200);
    db.beforeBatch = () => { db.beforeBatch = null; revokeSql(db, id); };
    assert.equal((await invoke(gallery, env, actor, "PUT", { images: [] })).status, 409);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_gallery_images").get()?.n, 1);
  });
  await test("gallery rejects an expired grant at transaction start without deleting original images", async ({ db, env }) => {
    const { expiresAt } = grantExpiring(db);
    db.sqlite.prepare(`INSERT INTO server_gallery_images (
      id, server_id, url, width, height, size_bytes, mime_type, sort_order, created_at, updated_at
    ) VALUES ('previous-image', ?, 'https://local.test/previous.jpg', 1600, 900, 1000, 'image/jpeg', 0, '2026-09-01', '2026-09-01')`)
      .run(scope.linkedServerId);
    db.beforeBatch = () => { db.beforeBatch = null; waitUntilAfter(expiresAt); };
    const response = await invoke(gallery, env, actor, "PUT", { images: [image] });
    assert.equal(response.status, 409, JSON.stringify(await response.json()));
    assert.deepEqual(db.sqlite.prepare("SELECT id, url FROM server_gallery_images").all().map(row => row.url), ["https://local.test/previous.jpg"]);
  });
  await test("gallery rolls back when its grant expires during atomic replacement", async ({ db, env }) => {
    const { expiresAt } = grantExpiring(db);
    db.sqlite.prepare(`INSERT INTO server_gallery_images (
      id, server_id, url, width, height, size_bytes, mime_type, sort_order, created_at, updated_at
    ) VALUES ('previous-image', ?, 'https://local.test/previous.jpg', 1600, 900, 1000, 'image/jpeg', 0, '2026-09-01', '2026-09-01')`)
      .run(scope.linkedServerId);
    let expiredDuringBatch = false;
    db.beforeWrite = (sql) => {
      if (expiredDuringBatch || !/^\s*INSERT INTO server_gallery_images/i.test(sql)) return;
      expiredDuringBatch = true;
      waitUntilAfter(expiresAt);
    };
    try {
      const response = await invoke(gallery, env, actor, "PUT", { images: [image] });
      assert.equal(response.status, 409, JSON.stringify(await response.json()));
      assert.equal(expiredDuringBatch, true);
      assert.deepEqual(db.sqlite.prepare("SELECT id, url FROM server_gallery_images").all().map(row => row.url), ["https://local.test/previous.jpg"]);
    } finally {
      db.beforeWrite = null;
    }
  });
  await test("gallery replacement rolls back if an image insert fails", async ({ db, env }) => {
    await grant(env); await invoke(gallery, env, actor, "PUT", { images: [image] });
    const before = db.sqlite.prepare("SELECT * FROM server_gallery_images").all();
    db.sqlite.exec("CREATE TRIGGER synthetic_gallery_failure BEFORE INSERT ON server_gallery_images BEGIN SELECT RAISE(ABORT, 'synthetic image failure'); END;");
    await assert.rejects(invoke(gallery, env, actor, "PUT", { images: [image] }), /synthetic image failure/);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_gallery_images").all(), before);
  });
  for (const [plan, status] of [["starter", "trialing"], ["starter", "active"], ["pro", "active"]]) {
    await test("Official Survival listing on " + plan + " " + status, async ({ db, env }) => {
      db.sqlite.prepare("UPDATE server_subscriptions SET plan_key=?, status=?").run(plan, status);
      const id = "same-guild-other-server";
      const input = { category: "Official Survival" };
      assert.equal((await updateServerCategory(env, null, id, input)).status, 401);
      assert.equal((await updateServerCategory(env, other, id, input)).status, 403);
      db.sqlite.prepare("UPDATE linked_servers SET category_locked_until='2099-01-01' WHERE id=?").run(id);
      assert.equal((await updateServerCategory(env, actor, id, input)).payload.ok, false);
      db.sqlite.prepare("UPDATE linked_servers SET category_locked_until=NULL WHERE id=?").run(id);
      assert.equal((await updateServerCategory(env, actor, id, input)).status, 200);
      const row = db.sqlite.prepare("SELECT server_category, server_type, server_mode, server_mode_source FROM linked_servers WHERE id=?").get(id);
      assert.deepEqual({ ...row }, { server_category: "survival", server_type: "SURVIVAL", server_mode: "SURVIVAL", server_mode_source: "manual" });
      assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM server_category_change_events WHERE linked_server_id=? AND new_category='survival'").get(id)?.n, 1);
      assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM linked_servers WHERE server_category='survival'").get()?.n, 1);
      assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM server_subscriptions WHERE plan_key=? AND status=?").get(plan, status)?.n, 1);
    });
  }
  await test("settings show complimentary listing separately from truthful billing and category rules", async ({ env }) => {
    await grant(env);
    const result = await readOwnerServerSettings(env, actor, scope.linkedServerId);
    assert.equal(result.status, 200);
    const payload = result.payload as { plan: Row; serverAccess: Row; listing: Row; categoryPolicy: Row };
    assert.equal(payload.plan.subscription_status, "canceled");
    assert.equal(payload.serverAccess.source, "complimentary_showcase"); assert.equal(payload.listing.canUseGallery, true);
    assert.equal(payload.categoryPolicy.cooldownDays, categoryPolicyForPlan("pro", "canceled").cooldownDays);
    assert.equal((await updateServerListing(env, other, scope.linkedServerId, { advertBannerUrl: image.url })).status, 403);
    assert.equal((await updateServerListing(env, actor, "same-guild-other-server", { advertBannerUrl: image.url })).status, 403);
    assert.equal((await updateServerListing(env, actor, scope.linkedServerId, { advertBannerUrl: image.url })).status, 200);
  });
  await test("listing edit rechecks grant at write time", async ({ db, env }) => {
    const id = await grant(env);
    db.beforeWrite = sql => { if (/UPDATE linked_servers SET\s+public_description/.test(sql)) { db.beforeWrite = null; revokeSql(db, id); } };
    assert.equal((await updateServerListing(env, actor, scope.linkedServerId, { advertBannerUrl: image.url })).status, 409);
    assert.equal(db.sqlite.prepare("SELECT advert_banner_url FROM linked_servers WHERE id = ?").get(scope.linkedServerId)?.advert_banner_url, null);
  });
  await test("write guard rejects changed billing and transferred owner", async ({ db, env }) => {
    const access = await readServerShowcaseAccess(env, "same-guild-other-server", inactive);
    const guard = await showcaseWriteGuard(env, "same-guild-other-server", actor.id, access);
    assert.equal(db.sqlite.prepare(`SELECT 1 AS allowed WHERE ${guard.sql}`).get(...guard.values)?.allowed, 1);
    db.sqlite.exec("UPDATE server_subscriptions SET status = 'active'");
    assert.equal(db.sqlite.prepare(`SELECT 1 AS allowed WHERE ${guard.sql}`).get(...guard.values), undefined);
  });
  await test("write guard evaluates complimentary expiry when the protected statement executes", async ({ db, env }) => {
    const { expiresAt } = grantExpiring(db);
    const access = await readServerShowcaseAccess(env, scope.linkedServerId, inactive);
    const guard = await showcaseWriteGuard(env, scope.linkedServerId, actor.id, access);
    waitUntilAfter(expiresAt);
    assert.equal(db.sqlite.prepare(`SELECT 1 AS allowed WHERE ${guard.sql}`).get(...guard.values), undefined);
  });
  await test("legacy paid customers preserve the original listing contract", async ({ db, env }) => {
    for (const plan of ["pro", "premium", "network", "partner"]) {
      db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = ?, status = 'active'").run(plan);
      const response = await invoke(gallery, env, actor, "GET", undefined, "same-guild-other-server");
      const body = await response.json() as { canPublishGallery: boolean; serverAccess: Row };
      assert.equal(body.canPublishGallery, true, plan); assert.equal(body.serverAccess.source, "billing");
      const advertisingResponse = await invoke(advertisingBump, env, actor, "GET", undefined, "same-guild-other-server");
      const advertisingBody = await advertisingResponse.json() as {
        generated_at: string;
        advertising: { access_source: string; effective_listing_plan: string; bump_cooldown_days: number; included_bumps_per_month: number };
      };
      assert.match(advertisingBody.generated_at, /^\d{4}-\d{2}-\d{2}T/);
      assert.equal(advertisingBody.advertising.access_source, "billing", plan);
      assert.equal(advertisingBody.advertising.effective_listing_plan, "pro", plan);
      assert.equal(advertisingBody.advertising.bump_cooldown_days, 7, plan);
      assert.equal(advertisingBody.advertising.included_bumps_per_month, 2, plan);
    }
    assert.equal((await readShowcaseGrantSupport(env, other)).status, 403);
    assert.deepEqual(db.sqlite.prepare("PRAGMA foreign_key_check").all(), []);
  });
  await test("foreign-owner guild billing cannot upgrade advertising access", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET owner_discord_id = ?, plan_key = 'pro', status = 'active'").run(other.discord_id);
    await upsertBillingAccount(env, { discordUserId: actor.discord_id, planKey: "free", planStatus: "free" });

    const readResponse = await invoke(advertisingBump, env, actor, "GET", undefined, "same-guild-other-server");
    assert.equal(readResponse.status, 200);
    const readBody = await readResponse.json() as {
      advertising: { access_source: string; effective_listing_plan: string; bump_cooldown_days: number; included_bumps_per_month: number };
      entitlements: { plan_key: string };
    };
    assert.equal(readBody.entitlements.plan_key, "free");
    assert.equal(readBody.advertising.access_source, "billing");
    assert.equal(readBody.advertising.effective_listing_plan, "free");
    assert.equal(readBody.advertising.bump_cooldown_days, 30);
    assert.equal(readBody.advertising.included_bumps_per_month, 1);

    const healthResponse = await invoke(dashboardHealth, env, actor, "GET", undefined, "same-guild-other-server");
    assert.equal(healthResponse.status, 200);
    const healthBody = await healthResponse.json() as {
      current_plan: string;
      server_access: { source: string; effectiveListingPlan: string };
    };
    assert.equal(healthBody.current_plan, "free");
    assert.equal(healthBody.server_access.source, "billing");
    assert.equal(healthBody.server_access.effectiveListingPlan, "free");

    const advancedResponse = await invoke(dashboardAdvancedStats, env, actor, "GET", undefined, "same-guild-other-server");
    assert.equal(advancedResponse.status, 200);
    const advancedBody = await advancedResponse.json() as {
      access: { source: string; effectivePlan: string; dashboardAnalytics: boolean };
      boards: Array<{ locked?: boolean; rows: unknown[] }>;
    };
    assert.equal(advancedBody.access.source, "billing");
    assert.equal(advancedBody.access.effectivePlan, "free");
    assert.equal(advancedBody.access.dashboardAnalytics, false);
    assert.ok(advancedBody.boards.every((board) => board.locked === true && board.rows.length === 0));

    const bumpResponse = await invoke(advertisingBump, env, actor, "POST", {}, "same-guild-other-server");
    assert.equal(bumpResponse.status, 200);
    const bumpBody = await bumpResponse.json() as {
      advertising: { access_source: string; effective_listing_plan: string; bump_cooldown_days: number; next_bump_at: string };
    };
    assert.equal(bumpBody.advertising.access_source, "billing");
    assert.equal(bumpBody.advertising.effective_listing_plan, "free");
    assert.equal(bumpBody.advertising.bump_cooldown_days, 30);
    assert.ok(Date.parse(bumpBody.advertising.next_bump_at) - Date.now() > 29 * 24 * 60 * 60 * 1000);
    assert.equal(db.sqlite.prepare("SELECT owner_discord_id FROM server_advertising_state WHERE linked_server_id = ?").get("same-guild-other-server")?.owner_discord_id, actor.discord_id);
  });
  await test("inactive Starter access is consistently locked across dashboard endpoints", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET owner_discord_id = ?, plan_key = 'starter', status = 'canceled'").run(actor.discord_id);

    const health = await (await invoke(dashboardHealth, env, actor, "GET", undefined, "same-guild-other-server")).json() as {
      current_plan: string;
      server_access: { source: string; effectiveListingPlan: string };
    };
    const advanced = await (await invoke(dashboardAdvancedStats, env, actor, "GET", undefined, "same-guild-other-server")).json() as {
      access: { source: string; effectivePlan: string; dashboardAnalytics: boolean };
    };
    const advertising = await (await invoke(advertisingBump, env, actor, "GET", undefined, "same-guild-other-server")).json() as {
      advertising: { access_source: string; effective_listing_plan: string };
    };

    assert.equal(health.current_plan, "free");
    assert.equal(health.server_access.source, "billing");
    assert.equal(health.server_access.effectiveListingPlan, "free");
    assert.equal(advanced.access.source, "billing");
    assert.equal(advanced.access.effectivePlan, "free");
    assert.equal(advanced.access.dashboardAnalytics, false);
    assert.equal(advertising.advertising.access_source, "billing");
    assert.equal(advertising.advertising.effective_listing_plan, "free");
  });
  await test("owner billing preserves paid access when a shared guild projection belongs to another owner", async ({ db, env }) => {
    db.sqlite.prepare("UPDATE server_subscriptions SET owner_discord_id = ?, plan_key = 'pro', status = 'active'").run(other.discord_id);
    await upsertBillingAccount(env, { discordUserId: actor.discord_id, planKey: "pro", planStatus: "active" });

    const serverId = "same-guild-other-server";
    const health = await (await invoke(dashboardHealth, env, actor, "GET", undefined, serverId)).json() as {
      current_plan: string;
      server_access: { source: string; effectiveListingPlan: string };
    };
    const advanced = await (await invoke(dashboardAdvancedStats, env, actor, "GET", undefined, serverId)).json() as {
      access: { source: string; effectivePlan: string; dashboardAnalytics: boolean };
    };
    const advertising = await (await invoke(advertisingBump, env, actor, "GET", undefined, serverId)).json() as {
      advertising: { access_source: string; effective_listing_plan: string };
    };

    assert.equal(health.current_plan, "pro");
    assert.equal(health.server_access.source, "billing");
    assert.equal(health.server_access.effectiveListingPlan, "pro");
    assert.equal(advanced.access.source, "billing");
    assert.equal(advanced.access.effectivePlan, "pro");
    assert.equal(advanced.access.dashboardAnalytics, true);
    assert.equal(advertising.advertising.access_source, "billing");
    assert.equal(advertising.advertising.effective_listing_plan, "pro");
    const bump = await invoke(advertisingBump, env, actor, "POST", {}, serverId);
    assert.equal(bump.status, 200);
    const bumpBody = await bump.json() as { advertising: { effective_listing_plan: string; bump_cooldown_days: number } };
    assert.equal(bumpBody.advertising.effective_listing_plan, "pro");
    assert.equal(bumpBody.advertising.bump_cooldown_days, 7);
  });
  await test("visual access uses exact grant, real sessions and canonical service aliases", async ({ db, env }) => {
    await grant(env);
    const before = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    assert.equal((await invoke(visualGet, env, null, "GET")).status, 401);
    assert.equal((await invoke(visualPut, env, other, "PUT", proVisual)).status, 403);
    const response = await invoke(visualGet, env, actor, "GET", undefined, scope.nitradoServiceId);
    assert.equal(response.status, 200);
    const body = await response.json() as { loadout: { access: Row }; limits: Row; server: Row; availableFrames: unknown[] };
    assert.equal(body.limits.maxShowcaseBadges, 8); assert.equal(body.availableFrames.length, Object.keys(getAvailableFrameVisuals()).length);
    assert.equal(body.loadout.access.source, "complimentary_showcase");
    assert.equal(body.server.subscriptionStatus, "canceled");
    assert.equal("grantId" in body.loadout.access, false);
    assert.equal((await invoke(visualPut, env, actor, "PUT", proVisual, scope.nitradoServiceId)).status, 200);
    assert.equal(db.sqlite.prepare("SELECT server_id FROM server_visual_loadouts").get()?.server_id, scope.linkedServerId);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_customisation_audit_log").get()?.n, 1);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), before);
  });
  await test("visual grant never changes same-guild or other-owner server access", async ({ env }) => {
    await grant(env);
    for (const id of ["same-guild-other-server", "same-owner-other-guild", "foreign-owner-server"]) {
      const loadout = await resolveServerVisualLoadout(env, id);
      assert.equal(loadout.limits.maxShowcaseBadges, 3, id); assert.equal(loadout.animationEnabled, false, id);
      await assert.rejects(validateServerVisualLoadout(env, id, proVisual), /frame is not available/);
    }
    await assert.rejects(validateServerVisualLoadout(env, scope.linkedServerId, { ...proVisual, showcaseBadges: ["first_blood"] }), /must be earned/);
  });
  await test("inactive paid visual access fails closed and legacy paid plans remain supported", async ({ db, env }) => {
    for (const status of ["canceled", "past_due", "unpaid", "incomplete"]) {
      db.sqlite.prepare("UPDATE server_subscriptions SET status = ?").run(status);
      assert.equal((await resolveServerVisualLoadout(env, scope.linkedServerId)).limits.animationsAllowed, false);
    }
    for (const plan of ["pro", "premium", "network", "partner"]) {
      db.sqlite.prepare("UPDATE server_subscriptions SET plan_key = ?, status = 'active'").run(plan);
      assert.equal((await resolveServerVisualLoadout(env, "same-guild-other-server")).limits.maxShowcaseBadges, 8);
      assert.equal((await invoke(visualPut, env, actor, "PUT", proVisual, "same-guild-other-server")).status, 200);
    }
  });
  await test("visual grant grants slots, never badges or competitive progress", async ({ db, env }) => {
    const id = await grant(env);
    const codes = ["death_dealer", "long_shot_legend", "warlord", "trusted_server", "legacy_server", "veteran", "verified_server", "active_server"];
    assert.deepEqual(await getAvailableShowcaseBadgesForServer(env, scope.linkedServerId), []);
    for (const code of codes) db.sqlite.prepare(`INSERT INTO server_badge_awards
      (id, server_id, badge_code, awarded_at, award_type, source) VALUES (?, ?, ?, '2026-01-01', 'system', 'synthetic_test')`)
      .run(randomUUID(), scope.linkedServerId, code);
    const earned = await getAvailableShowcaseBadgesForServer(env, scope.linkedServerId);
    assert.equal(earned.length, 8);
    const before = db.sqlite.prepare("SELECT * FROM server_badge_awards ORDER BY id").all();
    const loadout = await saveServerVisualLoadout(env, scope.linkedServerId, actor.id, { ...proVisual, showcaseBadges: codes });
    assert.equal(loadout.showcaseBadges.length, 8);
    revokeSql(db, id);
    const publicLoadout = await resolvePublicServerVisualLoadout(env, scope.linkedServerId, "pro", earned, { ...visualFallback, showcaseBadges: earned });
    assert.equal(publicLoadout.showcaseBadges.length, 3);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_badge_awards ORDER BY id").all(), before);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM kill_events").get()?.n, 0);
  });
  await test("unapplied grant migration does not break ordinary visual access", async ({ env }) => {
    assert.equal((await resolveServerVisualLoadout(env, scope.linkedServerId)).limits.animationsAllowed, false);
    assert.equal((await invoke(visualPut, env, actor, "PUT", freeVisual)).status, 200);
  }, false);
  await test("saved public Pro visuals downgrade on revoke without deleting selections", async ({ db, env }) => {
    const id = await grant(env);
    await saveServerVisualLoadout(env, scope.linkedServerId, actor.id, proVisual);
    const before = db.sqlite.prepare("SELECT * FROM server_visual_loadouts").get();
    const active = await resolvePublicServerVisualLoadout(env, scope.linkedServerId, "free", [], visualFallback);
    assert.equal(active.profileFrame.key, "diamond"); assert.equal(active.themeBanner.key, "space");
    assert.equal(active.animationEnabled, true); assert.equal(active.cardStyle, "premium");
    revokeSql(db, id);
    const revoked = await resolvePublicServerVisualLoadout(env, scope.linkedServerId, "premium", [], visualFallback);
    assert.equal(revoked.profileFrame.key, "bronze"); assert.equal(revoked.themeBanner.key, "apocalypse");
    assert.equal(revoked.animationEnabled, false); assert.equal(revoked.cardStyle, "standard");
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_visual_loadouts").get(), before);
    assert.equal((await invoke(visualPut, env, actor, "PUT", proVisual)).status, 400);
    db.sqlite.prepare("UPDATE linked_servers SET status = 'suspended' WHERE id = ?").run(scope.linkedServerId);
    assert.equal((await resolvePublicServerVisualLoadout(env, scope.linkedServerId, "pro", [], visualFallback)).animationEnabled, false);
  });
  await test("public visual fallback obeys plan limits and earned badge provenance", async ({ env }) => {
    const unearned = { code: "not-earned", isPublic: true } as Awaited<ReturnType<typeof getAvailableShowcaseBadgesForServer>>[number];
    const fallback = { ...visualFallback, showcaseBadges: [unearned] };
    const result = await resolvePublicServerVisualLoadout(env, "same-guild-other-server", "free", [], fallback);
    assert.deepEqual(result.showcaseBadges, []); assert.equal(result.profileFrame.key, "bronze");
    assert.equal(result.animationEnabled, false);
  });
  for (const mutation of ["revoke", "owner", "billing", "selection"]) {
    await test(`visual transaction rejects changed ${mutation} without audit or overwrite`, async ({ db, env }) => {
      const id = await grant(env);
      if (mutation === "billing") {
        revokeSql(db, id); db.sqlite.exec("UPDATE server_subscriptions SET status = 'active'");
      }
      await saveServerVisualLoadout(env, scope.linkedServerId, actor.id, proVisual);
      db.beforeBatch = () => {
        db.beforeBatch = null;
        if (mutation === "revoke") revokeSql(db, id);
        if (mutation === "owner") db.sqlite.prepare("UPDATE linked_servers SET user_id = ? WHERE id = ?").run(other.id, scope.linkedServerId);
        if (mutation === "billing") db.sqlite.exec("UPDATE server_subscriptions SET status = 'canceled'");
        if (mutation === "selection") db.sqlite.exec("UPDATE server_visual_loadouts SET theme_banner_key = 'chernarus'");
      };
      const response = await invoke(visualPut, env, actor, "PUT", { ...proVisual, profileFrameKey: "gold" });
      assert.equal(response.status, 409);
      assert.equal(db.sqlite.prepare("SELECT profile_frame_key FROM server_visual_loadouts").get()?.profile_frame_key, "diamond");
      assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_customisation_audit_log").get()?.n, 1);
    });
  }
  await test("visual transaction rejects an expired grant before audit or overwrite", async ({ db, env }) => {
    const { expiresAt } = grantExpiring(db);
    await saveServerVisualLoadout(env, scope.linkedServerId, actor.id, proVisual);
    db.beforeBatch = () => { db.beforeBatch = null; waitUntilAfter(expiresAt); };
    const response = await invoke(visualPut, env, actor, "PUT", { ...proVisual, profileFrameKey: "gold" });
    assert.equal(response.status, 409);
    assert.equal(db.sqlite.prepare("SELECT profile_frame_key FROM server_visual_loadouts").get()?.profile_frame_key, "diamond");
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_customisation_audit_log").get()?.n, 1);
  });
  await test("visual transaction rolls back when its grant expires during the save", async ({ db, env }) => {
    const { expiresAt } = grantExpiring(db);
    await saveServerVisualLoadout(env, scope.linkedServerId, actor.id, proVisual);
    let expiredDuringBatch = false;
    db.beforeWrite = (sql) => {
      if (expiredDuringBatch || !/^\s*INSERT INTO server_visual_loadouts/i.test(sql)) return;
      expiredDuringBatch = true;
      waitUntilAfter(expiresAt);
    };
    try {
      const response = await invoke(visualPut, env, actor, "PUT", { ...proVisual, profileFrameKey: "gold" });
      assert.equal(response.status, 409);
      assert.equal(expiredDuringBatch, true);
      assert.equal(db.sqlite.prepare("SELECT profile_frame_key FROM server_visual_loadouts").get()?.profile_frame_key, "diamond");
      assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_customisation_audit_log").get()?.n, 1);
    } finally {
      db.beforeWrite = null;
    }
  });
  await test("visual save checks owner snapshot from route authorization", async ({ db, env }) => {
    await grant(env);
    db.sqlite.prepare("UPDATE linked_servers SET user_id = ? WHERE id = ?").run(other.id, scope.linkedServerId);
    await assert.rejects(saveServerVisualLoadout(env, scope.linkedServerId, actor.id, freeVisual, actor.id), /access changed/);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_visual_loadouts").get()?.n, 0);
  });
  for (const failedTable of ["server_customisation_audit_log", "server_visual_loadouts"]) {
    await test(`visual save rolls back fully when ${failedTable} fails`, async ({ db, env }) => {
      await grant(env);
      await saveServerVisualLoadout(env, scope.linkedServerId, actor.id, proVisual);
      const before = db.sqlite.prepare("SELECT * FROM server_visual_loadouts").get();
      db.sqlite.exec(`CREATE TRIGGER synthetic_visual_failure BEFORE INSERT ON ${failedTable} BEGIN SELECT RAISE(ABORT, 'synthetic save failure'); END`);
      await assert.rejects(saveServerVisualLoadout(env, scope.linkedServerId, actor.id, { ...proVisual, profileFrameKey: "gold" }), /synthetic save failure/);
      assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_visual_loadouts").get(), before);
      assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM server_customisation_audit_log").get()?.n, 1);
    });
  }
  await test("public grant unlocks exact media and discovery without billing, scores or badge awards", async ({ db, env }) => {
    seedPublicMedia(db);
    const before = await publicProfile(env);
    const neighbors = await Promise.all(["same-guild-other-server", "same-owner-other-guild", "foreign-owner-server"].map(id => publicProfile(env, id)));
    const billing = db.sqlite.prepare("SELECT * FROM server_subscriptions").all();
    const awards = db.sqlite.prepare("SELECT * FROM server_badge_awards").all();
    assert.equal(before.plan_key, "free"); assert.equal(before.gallery_images.length, 0);
    assert.ok(before.total_kills > 0);
    await grant(env);
    const active = await publicProfile(env);
    assert.equal(active.plan_key, "pro"); assert.equal(active.server_access?.source, "complimentary_showcase");
    assert.equal(active.gallery_images.length, 1); assert.equal(active.advert_banner_url, image.url);
    assert.equal(active.owner_announcement, "Synthetic owner announcement");
    assert.equal(active.isFeaturedEligible, true); assert.ok(active.discoveryScore > before.discoveryScore);
    for (const key of ["score", "rank", "score_breakdown", "reputation", "earnedBadges", "achievement_showcase", "stats", "premium_status"] as const)
      assert.deepEqual(active[key], before[key], key);
    for (const neighbor of neighbors) assert.deepEqual(await publicProfile(env, neighbor.linked_server_id), neighbor);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_subscriptions").all(), billing);
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_badge_awards").all(), awards);
    for (const privateValue of [scope.ownerUserId, scope.ownerDiscordId, "cus_synthetic", "sub_synthetic", "grantId", "billingStatus"])
      assert.equal(JSON.stringify(active).includes(privateValue), false, privateValue);
    assert.equal(publicListingPlanLabel(active.server_access?.source), "Pro Listing (complimentary)");
    assert.equal(publicListingPlanLabel("billing"), "Pro Listing");
    assert.equal(publicVisibilityTierLabel("premium", active.server_access?.source), "Pro Listing (complimentary)");
    assert.equal(publicVisibilityTierLabel("premium", "billing"), "Pro");
    assert.equal(publicVisibilityTierLabel("premium", undefined), "Pro");
    assert.equal(publicVisibilityTierLabel("enhanced", "billing"), "Enhanced");
    assert.equal(publicVisibilityTierLabel("standard", "billing"), "Standard");
    assert.equal(formatPublicVisibilitySummary("Premium visibility", active.server_access?.source), "Pro (complimentary) visibility");
    assert.equal(formatPublicVisibilitySummary("Pro visibility", active.server_access?.source), "Pro (complimentary) visibility");
    assert.equal(formatPublicVisibilitySummary("Premium visibility", "billing"), "Pro visibility");
    assert.equal(formatPublicVisibilitySummary("Standard visibility", undefined), "Standard visibility");
    assert.equal(formatPublicVisibilitySummary(null, active.server_access?.source), null);
    const directory = await getPublicServersPayload(env, null, false);
    assert.ok("spotlightServers" in directory && "featuredServers" in directory);
    const highlighted = [...directory.spotlightServers, ...directory.featuredServers].find(server => server.linked_server_id === scope.linkedServerId);
    assert.ok(highlighted, "The real directory must exercise a featured or spotlight card");
    assert.equal(publicVisibilityTierLabel(highlighted.visibilityTier, highlighted.server_access?.source), "Pro Listing (complimentary)");
    assert.match(formatPublicVisibilitySummary(highlighted.visibilityExplanation.summary, highlighted.server_access?.source) ?? "", /Pro \(complimentary\)/);
  });
  await test("public preview retains login locks while presenting complimentary media", async ({ db, env }) => {
    seedPublicMedia(db); await grant(env);
    const preview = await publicProfile(env, scope.linkedServerId, false);
    assert.equal(preview.plan_key, "pro"); assert.equal(preview.is_locked, true);
    assert.equal(preview.gallery_images.length, 1); assert.equal(preview.total_deaths, 0);
    assert.deepEqual(preview.recent_events, []); assert.deepEqual(preview.pvp_leaderboard, []);
    assert.equal(preview.public_discord_invite, null); assert.equal(preview.last_sync_at, null);
    const directory = await getPublicServersPayload(env, null, false);
    assert.ok("servers" in directory);
    assert.equal(directory.servers.find(server => server.linked_server_id === scope.linkedServerId)?.plan_key, "pro");
    assert.equal(directory.servers.find(server => server.linked_server_id === "same-guild-other-server")?.plan_key, "free");
  });
  await test("public grant revoke hides media but preserves it and real legacy paid access", async ({ db, env }) => {
    seedPublicMedia(db); const id = await grant(env);
    const stored = db.sqlite.prepare("SELECT * FROM server_gallery_images ORDER BY id").all();
    revokeSql(db, id);
    const revoked = await publicProfile(env);
    assert.equal(revoked.plan_key, "free"); assert.equal(revoked.advert_banner_url, null);
    assert.equal(revoked.owner_announcement, null); assert.deepEqual(revoked.gallery_images, []);
    assert.equal(revoked.isFeaturedEligible, false);
    for (const plan of ["pro", "premium", "network", "partner"]) {
      db.sqlite.prepare("UPDATE server_subscriptions SET status = 'active', plan_key = ?").run(plan);
      const paid = await publicProfile(env);
      assert.equal(paid.plan_key, "pro"); assert.equal(paid.server_access?.source, "billing");
      assert.equal(paid.gallery_images.length, 1);
    }
    assert.deepEqual(db.sqlite.prepare("SELECT * FROM server_gallery_images ORDER BY id").all(), stored);
  });
  await test("public reads tolerate unapplied grant migration without paid access", async ({ db, env }) => {
    seedPublicMedia(db);
    const value = await publicProfile(env);
    assert.equal(value.plan_key, "free"); assert.deepEqual(value.gallery_images, []);
  }, false);
  for (const state of ["revoked", "hidden", "transferred", "expired", "unavailable"]) {
    await test(`cached public showcase rechecks ${state} while retaining unrelated servers`, async ({ db, env }) => {
      seedPublicMedia(db); const id = await grant(env);
      const current = await publicProfile(env);
      const neighbor = await publicProfile(env, "same-guild-other-server");
      const cached = { servers: [current, neighbor], featuredServers: [current], stats: { totalServers: 2 }, data: { server: current } };
      const original = JSON.stringify(cached);
      if (state === "revoked") revokeSql(db, id);
      if (state === "hidden") db.sqlite.prepare("UPDATE linked_servers SET listing_visibility = 'hidden' WHERE id = ?").run(scope.linkedServerId);
      if (state === "transferred") db.sqlite.prepare("UPDATE linked_servers SET user_id = ? WHERE id = ?").run(other.id, scope.linkedServerId);
      if (state === "expired") {
        revokeSql(db, id);
        db.sqlite.prepare(`INSERT INTO server_showcase_grants (id, linked_server_id, owner_user_id, owner_discord_id, guild_id,
          nitrado_service_id, created_by_user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, '2020-01-01', '2020-02-01')`)
          .run(randomUUID(), scope.linkedServerId, scope.ownerUserId, scope.ownerDiscordId, scope.guildId, scope.nitradoServiceId, actor.id);
      }
      const checkedEnv = state === "unavailable" ? { ...env, DB: { prepare: () => { throw new Error("Synthetic database unavailable"); } } as unknown as D1Database } : env;
      const result = await refreshPublicShowcaseSnapshot(checkedEnv, cached, false) as { servers: typeof current[]; featuredServers: typeof current[]; data: { server: typeof current | null }; stats: { totalServers: number } };
      assert.equal(JSON.stringify(cached), original, "Do not mutate persisted snapshot input");
      assert.deepEqual(result.servers.find(server => server.linked_server_id === neighbor.linked_server_id), neighbor);
      const target = result.servers.find(server => server.linked_server_id === scope.linkedServerId);
      if (state === "hidden" || state === "unavailable") {
        assert.equal(target, undefined); assert.equal(result.data.server, null); assert.equal(result.stats.totalServers, 1);
      } else {
        assert.equal(target?.plan_key, "free"); assert.deepEqual(target?.gallery_images, []);
        assert.equal(target?.is_locked, true); assert.equal(target?.total_deaths, 0);
      }
      assert.equal(result.featuredServers.some(server => server.linked_server_id === scope.linkedServerId), false);
    });
  }
  await test("snapshot without target performs no added query", async () => {
    const payload = { server: { linked_server_id: "unrelated", gallery_images: [null] } };
    const env = { DB: { prepare: () => { throw new Error("Unexpected query"); } } as unknown as D1Database } as Env;
    assert.equal(await refreshPublicShowcaseSnapshot(env, payload, false), payload);
  });
  await test("real public handler rebuilds stale target after a live slug query fails", async ({ db, env }) => {
    seedPublicMedia(db); const id = await grant(env);
    const request = new Request(`https://local.test/api/public/servers?slug=${scope.linkedServerId}`);
    const invokePublic = (targetEnv: Env) => publicServers({ env: targetEnv, request, params: {}, waitUntil: () => {}, next: async () => new Response(), data: {} } as Parameters<PagesFunction>[0]);
    assert.equal((await invokePublic(env)).status, 200);
    revokeSql(db, id);
    const wrapper = { prepare(sql: string) {
      if (sql.includes("WHERE lower(linked_servers.public_slug) = ?")) throw new Error("Synthetic live slug query failure");
      return db.prepare(sql);
    } } as unknown as D1Database;
    const response = await invokePublic({ ...env, DB: wrapper });
    const body = await response.json() as { source: string; server: Awaited<ReturnType<typeof publicProfile>> };
    assert.equal(body.source, "snapshot"); assert.equal(body.server.plan_key, "free");
    assert.deepEqual(body.server.gallery_images, []); assert.equal(body.server.is_locked, true);
  });
  console.log(`PASS ${passed} populated showcase test scenarios; no external calls`);
  if (process.env.DZN_SHOWCASE_QA_OUTPUT) {
    const f = await fixture();
    try {
      const dir = process.env.DZN_SHOWCASE_QA_OUTPUT;
      mkdirSync(dir, { recursive: true });
      const id = await grant(f.env);
      for (const state of ["complimentary", "revoked", "paid"]) {
        if (state === "revoked") revokeSql(f.db, id);
        if (state === "paid") f.db.sqlite.exec("UPDATE server_subscriptions SET status = 'active'");
        const payload = await (await invoke(visualGet, f.env, actor, "GET")).json();
        writeFileSync(join(dir, `${state}.json`), JSON.stringify(payload, null, 2));
      }
      seedPublicMedia(f.db);
      f.db.sqlite.exec("UPDATE server_subscriptions SET status = 'canceled'");
      const publicGrant = await grant(f.env);
      for (const state of ["public-complimentary", "public-revoked", "public-paid"]) {
        if (state === "public-revoked") revokeSql(f.db, publicGrant);
        if (state === "public-paid") f.db.sqlite.exec("UPDATE server_subscriptions SET status = 'active'");
        writeFileSync(join(dir, `${state}.json`), JSON.stringify(await getPublicServersPayload(f.env, scope.linkedServerId, false), null, 2));
        writeFileSync(join(dir, `${state}-directory.json`), JSON.stringify(await getPublicServersPayload(f.env, null, false), null, 2));
      }
    } finally { f.db.sqlite.close(); }
  }
  await runLocalD1();
}

async function runLocalD1() {
  const fixtureDb = await fixture();
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('local'); } }",
    compatibilityDate: "2026-05-08", d1Databases: ["DB"], d1Persist: false });
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "Only local workerd IPC is allowed");
    return originalFetch(input, init);
  };
  try {
    const db = await mf.getD1Database("DB");
    const tables = ["users", "discord_guilds", "linked_servers", "server_subscriptions", "sessions",
      "server_gallery_images", "server_showcase_grants", "server_showcase_grant_audit",
      "server_visual_loadouts", "server_customisation_audit_log", "server_badge_awards", "promotion_impressions", "listing_view_totals"];
    const schema = fixtureDb.db.sqlite.prepare(`SELECT name, tbl_name, type, sql FROM sqlite_master WHERE sql IS NOT NULL
      ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, name`).all();
    const selectedSchema = schema.filter((row) => tables.includes(String(row.tbl_name)));
    // Restore the fixture rows before restoring triggers; importing impression history must not count it again.
    for (const row of selectedSchema) if (row.type !== "trigger") await db.prepare(String(row.sql)).run();
    for (const table of tables) {
      for (const row of fixtureDb.db.sqlite.prepare(`SELECT * FROM ${table}`).all()) {
        const columns = Object.keys(row); columns.forEach(column => assert.match(column, /^[a-z_]+$/));
        await db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`)
          .bind(...Object.values(row)).run();
      }
    }
    for (const row of selectedSchema) if (row.type === "trigger") await db.prepare(String(row.sql)).run();
    const env = { ...fixtureDb.env, DB: db as unknown as D1Database };
    const results = await Promise.all(Array.from({ length: 8 }, () => changeShowcaseGrant(env, actor, { action: "grant", requestId: randomUUID() })));
    assert.ok(results.every(result => result.status === 200));
    assert.equal((await db.prepare("SELECT count(*) AS n FROM server_showcase_grants").first())?.n, 1);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM server_showcase_grant_audit").first())?.n, 1);
    const access = await readServerShowcaseAccess(env, scope.linkedServerId, inactive);
    assert.equal(access.source, "complimentary_showcase");
    assert.equal((await invoke(gallery, env, actor, "PUT", { images: [image] })).status, 200);
    assert.equal((await invoke(visualPut, env, actor, "PUT", proVisual)).status, 200);
    const visualBefore = (await db.prepare("SELECT * FROM server_visual_loadouts").all()).results;
    await db.prepare("CREATE TRIGGER synthetic_visual_failure BEFORE INSERT ON server_visual_loadouts BEGIN SELECT RAISE(ABORT, 'synthetic save failure'); END").run();
    await assert.rejects(saveServerVisualLoadout(env, scope.linkedServerId, actor.id, { ...proVisual, profileFrameKey: "gold" }), /synthetic save failure/);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM server_customisation_audit_log").first())?.n, 1);
    await db.prepare("DROP TRIGGER synthetic_visual_failure").run();
    const imagesBefore = (await db.prepare("SELECT * FROM server_gallery_images").all()).results;
    const grantsBefore = (await db.prepare("SELECT * FROM server_showcase_grants").all()).results;
    await db.prepare("CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON server_showcase_grant_audit BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END").run();
    await assert.rejects(changeShowcaseGrant(env, actor, { action: "revoke", grantId: access.grantId!, reason: "support_correction" }), /synthetic audit failure/);
    assert.deepEqual((await db.prepare("SELECT * FROM server_showcase_grants").all()).results, grantsBefore);
    await db.prepare("DROP TRIGGER synthetic_audit_failure").run();
    const wrapper = { prepare: db.prepare.bind(db), batch: async (statements: D1PreparedStatement[]) => {
      await changeShowcaseGrant(env, actor, { action: "revoke", grantId: access.grantId!, reason: "owner_request" });
      return db.batch(statements as unknown as Parameters<typeof db.batch>[0]);
    } } as unknown as D1Database;
    assert.equal((await invoke(gallery, { ...env, DB: wrapper }, actor, "PUT", { images: [] })).status, 409);
    const visualGrantId = await grant(env);
    const visualWrapper = { prepare: db.prepare.bind(db), batch: async (statements: D1PreparedStatement[]) => {
      await changeShowcaseGrant(env, actor, { action: "revoke", grantId: visualGrantId, reason: "owner_request" });
      return db.batch(statements as unknown as Parameters<typeof db.batch>[0]);
    } } as unknown as D1Database;
    assert.equal((await invoke(visualPut, { ...env, DB: visualWrapper }, actor, "PUT", { ...proVisual, profileFrameKey: "gold" })).status, 409);
    assert.deepEqual((await db.prepare("SELECT * FROM server_visual_loadouts").all()).results, visualBefore);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM server_customisation_audit_log").first())?.n, 1);
    assert.deepEqual((await db.prepare("SELECT * FROM server_gallery_images").all()).results, imagesBefore);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM server_showcase_grant_audit").first())?.n, 4);
    assert.equal((await db.prepare("SELECT status FROM server_subscriptions").first())?.status, "canceled");
    assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
    console.log("PASS local workerd/D1: concurrent grants, gallery/visual writes, atomic audit rollback and revocation races; billing untouched");
  } finally { await mf.dispose(); fixtureDb.db.sqlite.close(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { globalThis.fetch = originalFetch; });
