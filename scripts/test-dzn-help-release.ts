import assert from "node:assert/strict";
import { DZN_HELP_APP, releaseDznHelp, type HelpReleaseMode } from "../functions/_lib/dzn-help-release";
import { onRequest } from "../functions/api/owner/discord/release-help";
import type { PagesContext } from "../functions/_lib/types";

const GUILD = "1504922257481531402";
const CMD = "123456789012345678";
const SCOPE = "applications.commands.update";
const scoped = (mode: HelpReleaseMode) => ({
  id: CMD, application_id: DZN_HELP_APP, type: 1, name: "dzn-help",
  description: "Get DZN Network setup and support links privately.",
  ...(mode === "guild" ? { guild_id: GUILD, default_member_permissions: "0" } : { integration_types: [0], contexts: [0] }),
});
type Reply = [number, unknown];
const fixture = (mode: HelpReleaseMode, replies: Reply[], opts?: { appId?: string; clientId?: string; inspectOnly?: boolean }) => {
  const seen: Array<{ url: string; method: string; body: string }> = [];
  const send: typeof fetch = async (input, init) => {
    const url = String(input), method = init?.method ?? "GET", body = String(init?.body ?? "");
    assert.match(url, /^https:\/\/discord\.com\/api\/v10\//);
    assert.equal(init?.redirect, "error");
    seen.push({ url, method, body });
    assert.ok(replies.length, "unexpected provider call");
    const [status, data] = replies.shift()!;
    return Response.json(data, { status });
  };
  return {
    seen, execute: () => releaseDznHelp({
      appId: opts?.appId ?? DZN_HELP_APP, clientId: opts?.clientId ?? DZN_HELP_APP,
      clientSecret: "mock-only-secret", mode, inspectOnly: opts?.inspectOnly, send,
    }),
  };
};
const grant: Reply = [200, { scope: SCOPE, token_type: "Bearer", access_token: "mock-only-bearer" }];

async function main() {
  for (const mode of ["guild", "global"] as const) {
    const expected = scoped(mode);
    const success = fixture(mode, [grant, [200, []], [201, expected], [200, expected]]);
    assert.deepEqual(await success.execute(), { ok: true, changed: true });
    assert.deepEqual(success.seen.map(x => x.method), ["POST", "GET", "POST", "GET"]);
    assert.equal(new URLSearchParams(success.seen[0].body).get("scope"), SCOPE);
    assert.equal(success.seen[1].url.includes("/guilds/" + GUILD), mode === "guild");
    assert.equal(success.seen[3].url, success.seen[1].url + "/" + CMD);
    const registered = JSON.parse(success.seen[2].body);
    assert.equal(registered.name, "dzn-help");
    assert.equal("contexts" in registered, mode === "global");
    assert.doesNotMatch(success.seen[2].body, /mock-only/);
    const inspect = fixture(mode, [grant, [200, [expected]], [200, []]], { inspectOnly: true });
    assert.deepEqual(await inspect.execute(), { ok: true, changed: false });
    assert.deepEqual(inspect.seen.map(x => x.method), ["POST", "GET", "GET"]);
    const inspectConflict = fixture(mode, [grant, [200, []], [200, [{ name: "other", type: 1 }]]], { inspectOnly: true });
    assert.deepEqual(await inspectConflict.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
    assert.deepEqual(inspectConflict.seen.map(x => x.method), ["POST", "GET", "GET"]);
    if (mode === "guild") {
      assert.equal(registered.default_member_permissions, "0");
      const visible = { ...expected, default_member_permissions: null };
      const wrongExisting = fixture(mode, [grant, [200, [visible]]]);
      assert.deepEqual(await wrongExisting.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
      const wrongReadback = fixture(mode, [grant, [200, []], [201, expected], [200, visible]]);
      assert.deepEqual(await wrongReadback.execute(), { ok: false, reason: "NOT_CONFIRMED" });
    }

    const repeat = fixture(mode, [grant, [200, [expected]]]);
    assert.deepEqual(await repeat.execute(), { ok: true, changed: false });
    assert.equal(repeat.seen.length, 2);
    const conflict = fixture(mode, [grant, [200, [{ ...expected, description: "different" }]]]);
    assert.deepEqual(await conflict.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
    assert.equal(conflict.seen.length, 2);
    const uncertain = fixture(mode, [grant, [200, []], [500, { reason: "private-body" }]]);
    assert.deepEqual(await uncertain.execute(), { ok: false, reason: "NOT_CONFIRMED" });
    assert.equal(uncertain.seen.length, 3);
    const wrongApp = fixture(mode, [grant, [200, []], [201, { ...expected, application_id: "wrong" }]]);
    assert.deepEqual(await wrongApp.execute(), { ok: false, reason: "NOT_CONFIRMED" });
    assert.equal(wrongApp.seen.length, 3);
    const wrongCredential = fixture(mode, [], { clientId: "wrong" });
    assert.deepEqual(await wrongCredential.execute(), { ok: false, reason: "CREDENTIAL_MISMATCH" });
    assert.equal(wrongCredential.seen.length, 0);
    const excessScope = fixture(mode, [[200, { scope: SCOPE + " bot", token_type: "Bearer", access_token: "secret" }]]);
    assert.deepEqual(await excessScope.execute(), { ok: false, reason: "CREDENTIAL_MISMATCH" });
    assert.equal(excessScope.seen.length, 1);
  }

  const route = "https://dayz-network.com/api/owner/discord/release-help";
  const invoke = (request: Request, config?: string) => onRequest({
    request, env: { DZN_DISCORD_HELP_RELEASE_MODE: config },
  } as PagesContext);
  assert.equal((await invoke(new Request(route))).status, 404);
  assert.equal((await invoke(new Request(route.replace("dayz-network.com", "dzn-network.pages.dev")), "guild")).status, 404);
  assert.equal((await invoke(new Request(route, { method: "DELETE" }), "guild")).status, 405);
  const unauth = await invoke(new Request(route, { method: "POST" }), "guild");
  assert.equal(unauth.status, 401);
  console.log("Scoped Discord registration: fixed targets, safe reruns, conflict and credential guards passed.");
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
