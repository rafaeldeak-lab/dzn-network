import { requireDb } from "../../_lib/db";
import { PULSE_NO_STORE_HEADERS, pulseFeatureDisabledPayload, resolvePulseUser } from "../../_lib/dzn-pulse";
import { isDznPulseEnabled } from "../../_lib/feature-flags";
import { isPulseDiscordAvailable } from "../../_lib/pulse-discord-delivery";
import { json, readBoundedJson } from "../../_lib/http";
import type { PagesFunction } from "../../_lib/types";

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  if (!isDznPulseEnabled(env)) return json(pulseFeatureDisabledPayload(), { status: 404, headers: PULSE_NO_STORE_HEADERS });
  const user = await resolvePulseUser(env, request);
  if (!user) return json({ ok: false, error: "unauthorized" }, { status: 401, headers: PULSE_NO_STORE_HEADERS });
  const row = await requireDb(env).prepare("SELECT discord_enabled, events_enabled FROM notification_preferences WHERE user_id = ?")
    .bind(user.id).first<{ discord_enabled: number; events_enabled: number }>();
  return json({ ok: true, discord_enabled: row?.discord_enabled === 1, events_enabled: row?.events_enabled !== 0,
    discord_available: isPulseDiscordAvailable(env) }, { headers: PULSE_NO_STORE_HEADERS });
};

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  if (!isDznPulseEnabled(env)) return json(pulseFeatureDisabledPayload(), { status: 404, headers: PULSE_NO_STORE_HEADERS });
  const user = await resolvePulseUser(env, request);
  if (!user) return json({ ok: false, error: "unauthorized" }, { status: 401, headers: PULSE_NO_STORE_HEADERS });
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin || !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return json({ ok: false, error: "forbidden" }, { status: 403, headers: PULSE_NO_STORE_HEADERS });
  }
  const body = await readBoundedJson<unknown>(request, 1024);
  if (!body.ok) return json(body, { status: body.status, headers: PULSE_NO_STORE_HEADERS });
  if (!body.value || typeof body.value !== "object" || Array.isArray(body.value) || Object.keys(body.value).length !== 1) {
    return json({ ok: false, error: "invalid_preferences" }, { status: 400, headers: PULSE_NO_STORE_HEADERS });
  }
  const values = body.value as Record<string, unknown>;
  const key = Object.keys(values)[0];
  if ((key !== "discord_enabled" && key !== "events_enabled") || typeof values[key] !== "boolean") {
    return json({ ok: false, error: "invalid_preferences" }, { status: 400, headers: PULSE_NO_STORE_HEADERS });
  }
  const enabled = values[key] as boolean;
  if (key === "discord_enabled" && enabled && !isPulseDiscordAvailable(env)) return json({ ok: false, error: "unavailable" }, { status: 409, headers: PULSE_NO_STORE_HEADERS });
  const sql = key === "discord_enabled"
    ? `INSERT INTO notification_preferences (user_id, discord_enabled) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET discord_enabled = excluded.discord_enabled, updated_at = CURRENT_TIMESTAMP`
    : `INSERT INTO notification_preferences (user_id, events_enabled) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET events_enabled = excluded.events_enabled, updated_at = CURRENT_TIMESTAMP`;
  const db = requireDb(env);
  await db.prepare(sql).bind(user.id, enabled ? 1 : 0).run();
  const row = await db.prepare("SELECT discord_enabled, events_enabled FROM notification_preferences WHERE user_id = ?")
    .bind(user.id).first<{ discord_enabled: number; events_enabled: number }>();
  return json({ ok: true, discord_enabled: row?.discord_enabled === 1, events_enabled: row?.events_enabled !== 0,
    discord_available: isPulseDiscordAvailable(env) }, { headers: PULSE_NO_STORE_HEADERS });
};
