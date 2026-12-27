export const sections = [
  "profile", "visibility", "category", "visual-loadout", "discord-event-channels",
  "seasons", "discovery", "promotions", "advertising",
] as const;
export type SettingsSection = typeof sections[number];

export function selectedSection(url: URL): SettingsSection | null {
  const hash = url.hash.slice(1);
  return sections.find((key) => key === hash) ?? sections.find((key) => key === url.searchParams.get("focus")) ?? null;
}

export function sectionUrl(current: URL, serverId: string, section: SettingsSection | null) {
  const url = new URL(current);
  url.searchParams.set("serverId", serverId);
  url.searchParams.delete("focus");
  url.hash = section ?? "";
  return url;
}

export type ListingEdit = "description" | "visibility" | "proAdvert";

export function listingPatch(kind: ListingEdit, values: {
  description: string;
  visibility: "public" | "hidden";
  advertBannerUrl: string;
  advertBannerAlt: string;
  ownerAnnouncement: string;
  freshWipePromo: string;
  discordEmbedBannerUrl: string;
  discordEmbedAccentColor: string;
}, access?: {
  canUseCustomBanner: boolean;
  canUseOwnerAnnouncement: boolean;
  canUseProDiscordEmbeds: boolean;
}) {
  // The API checks Pro entitlements on the presence of a key, even when its value is empty.
  if (kind === "description") return { description: values.description };
  if (kind === "visibility") return { visibility: values.visibility };
  return {
    ...(access?.canUseCustomBanner && { advertBannerUrl: values.advertBannerUrl, advertBannerAlt: values.advertBannerAlt }),
    ...(access?.canUseOwnerAnnouncement && { ownerAnnouncement: values.ownerAnnouncement, freshWipePromo: values.freshWipePromo }),
    ...(access?.canUseProDiscordEmbeds && access.canUseCustomBanner && { discordEmbedBannerUrl: values.discordEmbedBannerUrl }),
    ...(access?.canUseProDiscordEmbeds && access.canUseOwnerAnnouncement && { discordEmbedAccentColor: values.discordEmbedAccentColor }),
  };
}
