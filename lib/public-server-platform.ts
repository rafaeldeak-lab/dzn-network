/** Canonical public labels. Never infer a console from server names or community tags. */
export function publicServerPlatform(platform?: string | null, ...admFiles: (string | null | undefined)[]) {
  const label = platform?.trim();
  const key = label?.toLowerCase().replace(/[\s_-]/g, "");
  if (key && /^(?:ps[n45]?|playstation[45]?|dayzps[45]?)$/.test(key)) return "PlayStation";
  if (key && /^(?:xbox.*|xb1?|x1|dayzxb)$/.test(key)) return "Xbox";
  if (key && /^(?:pc|steam|dayzstandalone)$/.test(key)) return "PC";
  if (label && !/^(?:unknown|unconfirmed|n\/a)$/i.test(label)) return label;

  // Older listings may predate platform metadata. Only accept DayZ console log basenames.
  for (const file of admFiles) {
    const name = file?.split(/[\\/]/).pop();
    const consoleId = name?.match(/^DayZServer_(PS[45]|X1|Xbox)_x64_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.adm$/i)?.[1];
    if (consoleId) return /^PS/i.test(consoleId) ? "PlayStation" : "Xbox";
  }
  return null;
}
