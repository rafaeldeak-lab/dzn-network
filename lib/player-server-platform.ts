import { publicServerPlatform } from "./public-server-platform";

export type PlayerPlatform = "PlayStation" | "Xbox" | "PC" | "Unconfirmed";
export type PlayerServer = {
  id: string;
  name: string;
  slug: string | null;
  platform: PlayerPlatform;
  psn: boolean;
};

// A label is presentation only. Verification still requires the matching
// server-side PSN gate or the private Xbox rental check.
function known(value?: string | null): PlayerPlatform | null {
  const key = value?.trim().toLowerCase().replace(/[ _-]/g, "");
  if (key && /^(dayzplaystation[45]?|dayzpsn)$/.test(key)) return "PlayStation";
  if (key && /^(dayzxbox(one)?|dayzxb1|xbone)$/.test(key)) return "Xbox";
  if (key && /^(dayzpc|dayzsteam|windows)$/.test(key)) return "PC";
  const label = publicServerPlatform(value);
  return label === "PlayStation" || label === "Xbox" || label === "PC" ? label : null;
}

export function playerPlatform(platform?: string | null, game?: string | null, file?: string | null): PlayerPlatform {
  const service = known(platform);
  const title = known(game);
  if (service && title && service !== title) return "Unconfirmed";
  return service ?? title ?? known(publicServerPlatform(null, file)) ?? "Unconfirmed";
}

export function serverForCheck(servers: PlayerServer[], id?: string | null, platform?: PlayerPlatform) {
  const candidates = platform ? servers.filter(server => server.platform === platform) : servers;
  return candidates.find(server => server.id === id) ?? candidates[0] ?? servers[0];
}
