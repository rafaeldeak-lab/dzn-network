import { verifyEventAnnouncementDestination } from "../../../_lib/central-discord-events";
import { requirePlatformOwner } from "../../../_lib/platform-owner";
import { json, methodNotAllowed } from "../../../_lib/http";
import type { PagesFunction } from "../../../_lib/types";

// Read-only owner preflight. It never sends a Discord message or exposes a token.
export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return auth.response;
  const verified = await verifyEventAnnouncementDestination(env);
  return json({ ok: true, destination_verified: verified }, { headers: { "cache-control": "private, no-store" } });
};
export const onRequestPost = methodNotAllowed;
export const onRequestPut = methodNotAllowed;
export const onRequestPatch = methodNotAllowed;
export const onRequestDelete = methodNotAllowed;
