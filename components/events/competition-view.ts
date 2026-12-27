import type { EventMatch } from "./event-data";

// The static export cannot pre-render slugs that organisers create later.
export function eventUrl(slug: string, bracket = false) {
  const params = new URLSearchParams({ event: slug });
  if (bracket) params.set("view", "bracket");
  return `/events/tournaments?${params}`;
}

export function bracketChampion(matches: EventMatch[]) {
  const finals = matches.filter((match) => match.round_number >= 3);
  if (finals.length !== 1) return null;
  const final = finals[0];
  if (final.round_number !== 3 || final.match_status !== "completed" || !final.winner_server_id) return null;
  if (![final.left_server.server_id, final.right_server.server_id].includes(final.winner_server_id)) return null;
  return final.winner_name;
}
