import type { NitradoService } from "./types";

export function trackingBlock(service: Pick<NitradoService,"game"|"platform">) {
  const game = service.game.toLowerCase().replace(/[^a-z0-9]/g,"");
  const platform = (service.platform ?? "").toLowerCase().trim();
  if (/xbox|dayzxb/.test(game) || /xbox|^xb/.test(platform)) return "Xbox tracking is in testing. New links are paused.";
  if (/steam|pc|standalone/.test(game + platform)) return "PC coming soon. Only PlayStation servers can link today.";
  if (/^dayz(ps[45]?|playstation[45]?)$/.test(game) ||
      (game==="dayz" && /^(playstation|ps)[45]?$/.test(platform))) return null;
  return "Could not confirm a PlayStation DayZ service. Xbox is in testing. PC coming soon.";
}
