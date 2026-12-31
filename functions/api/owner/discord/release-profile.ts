import { releaseDznProfile } from "../../../_lib/dzn-profile-release";
import { requirePlatformOwner } from "../../../_lib/platform-owner";
import type { Env, PagesFunction } from "../../../_lib/types";

const origin = "https://dayz-network.com";
const path = "/api/owner/discord/release-profile";
const headers = {
  "cache-control": "private, no-store", "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff", "referrer-policy": "same-origin",
};

export const onRequest: PagesFunction = async ({ request, env }) => {
  const configured = env as Env & { DZN_DISCORD_PROFILE_RELEASE_ENABLED?: string };
  const url = new URL(request.url);
  if (url.origin !== origin || url.pathname !== path || configured.DZN_DISCORD_PROFILE_RELEASE_ENABLED !== "true") return new Response(null, { status: 404, headers });
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, allow: "GET, POST" } });
  const auth = await requirePlatformOwner(env, request, { mode: request.method === "GET" ? "page" : "api" });
  if (!auth.ok) return auth.response;
  if (!/^[0-9a-f]{64}$/i.test(env.DZN_DISCORD_INTERACTIONS_PUBLIC_KEY ?? "")) return page("Discord interaction verification is not configured.", 503);
  if (request.method === "GET") return page(`<p>Checks preserve the existing DZN help, finder and stats commands. Registration creates only the profile command.</p>
    <form method="post" action="${path}"><button name="confirm" value="inspect">Inspect commands</button>
    <button name="confirm" value="release">Register player profiles</button></form>`, 200);
  if (request.headers.get("origin") !== origin || request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/x-www-form-urlencoded") {
    return page("Registration not confirmed.", 403);
  }
  const payload = await readBody(request);
  if (payload !== "confirm=inspect" && payload !== "confirm=release") return page("Registration not confirmed.", 403);
  const result = await releaseDznProfile({ appId: env.DZN_DISCORD_INTERACTIONS_APP_ID, clientId: env.DISCORD_CLIENT_ID,
    clientSecret: env.DISCORD_CLIENT_SECRET, db: env.DB, inspectOnly: payload === "confirm=inspect" });
  if (!result.ok) return page(`Not verified: ${result.reason}. No automatic retry.`, result.reason === "COMMAND_CONFLICT" || result.reason === "RELEASE_LOCKED" ? 409 : 502);
  return page(payload === "confirm=inspect" ? (result.commandId ? "The existing profile command was verified; nothing changed." : "No profile command exists; nothing changed.") :
    result.changed ? "Discord confirmed the profile command and the existing stats, finder and help commands." : "Discord confirmed the existing profile, stats, finder and help commands.", 200);
};

function page(message: string, status: number) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>DZN player profile release</title></head><body><main><h1>DZN player profile release</h1>${message}</main></body></html>`, { status, headers });
}

async function readBody(request: Request) {
  const max = 32;
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(max);
  let offset = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (offset + part.value.length > max) { await reader.cancel(); return null; }
      bytes.set(part.value, offset); offset += part.value.length;
    }
    if (declared !== null && Number(declared) !== offset) return null;
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, offset));
  } catch { return null; } finally { reader.releaseLock(); }
}
