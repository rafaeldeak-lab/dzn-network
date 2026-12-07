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
  for (const raw of ['{"type":1}', JSON.stringify({ application_id: app, type: 1 })]) {
    const ping = await call(signed(raw));
    assert.equal(ping.status, 200);
    assert.deepEqual(await ping.json(), { type: 1 });
  }
  const response = await call(signed(commandBody + " \n"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json() as { type: number; data: { flags: number; allowed_mentions: unknown; content: string } };
  assert.equal(body.type, 4);
  assert.equal(body.data.flags, 68);
  assert.deepEqual(body.data.allowed_mentions, { parse: [] });
  assert.deepEqual(body.data.content.split("\n").slice(1, 4), [
    "Player Hub (free): <https://dayz-network.com/player>",
    "Set up a DayZ server: <https://dayz-network.com/setup>",
    "Browse servers: <https://dayz-network.com/servers>",
  ]);
  assert.match(body.data.content, /https:\/\/discord\.gg\//);
  assert.doesNotMatch(JSON.stringify(body), /do-not-echo|@everyone|member|123456789012345678/);
  console.log("Discord help: signed PING and private reply pass; invalid requests fail closed.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
