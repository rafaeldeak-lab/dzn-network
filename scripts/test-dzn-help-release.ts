import proCommand from "../docs/discord/dzn-pro-command.json";
import assert from "node:assert/strict";
import { DZN_HELP_APP, releaseDznHelp, removeDznHelpPilot, type HelpReleaseMode } from "../functions/_lib/dzn-help-release";
import { onRequest } from "../functions/api/owner/discord/release-help";
import type { Env, PagesContext } from "../functions/_lib/types";
import finderCommand from "../docs/discord/dzn-find-command.json";
import statsCommand from "../docs/discord/dzn-stats-command.json";
import profileCommand from "../docs/discord/dzn-profile-command.json";
import eventsCommand from "../docs/discord/dzn-events-command.json";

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
    assert.equal(init?.redirect, "manual");
    seen.push({ url, method, body });
    assert.ok(replies.length, "unexpected provider call");
    const [status, data] = replies.shift()!;
    return Response.json(data, { status, ...(status >= 300 && status < 400 ? { headers: { location: "https://redirect.invalid/" } } : {}) });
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
  const expectedGuild = scoped("guild");
  const finder = { ...finderCommand, id: "123456789012345679", application_id: DZN_HELP_APP };
  const stats = { ...statsCommand, id: "123456789012345681", application_id: DZN_HELP_APP };
  const profile = { ...profileCommand, id: "123456789012345682", application_id: DZN_HELP_APP };
  const events = { ...eventsCommand, id: "123456789012345683", application_id: DZN_HELP_APP };
  const pro = { ...proCommand, id: "123456789012345684", application_id: DZN_HELP_APP };
  assert.equal((await fixture("global", [grant, [200, [finder, scoped("global"), stats, profile, events, pro]], [200, []]], { inspectOnly: true }).execute()).ok, true);
  assert.deepEqual(await fixture("global", [grant, [200, [finder, scoped("global"), stats, profile, events, { ...pro, description: "wrong" }]], [200, []]], { inspectOnly: true }).execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  assert.equal((await fixture("global", [grant, [200, [finder, scoped("global"), stats, profile, events]], [200, []]], { inspectOnly: true }).execute()).ok, true);
  assert.deepEqual(await fixture("global", [grant, [200, [finder, scoped("global"), stats, profile, { ...events, description: "wrong" }]], [200, []]], { inspectOnly: true }).execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  assert.equal((await fixture("global", [grant, [200, [finder, scoped("global"), stats, profile]], [200, []]], { inspectOnly: true }).execute()).ok, true);
  assert.deepEqual(await fixture("global", [grant, [200, [finder, scoped("global"), stats, { ...profile, description: "wrong" }]], [200, []]], { inspectOnly: true }).execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  const all = fixture("global", [grant, [200, [finder, scoped("global"), stats]], [200, []]], { inspectOnly: true });
  assert.equal((await all.execute()).ok, true);
  const unknownStats = fixture("global", [grant, [200, [finder, scoped("global"), { ...stats, description: "wrong" }]], [200, []]], { inspectOnly: true });
  assert.deepEqual(await unknownStats.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  const both = fixture("global", [grant, [200, [finder, scoped("global")]], [200, []]], { inspectOnly: true });
  assert.deepEqual(await both.execute(), { ok: true, changed: false, commandIds: { guild: null, global: CMD } });
  const altered = { ...finder, options: finder.options.map((option, index) => index === 0 ? { ...option, name: "wrong" } : option) };
  for (const global of [[finder, finder, scoped("global")], [altered, scoped("global")], [{ ...finder, default_member_permissions: "0" }]]) {
    const rejected = fixture("global", [grant, [200, global], [200, []]], { inspectOnly: true });
    assert.deepEqual(await rejected.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  }
  const finderInPilot = fixture("global", [grant, [200, [scoped("global")]], [200, [finder]]], { inspectOnly: true });
  assert.deepEqual(await finderInPilot.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  for (const status of [301, 302, 307, 308]) {
    const redirect: Reply = [status, expectedGuild];
    for (const [prefix, inspectOnly, reason] of [
      [[], false, "PROVIDER_UNAVAILABLE"],
      [[grant], false, "PROVIDER_UNAVAILABLE"],
      [[grant, [200, []]], true, "PROVIDER_UNAVAILABLE"],
      [[grant, [200, []]], false, "NOT_CONFIRMED"],
      [[grant, [200, []], [201, expectedGuild]], false, "NOT_CONFIRMED"],
    ] as [Reply[], boolean, string][]) {
      const flow = fixture("guild", [...prefix, redirect], { inspectOnly });
      assert.deepEqual(await flow.execute(), { ok: false, reason });
      assert.equal(flow.seen.length, prefix.length + 1, "no redirect may trigger a follow-up or replacement");
    }
  }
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
    assert.deepEqual(await inspect.execute(), { ok: true, changed: false, commandIds: {
      guild: mode === "guild" ? CMD : null, global: mode === "global" ? CMD : null,
    } });
    assert.deepEqual(inspect.seen.map(x => x.method), ["POST", "GET", "GET"]);
    const duplicate = fixture(mode, [grant, [200, [expected, expected]], [200, []]], { inspectOnly: true });
    assert.deepEqual(await duplicate.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
    const malformedId = fixture(mode, [grant, [200, [{ ...expected, id: "<script>" }]], [200, []]], { inspectOnly: true });
    assert.deepEqual(await malformedId.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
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

  // A global command must remain available to ordinary guild members. The
  // admin-only permission default belongs only to the private guild pilot.
  const publicCommand = scoped("global");
  for (const default_member_permissions of ["0", "32"]) {
    const restricted = { ...publicCommand, default_member_permissions };
    const inspect = fixture("global", [grant, [200, [restricted]], [200, []]], { inspectOnly: true });
    assert.deepEqual(await inspect.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
    assert.deepEqual(inspect.seen.map(x => x.method), ["POST", "GET", "GET"]);
    const existing = fixture("global", [grant, [200, [restricted]]]);
    assert.deepEqual(await existing.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
    assert.deepEqual(existing.seen.map(x => x.method), ["POST", "GET"]);
    const created = fixture("global", [grant, [200, []], [201, restricted]]);
    assert.deepEqual(await created.execute(), { ok: false, reason: "NOT_CONFIRMED" });
    assert.deepEqual(created.seen.map(x => x.method), ["POST", "GET", "POST"]);
    const readback = fixture("global", [grant, [200, []], [201, publicCommand], [200, restricted]]);
    assert.deepEqual(await readback.execute(), { ok: false, reason: "NOT_CONFIRMED" });
    assert.deepEqual(readback.seen.map(x => x.method), ["POST", "GET", "POST", "GET"]);
  }
  const explicitPublic = { ...publicCommand, default_member_permissions: null };
  const nullDefault = fixture("global", [grant, [200, []], [201, explicitPublic], [200, explicitPublic]]);
  assert.deepEqual(await nullDefault.execute(), { ok: true, changed: true });
  const bothScopes = fixture("guild", [grant, [200, [expectedGuild]], [200, [publicCommand]]], { inspectOnly: true });
  assert.deepEqual(await bothScopes.execute(), { ok: true, changed: false, commandIds: { guild: CMD, global: CMD } });

  const pilotId = "1580344959456903248", globalId = "1582393425624436867";
  const pilot = { ...expectedGuild, id: pilotId }, global = { ...publicCommand, id: globalId };
  const cleanup = (replies: Reply[]) => {
    const seen: Array<{ url: string; method: string }> = [];
    const send: typeof fetch = async (input, init) => {
      assert.equal(init?.redirect, "manual");
      seen.push({ url: String(input), method: init?.method ?? "GET" });
      assert.ok(replies.length, "unexpected cleanup request");
      const [status, value] = replies.shift()!;
      return status === 204 ? new Response(null, { status }) : Response.json(value, { status });
    };
    return { seen, execute: () => removeDznHelpPilot({ appId: DZN_HELP_APP, clientId: DZN_HELP_APP, clientSecret: "mock", send }) };
  };
  const clean = cleanup([grant, [200, global], [200, pilot], [204, null], [404, {}], [200, global]]);
  assert.deepEqual(await clean.execute(), { ok: true, changed: true });
  assert.deepEqual(clean.seen.map(x => x.method), ["POST", "GET", "GET", "DELETE", "GET", "GET"]);
  assert.ok(clean.seen[3].url.endsWith(`/guilds/${GUILD}/commands/${pilotId}`));
  for (const badGlobal of [{ ...global, id: CMD }, { ...global, default_member_permissions: "0" }]) {
    const invalid = cleanup([grant, [200, badGlobal]]);
    assert.deepEqual(await invalid.execute(), { ok: false, reason: "NOT_CONFIRMED" });
    assert.equal(invalid.seen.some(x => x.method === "DELETE"), false);
  }
  const badPilot = cleanup([grant, [200, global], [200, { ...pilot, id: CMD }]]);
  assert.deepEqual(await badPilot.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  assert.equal(badPilot.seen.some(x => x.method === "DELETE"), false);
  const redirected = cleanup([grant, [302, {}]]);
  assert.deepEqual(await redirected.execute(), { ok: false, reason: "NOT_CONFIRMED" });
  assert.equal(redirected.seen.some(x => x.method === "DELETE"), false);
  const already = cleanup([grant, [200, global], [404, {}]]);
  assert.deepEqual(await already.execute(), { ok: true, changed: false });
  const unverified = cleanup([grant, [200, global], [200, pilot], [204, null], [404, {}], [404, {}]]);
  assert.deepEqual(await unverified.execute(), { ok: false, reason: "NOT_CONFIRMED" });

  const route = "https://dayz-network.com/api/owner/discord/release-help";
  const invoke = (request: Request, config?: string) => onRequest({
    request, env: { DZN_DISCORD_HELP_RELEASE_MODE: config },
  } as PagesContext);
  assert.equal((await invoke(new Request(route))).status, 404);
  assert.equal((await invoke(new Request(route.replace("dayz-network.com", "dzn-network.pages.dev")), "guild")).status, 404);
  assert.equal((await invoke(new Request(route, { method: "DELETE" }), "guild")).status, 405);
  const unauth = await invoke(new Request(route, { method: "POST" }), "guild");
  assert.equal(unauth.status, 401);
  // Exercise the actual route, including real owner authorization, against fake
  // session storage and a Discord transport that cannot make any real request.
  const browserOwner = "123456789012345670";
  const ownerGet = await onRequest({
    request: new Request(route, { headers: { cookie: "dzn_session=mock-browser-session" } }),
    params: {}, data: {}, waitUntil: () => {}, next: async () => new Response(),
    env: {
      DZN_DISCORD_HELP_RELEASE_MODE: "guild", DZN_PLATFORM_OWNER_DISCORD_IDS: browserOwner,
      DZN_DISCORD_INTERACTIONS_APP_ID: DZN_HELP_APP, DZN_DISCORD_INTERACTIONS_PUBLIC_KEY: "a".repeat(64),
      SESSION_SECRET: "mock-only-session-key",
      DB: { prepare: () => ({ bind: () => ({ first: async () => ({
        id: "mock-user", discord_id: browserOwner, username: "mock", avatar: null,
      }) }) }) } as unknown as Env["DB"],
    },
  } as PagesContext);
  assert.equal(ownerGet.status, 200);
  // Native form submissions need a real same-origin Origin header for the CSRF guard.
  assert.equal(ownerGet.headers.get("referrer-policy"), "same-origin");
  const post = (body: string, overrides: Record<string, string> = {}, member = browserOwner, config = "guild") => {
    const request = new Request(route, {
      method: "POST", body, headers: {
        cookie: "dzn_session=mock-browser-session",
        origin: "https://dayz-network.com",
        "content-type": "application/x-www-form-urlencoded",
        ...overrides,
      },
    });
    return { request, invoke: () => onRequest({
      request, params: {}, data: {}, waitUntil: () => {}, next: async () => new Response(),
      env: {
        DZN_DISCORD_HELP_RELEASE_MODE: config, DZN_PLATFORM_OWNER_DISCORD_IDS: browserOwner,
        DZN_DISCORD_INTERACTIONS_APP_ID: DZN_HELP_APP, DZN_DISCORD_INTERACTIONS_PUBLIC_KEY: "a".repeat(64),
        DISCORD_CLIENT_ID: DZN_HELP_APP, DISCORD_CLIENT_SECRET: "mock-only-secret",
        SESSION_SECRET: "mock-only-session-key",
        DB: { prepare: () => ({ bind: () => ({ first: async () => ({
          id: "mock-user", discord_id: member, username: "mock", avatar: null,
        }) }) }) } as unknown as Env["DB"],
      },
    }) };
  };
  const actualFetch = globalThis.fetch;
  const requests: string[] = [];
  const inspectWithNoLength = post("confirm=inspect");
  assert.equal(inspectWithNoLength.request.headers.get("content-length"), null);
  try {
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      assert.match(url, /^https:\/\/discord\.com\/api\/v10\//);
      requests.push((init?.method ?? "GET") + " " + url);
      return url.endsWith("/oauth2/token") ? Response.json(grant[1]) :
        Response.json(url.includes("/guilds/" + GUILD + "/commands") ? [expectedGuild] : []);
    };
    const inspected = await inspectWithNoLength.invoke();
    assert.equal(inspected.status, 200);
    const inspectionText = await inspected.text();
    assert.match(inspectionText, /Nothing changed/);
    assert.match(inspectionText, new RegExp(`Guild command ID: ${CMD}`));
    assert.match(inspectionText, /Global command ID: none/);
    assert.doesNotMatch(inspectionText, /mock-only/);
    assert.equal((await post("confirm=inspect", { "content-length": "15" }).invoke()).status, 200);
    const n = requests.length;
    assert.equal(n, 6);
    assert.ok(requests.every(x => x.endsWith("/oauth2/token") || x.startsWith("GET ")));
    for (const bad of [
      post("confirm=inspect", { origin: "null" }),
      post("confirm=inspect", { origin: "https://other.example" }),
      post("confirm=inspect", { "content-type": "application/x-www-form-urlencodedevil" }),
      post("confirm=inspect", { "content-length": "999" }),
      post("confirm=inspect", { "content-length": "1" }),
      post("confirm=inspect&extra=" + "x".repeat(1024)),
      post("\uFEFFconfirm=inspect"),
      post("confirm=release-global"),
      post("confirm=inspect", {}, "123456789012345671"),
    ]) assert.equal((await bad.invoke()).status, 403);
    assert.equal(requests.length, n);
    assert.equal((await post("confirm=inspect", {}, browserOwner, "cleanup").invoke()).status, 403);
    assert.equal((await post("confirm=release-cleanup", { origin: "https://other.example" }, browserOwner, "cleanup").invoke()).status, 403);
    assert.equal((await post("confirm=release-cleanup", {}, "123456789012345671", "cleanup").invoke()).status, 403);
    assert.equal(requests.length, n);
    const sequence: Reply[] = [grant, [200, global], [200, pilot], [204, null], [404, {}], [200, global]];
    globalThis.fetch = async (input, init) => {
      assert.match(String(input), /^https:\/\/discord\.com\/api\/v10\//);
      assert.equal(init?.redirect, "manual");
      assert.ok(sequence.length);
      const [status, value] = sequence.shift()!;
      return status === 204 ? new Response(null, { status }) : Response.json(value, { status });
    };
    const removed = await post("confirm=release-cleanup", {}, browserOwner, "cleanup").invoke();
    assert.equal(removed.status, 200);
    assert.match(await removed.text(), /test command was removed and the global command remains/);
    assert.equal(sequence.length, 0);
  } finally {
    globalThis.fetch = actualFetch;
  }

  console.log("Scoped Discord registration: fixed targets, safe reruns, conflict and credential guards passed.");
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
