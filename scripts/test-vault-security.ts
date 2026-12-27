import { gearSlot, hasMounts, starter, streakGear } from "../lib/survivor";
import { rivalPage } from "../functions/api/player/rivals";
import { crateTerms, editions } from "../lib/crate-editions";
import { supplies } from "../lib/vault-supplies";
import assert from "node:assert/strict";
import { handlePrivateVault, handlePublicPlayerVault, vaultStoreMode } from "../functions/_lib/vault";
import type { Env } from "../functions/_lib/types";
import { emptyVaultSlots, type PublicVaultResponse, type VaultCabinetResponse, type VaultSlots } from "../lib/vault";
import { GamesLocalD1 } from "./lib/games-hub-local";
import { createVaultLocalFixture, seedVaultPurchase, VAULT_LOCAL, vaultLocalEnv } from "./lib/vault-local";

/** Real SQLite and the production migration; hooks only schedule competing actions. */
class RaceD1 extends GamesLocalD1 {
  afterRead: ((sql: string) => void) | null = null;

  override prepare(sql: string) {
    const wrap = (statement: ReturnType<GamesLocalD1["prepare"]>): ReturnType<GamesLocalD1["prepare"]> => ({
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      run: () => statement.run(),
      first: async () => {
        const row = await statement.first();
        this.afterRead?.(sql);
        return row;
      },
      all: async () => {
        const rows = await statement.all();
        this.afterRead?.(sql);
        return rows;
      },
    });
    return wrap(super.prepare(sql));
  }
}

type Fixture = { db: RaceD1; env: Env };
const cookie = `dzn_session=${VAULT_LOCAL.playerToken}`;
const otherCookie = `dzn_session=${VAULT_LOCAL.otherToken}`;

async function scenario(name: string, test: (fixture: Fixture) => Promise<void>) {
  const db = new RaceD1();
  try {
    await createVaultLocalFixture(db as unknown as D1Database);
    await test({ db, env: vaultLocalEnv(db as unknown as D1Database) });
    console.log(`PASS ${name}`);
  } finally { db.sqlite.close(); }
}

