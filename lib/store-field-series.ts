// Only developer-curated keys resolve to assets. A design never grants an entitlement.
export const fieldTypes = {
  supporter_pack: { kind: "supporter_card", title: "Supporter pack", use: "Animated supporter card for your Player Vault and optional public showcase." },
  profile_theme: { kind: "theme_pack", title: "Profile theme", use: "Animated scene for your Player Vault. Equip it behind your featured card on your profile." },
  calling_card_pack: { kind: "cosmetic_entitlement", title: "Calling card pack", use: "Animated calling card and matching callsign banner for your Player Vault showcase." },
  chat_cosmetic_pack: { kind: "chat_badge", title: "Chat cosmetic pack", use: "Vault card and animated channel badge for your personal view of DZN Comms." },
  group_branding_pack: { kind: "cosmetic_entitlement", title: "Group branding pack", use: "Vault card and animated squad banner with your group name in your view of private DZN Comms groups." },
  event_presentation_theme: { kind: "event_theme", title: "Event presentation theme", use: "Vault card and animated header for your view of the Competition Centre and event pages." },
} as const;

export type FieldType = keyof typeof fieldTypes;
type Weather = "gold" | "signal" | "mist" | "frost" | "forest" | "gas" | "ember" | "storm";

function card(id: string, name: string, type: FieldType, edition: string, weather: Weather,
  colour: string, x: number, y: number, aspect: number, video?: string) {
  const spec = fieldTypes[type];
  return {
    key: `dzn-field-${id}`, name, type, edition, kind: spec.kind, description: spec.use,
    price: type === "supporter_pack" ? 300 : 200,
    weather, colour, x, y, aspect, image: `/store/cards/field/${id}.webp`, video,
    previewVideo: video && (type === "event_presentation_theme" || type === "group_branding_pack") ? `/store/cards/field/${id}-preview.mp4` : undefined,
  };
}

export const fieldSeries = [
  card("toxic-crown", "Toxic Crown", "supporter_pack", "Gas zone · Tier God", "gold", "#dbfb46", 59, 28, 0.8, "/store/cards/field/toxic-crown.mp4"),
  card("seraph-station", "Seraph Station", "supporter_pack", "Astral Division · Seraph", "signal", "#4af5ff", 58, 29, 0.8),
  card("blue-static", "Blue Static", "supporter_pack", "Bunker watch · Tier God", "mist", "#59d8ff", 55, 18, 0.5),
  card("sakhal-whiteout", "Sakhal Whiteout", "profile_theme", "Sakhal · Glacier pass", "frost", "#bdc3ff", 64, 16, 0.5),
  card("livonia-ghost", "Livonia Ghost", "profile_theme", "Livonia · Pine line", "forest", "#c5ef74", 63, 23, 0.5),
  card("cherno-black-ice", "Cherno Black Ice", "profile_theme", "Chernarus · Frozen streets", "frost", "#40bcff", 62, 16, 0.5),
  card("skull-patrol", "Skull Patrol", "calling_card_pack", "Tisy · Heavy unit", "ember", "#ff4e30", 61, 17, 0.5),
  card("emberwolf", "Emberwolf", "calling_card_pack", "Northwest airfield · Breach", "gold", "#ffc04a", 55, 16, 0.8),
  card("rify-exclusion", "Rify Exclusion", "calling_card_pack", "Rify · Quarantine", "gas", "#bcf934", 59, 21, 0.5),
  card("pink-smoke", "Pink Smoke", "chat_cosmetic_pack", "Coast · Open channel", "mist", "#ff518a", 57, 25, 0.5),
  card("bunker-relay", "Bunker Relay", "chat_cosmetic_pack", "Dambog · Relay 09", "signal", "#9990ff", 63, 24, 0.8),
  card("yellow-band", "Yellow Band", "chat_cosmetic_pack", "Radio Zenit · Watch", "gold", "#ffd642", 49, 16, 0.5),
  card("green-division", "Green Division", "group_branding_pack", "Livonia · Scout company", "gas", "#c5ff5c", 61, 14, 0.8, "/store/cards/field/green-division.mp4"),
  card("ash-company", "Ash Company", "group_branding_pack", "Kamyshovo · Outriders", "ember", "#ff943c", 64, 23, 0.8, "/store/cards/field/ash-company.mp4"),
  card("icebreakers", "Icebreakers", "group_branding_pack", "Sakhal · Ice patrol", "frost", "#9ce5ff", 38, 22, 0.8, "/store/cards/field/icebreakers.mp4"),
  card("vybor-storm", "Vybor Storm", "event_presentation_theme", "Vybor · Long range", "storm", "#ff509d", 57, 18, 0.8, "/store/cards/field/vybor-storm.mp4"),
  card("red-extraction", "Red Extraction", "event_presentation_theme", "Elektro · Evacuation", "ember", "#ff433d", 48, 22, 0.8, "/store/cards/field/red-extraction.mp4"),
  card("firebreak", "Firebreak", "event_presentation_theme", "Balota · Last stand", "ember", "#ff803a", 61, 20, 0.5, "/store/cards/field/firebreak.mp4"),
] as const;
export type FieldDesign = (typeof fieldSeries)[number];

export function fieldDesign(key?: string | null) {
  return fieldSeries.find((item) => item.key === key);
}

export function matchesFieldProduct(key: string, type: string, kind: string) {
  const design = fieldDesign(key);
  return !!design && design.type === type && design.kind === kind;
}

export function fieldFromVault(id?: string) {
  return id?.startsWith("supporter:") ? fieldDesign(id.slice(10)) : undefined;
}

export type StoreRuntime = {
  mode: "live" | "test" | null;
  publicCatalogEnabled: boolean;
  checkoutEnabled: boolean;
  paymentsEnabled: boolean;
  fulfilmentEnabled: boolean;
  vaultReady: boolean;
  publications: { product_id: string; price_id: string; status: string; available: number }[] | null;
};
