import command from "../../docs/discord/dzn-stats-command.json";

/** Only recognise the exact, global, server-installable command. */
export function isExpectedDznStats(value: unknown, appId: string): boolean {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && /^\d{17,20}$/.test(item.id) && item.application_id === appId && item.guild_id == null &&
    item.type === command.type && item.name === command.name && item.description === command.description && item.default_member_permissions == null &&
    Array.isArray(item.integration_types) && item.integration_types.length === 1 && item.integration_types[0] === 0 &&
    Array.isArray(item.contexts) && item.contexts.length === 1 && item.contexts[0] === 0 &&
    (item.options === undefined || (Array.isArray(item.options) && item.options.length === 0));
}