function request(method = "GET", body?: unknown, sessionCookie = cookie) {
  return new Request("https://local.test/api/player/vault", {
    method,
    headers: { cookie: sessionCookie, origin: "https://local.test", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function player(env: Env, method = "GET", body?: unknown, sessionCookie = cookie) {
  return handlePrivateVault(request(method, body, sessionCookie), env, "player");
}

function server(env: Env, method = "GET", body?: unknown, sessionCookie = cookie) {
  return handlePrivateVault(request(method, body, sessionCookie), env, "server", VAULT_LOCAL.serverId);
}

async function cabinet(response: Response) {
  assert.equal(response.status, 200, await response.clone().text());
  return response.json() as Promise<VaultCabinetResponse>;
}

function nativeSelection(value: VaultCabinetResponse): VaultSlots {
  return {
    hero: value.items.find(item => item.catalog.kind !== "scene")?.id ?? null,
    supporting: [null, null, null, null],
    scene: value.items.find(item => item.catalog.kind === "scene")?.id ?? null,
  };
}

function savedCount(db: RaceD1) {
  return db.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_vault_showcases").get()?.count;
}

function auditCount(db: RaceD1) {
  return db.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_vault_audit").get()?.count;
}

function noNativeWrites(db: RaceD1) {
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_vault_grants").get()?.count, 0);
  assert.equal(savedCount(db), 0);
  assert.equal(auditCount(db), 0);
}

function beforeBatch(db: RaceD1, change: () => void) {
  db.beforeBatch = () => { db.beforeBatch = null; change(); };
}

function afterNativeRead(db: RaceD1, change: () => void) {
  db.afterRead = sql => {
    if (!sql.includes("SELECT id, item_id, source_type, granted_at")) return;
    db.afterRead = null;
    change();
  };
}

function expireCurrentSession(db: RaceD1) {
  // Same UTC date and ISO formatting exercise the T-versus-space comparison edge.
  db.sqlite.exec("UPDATE sessions SET expires_at = date('now') || 'T00:00:00.000Z' WHERE user_id = 'vault-player'");
}

async function run() {
  await scenario("rival picker only searches public names and active published handles", async ({ db, env }) => {
    db.sqlite.exec(`ALTER TABLE player_profile_privacy_preferences ADD COLUMN show_display_name INTEGER DEFAULT 1;
      UPDATE users SET username='North.Star' WHERE id='vault-player';
      UPDATE users SET username='Private Alias' WHERE id='vault-other';
      UPDATE player_public_profiles SET handle='frost-bite' WHERE user_id='vault-player';
      UPDATE player_public_profiles SET handle='mist' WHERE user_id='vault-other';
      UPDATE player_profile_privacy_preferences SET show_display_name=0 WHERE user_id='vault-other';`);
    assert.deepEqual((await rivalPage(env.DB, "nrtstr", "")).players, [{name:"North.Star",handle:"frost-bite"}]);
    assert.deepEqual((await rivalPage(env.DB, "", "frost-bite")).players, [{name:"DZN Player",handle:"mist"}]);
    assert.equal((await rivalPage(env.DB, "private", "")).players.length, 0);
    assert.equal((await rivalPage(env.DB, "%", "")).players.length, 0);
    db.sqlite.exec("UPDATE users SET username='Élite' WHERE id='vault-player'");
    for (const search of ["Élite", "élite", "elite", "Eli", "élt"]) {
      assert.deepEqual((await rivalPage(env.DB, search, "")).players, [{name:"Élite",handle:"frost-bite"}]);
    }
    assert.equal((await rivalPage(env.DB, "unrelated", "")).players.length, 0);
    db.sqlite.exec("UPDATE player_public_profiles SET status='disabled' WHERE handle='mist'; UPDATE player_profile_privacy_preferences SET public_profile_enabled=0 WHERE user_id='vault-player'");
    assert.deepEqual((await rivalPage(env.DB, "", "")).players, []);
  });
  await scenario("only the sole platform owner's private player cabinet can offer preview gear", async ({ db, env }) => {
    const before = await cabinet(await player(env));
    assert.equal(before.ownerFitting, undefined);
    const single = { ...env, DZN_PLATFORM_OWNER_DISCORD_IDS: "100000000000000001" };
    const response = await player(single);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const preview = await cabinet(response);
    assert.equal(preview.ownerFitting, true);
    assert.deepEqual(preview.items, before.items);
    assert.equal((await cabinet(await player(single, "GET", undefined, otherCookie))).ownerFitting, undefined);
    assert.equal((await cabinet(await server(single))).ownerFitting, undefined);
    assert.equal((await player(single, "GET", undefined, "")).status, 401);
    const shared = { ...env, DZN_PLATFORM_OWNER_DISCORD_IDS: "100000000000000001,100000000000000002" };
    assert.equal((await cabinet(await player(shared))).ownerFitting, undefined);
    const fake = { ...emptyVaultSlots(), survivor: { ...starter(), weapon: "fit:supply-whiteout-weapon" } };
    assert.equal((await player(single, "PUT", { expectedVersion: 0, published: true, slots: fake })).status, 400);
    assert.equal((await player(single, "POST", { action: "open_test_crate" })).status, 400);
    const visible = await handlePublicPlayerVault(new Request("https://local.test/public"), single, VAULT_LOCAL.handle);
    assert.doesNotMatch(await visible.text(), /ownerFitting|fit:supply/);
    noNativeWrites(db);
  });
  await scenario("revoked session between initial authentication and welcome claim commits nothing", async ({ db, env }) => {
    beforeBatch(db, () => db.sqlite.exec("DELETE FROM sessions WHERE user_id = 'vault-player'"));
    assert.equal((await player(env, "POST", { action: "claim_welcome" })).status, 409);
    noNativeWrites(db);
  });

  await scenario("same-day expired ISO sessions cannot read or mutate the private cabinet", async ({ db, env }) => {
    expireCurrentSession(db);
    assert.equal((await player(env)).status, 401);
    assert.equal((await player(env, "POST", { action: "claim_welcome" })).status, 401);
    noNativeWrites(db);
  });

  await scenario("session expiry immediately before the transaction rolls back the entire claim", async ({ db, env }) => {
    beforeBatch(db, () => expireCurrentSession(db));
    assert.equal((await player(env, "POST", { action: "claim_welcome" })).status, 409);
    noNativeWrites(db);
  });

  await scenario("current-owner transfer defeats an in-flight server grant", async ({ db, env }) => {
    beforeBatch(db, () => db.sqlite.exec("UPDATE linked_servers SET user_id = 'vault-other' WHERE id = 'vault-server'"));
    assert.equal((await server(env, "POST", { action: "claim_welcome" })).status, 409);
    noNativeWrites(db);
    assert.equal((await server(env)).status, 403);
    const newOwner = await cabinet(await server(env, "POST", { action: "claim_welcome" }, otherCookie));
    assert.equal(newOwner.items.length, 2);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM dzn_vault_grants WHERE scope_type = 'server' AND scope_id = 'vault-server'").get()?.count, 2);
  });

  await scenario("grant reversal between selection validation and commit cannot publish the item", async ({ db, env }) => {
    const value = await cabinet(await player(env, "POST", { action: "claim_welcome" }));
    const slots = nativeSelection(value);
    beforeBatch(db, () => db.sqlite.prepare("UPDATE dzn_vault_grants SET status = 'reversed', reversed_at = CURRENT_TIMESTAMP WHERE id = ?").run(slots.hero!.slice(6)));
    assert.equal((await player(env, "PUT", { expectedVersion: 0, published: true, slots })).status, 409);
    assert.equal(savedCount(db), 0);
    assert.equal(auditCount(db), 1, "The failed save must not add an audit event beyond the welcome claim.");
  });

  await scenario("purchase reversal between validation and commit cannot create a showcase", async ({ db, env }) => {
    const item = await seedVaultPurchase(db as unknown as D1Database, { id: "paid-race" });
    beforeBatch(db, () => db.sqlite.exec("UPDATE store_commerce_entitlements SET status = 'reversed', reversed_at = CURRENT_TIMESTAMP WHERE id = 'paid-race'"));
    assert.equal((await player(env, "PUT", { expectedVersion: 0, published: true, slots: { ...emptyVaultSlots(), hero: item } })).status, 409);
    assert.equal(savedCount(db), 0);
    assert.equal(auditCount(db), 0);
  });

  await scenario("a competing update wins without a stale writer overwriting it or adding audit", async ({ db, env }) => {
    const value = await cabinet(await player(env, "POST", { action: "claim_welcome" }));
    const slots = nativeSelection(value);
    await cabinet(await player(env, "PUT", { expectedVersion: 0, published: true, slots }));
    const empty = JSON.stringify(emptyVaultSlots());
    beforeBatch(db, () => db.sqlite.prepare("UPDATE dzn_vault_showcases SET version = 2, published = 0, slots_json = ? WHERE scope_type = 'player'").run(empty));
    assert.equal((await player(env, "PUT", { expectedVersion: 1, published: true, slots })).status, 409);
    assert.deepEqual({ ...db.sqlite.prepare("SELECT version, published, slots_json FROM dzn_vault_showcases").get() }, { version: 2, published: 0, slots_json: empty });
    assert.equal(auditCount(db), 2);
  });

  await scenario("a competing first save cannot be overwritten by an expected-zero create", async ({ db, env }) => {
    const value = await cabinet(await player(env, "POST", { action: "claim_welcome" }));
    beforeBatch(db, () => db.sqlite.prepare("INSERT INTO dzn_vault_showcases (scope_type, scope_id, version, published, slots_json, updated_by_user_id) VALUES ('player', 'vault-player', 1, 0, ?, 'vault-player')").run(JSON.stringify(emptyVaultSlots())));
    assert.equal((await player(env, "PUT", { expectedVersion: 0, published: true, slots: nativeSelection(value) })).status, 409);
    assert.equal(savedCount(db), 1);
    assert.equal(db.sqlite.prepare("SELECT published FROM dzn_vault_showcases").get()?.published, 0);
    assert.equal(auditCount(db), 1);
  });

  await scenario("an owner who loses a server during a private read receives no collection", async ({ db, env }) => {
    await cabinet(await server(env, "POST", { action: "claim_welcome" }));
    afterNativeRead(db, () => db.sqlite.exec("UPDATE linked_servers SET user_id = 'vault-other' WHERE id = 'vault-server'"));
    const response = await server(env);
    assert.equal(response.status, 403);
    assert.equal(Object.hasOwn(await response.json() as object, "items"), false);
  });

  await scenario("public-profile opt-out during a public read suppresses the response", async ({ db, env }) => {
    const value = await cabinet(await player(env, "POST", { action: "claim_welcome" }));
    await cabinet(await player(env, "PUT", { expectedVersion: 0, published: true, slots: nativeSelection(value) }));
    afterNativeRead(db, () => db.sqlite.exec("UPDATE player_profile_privacy_preferences SET public_profile_enabled = 0 WHERE user_id = 'vault-player'"));
    const response = await handlePublicPlayerVault(new Request("https://local.test/public"), env, VAULT_LOCAL.handle);
    assert.equal(response.status, 404);
    assert.equal(Object.hasOwn(await response.json() as object, "showcase"), false);
  });

  await scenario("unpublishing during a public read cannot return the previous selection", async ({ db, env }) => {
    const value = await cabinet(await player(env, "POST", { action: "claim_welcome" }));
    await cabinet(await player(env, "PUT", { expectedVersion: 0, published: true, slots: nativeSelection(value) }));
    afterNativeRead(db, () => db.sqlite.exec("UPDATE dzn_vault_showcases SET published = 0, version = version + 1 WHERE scope_type = 'player'"));
    const response = await handlePublicPlayerVault(new Request("https://local.test/public"), env, VAULT_LOCAL.handle);
    assert.deepEqual(await response.json(), { ok: true, showcase: null });
  });

  await scenario("invalid paid mode cannot fall back to a key or prevent a privacy-only unpublish", async ({ db, env }) => {
    const item = await seedVaultPurchase(db as unknown as D1Database, { id: "paid-outage" });
    const slots = { ...emptyVaultSlots(), hero: item };
    await cabinet(await player(env, "PUT", { expectedVersion: 0, published: true, slots }));
    const outage = { ...env, DZN_VAULT_STORE_MODE: "invalid", STRIPE_SECRET_KEY: "sk_test_local_fixture" } as unknown as Env;
    assert.equal(vaultStoreMode(outage), null);
    const hidden = await cabinet(await player(outage, "PUT", { expectedVersion: 1, published: false, slots }));
    assert.equal(hidden.showcase.published, false);
    assert.equal(hidden.showcase.slots.hero, item, "Unpublish must preserve the original selected reference.");
    assert.equal(hidden.purchaseSource, "unavailable");
    assert.equal((await player(outage, "PUT", { expectedVersion: 2, published: true, slots })).status, 503);
    assert.equal(db.sqlite.prepare("SELECT published FROM dzn_vault_showcases").get()?.published, 0);
  });

  await scenario("a reversed item may be hidden but cannot be republished", async ({ db, env }) => {
    const item = await seedVaultPurchase(db as unknown as D1Database, { id: "paid-refund" });
    const slots = { ...emptyVaultSlots(), hero: item };
    await cabinet(await player(env, "PUT", { expectedVersion: 0, published: true, slots }));
    db.sqlite.exec("UPDATE store_commerce_entitlements SET status = 'reversed', reversed_at = CURRENT_TIMESTAMP WHERE id = 'paid-refund'");
    const hidden = await cabinet(await player(env, "PUT", { expectedVersion: 1, published: false, slots }));
    assert.equal(hidden.showcase.published, false);
    assert.equal((await player(env, "PUT", { expectedVersion: 2, published: true, slots })).status, 400);
  });

  await scenario("privacy-only unpublish still rejects an owner transfer during the transaction", async ({ db, env }) => {
    const value = await cabinet(await server(env, "POST", { action: "claim_welcome" }));
    const slots = nativeSelection(value);
    await cabinet(await server(env, "PUT", { expectedVersion: 0, published: true, slots }));
    beforeBatch(db, () => db.sqlite.exec("UPDATE linked_servers SET user_id = 'vault-other' WHERE id = 'vault-server'"));
    assert.equal((await server(env, "PUT", { expectedVersion: 1, published: false, slots })).status, 409);
    assert.equal(db.sqlite.prepare("SELECT version FROM dzn_vault_showcases").get()?.version, 1);
    assert.equal(auditCount(db), 2);
  });

  await scenario("a daily drop is atomic, replayable and scoped to its real owner", async ({ env }) => {
    const first = await cabinet(await player(env, "POST", { action: "claim_welcome" }));
    const body = { action: "open_supply", day: first.supply!.day, crate: "whiteout" };
    assert.equal((await player(env, "POST", { ...body, itemId: "supply-whiteout-weapon" })).status, 400);
    assert.equal((await player(env, "POST", { ...body, day: "2000-01-01" })).status, 409);
    assert.equal((await player(env, "POST", { ...body, crate: "fake" })).status, 400);
    assert.equal((await server(env, "POST", body, otherCookie)).status, 403);
    const opens = await Promise.all([player(env, "POST", body), player(env, "POST", { ...body, crate: "ashfall" })]);
    const [a, b] = await Promise.all(opens.map(cabinet));
    assert.equal(a.items.length, 5);
    assert.equal(a.supply!.history.length, 1);
    assert.equal(new Set(a.supply!.history[0].items).size, 3);
    for (const snapshot of [a.supply!, b.supply!, (await cabinet(await player(env, "POST", body))).supply!]) {
      assert.equal(new Date(snapshot.serverTime!).toISOString().slice(0, 10), snapshot.day);
      assert.deepEqual({ ...snapshot, serverTime: 0 }, { ...a.supply, serverTime: 0 });
    }
    assert.equal((await cabinet(await player(env, "GET", undefined, otherCookie))).items.length, 0);
    assert.equal((await server(env, "POST", body)).status, 403);
    assert.equal((await cabinet(await server(env))).items.length, 0);
    assert.equal((await cabinet(await server(env, "POST", { action: "claim_welcome" }))).items.length, 2);
  });

  await scenario("server transfers cannot unlock additional daily rewards", async ({ db, env }) => {
    const day = (await cabinet(await server(env))).supply!.day;
    db.sqlite.exec("UPDATE linked_servers SET user_id = 'vault-other' WHERE id = 'vault-server'");
    assert.equal((await server(env, "POST", { action: "open_supply", crate: "ashfall", day })).status, 403);
    assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM dzn_vault_grants").get()?.n, 0);
  });

  await scenario("one daily check-in and no duplicate milestones after a broken streak", async ({ db, env }) => {
    const check = () => player(env, "POST", { action: "check_in" });
    assert.equal((await player(env, "POST", { action: "check_in", streak: 7 })).status, 400);
    const replies = await Promise.all([check(), check()]);
    assert.deepEqual(replies.map(r => r.status), [200, 200]);
    const start = await cabinet(await player(env));
    assert.equal(start.login?.streak, 1);
    assert.equal(start.items.length, 1);
    for (let i = 2; i <= 7; i++) {
      db.sqlite.exec("UPDATE dzn_survivor_streaks SET last_day = date('now','-1 day')");
      assert.equal((await check()).status, 200);
    }
    const seventh = await cabinet(await player(env));
    assert.equal(seventh.login?.streak, 7);
    assert.equal(seventh.items.filter(x => x.catalog.kind === "character").length, 2);
    db.sqlite.exec("UPDATE dzn_survivor_streaks SET last_day = date('now','-3 days')");
    assert.equal((await check()).status, 200);
    const reset = await cabinet(await player(env));
    assert.equal(reset.login?.streak, 1);
    assert.equal(reset.items.length, 7);

    const survivor = starter();
    const save = () => player(env, "PUT", { expectedVersion: 0, slots: { ...emptyVaultSlots(), survivor }, published: true });
    survivor.helmet = "grant:not-owned";
    assert.equal((await save()).status, 400);
    survivor.helmet = start.items[0].id;
    assert.equal((await save()).status, 400);
    survivor.helmet = null;
    survivor.armband = start.items[0].id;
    survivor.character = seventh.items.find(item => item.catalog.id === "login-7-character")!.id;
    const saved = await cabinet(await save());
    assert.deepEqual(saved.showcase.slots.survivor, survivor);
    const readPublic = async () => (await handlePublicPlayerVault(new Request("https://local.test/public"), env, VAULT_LOCAL.handle)).text();
    const projection = await readPublic();
    assert.match(projection, /The Warden/);
    assert.doesNotMatch(projection, /grant:|login-v1|vault-player|streak":/);
    db.sqlite.exec("UPDATE dzn_vault_grants SET status='reversed', reversed_at=CURRENT_TIMESTAMP WHERE item_id='login-7-character'");
    assert.doesNotMatch(await readPublic(), /The Warden/);
  });

  for (const item of [...supplies, ...editions, ...streakGear]) {
    assert.ok(gearSlot(item), "No loadout slot for " + item.id);
    if (item.kind === "weapon") assert.equal(hasMounts(item), !item.id.endsWith("rescue-weapon"));
    if (item.kind === "attachment") {
      const slot = item.id.endsWith("ashfall-attachment") ? "light" :
        item.id.endsWith("quarantine-attachment") ? "eyes" : "attachment";
      assert.equal(gearSlot(item), slot, item.id);
    }
  }

  await scenario("Tide Station validates each owned mount and drops orphaned public parts", async ({ db, env }) => {
    const grant = db.sqlite.prepare("INSERT INTO dzn_vault_grants (id,scope_type,scope_id,item_id,source_type,source_key) VALUES (?, 'player','vault-player',?,'earned',?)");
    for (const id of ["whiteout-weapon","rescue-weapon","quarantine-weapon","ashfall-weapon","whiteout-attachment","ashfall-attachment","quarantine-attachment","rescue-card","whiteout-frame"]) {
      grant.run(id,"supply-"+id,"drop-"+id);
    }
    grant.run("chamber","nebula-chamber","drop-chamber");
    const survivor = { ...starter(), frame:"grant:whiteout-frame", benchFrame:"grant:whiteout-frame",
      backdrop:"grant:chamber", benchBackdrop:"grant:rescue-card", weapon:"grant:whiteout-weapon", attachment:"grant:whiteout-attachment",
      light:"grant:ashfall-attachment", eyes:"grant:quarantine-attachment", card:"grant:rescue-card" };
    const save = (build:unknown) => player(env, "PUT", {expectedVersion:0,published:true,slots:{...emptyVaultSlots(),survivor:build}});
    for (const bad of [{light:survivor.attachment},{eyes:survivor.light},{weapon:null},{weapon:"grant:rescue-weapon"},
      {weapon:"grant:quarantine-weapon"},{weapon:"grant:ashfall-weapon"},{benchFrame:survivor.card},
      {backdrop:survivor.frame},{benchBackdrop:survivor.weapon},{benchFrame:"grant:locked"},
      {light:"grant:unowned"},{eyes:"grant:not-owned"},{card:survivor.eyes},{other:true}]) {
      assert.equal((await save({...survivor,...bad})).status,400);
    }
    assert.equal(savedCount(db),0);
    assert.deepEqual((await cabinet(await save(survivor))).showcase.slots.survivor,survivor);
    const published = async () => (await handlePublicPlayerVault(new Request("https://local.test/public"),env,VAULT_LOCAL.handle)).text();
    const result = await published();
    for (const name of ["Glacial Glass","Night Shift","Wick","Permafrost","First Response","Nebula Chamber","Polar Circuit"]) assert.ok(result.includes(name));
    assert.doesNotMatch(result,/grant:|vault-player/);
    db.sqlite.exec("UPDATE dzn_vault_grants SET status='reversed', reversed_at=CURRENT_TIMESTAMP WHERE id IN ('whiteout-weapon','chamber','whiteout-frame')");
    const filtered=await published();
    assert.doesNotMatch(filtered,/Permafrost|Glacial Glass|Wick|Nebula Chamber|Polar Circuit/);
    assert.match(filtered,/Night Shift/);
  });

  await scenario("Weapon-only display keeps the survivor private, validates models and survives a reversal", async ({ db, env }) => {
    const grant = db.sqlite.prepare("INSERT INTO dzn_vault_grants (id,scope_type,scope_id,item_id,source_type,source_key) VALUES (?, 'player','vault-player',?,'earned',?)");
    for (const id of ["whiteout-weapon", "whiteout-attachment", "ashfall-frame", "rescue-card", "quarantine-helmet"]) {
      grant.run(id, "supply-" + id, "drop-" + id);
    }
    const kit = { ...starter(), base:"scout", helmet:"grant:quarantine-helmet", weapon:"grant:whiteout-weapon",
      attachment:"grant:whiteout-attachment", benchFrame:"grant:ashfall-frame", benchBackdrop:"grant:rescue-card",
      showcase:"weapon", weaponModel:"kestrel" };
    const save = (survivor: unknown, expectedVersion = 0) => player(env, "PUT", {
      expectedVersion, published:true, slots:{ ...emptyVaultSlots(), survivor },
    });
    for (const bad of [{ weaponModel:"raven" }, { weaponModel:"constructor" }, { weaponModel:null }, { showcase:true },
      { showcase:"survivor" }, { weapon:null, attachment:null }, { weapon:"grant:locked" }, { benchBackdrop:"grant:locked" }]) {
      assert.equal((await save({ ...kit, ...bad })).status, 400);
    }
    assert.deepEqual((await cabinet(await save(kit))).showcase.slots.survivor, kit);
    const read = async () => (await (await handlePublicPlayerVault(
      new Request("https://local.test/public?card=1"), env, VAULT_LOCAL.handle)).json() as PublicVaultResponse).showcase?.survivor;
    const shown = await read();
    assert.equal(shown?.showcase, "weapon");
    assert.equal(shown?.weaponModel, "kestrel");
    assert.equal(shown?.weapon?.name, "Permafrost");
    assert.equal(shown?.attachment?.name, "Glacial Glass");
    assert.equal(shown?.benchFrame?.name, "Cinder Crown");
    assert.equal(shown?.benchBackdrop?.name, "First Response");
    assert.equal(shown?.helmet, null);
    assert.equal(shown?.base, "ranger");
    assert.equal((await save({ ...kit, showcase:undefined }, 1)).status, 200);
    assert.equal((await read())?.helmet?.name, "Rify Filter");
    assert.equal((await save(kit, 2)).status, 200);
    db.sqlite.exec("UPDATE dzn_vault_grants SET status='reversed', reversed_at=CURRENT_TIMESTAMP WHERE id='whiteout-weapon'");
    const hidden = await read();
    assert.equal(hidden?.showcase, "weapon");
    assert.equal(hidden?.weaponModel, undefined);
    assert.equal(hidden?.weapon, null);
    assert.equal(hidden?.attachment, null);
    assert.equal(hidden?.helmet, null);
  });

  await scenario("Cobalt kit resolves each earned crate pick and disappears on reversal", async ({ db, env }) => {
    await seedVaultPurchase(db as unknown as D1Database, { id: "cobalt" });
    const key = "dzn-case-origin-v1";
    const items = ["whiteout-weapon", "whiteout-attachment", "ashfall-attachment"].map(id => key + "-0-supply-" + id);
    const pack = JSON.stringify({ crate: { version: crateTerms, key, items, extra: false } });
    db.sqlite.prepare("UPDATE store_commerce_orders SET fulfilled_at=CURRENT_TIMESTAMP, immutable_item_snapshot_json=? WHERE id='order-cobalt'").run(pack);
    for (const table of ["store_commerce_entitlements", "store_commerce_order_items"]) {
      db.sqlite.prepare(`UPDATE ${table} SET product_key=?, fulfilment_kind='cosmetic_entitlement' WHERE order_id='order-cobalt'`).run(key);
    }
    const survivor = { ...starter(), weapon: "store:cobalt_pick0", attachment: "store:cobalt_pick1", light: "store:cobalt_pick2" };
    const slots = { ...emptyVaultSlots(), survivor };
    const save = (build: typeof survivor) => player(env, "PUT", {
      expectedVersion: 0, published: true, slots: { ...slots, survivor: build },
    });
    assert.equal((await save({ ...survivor, light: "store:cobalt_pick3" })).status, 400);
    assert.deepEqual((await cabinet(await save(survivor))).showcase.slots.survivor, survivor);
    const readPublic = async () => (await handlePublicPlayerVault(new Request("https://local.test/public"), env, VAULT_LOCAL.handle)).text();
    const published = await readPublic();
    for (const id of items) assert.ok(published.includes(id));
    assert.doesNotMatch(published, /store:cobalt|order-cobalt/);
    db.sqlite.exec("UPDATE store_commerce_entitlements SET status='reversed', reversed_at=CURRENT_TIMESTAMP WHERE id='cobalt'");
    assert.doesNotMatch(await readPublic(), /Permafrost|Glacial Glass|Wick|Nebula Chamber|Polar Circuit/);
  });

  await scenario("legacy single-attachment saves reopen with the correct socket", async ({ db,env }) => {
    db.sqlite.exec("INSERT INTO dzn_vault_grants (id,scope_type,scope_id,item_id,source_type,source_key) VALUES ('goggles','player','vault-player','supply-quarantine-attachment','earned','old-drop')");
    const slots={...emptyVaultSlots(),survivor:starter()};
    await cabinet(await player(env,"PUT",{expectedVersion:0,published:true,slots}));
    const old={base:"ranger",character:null,helmet:null,vest:null,armband:null,weapon:null,
      attachment:"grant:goggles",frame:null,insignia:null,relic:null};
    db.sqlite.prepare("UPDATE dzn_vault_showcases SET slots_json=?").run(JSON.stringify({...slots,survivor:old}));
    const reopened=await cabinet(await player(env));
    assert.deepEqual(reopened.showcase.slots.survivor,{...starter(),eyes:"grant:goggles"});
    db.sqlite.exec("UPDATE dzn_vault_grants SET status='reversed', reversed_at=CURRENT_TIMESTAMP WHERE id='goggles'");
    const tampered = { ...reopened.showcase.slots, survivor:{ ...starter(), eyes:"grant:goggles", base:"scout" } };
    assert.equal((await player(env,"PUT",{expectedVersion:1,published:false,slots:tampered})).status,400);
    const hidden=await cabinet(await player(env,"PUT",{expectedVersion:1,published:false,slots:reopened.showcase.slots}));
    assert.deepEqual(hidden.showcase.slots.survivor, { ...starter(), attachment:"grant:goggles" });
    assert.equal(hidden.showcase.published,false);
  });

  await scenario("survivor cards require explicit sharing, live public consent and active free grants", async ({ db, env }) => {
    db.sqlite.exec(`ALTER TABLE player_profile_privacy_preferences ADD COLUMN show_xp_progress INTEGER DEFAULT 1;
      CREATE TABLE player_profiles (id TEXT, linked_server_id TEXT, player_id TEXT, discord_id TEXT, kills INTEGER,
        deaths INTEGER, suicides INTEGER, longest_kill_distance REAL, last_seen_at TEXT, updated_at TEXT, created_at TEXT);
      CREATE TABLE kill_events (id TEXT, linked_server_id TEXT, killer_id TEXT, victim_id TEXT, distance REAL, occurred_at TEXT, created_at TEXT);
      INSERT INTO player_profiles VALUES
        ('one','vault-server','id-one','100000000000000001',19,4,1,307.1,NULL,NULL,NULL),
        ('two','vault-server','id-two','100000000000000002',90,8,1,987,NULL,NULL,NULL);
      CREATE TABLE player_events (linked_server_id TEXT, player_id TEXT, event_type TEXT);
      INSERT INTO player_events VALUES ('vault-server','id-one','player_suicide'),
        ('vault-server','id-one','player_killed_environment'),('vault-server','id-two','player_suicide');
      INSERT INTO kill_events VALUES ('event','vault-server','id-one','id-two',341.5,NULL,NULL);
      CREATE TABLE dzn_game_reward_ledger (user_id TEXT, xp INTEGER);
      CREATE TABLE dzn_trivia_sessions (id TEXT);
      CREATE TABLE dzn_trivia_reward_ledger (user_id TEXT, xp INTEGER);
      INSERT INTO dzn_game_reward_ledger VALUES ('vault-player',100),('vault-other',900);
      INSERT INTO dzn_trivia_reward_ledger VALUES ('vault-player',25);
      INSERT INTO dzn_vault_grants (id,scope_type,scope_id,item_id,source_type,source_key)
        VALUES ('private-id','player','vault-player','supply-whiteout-weapon','earned','daily-fixture');`);
    // Exercise all twelve ledgers together. Local SQLite permits longer compound
    // selects than production D1, so also guard the SQL shape.
    for (const name of ["word_chain", "hide_seek", "relay_rush", "cipher_grid", "echo_array",
      "outpost_run", "signal_shift", "circuit_forge", "ranger_range", "night_run"]) {
      if (name === "word_chain") db.sqlite.exec("CREATE TABLE dzn_word_chain_rounds (id TEXT); CREATE TABLE dzn_word_chain_entries (id TEXT)");
      else db.sqlite.exec("CREATE TABLE dzn_" + name + "_sessions (id TEXT)");
      db.sqlite.exec("CREATE TABLE dzn_" + name + "_reward_ledger (user_id TEXT, xp INTEGER)");
      db.sqlite.exec("INSERT INTO dzn_" + name + "_reward_ledger VALUES ('vault-other',888)");
    }
    db.sqlite.exec("INSERT INTO dzn_night_run_reward_ledger VALUES ('vault-player',10)");
    let xpQuery = "";
    db.afterRead = sql => { if (sql.includes("SUM(xp)")) xpQuery = sql; };
    const card = { finish: "glacier", tracker: "xp", share: true };
    const save = (expectedVersion: number, value: unknown) => player(env, "PUT", {
      expectedVersion, slots: { ...emptyVaultSlots(), card: value }, published: true,
    });
    const requestCard = new Request("https://local.test/api/player/vault?card=1", { headers: { cookie } });
    const privateData = await cabinet(await handlePrivateVault(requestCard, env, "player"));
    assert.deepEqual(privateData.cardRead?.gameplay, { kills: 19, deaths: 4, ranked_deaths: 1, longest_kill_distance: 341.5, linked_public_servers: 1 });
    assert.deepEqual(privateData.cardRead?.progress, { xp: 135, earned: 1, elite: 1 });
    assert.equal(xpQuery.match(/SUM\(xp\)/g)?.length, 12);
    assert.doesNotMatch(xpQuery, /\bUNION\b/i);
    assert.equal((await cabinet(await player(env))).cardRead, undefined);
    for (const value of [{ ...card, share: 1 }, { ...card, tracker: "fake" }, { ...card, earned: 100 },
      { ...card, finish: "wildfire" }, { ...card, finish: "phantom" }, { ...card, finish: "aurora" }, { ...card, finish: "__proto__" }]) assert.equal((await save(0, value)).status, 400);
    assert.equal((await server(env, "PUT", { expectedVersion: 0, published: true, slots: { ...emptyVaultSlots(), card } })).status, 400);
    const read = async (query = "?card=1") => handlePublicPlayerVault(new Request("https://local.test/public"+query), env, VAULT_LOCAL.handle);
    assert.equal((await save(0, { ...card, share: false })).status, 200);
    assert.doesNotMatch(await (await read()).text(), /progress|private-id|vault-player|daily-fixture/);
    assert.equal((await save(1, card)).status, 200);
    assert.doesNotMatch(await (await read("")).text(), /progress|private-id|vault-player|daily-fixture/);
    const appearance = await (await read("?card=style")).json() as PublicVaultResponse;
    assert.equal(appearance.showcase?.card?.finish, "glacier");
    assert.equal(appearance.showcase?.progress, undefined);
    const publicRead = await read();
    assert.match(publicRead.headers.get("cache-control") ?? "", /no-store/);
    const body = await publicRead.text();
    assert.doesNotMatch(body, /private-id|vault-player|daily-fixture|supply-whiteout|share"|900|kills|341\.5|id-one/);
    assert.deepEqual(JSON.parse(body).showcase.progress, { xp: 135, earned: 1, elite: 1 });
    db.sqlite.exec("UPDATE dzn_vault_grants SET status='reversed', reversed_at=CURRENT_TIMESTAMP WHERE id='private-id'");
    assert.deepEqual(JSON.parse(await (await read()).text()).showcase.progress, { xp: 135, earned: 0, elite: 0 });
    db.sqlite.exec("UPDATE player_profile_privacy_preferences SET show_xp_progress = 0");
    assert.doesNotMatch(await (await read()).text(), /progress|135/);
    db.sqlite.exec("UPDATE player_profile_privacy_preferences SET show_xp_progress = 1");
    db.afterRead = sql => {
      if (sql.includes("SUM(xp)")) db.sqlite.exec("UPDATE dzn_vault_showcases SET published = 0");
    };
    assert.deepEqual(await (await read()).json(), { ok: true, showcase: null });
    db.sqlite.exec("UPDATE player_profile_privacy_preferences SET public_profile_enabled = 0");
    assert.equal((await read()).status, 404);
  });

  await scenario("card backgrounds and worn frames follow active player ownership", async ({ db, env }) => {
    const scene = await seedVaultPurchase(db as unknown as D1Database, { id: "livonia" });
    db.sqlite.exec(`UPDATE store_commerce_order_items SET product_key='dzn-field-livonia-ghost', fulfilment_kind='theme_pack';
      UPDATE store_commerce_entitlements SET product_key='dzn-field-livonia-ghost', fulfilment_kind='theme_pack';
      INSERT INTO dzn_vault_grants (id,scope_type,scope_id,item_id,source_type,source_key) VALUES
        ('frame','player','vault-player','login-5-frame','earned','login-frame');`);
    const welcome = await cabinet(await player(env, "POST", { action: "claim_welcome" }));
    assert.ok(welcome.items.some(i => i.catalog.id === "nebula-chamber"));
    const slots: VaultSlots = { ...emptyVaultSlots(), scene, survivor: { ...starter(), frame: "grant:frame", backdrop:scene },
      card: { tracker:"kills", finish:"phantom", share:false } };
    const save = (value: VaultSlots) => player(env, "PUT", { expectedVersion:0, slots:value, published:true });
    assert.equal((await save({ ...slots, scene:"grant:frame" })).status, 400);
    assert.equal((await save({ ...slots, survivor:{ ...starter(), frame:scene } })).status, 400);
    assert.equal((await save(slots)).status, 200);
    const read = async () => (await (await handlePublicPlayerVault(
      new Request("https://local.test/public?card=1"), env, VAULT_LOCAL.handle)).json() as PublicVaultResponse).showcase;
    const visible = await read();
    assert.equal(visible?.slots.scene?.id, "supporter:dzn-field-livonia-ghost");
    assert.equal(visible?.survivor?.frame?.id, "login-5-frame");
    assert.equal(visible?.survivor?.backdrop?.id, "supporter:dzn-field-livonia-ghost");
    assert.equal(visible?.card?.finish, "phantom");
    assert.equal(visible?.progress, undefined);
    db.sqlite.exec(`UPDATE store_commerce_entitlements SET status='reversed', reversed_at=CURRENT_TIMESTAMP;
      UPDATE dzn_vault_grants SET status='reversed', reversed_at=CURRENT_TIMESTAMP WHERE scope_id='vault-player';`);
    const revoked = await read();
    assert.equal(revoked?.slots.scene, null);
    assert.equal(revoked?.survivor?.frame, null);
    assert.equal(revoked?.survivor?.backdrop, null);
    assert.equal(revoked?.card?.finish, "glacier");
  });

  await scenario("withheld and earlier editions cannot be drawn again", async ({ db, env }) => {
    const day = (await cabinet(await player(env))).supply!.day;
    for (const kind of ["frame", "relic", "insignia", "helmet", "vest", "weapon"]) {
      db.sqlite.prepare("INSERT INTO dzn_vault_grants (id,scope_type,scope_id,item_id,source_type,source_key) VALUES (?, 'player','vault-player',?,'earned',?)")
        .run(kind, "supply-whiteout-" + kind, "old-" + kind);
    }
    db.sqlite.exec("UPDATE dzn_vault_grants SET status='reversed', reversed_at=CURRENT_TIMESTAMP WHERE id='vest'");
    const drop = await cabinet(await player(env, "POST", { action: "open_supply", day, crate: "whiteout" }));
    assert.deepEqual(drop.supply?.history[0].items.sort(), ["supply-whiteout-armband","supply-whiteout-attachment","supply-whiteout-card"]);
  });

  console.log("Vault independent security and concurrency tests passed.");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
