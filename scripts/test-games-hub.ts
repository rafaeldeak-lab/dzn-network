import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { unstable_readConfig } from "wrangler";
import { getSurroundingMineCount, hasMine, hasFlag, isRevealed, setIsRevealed, setHasFlag } from "@taros-minesweeper/lib";
import { handleGamesHub, readHub } from "../functions/_lib/games-hub";
import { createGameBoard, gameView, moveGame, scanGame, type GameRow } from "../functions/_lib/games-hub-engine";
import { GAME_MODES, HUB_EQUIPMENT, hubEquipmentUnlocked, type GameMode, type HubPayload } from "../lib/games-hub";
import { gamesFixture } from "./lib/games-hub-local";

const gamesHubSource = readFileSync("components/games/games-hub.tsx", "utf8");
const minefieldSceneSource = readFileSync("components/games/minefield-3d.tsx", "utf8");
const gamesHubStyles = readFileSync("components/games/games-hub.module.css", "utf8");

type Fixture = Awaited<ReturnType<typeof gamesFixture>>;
let passed = 0;
async function test(name: string, action: (fixture: Fixture) => Promise<void>, migrate = true) {
  const fixture = await gamesFixture(migrate);
  try { await action(fixture); passed++; console.log(`PASS ${name}`); } finally { fixture.db.sqlite.close(); }
}
function call(f: Fixture, body?: unknown, options: { cookie?: string; origin?: string; method?: string } = {}) {
  const method = options.method ?? (body === undefined ? "GET" : "POST");
  return handleGamesHub(new Request("https://local.test/api/games/hub", { method, headers: {
    cookie: options.cookie ?? f.cookie, origin: options.origin ?? "https://local.test", "content-type": "application/json",
  }, body: method === "GET" ? undefined : JSON.stringify(body) }), f.env);
}
const payload = async (response: Response) => { assert.equal(response.status, 200, await response.clone().text()); return response.json() as Promise<HubPayload>; };
function almostWon(f: Fixture, mode: GameMode = "recon", timestamp = Date.now()) {
  let board = createGameBoard(mode);
  const index = board.flat().findIndex(cell => !hasMine(cell));
  const x = index % board.length, y = Math.floor(index / board.length);
  board = board.map((line, yy) => line.map((cell, xx) => !hasMine(cell) && !(xx === x && yy === y) ? setIsRevealed(cell, true) : cell));
  const id = randomUUID();
  f.db.sqlite.prepare(`INSERT OR REPLACE INTO dzn_game_sessions VALUES ('local-player', ?, ?, ?, 'playing', 7, ?, ?)`)
    .run(id, mode, JSON.stringify(board), timestamp, timestamp);
  return { action: "move", gameId: id, version: 7, x, y, tool: "reveal" };
}
function seedParts(f: Fixture, count = 12) {
  const start = Date.now() - 86400000 * count;
  for (let i = 0; i < count; i++) f.db.sqlite.prepare("INSERT INTO dzn_game_reward_ledger VALUES (?, 'local-player', ?, 'recon', ?, 50, 1, ?)")
    .run(randomUUID(), `synthetic:${i}`, randomUUID(), start + i * 86400000);
}

