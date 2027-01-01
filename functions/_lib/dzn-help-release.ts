import { isExpectedDznPro } from "./dzn-pro-command";
import command from "../../docs/discord/dzn-help-command.json";
import { isExpectedDznFind } from "./dzn-find-command";
import { isExpectedDznStats } from "./dzn-stats-command";
import { isExpectedDznProfile } from "./dzn-profile-command";
import { isExpectedDznEvents } from "./dzn-events-command";

const API = "https://discord.com/api/v10";
export const DZN_HELP_APP = "1504270029795885178";
const DZN_TEST_GUILD = "1504922257481531402";
const COMMAND_SCOPE = "applications.commands.update";
const PILOT_ID = "1580344959456903248";
const GLOBAL_ID = "1582393425624436867";
export type HelpReleaseMode = "guild" | "global";

type TransportResult = { ok: true; changed: boolean; commandIds?: { guild: string | null; global: string | null } } |
  { ok: false; reason: "CREDENTIAL_MISMATCH" | "PROVIDER_UNAVAILABLE" | "COMMAND_CONFLICT" | "NOT_CONFIRMED" };

type CommandInfo = {
  id?: string; application_id?: string; guild_id?: string;
  type?: number; name?: string; description?: string;
  options?: unknown[]; integration_types?: number[]; contexts?: number[];
  default_member_permissions?: string | null;
};

export async function releaseDznHelp({
  appId, clientId, clientSecret, mode, inspectOnly = false, send = fetch,
}: {
  appId?: string; clientId?: string; clientSecret?: string;
  mode: HelpReleaseMode; inspectOnly?: boolean; send?: typeof fetch;
}): Promise<TransportResult> {
  if (appId !== DZN_HELP_APP || clientId !== appId || !clientSecret?.trim()) {
    return { ok: false, reason: "CREDENTIAL_MISMATCH" };
  }
  // The Pages compatibility date rejects redirect: "error". Manual mode keeps credentials on Discord; the response.ok guards reject every 3xx.
  try {
    const grant = await send(API + "/oauth2/token", {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials", scope: COMMAND_SCOPE,
      }),
    });
    if (!grant.ok) return { ok: false, reason: "PROVIDER_UNAVAILABLE" };
    const token = await grant.json() as { access_token?: string; token_type?: string; scope?: string };
    if (token?.scope !== COMMAND_SCOPE || token.token_type?.toLowerCase() !== "bearer" ||
        typeof token.access_token !== "string" || !/^[A-Za-z0-9._-]+$/.test(token.access_token)) {
      return { ok: false, reason: "CREDENTIAL_MISMATCH" };
    }
    const authorization = { authorization: `Bearer ${token.access_token}` };
    const scope = mode === "guild" ? `/guilds/${DZN_TEST_GUILD}` : "";
    const route = `${API}/applications/${appId}${scope}/commands`;
    const initial = await send(route, { headers: authorization, redirect: "manual", signal: AbortSignal.timeout(5000) });
    if (!initial.ok) return { ok: false, reason: "PROVIDER_UNAVAILABLE" };
    const list = await initial.json() as CommandInfo[];
    if (!Array.isArray(list)) return { ok: false, reason: "NOT_CONFIRMED" };
    if (inspectOnly) {
      // The new HTTP handler handles only this command, not older Gateway commands.
      const otherMode = mode === "guild" ? "global" : "guild";
      const otherScope = otherMode === "guild" ? "/guilds/" + DZN_TEST_GUILD : "";
      const other = await send(API + "/applications/" + appId + otherScope + "/commands", {
        headers: authorization, redirect: "manual", signal: AbortSignal.timeout(5000),
      });
      if (!other.ok) return { ok: false, reason: "PROVIDER_UNAVAILABLE" };
      const otherList = await other.json() as CommandInfo[];
      if (!Array.isArray(otherList)) return { ok: false, reason: "NOT_CONFIRMED" };
      const validList = (entries: CommandInfo[], listMode: HelpReleaseMode) => {
        const help = entries.filter((entry) => entry?.name === command.name);
        const finder = entries.filter((entry) => entry?.name === "dzn-find");
        const stats = entries.filter((entry) => entry?.name === "dzn-stats");
        const profile = entries.filter((entry) => entry?.name === "dzn-profile");
        const events = entries.filter((entry) => entry?.name === "dzn-events");
        const pro = entries.filter((entry) => entry?.name === "dzn-pro");
        return pro.length <= (listMode === "global" ? 1 : 0) && pro.every((entry) => isExpectedDznPro(entry, DZN_HELP_APP)) && help.length <= 1 && finder.length <= (listMode === "global" ? 1 : 0) && stats.length <= (listMode === "global" ? 1 : 0) && profile.length <= (listMode === "global" ? 1 : 0) && events.length <= (listMode === "global" ? 1 : 0) &&
          help.length + finder.length + stats.length + profile.length + events.length + pro.length === entries.length && help.every((entry) => isExpected(entry, listMode)) &&
          finder.every((entry) => isExpectedDznFind(entry, DZN_HELP_APP)) && stats.every((entry) => isExpectedDznStats(entry, DZN_HELP_APP)) && profile.every((entry) => isExpectedDznProfile(entry, DZN_HELP_APP)) && events.every((entry) => isExpectedDznEvents(entry, DZN_HELP_APP));
      };
      if (!validList(list, mode) || !validList(otherList, otherMode)) {
        return { ok: false, reason: "COMMAND_CONFLICT" };
      }
      const guildList = mode === "guild" ? list : otherList;
      const globalList = mode === "global" ? list : otherList;
      return { ok: true, changed: false, commandIds: {
        guild: guildList.find((entry) => entry.name === command.name)?.id ?? null,
        global: globalList.find((entry) => entry.name === command.name)?.id ?? null,
      } };
    }
    const matches = list.filter((item) => item?.type === 1 && item.name === command.name);
    if (matches.length === 1 && isExpected(matches[0], mode)) return { ok: true, changed: false };
    if (matches.length) return { ok: false, reason: "COMMAND_CONFLICT" };

    // The guild pilot is disabled for ordinary members by default; Discord administrators retain access.
    const guildCommand = { name: command.name, type: command.type, description: command.description, default_member_permissions: "0" };
    const created = await send(route, {
      method: "POST", headers: { ...authorization, "content-type": "application/json" },
      body: JSON.stringify(mode === "guild" ? guildCommand : command),
      redirect: "manual", signal: AbortSignal.timeout(5000),
    });
    if (!created.ok) return { ok: false, reason: "NOT_CONFIRMED" };
    const reported = await created.json() as CommandInfo;
    if (!isExpected(reported, mode)) return { ok: false, reason: "NOT_CONFIRMED" };
    const read = await send(`${route}/${reported.id}`, {
      headers: authorization, redirect: "manual", signal: AbortSignal.timeout(5000),
    });
    if (!read.ok) return { ok: false, reason: "NOT_CONFIRMED" };
    const verified = await read.json() as CommandInfo;
    if (verified?.id !== reported.id || !isExpected(verified, mode)) return { ok: false, reason: "NOT_CONFIRMED" };
    return { ok: true, changed: true };
  } catch {
    return { ok: false, reason: "NOT_CONFIRMED" };
  }
}

