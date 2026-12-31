import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { findPublicDiscordServers, parseServerFinderOptions } from "../functions/_lib/discord-server-finder";
import { handleDiscordHelp } from "../functions/api/discord/interactions";

const command = JSON.parse(readFileSync("docs/discord/dzn-find-command.json", "utf8"));
assert.equal(command.name, "dzn-find");
assert.deepEqual(command.options.map((item: { name: string }) => item.name), ["platform", "mode", "region"]);
assert.deepEqual(parseServerFinderOptions(undefined), {});
assert.deepEqual(parseServerFinderOptions([{ name: "platform", type: 3, value: "Xbox" }]), { platform: "Xbox" });
for (const invalid of [null, {}, [{ name: "url", type: 3, value: "x" }], [{ name: "platform", type: 3, value: "Other" }],
  [{ name: "region", type: 3, value: "x".repeat(33) }], [{ name: "mode", type: 3, value: "survival" }, { name: "mode", type: 3, value: "survival" }]]) {
  assert.equal(parseServerFinderOptions(invalid), null);
}

const fixture = {
  ok: true, access_level: "preview", stale: false,
  servers: [
    { server_name: "North @everyone **one**\u202e", platform: "Xbox", server_type: "survival", public_region_label: "UK" },
    { server_name: "South", platform: "PlayStation", server_type: "deathmatch", public_region_label: "US" },
  ],
};
const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  assert.equal(input, "https://dayz-network.com/api/public/servers");
  assert.equal(init?.method, "GET");
  assert.equal(init?.redirect, "manual");
  assert.equal(new Headers(init?.headers).has("authorization"), false);
  return Response.json(fixture);
}) as typeof fetch;

async function main() {
  const found = await findPublicDiscordServers({ platform: "Xbox", mode: "survival", region: "uk" }, fakeFetch);
  assert.match(found, /`North everyone one`/);
  assert.doesNotMatch(found, /@everyone|South|\*\*one\*\*|\u202e/);
  assert.match(await findPublicDiscordServers({ region: "nowhere" }, fakeFetch), /No public listings match/);
  assert.match(await findPublicDiscordServers({}, (async () => Response.json({ ...fixture, stale: true })) as typeof fetch), /out of date/);
  assert.match(await findPublicDiscordServers({}, (async () => Response.json({ ...fixture, stale: undefined })) as typeof fetch), /out of date/);
  for (const response of [Response.json({ ...fixture, access_level: "full" }), Response.json({ ...fixture, error: "failed" }),
    new Response("x".repeat(512 * 1024 + 1)), new Response("not-json"), new Response("down", { status: 503 }),
    new Response(null, { status: 302, headers: { location: "https://example.invalid/" } })]) {
    assert.match(await findPublicDiscordServers({}, (async () => response) as typeof fetch), /temporarily unavailable/);
  }
  assert.match(await findPublicDiscordServers({}, (async () => { throw new Error("timeout"); }) as typeof fetch), /temporarily unavailable/);

  const app = "123456789012345678";
  const key = generateKeyPairSync("ed25519");
  const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  const raw = JSON.stringify({ application_id: app, type: 2, data: { name: "dzn-find", type: 1, options: [{ name: "platform", type: 3, value: "Xbox" }] } });
  const ts = String(Math.floor(Date.now() / 1000));
  const signed = () => new Request("https://example.test/api/discord/interactions", { method: "POST", headers: {
    "x-signature-timestamp": ts, "x-signature-ed25519": sign(null, Buffer.from(ts + raw), key.privateKey).toString("hex"),
  }, body: raw });
  const reply = await handleDiscordHelp(signed(), app, publicKey, fakeFetch);
  assert.equal(reply.status, 200);
  const body = await reply.json() as { data: { flags: number; content: string; allowed_mentions: unknown } };
  assert.equal(body.data.flags, 68);
  assert.deepEqual(body.data.allowed_mentions, { parse: [] });
  assert.match(body.data.content, /`North everyone one`/);
  assert.doesNotMatch(body.data.content, /South/);
  let invoked = false;
  const unsigned = await handleDiscordHelp(new Request("https://example.test", { method: "POST", body: raw }), app, publicKey,
    (async () => { invoked = true; throw new Error("must not call"); }) as typeof fetch);
  assert.equal(unsigned.status, 401);
  assert.equal(invoked, false);
  console.log("Discord server finder: public-data filtering, signed private response, failures and bounds passed.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
