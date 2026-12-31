import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { getDiscordNetworkStats, parseDiscordNetworkStats } from "../functions/_lib/discord-network-stats";
import { handleDiscordHelp } from "../functions/api/discord/interactions";

const now = Date.now();
const stamp = new Date(now - 1000).toISOString();
const data = { access_level: "preview", loggedIn: false, previewMode: true, is_locked: true, source: "live", hasAdmData: true,
  lastSuccessfulAdmImportAt: stamp, totals: { statsActiveServers: 2, killsTracked: 1234, totalEventsTracked: 5678 },
  players: [{ name: "PRIVATE-PLAYER" }] };
const row = (payload: unknown = data, generated = stamp) => ({ payload_json: JSON.stringify(payload), generated_at: generated });
assert.equal(parseDiscordNetworkStats(row(), now)?.kills, 1234);
for (const invalid of [
  row({ ...data, loggedIn: true }), row({ ...data, access_level: "full" }), row({ ...data, stale: true }), row({ ...data, error: "failed" }),
  row({ ...data, totals: { ...data.totals, killsTracked: -1 } }), row({ ...data, lastSuccessfulAdmImportAt: "bad" }),
  row(data, new Date(now - 86400001).toISOString()), row(data, new Date(now + 1000).toISOString()),
  { payload_json: "{broken", generated_at: stamp }, { payload_json: "x".repeat(524289), generated_at: stamp },
]) assert.equal(parseDiscordNetworkStats(invalid, now), null);

let reservations = 0, reads = 0;
let allow = true;
const db = { prepare(sql: string) { return { bind(...values: unknown[]) { return { async first() {
  if (sql.startsWith("UPDATE")) { reservations++; return allow ? { id: 1 } : null; }
  reads++; assert.deepEqual(values, ["home-stats:preview", "preview"]); return row();
} }; } }; } } as unknown as D1Database;
async function main() {
const reply = await getDiscordNetworkStats(db, now);
assert.match(reply, /Kills tracked \(all time\): 1,234/);
assert.match(reply, /not personal statistics/);
assert.doesNotMatch(reply, /PRIVATE-PLAYER/);
assert.equal(reservations, 1); assert.equal(reads, 1);
allow = false;
assert.match(await getDiscordNetworkStats(db, now), /busy/);
assert.equal(reads, 1, "exhausted budget must not read the snapshot");
assert.match(await getDiscordNetworkStats(undefined, now), /unavailable/);

allow = true;
const app = "123456789012345678";
const key = generateKeyPairSync("ed25519");
const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
function signed(options?: unknown) {
  const raw = JSON.stringify({ application_id: app, type: 2, data: { name: "dzn-stats", type: 1, ...(options === undefined ? {} : { options }) } });
  const ts = String(Math.floor(Date.now() / 1000));
  return new Request("https://example.test/api/discord/interactions", { method: "POST", headers: {
    "x-signature-timestamp": ts, "x-signature-ed25519": sign(null, Buffer.from(ts + raw), key.privateKey).toString("hex"),
  }, body: raw });
}
const response = await handleDiscordHelp(signed(), app, publicKey, db);
assert.equal(response.status, 200);
const body = await response.json() as { data: { flags: number; content: string; allowed_mentions: unknown } };
assert.equal(body.data.flags, 68); assert.deepEqual(body.data.allowed_mentions, { parse: [] });
assert.match(body.data.content, /network statistics/); assert.doesNotMatch(body.data.content, /PRIVATE-PLAYER/);
const before = reservations;
assert.equal((await handleDiscordHelp(signed([{ name: "player", type: 3, value: "x" }]), app, publicKey, db)).status, 400);
assert.equal(reservations, before);
assert.equal((await handleDiscordHelp(new Request("https://example.test", { method: "POST", body: "{}" }), app, publicKey, db)).status, 401);
assert.equal(reservations, before);
console.log("Discord network statistics: public-only, freshness, shared budget and signed private response passed.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
