import { DZN_HELP_APP, releaseDznHelp, removeDznHelpPilot } from "../../../_lib/dzn-help-release";
import { requirePlatformOwner } from "../../../_lib/platform-owner";
import type { PagesFunction } from "../../../_lib/types";

const headers = {
  "cache-control": "private, no-store",
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  // Native form POSTs need a non-null Origin for the same-origin CSRF check.
  "referrer-policy": "same-origin",
};
const origin = "https://dayz-network.com";
const path = "/api/owner/discord/release-help";

export const onRequest: PagesFunction = async ({ request, env }) => {
  const configured = env.DZN_DISCORD_HELP_RELEASE_MODE;
  const url = new URL(request.url);
  if (url.origin !== origin || url.pathname !== path || (configured !== "guild" && configured !== "global" && configured !== "cleanup")) {
    return new Response(null, { status: 404, headers });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...headers, allow: "GET, POST" } });
  }
  const auth = await requirePlatformOwner(env, request, { mode: request.method === "GET" ? "page" : "api" });
  if (!auth.ok) return auth.response;
  if (env.DZN_DISCORD_INTERACTIONS_APP_ID !== DZN_HELP_APP || !/^[0-9a-f]{64}$/i.test(env.DZN_DISCORD_INTERACTIONS_PUBLIC_KEY ?? "")) {
    return page("Interactions are not configured for the official app.", 503);
  }
  const label = configured === "guild" ? "Register /dzn-help for the DZN Network Discord only" :
    configured === "global" ? "Register /dzn-help for all servers with the official app" :
    "Remove the old DZN-only test command";
  if (request.method === "GET") {
    if (configured === "cleanup") return page(`<p>Only the verified DZN test command is removed. The global help command is checked before and after.</p>
    <form method="post" action="${path}"><button name="confirm" value="release-cleanup">${label}</button></form>`, 200);
    return page(`<p>This does not post a message, change any plan or edit other commands.</p>
    <form method="post" action="${path}"><button name="confirm" value="inspect">Check existing commands without changing anything</button> <button name="confirm" value="release-${configured}">${label}</button></form>`, 200);
  }
  // The browser controls Origin. Size is enforced on the stream, not inferred
  // from Content-Length, which may be absent on HTTP/2.
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (request.headers.get("origin") !== origin || mediaType !== "application/x-www-form-urlencoded") {
    return page("Registration not confirmed.", 403);
  }
  const payload = await readConfirmation(request, ("confirm=release-" + configured).length);
  const inspectOnly = payload === "confirm=inspect";
  if (configured === "cleanup" && inspectOnly) return page("Cleanup not confirmed.", 403);
  if (!inspectOnly && payload !== "confirm=release-" + configured) return page("Registration not confirmed.", 403);

  const result = configured === "cleanup" ? await removeDznHelpPilot({
    appId: env.DZN_DISCORD_INTERACTIONS_APP_ID,
    clientId: env.DISCORD_CLIENT_ID,
    clientSecret: env.DISCORD_CLIENT_SECRET,
  }) : await releaseDznHelp({
    appId: env.DZN_DISCORD_INTERACTIONS_APP_ID,
    clientId: env.DISCORD_CLIENT_ID,
    clientSecret: env.DISCORD_CLIENT_SECRET,
    mode: configured,
    inspectOnly,
  });
  // Only fixed outcomes are recorded, never request bodies, account information, or credentials.
  console.info("DZN help registration", { scope: configured, outcome: result.ok ? (result.changed ? (configured === "cleanup" ? "removed" : "created") : "already_verified") : result.reason });
  if (!result.ok) return page(`Not verified: ${result.reason}. No automatic retry.`, result.reason === "COMMAND_CONFLICT" ? 409 : 502);
  if (configured === "cleanup") return page(result.changed ? "Discord confirmed the test command was removed and the global command remains." : "The test command is already absent and the global command remains.", 200);
  if (inspectOnly && result.commandIds) return page(`Discord command lists checked. No conflicting commands found in the checked scopes. Nothing changed.
    <p>Guild command ID: ${result.commandIds.guild ?? "none"}</p><p>Global command ID: ${result.commandIds.global ?? "none"}</p>`, 200);
  return page(result.changed ? "Discord confirmed the new help command." : "Discord confirmed the existing help command.", 200);
};

function page(status: string, code: number) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>DZN command release</title></head><body><main><h1>DZN command release</h1>${status}</main></body></html>`, { status: code, headers });
}

async function readConfirmation(request: Request, maxBytes: number): Promise<string | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const body = new Uint8Array(maxBytes);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > maxBytes) {
        await reader.cancel();
        return null;
      }
      body.set(value, offset);
      offset += value.byteLength;
    }
    if (declared !== null && Number(declared) !== offset) return null;
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body.subarray(0, offset));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
