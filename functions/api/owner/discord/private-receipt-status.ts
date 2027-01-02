import { privatePaymentNoticeConfiguration } from "../../../_lib/central-discord-payment-notices";
import { requirePlatformOwner } from "../../../_lib/platform-owner";
import type { PagesFunction } from "../../../_lib/types";

// Configuration checks only. This does not query payments or contact Discord.
export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET", "cache-control": "private, no-store" } });
  const auth = await requirePlatformOwner(env, request, { mode: "api" });
  if (!auth.ok) return auth.response;
  return Response.json(privatePaymentNoticeConfiguration(env), {
    headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
};
