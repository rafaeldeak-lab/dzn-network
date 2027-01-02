import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { handleDiscordHelp } from "../functions/api/discord/interactions";

const command = JSON.parse(readFileSync("docs/discord/dzn-help-command.json", "utf8"));
assert.deepEqual(command, {
  name: "dzn-help", type: 1, description: "Get DZN Network setup and support links privately.",
  integration_types: [0], contexts: [0],
});
const app = "123456789012345678";
const url = "https://example.test/api/discord/interactions";
const key = generateKeyPairSync("ed25519");
const wrongKey = generateKeyPairSync("ed25519");
const publicKey = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const commandBody = JSON.stringify({
  application_id: app, type: 2, data: { name: command.name, type: command.type },
  token: "do-not-echo", member: { nick: "@everyone" },
});
const signed = (raw: string, age = 0, k = key, body = raw) => {
  const ts = String(Math.floor(Date.now() / 1000) - age);
  return new Request(url, {
    method: "POST",
    headers: {
      "x-signature-timestamp": ts,
      "x-signature-ed25519": sign(null, Buffer.from(ts + raw), k.privateKey).toString("hex"),
    },
    body,
  });
};

async function main() {
  const call = (req: Request) => handleDiscordHelp(req, app, publicKey);
  const method = await call(new Request(url));
  assert.equal(method.status, 405);
  assert.equal(method.headers.get("allow"), "POST");
  assert.equal((await handleDiscordHelp(signed(commandBody))).status, 503);
  assert.equal((await call(new Request(url, { method: "POST", body: commandBody }))).status, 401);
  assert.equal((await call(signed(commandBody, 0, wrongKey))).status, 401);
  assert.equal((await call(signed(commandBody, 301))).status, 401);
  assert.equal((await call(signed(commandBody, -301))).status, 401);
  assert.equal((await call(signed(commandBody, 0, key, commandBody + " "))).status, 401);
  assert.equal((await call(signed(JSON.stringify({ application_id: "123456789012345679", type: 1 })))).status, 401);
  assert.equal((await call(signed('{"type":2,"data":{"name":"dzn-help","type":1}}'))).status, 401);
  assert.equal((await call(signed("x".repeat(65537)))).status, 413);
  assert.equal((await call(signed("not JSON"))).status, 400);
  assert.equal((await call(signed(commandBody.replace("dzn-help", "unknown")))).status, 400);
  assert.equal((await call(signed(commandBody.replace('"type":2', '"type":3')))).status, 400);
  const syncIds: string[] = [];
  const memberBody = JSON.stringify({ application_id: app, type: 2, guild_id: "1504922257481531402",
    data: { name: "dzn-help", type: 1 }, member: { user: { id: "123456789012345679" } } });
  const checked = (req: Request) => handleDiscordHelp(req, app, publicKey, undefined, (id) => { syncIds.push(id); });
  assert.equal((await checked(signed(memberBody, 0, wrongKey))).status, 401);
  assert.equal((await checked(signed(memberBody.replace("1504922257481531402", "123456789012345670")))).status, 200);
  assert.equal((await checked(signed(memberBody.replace("dzn-help", "unknown")))).status, 400);
  assert.deepEqual(syncIds, []);
  assert.equal((await checked(signed(memberBody))).status, 200);
  assert.deepEqual(syncIds, ["123456789012345679"]);
  for (const raw of ['{"type":1}', JSON.stringify({ application_id: app, type: 1 })]) {
    const ping = await call(signed(raw));
    assert.equal(ping.status, 200);
    assert.deepEqual(await ping.json(), { type: 1 });
  }
  const response = await call(signed(commandBody + " \n"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json() as { type: number; data: { flags: number; allowed_mentions: unknown; content: string; components: { type: number; components: { type: number; custom_id: string; label: string }[] }[] } };
  assert.equal(body.type, 4);
  assert.equal(body.data.flags, 68);
  assert.deepEqual(body.data.allowed_mentions, { parse: [] });
  assert.deepEqual(body.data.content.split("\n").slice(1, 4), [
    "Player Hub (free): <https://dayz-network.com/player>",
    "Set up a DayZ server: <https://dayz-network.com/setup>",
    "Browse servers: <https://dayz-network.com/servers>",
  ]);
  assert.match(body.data.content, /https:\/\/discord\.gg\//);
  assert.equal(body.data.components.length, 2);
  assert.equal(body.data.components[1].components[0].custom_id, "dzn-account:status");
  assert.equal(body.data.components[0].type, 1);
  assert.deepEqual(body.data.components[0].components.map((button) => button.custom_id), [
    "dzn-guide:home", "dzn-guide:players", "dzn-guide:owners", "dzn-guide:events", "dzn-guide:faq",
  ]);
  assert.ok(body.data.components[0].components.every((button) => button.type === 2));
  assert.doesNotMatch(JSON.stringify(body), /do-not-echo|@everyone|member|123456789012345678/);
  for (const [page, expected] of [["home", /DZN Network help/], ["players", /\/dzn-find/],
    ["owners", /dayz-network\.com\/setup/], ["events", /\/dzn-events/], ["faq", /Common questions/]] as const) {
    const raw = JSON.stringify({ application_id: app, type: 3, data: { component_type: 2, custom_id: `dzn-guide:${page}` },
      token: "do-not-echo", member: { nick: "@everyone" } });
    const result = await call(signed(raw));
    assert.equal(result.status, 200);
    const update = await result.json() as { type: number; data: { content: string; allowed_mentions: unknown; flags?: number; components: unknown[] } };
    assert.equal(update.type, 7);
    assert.match(update.data.content, expected);
    if (page === "faq") {
      assert.match(update.data.content, /How do I advertise my server\?/);
      assert.match(update.data.content, /https:\/\/dayz-network\.com\/dashboard/);
      assert.match(update.data.content, /https:\/\/dayz-network\.com\/pricing/);
    }
    assert.ok(update.data.content.length < 2000);
    assert.equal(update.data.flags, undefined, "message update must preserve existing private visibility");
    assert.deepEqual(update.data.allowed_mentions, { parse: [] });
    assert.equal(update.data.components.length, 2);
    assert.doesNotMatch(JSON.stringify(update), /do-not-echo|@everyone|123456789012345678/);
    assert.equal((await call(signed(raw, 0, wrongKey))).status, 401);
  }
  for (const data of [{ component_type: 2, custom_id: "dzn-guide:__proto__" }, { component_type: 2, custom_id: "dzn-guide:missing" },
    { component_type: 3, custom_id: "dzn-guide:players" }, { component_type: 2, custom_id: "other:players" },
    { component_type: 2, custom_id: null }]) {
    const raw = JSON.stringify({ application_id: app, type: 3, data });
    assert.equal((await call(signed(raw))).status, 400);
  }
  console.log("Discord help: signed PING and private reply pass; invalid requests fail closed.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
