// The static site opens organiser-created events through its tournament page.
// Never let stored data select the destination or inject Discord markup.
export function discordPublicEventUrl(slug: unknown): string | null {
  if (typeof slug !== "string" || !/^[a-z0-9-]{1,120}$/.test(slug)) return null;
  return `https://dayz-network.com/events/tournaments?event=${slug}`;
}
