import { json, methodNotAllowed } from "../../_lib/http";
import { isPlatformOwnerDiscordId } from "../../_lib/platform-owner";
import { boundedJson, candidate, consumerAuthorized, githubCandidateReady, ownerAuthorizationEnabled, unavailable, validAuthorizationId } from "../../_lib/autopilot-owner-authorization";
import type { PagesFunction } from "../../_lib/types";

// A consumed receipt proves only that an owner authorized this exact candidate.
// The trusted host must still enforce its own policy, spend gate, CI, review
// conversations and protected merge. Consumption never starts a merge.
export const onRequest: PagesFunction = async ({ env, request }) => {
  if (request.method !== "POST") return methodNotAllowed();
  if (!ownerAuthorizationEnabled(env)) return unavailable();
  if (!consumerAuthorized(request, env)) return json({ ok: false, error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try { body = await boundedJson(request, 2048); } catch { return json({ ok: false, error: "invalid request" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false, error: "invalid request" }, { status: 400 });
  const input = body as Record<string, unknown>, expected = candidate(input);
  if (!expected || !validAuthorizationId(input.id)
    || Object.keys(input).some((key) => !["id", "pullRequestNumber", "baseSha", "headSha"].includes(key))) {
    return json({ ok: false, error: "invalid request" }, { status: 400 });
  }
  try {
    const previous = await env.DB.prepare(`SELECT owner_discord_id FROM autopilot_owner_authorizations
      WHERE id = ? AND state = 'authorized' AND expires_at > ? AND pull_request_number = ? AND base_sha = ? AND head_sha = ?`)
      .bind(input.id, new Date().toISOString(), expected.pullRequestNumber, expected.baseSha, expected.headSha).first<{ owner_discord_id: string }>();
    if (!previous || !isPlatformOwnerDiscordId(env, previous.owner_discord_id)) return json({ ok: false, error: "authorization not active" }, { status: 409 });
    if (!await githubCandidateReady(expected)) return json({ ok: false, error: "candidate or required checks changed" }, { status: 409 });
    const now = new Date().toISOString();
    const used = await env.DB.prepare(`UPDATE autopilot_owner_authorizations SET state = 'consumed', finalized_at = ?
      WHERE id = ? AND owner_discord_id = ? AND state = 'authorized' AND expires_at > ?
        AND pull_request_number = ? AND base_sha = ? AND head_sha = ?
      RETURNING id, owner_discord_id, created_at, expires_at, finalized_at`)
      .bind(now, input.id, previous.owner_discord_id, now, expected.pullRequestNumber, expected.baseSha, expected.headSha)
      .first<{ id: string; owner_discord_id: string; created_at: string; expires_at: string; finalized_at: string }>();
    if (!used) return json({ ok: false, error: "authorization not active" }, { status: 409 });
    return json({ ok: true, receipt: { id: used.id, ownerDiscordId: used.owner_discord_id, ...expected,
      authorizedAt: used.created_at, expiresAt: used.expires_at, consumedAt: used.finalized_at }, published: false });
  } catch { return unavailable(); }
};
