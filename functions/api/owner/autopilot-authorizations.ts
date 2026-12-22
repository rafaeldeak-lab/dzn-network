import { json, methodNotAllowed } from "../../_lib/http";
import { requirePlatformOwner } from "../../_lib/platform-owner";
import { boundedJson, candidate, githubCandidateReady, ownerAuthorizationEnabled, sameOrigin, unavailable, validAuthorizationId } from "../../_lib/autopilot-owner-authorization";
import type { PagesFunction } from "../../_lib/types";

// Records the owner's intent only. It cannot merge, publish, or start a job.
export const onRequest: PagesFunction = async ({ env, request }) => {
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return auth.response;
  if (!ownerAuthorizationEnabled(env)) return unavailable();
  if (request.method === "GET") {
    try {
      const rows = await env.DB.prepare(`SELECT id, pull_request_number, base_sha, head_sha, state, created_at, expires_at, finalized_at
        FROM autopilot_owner_authorizations WHERE owner_discord_id = ? ORDER BY created_at DESC LIMIT 30`).bind(auth.user.discord_id).all();
      if (!rows.success) throw new Error("unavailable");
      return json({ ok: true, authorizations: rows.results ?? [] }, { headers: { "cache-control": "private, no-store" } });
    } catch { return unavailable(); }
  }
  if (request.method !== "POST" && request.method !== "DELETE") return methodNotAllowed();
  if (!sameOrigin(request)) return json({ ok: false, error: "forbidden" }, { status: 403 });
  let body: unknown;
  try { body = await boundedJson(request, 2048); } catch { return json({ ok: false, error: "invalid request" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false, error: "invalid request" }, { status: 400 });
  const input = body as Record<string, unknown>;
  if (request.method === "DELETE") {
    if (Object.keys(input).length !== 1 || !validAuthorizationId(input.id)) return json({ ok: false, error: "invalid request" }, { status: 400 });
    try {
      const revoked = await env.DB.prepare(`UPDATE autopilot_owner_authorizations SET state = 'revoked', finalized_at = ?
        WHERE id = ? AND owner_discord_id = ? AND state = 'authorized' RETURNING id`)
        .bind(new Date().toISOString(), input.id, auth.user.discord_id).first();
      return revoked ? json({ ok: true }) : json({ ok: false, error: "authorization not active" }, { status: 404 });
    } catch { return unavailable(); }
  }
  const expected = candidate(input);
  if (!expected || input.confirm !== true || Object.keys(input).some((key) => !["pullRequestNumber", "baseSha", "headSha", "confirm"].includes(key))) {
    return json({ ok: false, error: "invalid request" }, { status: 400 });
  }
  if (!await githubCandidateReady(expected)) return json({ ok: false, error: "candidate or required checks changed" }, { status: 409 });
  const id = crypto.randomUUID(), now = new Date(), createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 15 * 60_000).toISOString();
  try {
    const expired = await env.DB.prepare(`UPDATE autopilot_owner_authorizations SET state = 'expired', finalized_at = ?
      WHERE state = 'authorized' AND expires_at <= ?`).bind(createdAt, createdAt).run();
    if (!expired.success) throw new Error("unavailable");
    const result = await env.DB.prepare(`INSERT INTO autopilot_owner_authorizations
      (id, owner_discord_id, pull_request_number, base_sha, head_sha, state, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, 'authorized', ?, ?)`)
      .bind(id, auth.user.discord_id, expected.pullRequestNumber, expected.baseSha, expected.headSha, createdAt, expiresAt).run();
    if (!result.success) throw new Error(result.error ?? "unavailable");
    return json({ ok: true, authorization: { id, ...expected, createdAt, expiresAt }, published: false }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed: autopilot_owner_authorizations\.(?:pull_request_number|id)/i.test(error.message)) {
      return json({ ok: false, error: "authorization already active" }, { status: 409 });
    }
    return unavailable();
  }
};
