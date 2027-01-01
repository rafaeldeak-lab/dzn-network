import { effectiveEntitlementPlan, normalizePlanKey } from "./plans";
import type { Env } from "./types";

// Role badges do not authorize Pro tools: those check billing independently.
const CENTRAL_GUILD = "1504922257481531402";
const ID = /^[1-9]\d{16,19}$/;
const API = "https://discord.com/api/v10";
const MANAGE_ROLES = BigInt(1) << BigInt(28);
const STAFF_PERMISSIONS = (BigInt(1) << BigInt(3)) | (BigInt(1) << BigInt(5)) | MANAGE_ROLES;
type RoleEnv = Env & {
  DZN_MEMBER_ROLE_SYNC_ENABLED?: string;
  DZN_MEMBER_VERIFIED_ROLE_ID?: string;
  DZN_MEMBER_PRO_ROLE_ID?: string;
  DZN_MEMBER_ROLE_EXEMPT_IDS?: string;
};
type Role = { id?: unknown; permissions?: unknown; position?: unknown; managed?: unknown };
type Member = { user?: { id?: unknown; bot?: unknown }; roles?: unknown };
type Status = "disabled" | "invalid_configuration" | "protected_member" | "not_in_server" | "unavailable" | "unchanged" | "updated";

/** Called only after Discord OAuth proves this exact user. No caller can choose a guild. */
export async function syncCentralMemberRoles(env: RoleEnv, discordId: string, request: typeof fetch = fetch): Promise<Status> {
  if (env.DZN_MEMBER_ROLE_SYNC_ENABLED !== "true") return "disabled";
  const verified = env.DZN_MEMBER_VERIFIED_ROLE_ID?.trim() ?? "";
  const pro = env.DZN_MEMBER_PRO_ROLE_ID?.trim() ?? "";
  const protectedIds = (env.DZN_MEMBER_ROLE_EXEMPT_IDS ?? "").split(",").map(id => id.trim()).filter(Boolean);
  const token = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  // At least one explicit exclusion is mandatory; production must include Tara.
  if (!ID.test(discordId) || !ID.test(verified) || !ID.test(pro) || verified === pro ||
      verified === CENTRAL_GUILD || pro === CENTRAL_GUILD || !token || !env.DB ||
      !protectedIds.length || protectedIds.some(id => !ID.test(id))) return "invalid_configuration";
  if (protectedIds.includes(discordId)) return "protected_member";

  try {
    const entitlement = await readEntitlement(env.DB, discordId);
    if (!entitlement) return "unavailable";
    const get = async (path: string) => request(API + path, {
      headers: { authorization: `Bot ${token}` }, redirect: "manual", signal: AbortSignal.timeout(3500),
    });
    const me = await get("/users/@me");
    if (!me.ok) return "unavailable";
    const bot = await me.json() as { id?: unknown; bot?: unknown };
    if (typeof bot.id !== "string" || !ID.test(bot.id) || bot.bot !== true || bot.id === discordId) return "unavailable";
    const [guildResponse, rolesResponse, botResponse, memberResponse] = await Promise.all([
      get(`/guilds/${CENTRAL_GUILD}`), get(`/guilds/${CENTRAL_GUILD}/roles`),
      get(`/guilds/${CENTRAL_GUILD}/members/${bot.id}`),
      get(`/guilds/${CENTRAL_GUILD}/members/${discordId}`),
    ]);
    if (memberResponse.status === 404) return "not_in_server";
    if (![guildResponse, rolesResponse, botResponse, memberResponse].every(r => r.ok)) return "unavailable";
    const guild = await guildResponse.json() as { id?: unknown; owner_id?: unknown };
    const roles = await rolesResponse.json() as Role[];
    const botMember = await botResponse.json() as Member;
    const member = await memberResponse.json() as Member;
    if (guild.id !== CENTRAL_GUILD || typeof guild.owner_id !== "string" || !ID.test(guild.owner_id) ||
      !Array.isArray(roles) || botMember.user?.id !== bot.id ||
      member.user?.id !== discordId || member.user?.bot === true || !validIds(member.roles) || !validIds(botMember.roles)) return "unavailable";
    if (guild.owner_id === discordId) return "protected_member";
    const byId = new Map<string, Role>();
    for (const role of roles) {
      if (typeof role.id !== "string" || !ID.test(role.id) || byId.has(role.id) || bits(role.permissions) === null ||
          !Number.isSafeInteger(role.position) || typeof role.managed !== "boolean") return "unavailable";
      byId.set(role.id, role);
    }
    const botRoleIds = botMember.roles as string[], memberRoleIds = member.roles as string[];
    if (![...botRoleIds, ...memberRoleIds, CENTRAL_GUILD, verified, pro].every(id => byId.has(id))) return "unavailable";
    const targetRoles = [byId.get(verified)!, byId.get(pro)!];
    // Channel-specific permissions are managed by the server owner. Discord's
    // channel list omits channels the bot cannot view and is not a privacy proof.
    if (targetRoles.some(role => role.managed !== false || bits(role.permissions) !== BigInt(0))) return "unavailable";
    const botRoles = [CENTRAL_GUILD, ...botRoleIds].map(id => byId.get(id)!);
    const botPermissions = botRoles.reduce((all, role) => all | bits(role.permissions)!, BigInt(0));
    if ((botPermissions & MANAGE_ROLES) === BigInt(0)) return "unavailable";
    const highest = Math.max(...botRoles.map(role => role.position as number));
    if (targetRoles.some(role => (role.position as number) >= highest)) return "unavailable";
    const memberPermissions = [CENTRAL_GUILD, ...memberRoleIds].reduce((all, id) => all | bits(byId.get(id)!.permissions)!, BigInt(0));
    if ((memberPermissions & STAFF_PERMISSIONS) !== BigInt(0)) return "protected_member";

    const mutations: Array<{ role: string; method: "PUT" | "DELETE" }> = [];
    if (entitlement.verified && !memberRoleIds.includes(verified)) mutations.push({ role: verified, method: "PUT" });
    if (!entitlement.verified && memberRoleIds.includes(verified)) mutations.push({ role: verified, method: "DELETE" });
    if (entitlement.verified && entitlement.pro && !memberRoleIds.includes(pro)) mutations.push({ role: pro, method: "PUT" });
    if (!entitlement.pro && memberRoleIds.includes(pro)) mutations.push({ role: pro, method: "DELETE" });
    for (const mutation of mutations) {
      const current = await readEntitlement(env.DB, discordId);
      if (!current || current.pro !== entitlement.pro || current.verified !== entitlement.verified) return "unavailable";
      // Re-read Discord immediately before each mutation: a role may have
      // acquired permissions or moved above the bot since the initial read.
      const [freshRoles, freshBot, freshMember] = await Promise.all([
        get(`/guilds/${CENTRAL_GUILD}/roles`), get(`/guilds/${CENTRAL_GUILD}/members/${bot.id}`),
        get(`/guilds/${CENTRAL_GUILD}/members/${discordId}`),
      ]);
      if (!freshRoles.ok || !freshBot.ok || !freshMember.ok) return "unavailable";
      const currentRoles = await freshRoles.json() as Role[];
      const currentBot = await freshBot.json() as Member;
      const currentMember = await freshMember.json() as Member;
      if (!Array.isArray(currentRoles) || currentBot.user?.id !== bot.id || currentMember.user?.id !== discordId ||
          currentMember.user?.bot === true || !validIds(currentBot.roles) || !validIds(currentMember.roles)) return "unavailable";
      const currentById = new Map<string, Role>();
      for (const role of currentRoles) {
        if (typeof role.id !== "string" || !ID.test(role.id) || currentById.has(role.id) || bits(role.permissions) === null ||
            !Number.isSafeInteger(role.position) || typeof role.managed !== "boolean") return "unavailable";
        currentById.set(role.id, role);
      }
      const ids = [CENTRAL_GUILD, ...(currentBot.roles as string[]), ...(currentMember.roles as string[]), mutation.role];
      if (!ids.every(id => currentById.has(id))) return "unavailable";
      const target = currentById.get(mutation.role)!;
      const botNow = [CENTRAL_GUILD, ...(currentBot.roles as string[])].map(id => currentById.get(id)!);
      const botBits = botNow.reduce((all, role) => all | bits(role.permissions)!, BigInt(0));
      const memberBits = [CENTRAL_GUILD, ...(currentMember.roles as string[])].reduce((all, id) => all | bits(currentById.get(id)!.permissions)!, BigInt(0));
      if ((memberBits & STAFF_PERMISSIONS) !== BigInt(0)) return "protected_member";
      if (target.managed !== false || bits(target.permissions) !== BigInt(0) ||
          (botBits & MANAGE_ROLES) === BigInt(0) || (target.position as number) >= Math.max(...botNow.map(role => role.position as number))) return "unavailable";
      const response = await request(`${API}/guilds/${CENTRAL_GUILD}/members/${discordId}/roles/${mutation.role}`, {
        method: mutation.method, headers: { authorization: `Bot ${token}` }, redirect: "manual", signal: AbortSignal.timeout(3500),
      });
      if (!response.ok) return "unavailable";
    }
    return mutations.length ? "updated" : "unchanged";
  } catch { return "unavailable"; }
}