async function run() {
  assert.match(gamesHubSource, /href="\/community"/, "Games Hub must retain a direct route to DZN Community chat and help.");
  assert.match(gamesHubSource, /MessageCircle/, "The Games Hub Community route must remain visually identifiable.");
  assert.match(gamesHubSource, /Field games\. One earned record\./, "Signed-out visitors must see a truthful Games Hub entry point instead of an empty loading surface.");
  assert.match(gamesHubSource, /DZN GAMES \/ ACTIVE DEVELOPMENT/, "Games Hub must clearly identify the current catalogue as active development.");
  assert.match(gamesHubSource, /Current operations are playable prototypes and may change/, "Games Hub must not present field-test builds as finished games.");
  assert.match(gamesHubStyles, /\.developmentNotice/, "The active-development state must have a dedicated, responsive visual treatment.");
  assert.match(gamesHubSource, /modes currently enabled for this launch/, "Signed-out visitors must not be told catalogue games are all enabled before the server evaluates the launch flags.");
  assert.match(gamesHubSource, /DZN Games Hub game catalogue/, "The signed-out mode list must be described as a catalogue rather than a live availability claim.");
  assert.match(gamesHubSource, /href="\/login\?returnTo=%2Fgames"/, "The public Games Hub briefing must provide the account-bound Discord sign-in route.");
  assert.match(gamesHubSource, /Rewards are validated server-side\. They have no cash value/, "Public Games Hub copy must not imply cash rewards or a paid-plan advantage.");
  assert.match(gamesHubSource, /Signal Shift/, "Games Hub must retain the server-verified Signal Shift route.");
  assert.match(gamesHubSource, /Circuit Forge/, "Games Hub must retain the server-verified Circuit Forge route.");
  assert.match(gamesHubSource, /Ranger Range/, "Games Hub must retain the server-verified Ranger Range route.");
  assert.match(gamesHubSource, /HUB_OPERATIONS/, "Games Hub must present every available mode through the shared Operations Command metadata.");
  assert.match(gamesHubSource, /operations-command-v1\.webp/, "Games Hub must use the original Operations Command artwork, not copied third-party art.");
  assert.match(gamesHubSource, /Every result below is checked by the DZN game service/, "Operations Command must describe the server-verified reward boundary truthfully.");
  assert.match(gamesHubStyles, /\.operationsCommand/, "Games Hub must retain the compact Operations Command layout.");
  assert.match(gamesHubStyles, /grid-auto-flow: column/, "Narrow Games Hub layouts must use a compact browseable operations rail instead of a twelve-card vertical stack.");
  assert.match(gamesHubSource, /sector-sweep-command-v1\.png/, "Sector Sweep must use its dedicated original tactical briefing artwork.");
  assert.match(gamesHubStyles, /sector-sweep-command-v1\.png/, "The 3D Sector Sweep field must retain the original clearance command environment.");
  assert.match(minefieldSceneSource, /scanMarkers/, "Sector Sweep must visibly render server-confirmed scanner pings in the 3D field.");
  assert.match(minefieldSceneSource, /onUnsupported/, "Sector Sweep must retain the tactical-grid fallback when WebGL is unavailable.");
  assert.match(gamesHubSource, /Local drone scans show density, never a solution\./, "Sector Sweep briefing must describe the non-spoiling scanner boundary before the player starts.");
  assert.match(gamesHubSource, /const selectedPlayGame = availableGames\[playGame\] \? playGame : "minefield"/, "Games Hub must safely fall back when the server disables the currently selected mode.");
  assert.match(gamesHubSource, /availableGames\["relay-rush"\]/, "Games Hub must not render Relay Rush until the server reports it available.");
  assert.match(gamesHubSource, /game\.recoveredSignals\.map/, "Signal Hunt may render only server-confirmed recovered markers.");
  assert.doesNotMatch(gamesHubSource, /game\.targets\.map/, "Signal Hunt must not render unrecovered target coordinates into the browser DOM.");
  assert.match(gamesHubSource, /key=\{clue\.slot\}/, "Signal Hunt briefing rows must use opaque ordinal slots instead of canonical target IDs.");
  assert.match(gamesHubSource, /onClick=\{event => event\.stopPropagation\(\)\}/, "Clicking a recovered Signal Hunt marker must not submit a wasted scan through the scene surface.");
  assert.match(gamesHubSource, /game\.recoveredSignals\.some\(\(signal\) => Math\.hypot\(signal\.x - x, signal\.y - y\) <= 45\)/, "Keyboard scans must not submit a recovered Signal Hunt coordinate as a new miss.");
  assert.match(gamesHubSource, /Arrow keys move the reticle; Enter commits it/, "Signal Hunt must provide an accessible keyboard scan control.");
  assert.match(gamesHubSource, /remaining coordinates stay classified/, "Signal Hunt must state its server-held coordinate boundary clearly.");
  assert.match(gamesHubSource, /const estimatedServerNow = result\.serverTime;/, "Relay Rush must begin each display clock estimate from the server timestamp instead of projecting the previous request duration.");
  assert.doesNotMatch(gamesHubSource, /result\.serverTime \+ Math\.max\(0, Math\.round\(roundTripMs\)\)/, "Relay Rush must not make the next pulse appear early from a prior slow request.");
  assert.doesNotMatch(gamesHubSource, /Math\.max\(now, relayNow/, "Relay Rush must not let a separate Hub response clock open its server-timed pulse early.");
  assert.match(gamesHubSource, /response\.status === 409 \|\| \(response\.status === 429 && body\.action === "pulse"\)\) void load\(\)/, "An early Relay Rush pulse must reload authoritative state instead of stranding the run.");
  assert.match(gamesHubSource, /clockNow < game\.nextAt \+ RELAY_RUSH_PULSE_INTERVAL_MS - RELAY_RUSH_INPUT_GUARD_MS/, "Relay Rush must stop accepting visible input before the server pulse window closes.");
  assert.match(gamesHubSource, /game\.nextAt \+ RELAY_RUSH_PULSE_INTERVAL_MS\)\);/, "Relay Rush must end the client run when its server pulse deadline passes.");
  assert.match(gamesHubSource, /setInterval\(\(\) => \{\s+const clock = serverClock\.current;\s+setRelayNow\(/, "Relay Rush must render from a sub-second server-aligned clock.");
  assert.match(gamesHubSource, /response\.status === 429\) \{ startCooldown/, "Outpost Run must preserve a live run during its brief command cooldown.");
  assert.match(gamesHubSource, /OUTPOST_RUN_CONTRACTS\.map\(item =>/, "Outpost Run must expose each server-supported contract before a new run begins.");
  assert.match(gamesHubSource, /game\.scanAvailable \? objectiveMeta\?\.command : "Scanner spent"/, "Outpost Run must present the scanner command for the current server-owned objective, including recovery cache stages.");
  assert.match(gamesHubSource, /game\?\.contract === "legacy"/, "Outpost Run must detect preserved sessions instead of assigning them the new-run selection.");
  assert.match(gamesHubSource, /OUTPOST_RUN_LEGACY_DIRECT_META/, "A preserved direct relay session must receive its own truthful route briefing.");
  assert.match(gamesHubSource, /useTransientActionCooldown\(ECHO_ARRAY_COOLDOWN_MS\)/, "Echo Array must preserve active puzzles through a transient rate limit.");
  assert.match(gamesHubSource, /useTransientActionCooldown\(SIGNAL_SHIFT_COOLDOWN_MS\)/, "Signal Shift must preserve active puzzles through a transient rate limit.");
  assert.match(gamesHubSource, /useTransientActionCooldown\(CIRCUIT_FORGE_COOLDOWN_MS\)/, "Circuit Forge must preserve active puzzles through a transient rate limit.");
  assert.match(gamesHubSource, /Math\.max\(now, serverClock\.current\.time \+ performance\.now\(\) - serverClock\.current\.measuredAt\)/, "Echo Array cues must render from the synchronized current server clock.");
  assert.match(gamesHubSource, /aria-label=\{item\.label\} title=\{item\.label\}/, "Compact Games Hub tabs must keep an accessible text name when their label is hidden on the narrowest phones.");
  await test("equipment collection unlocks only at verified XP and assembly thresholds", async () => {
    assert.deepEqual(HUB_EQUIPMENT.filter(item => hubEquipmentUnlocked(item, { xp: 0, assemblies: 0 })).map(item => item.id), []);
    assert.deepEqual(HUB_EQUIPMENT.filter(item => hubEquipmentUnlocked(item, { xp: 299, assemblies: 2 })).map(item => item.id),
      ["field-scanner", "relay-core"]);
    assert.deepEqual(HUB_EQUIPMENT.filter(item => hubEquipmentUnlocked(item, { xp: 300, assemblies: 9 })).map(item => item.id),
      HUB_EQUIPMENT.map(item => item.id));
  });
  await test("Games Hub maintenance keeps every production game route closed without enabling preview", async () => {
    const base = unstable_readConfig({ config: "wrangler.toml" });
    const production = unstable_readConfig({ config: "wrangler.toml", env: "production" });
    const preview = unstable_readConfig({ config: "wrangler.toml", env: "preview" });
    assert.deepEqual({ ...production.vars }, {
      MOCK_AUTH: "false",
      DZN_DISCORD_INTERACTIONS_APP_ID: "1504270029795885178",
      DZN_DISCORD_INTERACTIONS_PUBLIC_KEY: "7776b5b2ef3d7aa5a5d27da597443b6a3e6b6fb3a6dd088525413c07814e1604",
      DZN_GAMES_HUB_ENABLED: "false",
      DZN_GAMES_TRIVIA_ENABLED: "true",
      DZN_GAMES_WORD_CHAIN_ENABLED: "true",
      DZN_GAMES_HIDE_SEEK_ENABLED: "true",
      DZN_GAMES_RELAY_RUSH_ENABLED: "true",
      DZN_GAMES_CIPHER_GRID_ENABLED: "true",
      DZN_ACCOUNT_DELETE_ENABLED: "true",
      DZN_GAMES_ECHO_ARRAY_ENABLED: "true",
      DZN_GAMES_OUTPOST_RUN_ENABLED: "true",
      DZN_GAMES_SIGNAL_SHIFT_ENABLED: "true",
      DZN_GAMES_CIRCUIT_FORGE_ENABLED: "true",
      DZN_GAMES_CIRCUIT_FORGE_GRID_CONTROL_ENABLED: "true",
      DZN_GAMES_RANGER_RANGE_ENABLED: "true",
      DZN_GAMES_NIGHT_RUN_ENABLED: "true",
      DZN_GAMES_NIGHT_RUN_RECON_ENABLED: "true",
      DZN_GAMES_NIGHT_RUN_ROUTE_CONTROL_ENABLED: "true",
      DZN_COMMAND_CENTRE_ENABLED: "true",
      DZN_SURVIVAL_COMMAND_ENABLED: "true",
      DZN_SURVIVAL_COMMAND_FIELD_ORDERS_ENABLED: "true",
      DZN_SERVER_REVIEW_OWNER_REPLIES_ENABLED: "true",
    });
    assert.deepEqual({ ...preview.vars }, { MOCK_AUTH: "false" });
    assert.deepEqual({ ...base.vars }, { MOCK_AUTH: "false" });
    assert.equal(production.d1_databases?.[0]?.database_id, "37515c66-2787-49e4-8568-a461517e975e");
    assert.equal(base.d1_databases?.[0]?.database_id, "8fea27d9-cf90-4afc-bd23-bbf0b9d43ad2");
    assert.notDeepEqual(production.d1_databases, base.d1_databases);
    assert.deepEqual(preview.d1_databases, base.d1_databases);
  });
  await test("anonymous access and cross-origin mutations are rejected", async f => {
    assert.equal((await call(f, undefined, { cookie: "" })).status, 401);
    assert.equal((await call(f, { action: "start", mode: "recon" }, { cookie: "" })).status, 401);
    assert.equal((await call(f, { action: "start", mode: "recon" }, { origin: "https://foreign.test" })).status, 403);
    assert.equal((await call(f, { action: "start", mode: "recon" }, { origin: "" })).status, 403);
    assert.equal((await call(f, {}, { method: "DELETE" })).status, 405);
  });
  await test("disabled environment fails closed without writes", async f => {
    f.env.DZN_GAMES_HUB_ENABLED = "false";
    assert.equal((await call(f)).status, 503);
    assert.equal((await call(f, { action: "start", mode: "recon" })).status, 503);
    assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM dzn_game_sessions").get()?.n, 0);
  });
  await test("server reports only modes with both an enabled flag and a complete schema", async f => {
    const initial = await payload(await call(f));
    assert.deepEqual(initial.availableGames, {
      minefield: true, trivia: false, "word-chain": false, "hide-seek": false, "relay-rush": false,
      "cipher-grid": false, "echo-array": false, "outpost-run": false, "signal-shift": false, "circuit-forge": false, "ranger-range": false, "night-run": false,
    });
    f.env.DZN_GAMES_RELAY_RUSH_ENABLED = "true";
    assert.equal((await payload(await call(f))).availableGames["relay-rush"], false);
    f.db.sqlite.exec(readFileSync("migrations/0096_games_hub_relay_rush.sql", "utf8"));
    assert.equal((await payload(await call(f))).availableGames["relay-rush"], true);
    f.env.DZN_GAMES_TRIVIA_ENABLED = "true";
    f.db.sqlite.exec(readFileSync("migrations/0085_games_hub_trivia.sql", "utf8"));
    const enabled = await payload(await call(f));
    assert.equal(enabled.availableGames.trivia, true);
    assert.equal(enabled.availableGames["circuit-forge"], false);
  });
  await test("unapplied migration returns a sanitized unavailable state", async f => {
    const response = await call(f); assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /sqlite|select |table|dzn_game_sessions/i);
  }, false);
  await test("Free Discord user starts and resumes without a server, subscription or mine leakage", async f => {
    const data = await payload(await call(f, { action: "start", mode: "recon" }));
    assert.equal(data.game?.cells.flat().length, 100);
    assert.ok(data.game?.cells.flat().every(cell => cell === "hidden"));
    assert.equal(data.summary.xp, 0); assert.equal(data.summary.parts, 0);
    assert.deepEqual((await payload(await call(f))).game, data.game);
    assert.match((await call(f)).headers.get("cache-control")!, /private, no-store/);
    assert.equal((await call(f)).headers.get("vary"), "Cookie");
  });
  await test("another player cannot see or move a board", async f => {
    const move = almostWon(f);
    assert.equal((await call(f, move, { cookie: f.otherCookie })).status, 404);
    const other = await payload(await call(f, undefined, { cookie: f.otherCookie }));
    assert.equal(other.game, null); assert.equal(other.summary.xp, 0); assert.deepEqual(other.summary.history, []);
  });
  await test("invalid shapes, coordinates, forged scores and oversized requests fail", async f => {
    const move = almostWon(f);
    for (const body of [null, [], "start", { action: "award", xp: 100000 }, { action: "start", mode: "__proto__" },
      { ...move, x: -1 }, { ...move, x: 10 }, { ...move, x: 1.5 }, { ...move, tool: "win" }]) assert.equal((await call(f, body)).status, 400);
    assert.equal((await call(f, { long: "x".repeat(2100) })).status, 413);
    assert.equal((await payload(await call(f))).summary.xp, 0);
  });
  await test("board engine preserves mine counts, flags, bounded flood-fill and safe first reveal", async f => {
    for (const mode of Object.keys(GAME_MODES) as GameMode[]) for (let attempt = 0; attempt < 15; attempt++) {
      const board = createGameBoard(mode), size = board.length;
      assert.equal(board.flat().filter(hasMine).length, GAME_MODES[mode].mines);
      const mine = board.flat().findIndex(hasMine);
      const row = { id: randomUUID(), user_id: "local-player", mode, board_json: JSON.stringify(board), status: "playing", version: 0, started_at: Date.now(), updated_at: Date.now() } as GameRow;
      const result = moveGame(row, mine % size, Math.floor(mine / size), "reveal")!;
      assert.notEqual(result.status, "lost"); assert.equal(result.board.flat().filter(hasMine).length, GAME_MODES[mode].mines);
      assert.ok(result.board.flat().filter(hasMine).every(cell => !isRevealed(cell)));
      const hiddenView = gameView({ ...row, board_json: JSON.stringify(result.board), status: result.status }, Date.now());
      assert.ok(hiddenView.cells.flat().every(cell => cell !== "mine"));
      assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM dzn_game_reward_ledger").get()?.n, 0);
    }
    const board = createGameBoard("recon"); board[0][0] = setHasFlag(board[0][0], true);
    const row = { mode: "recon", status: "playing", board_json: JSON.stringify(board) } as GameRow;
    assert.equal(moveGame(row, 0, 0, "reveal"), null);
    assert.equal(hasFlag(moveGame(row, 0, 0, "flag")!.board[0][0]), false);
  });
  await test("Sector Sweep scans persist bounded local density without exposing a solution", async f => {
    const started = await payload(await call(f, { action: "start", mode: "recon" }));
    assert.equal((await call(f, { action: "scan", gameId: started.game!.id, version: started.game!.version, x: 0, y: 0 })).status, 409);
    const initial = f.db.sqlite.prepare("SELECT board_json FROM dzn_game_sessions WHERE user_id = 'local-player'").get() as { board_json: string };
    const initialBoard = (JSON.parse(initial.board_json) as { cells: number[][] }).cells;
    const openingIndex = initialBoard.flat().findIndex((cell, index) => !hasMine(cell) && getSurroundingMineCount(initialBoard, index % GAME_MODES.recon.size, Math.floor(index / GAME_MODES.recon.size)) > 0);
    assert.ok(openingIndex >= 0);
    const opening = await payload(await call(f, { action: "move", gameId: started.game!.id, version: started.game!.version, x: openingIndex % GAME_MODES.recon.size, y: Math.floor(openingIndex / GAME_MODES.recon.size), tool: "reveal" }));
    const scanTarget = opening.game!.cells.flat().findIndex(cell => cell === "hidden");
    const scan = await payload(await call(f, { action: "scan", gameId: opening.game!.id, version: opening.game!.version, x: scanTarget % GAME_MODES.recon.size, y: Math.floor(scanTarget / GAME_MODES.recon.size) }));
    assert.equal(scan.game?.scans.length, 1);
    assert.equal(scan.game?.scans[0]?.x, scanTarget % GAME_MODES.recon.size);
    assert.equal(scan.game?.scans[0]?.y, Math.floor(scanTarget / GAME_MODES.recon.size));
    assert.ok((scan.game?.scans[0]?.threats ?? -1) >= 0 && (scan.game?.scans[0]?.threats ?? 10) <= 9);
    assert.ok(scan.game?.cells.flat().some(cell => typeof cell === "number"));
    assert.equal((await call(f, { action: "scan", gameId: scan.game!.id, version: scan.game!.version, x: scanTarget % GAME_MODES.recon.size, y: Math.floor(scanTarget / GAME_MODES.recon.size) })).status, 409);

    const stored = f.db.sqlite.prepare("SELECT * FROM dzn_game_sessions WHERE user_id = 'local-player'").get() as GameRow;
    const secondTarget = scan.game!.cells.flat().findIndex((cell, index) => cell === "hidden" && index !== scanTarget);
    assert.ok(secondTarget >= 0);
    const next = scanGame(stored, secondTarget % GAME_MODES.recon.size, Math.floor(secondTarget / GAME_MODES.recon.size))!;
    assert.equal(next.state.scans.length, 2);
    assert.equal(next.board.flat().filter(hasMine).length, GAME_MODES.recon.mines);
  });
  await test("verified victory grants once; duplicate, replay and second daily win grant nothing extra", async f => {
    const move = almostWon(f);
    const won = await payload(await call(f, move));
    assert.equal(won.game?.status, "won"); assert.equal(won.summary.xp, 50); assert.equal(won.summary.parts, 1);
    assert.deepEqual(won.summary.today, ["recon"]);
    assert.equal(won.summary.challenges.dailyRewards, 1); assert.equal(won.summary.challenges.weeklyXp, 50);
    assert.equal(won.summary.challenges.streak, 1); assert.ok((won.summary.challenges.weeklyExpiresAt ?? 0) > won.serverTime);
    assert.equal((await call(f, move)).status, 409);
    const second = await payload(await call(f, almostWon(f)));
    assert.equal(second.summary.xp, 50); assert.equal(second.summary.history.length, 1);
  });
  await test("all daily difficulties award the exact cap", async f => {
    for (const mode of Object.keys(GAME_MODES) as GameMode[]) await payload(await call(f, almostWon(f, mode)));
    const result = await payload(await call(f));
    assert.equal(result.summary.xp, 300); assert.equal(result.summary.parts, 6); assert.equal(result.summary.today.length, 3);
    assert.equal(result.summary.challenges.dailyRewards, 3); assert.equal(result.summary.challenges.weeklyXp, 300);
  });
  await test("network challenges aggregate every available game reward ledger", async f => {
    f.db.sqlite.exec(readFileSync("migrations/0085_games_hub_trivia.sql", "utf8"));
    f.db.sqlite.exec(readFileSync("migrations/0087_games_hub_hide_seek.sql", "utf8"));
    const now = Date.now();
    f.db.sqlite.prepare("INSERT INTO dzn_game_reward_ledger VALUES (?, 'local-player', ?, 'recon', ?, 50, 1, ?)")
      .run(randomUUID(), `challenge:${randomUUID()}`, randomUUID(), now);
    f.db.sqlite.prepare("INSERT INTO dzn_trivia_reward_ledger VALUES (?, 'local-player', ?, 'recruit', ?, 40, 1, ?)")
      .run(randomUUID(), `challenge:${randomUUID()}`, randomUUID(), now);
    f.db.sqlite.prepare("INSERT INTO dzn_hide_seek_reward_ledger VALUES (?, 'local-player', ?, ?, 60, 2, ?)")
      .run(randomUUID(), `challenge:${randomUUID()}`, randomUUID(), now);
    const result = await payload(await call(f));
    assert.equal(result.summary.challenges.dailyRewards, 3); assert.equal(result.summary.challenges.weeklyXp, 150);
    assert.equal(result.summary.challenges.streak, 1);
    assert.ok((result.summary.challenges.weeklyExpiresAt ?? 0) > result.serverTime);
    assert.ok((result.summary.challenges.weeklyExpiresAt ?? Infinity) <= result.serverTime + 7 * 86400000);
    assert.equal(result.summary.xp, 150); assert.equal(result.summary.parts, 4);
  });
  await test("rolling challenge excludes the exact seven-day boundary and exposes its next expiry", async f => {
    const now = Date.UTC(2026, 9, 3, 21, 30);
    const boundary = now - 7 * 86400000;
    for (const createdAt of [boundary, boundary + 1000]) {
      f.db.sqlite.prepare("INSERT INTO dzn_game_reward_ledger VALUES (?, 'local-player', ?, 'recon', ?, 50, 1, ?)")
        .run(randomUUID(), `rolling:${createdAt}`, randomUUID(), createdAt);
    }
    const result = await readHub(f.db as unknown as D1Database,
      { id: "local-player", discord_id: "local-discord", username: "Local Player", avatar: null }, now);
    assert.equal(result.summary.challenges.weeklyXp, 50);
    assert.equal(result.summary.challenges.weeklyExpiresAt, boundary + 1000 + 7 * 86400000);
  });
  await test("lost, expired, stale and excessive-version games cannot earn", async f => {
    const move = almostWon(f);
    assert.equal((await call(f, { ...move, version: 2 })).status, 409);
    const row = f.db.sqlite.prepare("SELECT * FROM dzn_game_sessions").get()!;
    const storedState = JSON.parse(row.board_json as string) as { cells?: number[][] } | number[][];
    const board = Array.isArray(storedState) ? storedState : storedState.cells!;
    const mine = board.flat().findIndex(hasMine);
    const lost = await payload(await call(f, { ...move, x: mine % 10, y: Math.floor(mine / 10) }));
    assert.equal(lost.game?.status, "lost"); assert.equal(lost.summary.xp, 0);
    const expired = almostWon(f, "recon", Date.now() - 1800001);
    assert.equal((await payload(await call(f))).game?.status, "expired");
    assert.equal((await call(f, expired)).status, 409);
    f.db.sqlite.exec(`UPDATE dzn_game_sessions SET started_at = ${Date.now()}, version = 2000`);
    assert.equal((await call(f, { ...expired, version: 2000 })).status, 409);
  });
  await test("stale transaction cannot overwrite a newer move or mint a reward", async f => {
    const move = almostWon(f);
    f.db.beforeBatch = () => { f.db.beforeBatch = null; f.db.sqlite.exec("UPDATE dzn_game_sessions SET version = version + 1"); };
    assert.equal((await call(f, move)).status, 409);
    assert.equal((await payload(await call(f))).summary.xp, 0);
  });
  await test("reward failure rolls back the winning board too", async f => {
    const move = almostWon(f);
    f.db.sqlite.exec("CREATE TRIGGER fail_reward BEFORE INSERT ON dzn_game_reward_ledger BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
    assert.equal((await call(f, move)).status, 503);
    const state = await payload(await call(f)); assert.equal(state.game?.version, 7); assert.equal(state.game?.status, "playing");
  });
  await test("a concurrent completed board cannot award a second day from a rejected move", async f => {
    const move = almostWon(f);
    f.db.beforeBatch = () => {
      f.db.beforeBatch = null;
      f.db.sqlite.exec("UPDATE dzn_game_sessions SET status = 'won', version = 8");
      f.db.sqlite.prepare("INSERT INTO dzn_game_reward_ledger VALUES (?, 'local-player', 'previous-day:recon', 'recon', ?, 50, 1, ?)")
        .run(randomUUID(), move.gameId, Date.now() - 86400000);
    };
    assert.equal((await call(f, move)).status, 409);
    const state = await payload(await call(f));
    assert.equal(state.summary.xp, 50); assert.equal(state.summary.parts, 1); assert.equal(state.summary.history.length, 1);
    assert.deepEqual(state.summary.today, []);
  });
  await test("workshop has no debt, retries are idempotent, and prestige preserves XP", async f => {
    const requestId = randomUUID();
    assert.equal((await call(f, { action: "assemble", requestId })).status, 409);
    seedParts(f, 36);
    const first = await payload(await call(f, { action: "assemble", requestId }));
    assert.equal(first.summary.parts, 24); assert.equal(first.summary.assemblies, 1);
    assert.equal((await payload(await call(f, { action: "assemble", requestId }))).summary.parts, 24);
    for (let i = 0; i < 2; i++) await payload(await call(f, { action: "assemble", requestId: randomUUID() }));
    const final = await payload(await call(f)); assert.equal(final.summary.parts, 0); assert.equal(final.summary.assemblies, 3); assert.equal(final.summary.xp, 1800);
    assert.equal((await call(f, { action: "assemble", requestId: randomUUID() })).status, 409);
  });
  await test("streak spans days, expires after a gap, and never deletes progress", async f => {
    seedParts(f, 4);
    const futureState = await payload(await call(f));
    assert.equal(futureState.summary.streak, 4); assert.equal(futureState.summary.challenges.weeklyXp, 200);
    f.db.sqlite.prepare("INSERT INTO dzn_game_reward_ledger VALUES (?, 'local-player', ?, 'recon', ?, 50, 1, ?)")
      .run(randomUUID(), `future:${randomUUID()}`, randomUUID(), Date.now() + 2 * 86400000);
    assert.equal((await payload(await call(f))).summary.streak, 4);
    f.db.sqlite.exec("UPDATE dzn_game_reward_ledger SET created_at = created_at - 86400000");
    const state = await payload(await call(f)); assert.equal(state.summary.streak, 0); assert.equal(state.summary.parts, 5);
  });
  await test("rapid board creation is limited and only one current board is kept", async f => {
    await payload(await call(f, { action: "start", mode: "recon" }));
    assert.equal((await call(f, { action: "start", mode: "survival" })).status, 429);
    assert.equal(f.db.sqlite.prepare("SELECT COUNT(*) n FROM dzn_game_sessions").get()?.n, 1);
  });

  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('local test'); } }", d1Databases: ["DB"] });
  try {
    const db = await mf.getD1Database("DB");
    await db.exec("CREATE TABLE users (id TEXT PRIMARY KEY); INSERT INTO users VALUES ('local-player');");
    const sql = readFileSync("migrations/0070_games_hub.sql", "utf8").replace(/^--.*$/gm, "");
    for (const statement of sql.split(";").map(value => value.trim()).filter(Boolean)) await db.prepare(statement).run();
    await db.prepare("INSERT INTO dzn_game_sessions VALUES ('local-player', 'game', 'recon', '[]', 'playing', 0, 0, 0)").run();
    const results = await db.batch([
      db.prepare("UPDATE dzn_game_sessions SET status = 'won', version = 1 WHERE user_id = 'local-player' AND version = 0"),
      db.prepare(`INSERT INTO dzn_game_reward_ledger SELECT 'reward', 'local-player', 'day:recon', 'recon', 'game', 50, 1, 0
        WHERE changes() = 1 AND EXISTS (SELECT 1 FROM dzn_game_sessions WHERE user_id = 'local-player' AND version = 1 AND status = 'won') ON CONFLICT(user_id, reward_key) DO NOTHING`),
    ]);
    assert.equal(results[0].meta.changes, 1); assert.equal(results[1].meta.changes, 1);
    const rejected = await db.batch([
      db.prepare("UPDATE dzn_game_sessions SET status = 'won', version = 1 WHERE user_id = 'local-player' AND version = 0"),
      db.prepare(`INSERT INTO dzn_game_reward_ledger SELECT 'rejected', 'local-player', 'next-day:recon', 'recon', 'game', 50, 1, 1
        WHERE changes() = 1 AND EXISTS (SELECT 1 FROM dzn_game_sessions WHERE user_id = 'local-player' AND version = 1 AND status = 'won') ON CONFLICT(user_id, reward_key) DO NOTHING`),
    ]);
    assert.equal(rejected[0].meta.changes, 0); assert.equal(rejected[1].meta.changes, 0);
    assert.equal((await db.prepare("PRAGMA foreign_key_check").all()).results.length, 0);
    passed++; console.log("PASS actual local D1 migration and atomic verified-reward batch");
  } finally { await mf.dispose(); }
  console.log(`${passed} Games Hub checks passed.`);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
