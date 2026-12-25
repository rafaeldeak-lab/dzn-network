import { getSessionUser, requireDb } from "../../_lib/db";
import { isPrivateRental, privateXboxOwner } from "../../_lib/private-xbox";
import { json, methodNotAllowed } from "../../_lib/http";
import { isMockAuth, isMockNitrado } from "../../_lib/mock";
import { getOnboardingServiceProof, saveOnboardingServiceChecks } from "../../_lib/onboarding-service-proof";
import { canAccessOwnerOnboarding, OWNER_ONBOARDING_PLAN_REQUIRED } from "../../_lib/owner-onboarding-access";
import { resolveOnboardingTarget } from "../../_lib/onboarding-target";
import type { PagesFunction } from "../../_lib/types";

export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "POST") return methodNotAllowed();

  const user = await getSessionUser(env, request);
  if (!user && !isMockAuth(env.MOCK_AUTH)) return json({ error: "Unauthorized" }, { status: 401 });
  if (!user) return json({ error: "Authenticated user is required" }, { status: 401 });
  if (!await canAccessOwnerOnboarding(env, user)) {
    return json({ error: OWNER_ONBOARDING_PLAN_REQUIRED.message, error_code: OWNER_ONBOARDING_PLAN_REQUIRED.code }, { status: 403 });
  }

  const target = await resolveOnboardingTarget(env, user.id, request);
  if (target.response) return target.response;
  const linkedServer = target.server;
  const pilot = await isPrivateRental(linkedServer.nitrado_service_id);
  if (pilot && (isMockNitrado(env.MOCK_NITRADO) || !linkedServer.nitrado_service_id ||
      !await privateXboxOwner(env, user.id, linkedServer.guild_id, linkedServer.nitrado_service_id))) {
    return json({ error: "Xbox pilot access denied." }, { status: 403 });
  }

  const db = requireDb(env);
  const checks = await db
    .prepare(
      `SELECT token_valid, service_access, dayz_service_detected, adm_logs_found
       FROM onboarding_checks
       WHERE linked_server_id = ?
       LIMIT 1`,
    )
    .bind(linkedServer.id)
    .first<{ token_valid: number; service_access: number; dayz_service_detected: number; adm_logs_found: number }>();

  if (!checks?.token_valid || !checks.service_access || !checks.dayz_service_detected || (pilot && !checks.adm_logs_found)) {
    return json({ error: "Verification checks must pass before go-live" }, { status: 400 });
  }

  if (typeof linkedServer.nitrado_service_id !== "string" || !linkedServer.nitrado_service_id) {
    return json({ error: "Choose your Nitrado server and run setup checks again." }, { status: 400 });
  }
  const proof = await getOnboardingServiceProof(env, user.id, linkedServer.id, linkedServer.nitrado_service_id, pilot);
  if (!proof.checks.tokenValid || !proof.checks.serviceAccess || !proof.checks.dayzServiceDetected) {
    if (!await saveOnboardingServiceChecks(env, proof, false)) {
      return json({ error: "Your server connection changed. Run setup checks again." }, { status: 409 });
    }
    return json({ error: proof.checks.errorMessage, code: proof.checks.errorCode }, { status: 400 });
  }

  // Re-check the pilot binding and current guild ownership within the publication write.
  const pilotGuard = pilot ? `AND guild_id = ? AND EXISTS (
    SELECT 1 FROM discord_guilds g WHERE g.owner_user_id = linked_servers.user_id
      AND g.guild_id = linked_servers.guild_id AND g.is_owner = 1)` : "";
  const result = await db
    .prepare(`UPDATE linked_servers SET status = 'live', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND ${proof.guard.sql}
      AND EXISTS (SELECT 1 FROM onboarding_checks WHERE linked_server_id = ?
        AND token_valid = 1 AND service_access = 1 AND dayz_service_detected = 1 ${pilot ? "AND adm_logs_found = 1" : ""})
      ${pilotGuard}`)
    .bind(linkedServer.id, ...proof.guard.bindings, linkedServer.id, ...(pilot ? [linkedServer.guild_id] : []))
    .run();
  if (!Number(result.meta.changes)) {
    return json({ error: "Your server connection or verification changed. Run setup checks again." }, { status: 409 });
  }

  return json({ ok: true, status: "live" });
};
