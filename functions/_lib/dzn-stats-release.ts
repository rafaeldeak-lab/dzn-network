import { isExpectedDznPro } from "./dzn-pro-command";
import command from "../../docs/discord/dzn-stats-command.json";
import { isExpectedDznStats } from "./dzn-stats-command";
import { isExpectedDznFind } from "./dzn-find-command";
import { isExpectedDznProfile } from "./dzn-profile-command";
import { isExpectedDznEvents } from "./dzn-events-command";
import { DZN_HELP_APP } from "./dzn-help-release";
import { parseDiscordNetworkStats } from "./discord-network-stats";

const API = "https://discord.com/api/v10";
const SCOPE = "applications.commands.update";
const HELP_ID = "1582393425624436867";
type Outcome = { ok: true; changed: boolean; commandId: string | null } |
  { ok: false; reason: "CREDENTIAL_MISMATCH" | "PROVIDER_UNAVAILABLE" | "COMMAND_CONFLICT" | "NOT_CONFIRMED" | "RELEASE_LOCKED" | "BUDGET_UNAVAILABLE" | "SNAPSHOT_UNAVAILABLE" };
type Command = { id?: unknown; application_id?: unknown; guild_id?: unknown; name?: unknown; type?: unknown; description?: unknown;
  default_member_permissions?: unknown; integration_types?: unknown; contexts?: unknown; options?: unknown };

function isExpectedHelp(item: Command) {
  return item.id === HELP_ID && item.application_id === DZN_HELP_APP && item.guild_id == null && item.name === "dzn-help" && item.type === 1 &&
    item.description === "Get DZN Network setup and support links privately." && item.default_member_permissions == null &&
    Array.isArray(item.integration_types) && item.integration_types.length === 1 && item.integration_types[0] === 0 &&
    Array.isArray(item.contexts) && item.contexts.length === 1 && item.contexts[0] === 0 &&
    (item.options === undefined || (Array.isArray(item.options) && item.options.length === 0));
}

function inspectCommands(value: unknown): { ok: true; stats: Command | null } | { ok: false } {
  if (!Array.isArray(value)) return { ok: false };
  const list = value as Command[];
  if (list.some((item) => !item || typeof item !== "object")) return { ok: false };
  const help = list.filter((item) => item.name === "dzn-help");
  const finder = list.filter((item) => item.name === "dzn-find");
  const stats = list.filter((item) => item.name === "dzn-stats");
  const profile = list.filter((item) => item.name === "dzn-profile");
  const events = list.filter((item) => item.name === "dzn-events");
  const pro = list.filter((item) => item.name === "dzn-pro");
  if (pro.length > 1 || pro.some((item) => !isExpectedDznPro(item, DZN_HELP_APP)) || help.length !== 1 || !isExpectedHelp(help[0]) || finder.length !== 1 || !isExpectedDznFind(finder[0], DZN_HELP_APP) ||
      stats.length > 1 || profile.length > 1 || events.length > 1 || events.some((item) => !isExpectedDznEvents(item, DZN_HELP_APP)) || profile.some((item) => !isExpectedDznProfile(item, DZN_HELP_APP)) || help.length + finder.length + stats.length + profile.length + events.length + pro.length !== list.length ||
      (stats.length && !isExpectedDznStats(stats[0], DZN_HELP_APP))) return { ok: false };
  return { ok: true, stats: stats[0] ?? null };
}

