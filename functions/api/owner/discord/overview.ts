import { DZN_CENTRAL_STATS_GUILD_ID } from "../../../_lib/central-discord-stats";
import { getOwnerDiscordOverview } from "../../../_lib/owner-discord-control";
import { json, methodNotAllowed } from "../../../_lib/http";
import { requirePlatformOwner } from "../../../_lib/platform-owner";
import type { PagesFunction } from "../../../_lib/types";

export const onRequestGet: PagesFunction = async ({ env, request }) => {
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return auth.response;

  const settings = env as typeof env & {
    DZN_CENTRAL_STATS_WEEKLY_ENABLED?: string;
    DZN_CENTRAL_STATS_GUILD_ID?: string;
    DZN_CENTRAL_STATS_CHANNEL_ID?: string;
  };
  const centralStatsConfigured = settings.DZN_CENTRAL_STATS_WEEKLY_ENABLED === "true"
    && settings.DZN_CENTRAL_STATS_GUILD_ID === DZN_CENTRAL_STATS_GUILD_ID
    && /^[1-9][0-9]{16,19}$/.test(settings.DZN_CENTRAL_STATS_CHANNEL_ID ?? "");
  return json({ ok: true, overview: { ...await getOwnerDiscordOverview(env), centralStatsConfigured } });
};

export const onRequestPost = methodNotAllowed;
export const onRequestPut = methodNotAllowed;
export const onRequestPatch = methodNotAllowed;
export const onRequestDelete = methodNotAllowed;