function isExpected(item: CommandInfo | null, mode: HelpReleaseMode) {
  return Boolean(item && typeof item.id === "string" && /^\d{17,20}$/.test(item.id) &&
    item.application_id === DZN_HELP_APP && item.type === command.type && item.name === command.name &&
    item.description === command.description && (item.options === undefined || (Array.isArray(item.options) && item.options.length === 0)) &&
    (mode === "guild" ? item.guild_id === DZN_TEST_GUILD && item.default_member_permissions === "0" :
      item.guild_id === undefined && (item.default_member_permissions === null || item.default_member_permissions === undefined) &&
      Array.isArray(item.integration_types) && item.integration_types.length === 1 &&
      item.integration_types[0] === 0 && Array.isArray(item.contexts) && item.contexts.length === 1 && item.contexts[0] === 0));
}

// One-time cleanup for the exact, previously verified DZN pilot. The public
// command is checked both before and after; no bulk command endpoint is used.
export async function removeDznHelpPilot({ appId, clientId, clientSecret, send = fetch }: {
  appId?: string; clientId?: string; clientSecret?: string; send?: typeof fetch;
}): Promise<TransportResult> {
  if (appId !== DZN_HELP_APP || clientId !== appId || !clientSecret?.trim()) {
    return { ok: false, reason: "CREDENTIAL_MISMATCH" };
  }
  try {
    const grant = await send(API + "/oauth2/token", {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials", scope: COMMAND_SCOPE }),
    });
    if (!grant.ok) return { ok: false, reason: "PROVIDER_UNAVAILABLE" };
    const token = await grant.json() as { access_token?: string; token_type?: string; scope?: string };
    if (token?.scope !== COMMAND_SCOPE || token.token_type?.toLowerCase() !== "bearer" ||
        typeof token.access_token !== "string" || !/^[A-Za-z0-9._-]+$/.test(token.access_token)) {
      return { ok: false, reason: "CREDENTIAL_MISMATCH" };
    }
    const headers = { authorization: `Bearer ${token.access_token}` };
    const globalRoute = `${API}/applications/${appId}/commands/${GLOBAL_ID}`;
    const pilotRoute = `${API}/applications/${appId}/guilds/${DZN_TEST_GUILD}/commands/${PILOT_ID}`;
    const read = (url: string) => send(url, { headers, redirect: "manual", signal: AbortSignal.timeout(5000) });
    const global = await read(globalRoute);
    const valid = (item: CommandInfo, mode: HelpReleaseMode, id: string) => item.id === id && isExpected(item, mode);
    if (!global.ok || !valid(await global.json() as CommandInfo, "global", GLOBAL_ID)) return { ok: false, reason: "NOT_CONFIRMED" };
    const pilot = await read(pilotRoute);
    if (pilot.status === 404) return { ok: true, changed: false };
    if (!pilot.ok || !valid(await pilot.json() as CommandInfo, "guild", PILOT_ID)) return { ok: false, reason: "COMMAND_CONFLICT" };
    const removed = await send(pilotRoute, { method: "DELETE", headers, redirect: "manual", signal: AbortSignal.timeout(5000) });
    if (removed.status !== 204) return { ok: false, reason: "NOT_CONFIRMED" };
    const afterPilot = await read(pilotRoute);
    const afterGlobal = await read(globalRoute);
    if (afterPilot.status !== 404 || !afterGlobal.ok || !valid(await afterGlobal.json() as CommandInfo, "global", GLOBAL_ID)) {
      return { ok: false, reason: "NOT_CONFIRMED" };
    }
    return { ok: true, changed: true };
  } catch {
    return { ok: false, reason: "NOT_CONFIRMED" };
  }
}