async function readEntitlement(db: D1Database, id: string): Promise<{ verified: boolean; pro: boolean } | null> {
  const result = await db.prepare(`SELECT u.id, b.discord_user_id AS billing_id, b.plan_key, b.plan_status
    FROM users u LEFT JOIN owner_billing_accounts b ON b.discord_user_id = u.discord_id
    WHERE u.discord_id = ? LIMIT 2`).bind(id).all<{ id: unknown; billing_id: unknown; plan_key: unknown; plan_status: unknown }>();
  if (!result.success || !Array.isArray(result.results) || result.results.length > 1) return null;
  if (result.results.length === 0) return { verified: false, pro: false };
  const row = result.results[0];
  if (!row || typeof row.id !== "string" || !row.id) return null;
  if (row.billing_id === null) return { verified: true, pro: false };
  if (row.billing_id !== id || typeof row.plan_key !== "string" || typeof row.plan_status !== "string") return null;
  const key = row.plan_key.trim().toLowerCase(), status = row.plan_status.trim().toLowerCase();
  if (!["free", "starter", "pro", "premium", "network", "partner"].includes(key) ||
      !["free", "active", "trialing", "canceled", "cancelled", "past_due", "unpaid", "incomplete", "incomplete_expired", "paused"].includes(status)) return null;
  const plan = effectiveEntitlementPlan(normalizePlanKey(key), status);
  return { verified: true, pro: plan === "pro" || plan === "premium" };
}

function validIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(id => typeof id === "string" && ID.test(id)) && new Set(value).size === value.length;
}

function bits(value: unknown): bigint | null {
  return typeof value === "string" && /^\d{1,20}$/.test(value) ? BigInt(value) : null;
}
