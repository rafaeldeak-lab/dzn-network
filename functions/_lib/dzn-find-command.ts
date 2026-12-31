import command from "../../docs/discord/dzn-find-command.json";

type Command = { id?: unknown; application_id?: unknown; guild_id?: unknown; type?: unknown; name?: unknown; description?: unknown;
  default_member_permissions?: unknown; integration_types?: unknown; contexts?: unknown; options?: unknown };

/** Recognise only the exact global command this code knows how to handle. */
export function isExpectedDznFind(value: unknown, appId: string): boolean {
  if (!value || typeof value !== "object") return false;
  const item = value as Command;
  if (typeof item.id !== "string" || !/^\d{17,20}$/.test(item.id) || item.application_id !== appId || item.guild_id != null ||
      item.type !== command.type || item.name !== command.name || item.description !== command.description || item.default_member_permissions != null ||
      !Array.isArray(item.integration_types) || item.integration_types.length !== 1 || item.integration_types[0] !== 0 ||
      !Array.isArray(item.contexts) || item.contexts.length !== 1 || item.contexts[0] !== 0 || !Array.isArray(item.options) ||
      item.options.length !== command.options.length) return false;
  const options = item.options;
  return command.options.every((expected, index) => {
    const option = options[index] as Record<string, unknown> | null;
    if (!option || option.type !== expected.type || option.name !== expected.name || option.description !== expected.description ||
        (option.required !== undefined && option.required !== false) || (option.autocomplete !== undefined && option.autocomplete !== false) ||
        (option.min_length !== undefined && option.min_length !== 0)) return false;
    if ("max_length" in expected ? option.max_length !== expected.max_length : option.max_length !== undefined) return false;
    if (expected.choices) {
      const choices = option.choices;
      if (!Array.isArray(choices) || choices.length !== expected.choices.length) return false;
      return expected.choices.every((choice, i) => {
        const actual = choices[i] as { name?: unknown; value?: unknown } | null;
        return actual?.name === choice.name && actual.value === choice.value;
      });
    }
    return option.choices === undefined || (Array.isArray(option.choices) && option.choices.length === 0);
  });
}