/** Only a single, exact command can be created; no bulk overwrite or automatic retry. */
export async function releaseDznStats({ appId, clientId, clientSecret, db, inspectOnly = false, send = fetch }: {
  appId?: string; clientId?: string; clientSecret?: string; db?: D1Database; inspectOnly?: boolean; send?: typeof fetch;
}): Promise<Outcome> {
  if (appId !== DZN_HELP_APP || clientId !== appId || !clientSecret?.trim()) return { ok: false, reason: "CREDENTIAL_MISMATCH" };
  if (!db) return { ok: false, reason: "BUDGET_UNAVAILABLE" };
  let locked = false;
  let keepLock = false;
  let result: Outcome = { ok: false, reason: "NOT_CONFIRMED" };
  try {
    const snapshot = await db.prepare("SELECT payload_json, generated_at FROM public_api_snapshots WHERE snapshot_key = ? AND access_level = ? LIMIT 1")
      .bind("home-stats:preview", "preview").first<{ payload_json: string; generated_at: string }>();
    if (!parseDiscordNetworkStats(snapshot, Date.now())) return { ok: false, reason: "SNAPSHOT_UNAVAILABLE" };
    if (inspectOnly) {
      const state = await db.prepare("SELECT registration_locked FROM discord_find_budget WHERE id = 1").first<{ registration_locked: number }>();
      if (!state || ![0, 1].includes(state.registration_locked)) return { ok: false, reason: "BUDGET_UNAVAILABLE" };
      if (state.registration_locked !== 0) return { ok: false, reason: "RELEASE_LOCKED" };
    } else {
      const claim = await db.prepare("UPDATE discord_find_budget SET registration_locked = 1 WHERE id = 1 AND registration_locked = 0 RETURNING id").first<{ id: number }>();
      if (claim?.id !== 1) return { ok: false, reason: "RELEASE_LOCKED" };
      locked = true;
    }
    result = await performRelease({ appId, clientId, clientSecret, inspectOnly, send, onCreate: () => { keepLock = true; } });
    if (result.ok) keepLock = false;
  } catch {
    result = { ok: false, reason: "NOT_CONFIRMED" };
  }
  if (locked && !keepLock) {
    try {
      const released = await db.prepare("UPDATE discord_find_budget SET registration_locked = 0 WHERE id = 1 AND registration_locked = 1 RETURNING id").first<{ id: number }>();
      if (released?.id !== 1) return { ok: false, reason: "RELEASE_LOCKED" };
    } catch { return { ok: false, reason: "RELEASE_LOCKED" }; }
  }
  return result;
}

async function performRelease({ appId, clientId, clientSecret, inspectOnly, send, onCreate }: {
  appId: string; clientId: string; clientSecret: string; inspectOnly: boolean; send: typeof fetch; onCreate: () => void;
}): Promise<Outcome> {
  const grant = await send(API + "/oauth2/token", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials", scope: SCOPE }),
  });
  if (!grant.ok) return { ok: false, reason: "PROVIDER_UNAVAILABLE" };
  const token = await grant.json() as { access_token?: unknown; token_type?: unknown; scope?: unknown };
  if (token?.scope !== SCOPE || typeof token.token_type !== "string" || token.token_type.toLowerCase() !== "bearer" ||
      typeof token.access_token !== "string" || !/^[A-Za-z0-9._-]+$/.test(token.access_token)) return { ok: false, reason: "CREDENTIAL_MISMATCH" };
  const headers = { authorization: `Bearer ${token.access_token}` };
  const route = `${API}/applications/${appId}/commands`;
  const read = (url: string) => send(url, { headers, redirect: "manual", signal: AbortSignal.timeout(5000) });
  const first = await read(route);
  if (!first.ok) return { ok: false, reason: "PROVIDER_UNAVAILABLE" };
  const before = inspectCommands(await first.json());
  if (!before.ok) return { ok: false, reason: "COMMAND_CONFLICT" };
  if (before.stats) return { ok: true, changed: false, commandId: before.stats.id as string };
  if (inspectOnly) return { ok: true, changed: false, commandId: null };
  // Once the write starts, retain the persistent lock unless readback proves the outcome.
  onCreate();
  const created = await send(route, { method: "POST", headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(command), redirect: "manual", signal: AbortSignal.timeout(5000) });
  if (!created.ok) return { ok: false, reason: "NOT_CONFIRMED" };
  const reported: unknown = await created.json();
  if (!isExpectedDznStats(reported, appId)) return { ok: false, reason: "NOT_CONFIRMED" };
  const id = (reported as { id: string }).id;
  const exact = await read(`${route}/${id}`);
  if (!exact.ok) return { ok: false, reason: "NOT_CONFIRMED" };
  const exactBody: unknown = await exact.json();
  if (!isExpectedDznStats(exactBody, appId) || (exactBody as { id: string }).id !== id) return { ok: false, reason: "NOT_CONFIRMED" };
  const final = await read(route);
  if (!final.ok) return { ok: false, reason: "NOT_CONFIRMED" };
  const after = inspectCommands(await final.json());
  if (!after.ok || after.stats?.id !== id) return { ok: false, reason: "NOT_CONFIRMED" };
  return { ok: true, changed: true, commandId: id };
}
