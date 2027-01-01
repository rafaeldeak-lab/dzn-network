import type { DiscordPostingChannel } from "./discord-posting";

// Only these pre-existing, member-selected notification roles can be pinged.
// No caller or public content can supply a role ID or a mass-mention target.
const GUILD = "1504922257481531402";
const OPTIONS = {
  updates: { id: "1588577384880406712", name: "DZN Updates", channel: "1588570036551950488" },
  events: { id: "1588577478874759258", name: "DZN Events", channel: "1505516532799897650" },
  serverNews: { id: "1588577574999695411", name: "DZN Server News", channel: "1588570036551950488" },
} as const;
type Topic = keyof typeof OPTIONS;
const MENTION_EVERYONE = BigInt(1) << BigInt(17);

/** Return the only permitted mention, or fail closed before claiming a post. */
export async function verifiedOptInPing(topic: Topic, token: string, channel: DiscordPostingChannel, request: typeof fetch): Promise<string | null> {
  const target = OPTIONS[topic];
  if (!target || channel.channel_id !== target.channel || channel.permission_source === "unknown") return null;
  const diagnostics = channel.permission_diagnostics;
  const effective = diagnostics?.effective_channel_permissions;
  if (!diagnostics || (!diagnostics.bot_has_administrator &&
      (typeof effective !== "string" || !/^\d{1,20}$/.test(effective) || (BigInt(effective) & MENTION_EVERYONE) === BigInt(0)))) return null;
  try {
    const response = await request(`https://discord.com/api/v10/guilds/${GUILD}/roles`, {
      headers: { authorization: `Bot ${token}` }, redirect: "manual", signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return null;
    const roles: unknown = await response.json();
    if (!Array.isArray(roles)) return null;
    const matches = roles.filter(role => role && typeof role === "object" && role.id === target.id);
    // The bot can mention these roles through its channel-scoped permission;
    // the roles must not become generally mentionable by ordinary members.
    if (matches.length !== 1 || matches[0].name !== target.name || matches[0].managed !== false ||
      matches[0].permissions !== "0" || matches[0].mentionable !== false) return null;
    return target.id;
  } catch { return null; }
}
