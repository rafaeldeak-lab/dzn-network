import { json, methodNotAllowed } from "../../_lib/http";
import { isPlatformOwnerDiscordId } from "../../_lib/platform-owner";
import { boundedJson, consumerAuthorized, ownerAuthorizationEnabled, unavailable, validAuthorizationId } from "../../_lib/autopilot-owner-authorization";
import type { PagesFunction } from "../../_lib/types";

// Discovery is not consumption or permission to publish. The runner must
// separately consume the exact decision and enforce its own release gates.
export const onRequest: PagesFunction = async ({ env, request }) => {
  if (request.method !== "POST") return methodNotAllowed();
  if (!ownerAuthorizationEnabled(env)) return unavailable();
  if (!consumerAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, { status: 401 });
  let input: unknown;
  try { input = await boundedJson(request, 512); } catch { return json({ ok: false, error: "invalid request" }, { status: 400 }); }
  if (!input || typeof input !== "object" || Array.isArray(input)) return json({ ok: false, error: "invalid request" }, { status: 400 });
  const value = input as Record<string, unknown>;
  if (Object.keys(value).sort().join(",") !== "baseSha,headSha" || typeof value.baseSha !== "string"
    || typeof value.headSha !== "string" || !/^[a-f0-9]{40}$/.test(value.baseSha)
    || !/^[a-f0-9]{40}$/.test(value.headSha) || value.baseSha === value.headSha) {
    return json({ ok: false, error: "invalid request" }, { status: 400 });
  }
  try {
    const now = new Date().toISOString();
    const rows = await env.DB.prepare(`SELECT id, owner_discord_id, pull_request_number, base_sha, head_sha, created_at, expires_at
      FROM autopilot_owner_authorizations WHERE state = 'authorized' AND base_sha = ? AND head_sha = ? AND expires_at > ? LIMIT 2`)
      .bind(value.baseSha, value.headSha, now).all();
    if (!rows.success || !Array.isArray(rows.results) || rows.results.length > 1) return unavailable();
    const headers = { "cache-control": "private, no-store" };
    if (rows.results.length === 0) return json({ ok: true, decision: null }, { headers });
    const row = rows.results[0] as Record<string, unknown>;
    const created = typeof row.created_at === "string" ? Date.parse(row.created_at) : NaN;
    const expires = typeof row.expires_at === "string" ? Date.parse(row.expires_at) : NaN;
    if (!validAuthorizationId(row.id) || typeof row.owner_discord_id !== "string" || !isPlatformOwnerDiscordId(env, row.owner_discord_id)
      || !Number.isSafeInteger(row.pull_request_number) || (row.pull_request_number as number) < 1
      || row.base_sha !== value.baseSha || row.head_sha !== value.headSha || !Number.isFinite(created) || !Number.isFinite(expires)
      || new Date(created).toISOString() !== row.created_at || new Date(expires).toISOString() !== row.expires_at
      || created > Date.parse(now) + 5_000 || expires - created !== 15 * 60_000 || expires <= Date.parse(now)) return unavailable();
    return json({ ok: true, decision: { id: row.id, ownerDiscordId: row.owner_discord_id,
      pullRequestNumber: row.pull_request_number, baseSha: row.base_sha, headSha: row.head_sha,
      authorizedAt: row.created_at, expiresAt: row.expires_at } }, { headers });
  } catch { return unavailable(); }
};
