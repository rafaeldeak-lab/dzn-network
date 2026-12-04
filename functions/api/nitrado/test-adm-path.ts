import { getSessionUser, saveServerAdmPath } from "../../_lib/db";
import { json, methodNotAllowed } from "../../_lib/http";
import { isMockAuth, isMockNitrado } from "../../_lib/mock";
import { getAdmLogStoragePath, mockAdmLogDetection, testExactNitradoAdmPath } from "../../_lib/nitrado";
import { getNitradoTokenForLinkedServer } from "../../_lib/onboarding";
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
  const admPath = sanitizeAdmPath(typeof target.body.path === "string" ? target.body.path : undefined);
  if (!admPath) return json({ error: "Manual ADM log path is required" }, { status: 400 });
  if (typeof linkedServer.nitrado_service_id !== "string" || !linkedServer.nitrado_service_id) {
    return json({ error: "No Nitrado service selected" }, { status: 400 });
  }

  const admLog = isMockNitrado(env.MOCK_NITRADO)
    ? mockAdmLogDetection()
    : await testExactNitradoAdmPath(
        (await getNitradoTokenForLinkedServer(env, user.id, linkedServer.id)) ?? "",
        linkedServer.nitrado_service_id,
        admPath,
      );

  const admStoragePath = getAdmLogStoragePath(admLog);
  if (admLog.admFileExists && admStoragePath) {
    await saveServerAdmPath(env, linkedServer.id, admStoragePath.replace(/^\/+/, ""));
  }

  return json({
    ok: true,
    checks: {
      tokenValid: true,
      serviceAccess: true,
      admLogsFound: admLog.found,
      dayzServiceDetected: true,
      admLog,
    },
  });
};

function sanitizeAdmPath(value?: string) {
  const path = value?.trim().replace(/[\u0000-\u001f]/g, "");
  if (!path || path.length > 320 || /^https?:\/\//i.test(path) || path.includes("..")) return null;
  return path;
}
