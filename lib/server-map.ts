// Nitrado's nine main DayZ locations, not a claim of availability on every platform.
// https://server.nitrado.net/en-GB/guides/how-to-choose-a-dayz-server-host
// Public city centres only. Never use host coordinates, addresses or region strings.
export const cities = [
  { name: "Frankfurt", country: "Germany", lat: 50.1109, lon: 8.6821 },
  { name: "London", country: "United Kingdom", lat: 51.501941, lon: -0.118668 },
  { name: "Los Angeles", country: "United States", lat: 34.049219, lon: -118.231986 },
  { name: "Miami", country: "United States", lat: 25.7617, lon: -80.1918 },
  { name: "New York", country: "United States", lat: 40.721562, lon: -73.995718 },
  { name: "São Paulo", country: "Brazil", lat: -23.5505, lon: -46.6333 },
  { name: "Singapore", country: "Singapore", lat: 1.294979, lon: 103.853875 },
  { name: "Sydney", country: "Australia", lat: -33.871373, lon: 151.212548 },
  { name: "Tokyo", country: "Japan", lat: 35.686963, lon: 139.749462 },
] as const;

export const countries = [
  { name: "United Kingdom", lat: 54.5, lon: -2.7, codes: ["uk", "gb", "gbr", "great britain"] },
  { name: "United States", lat: 39.8, lon: -98.6, codes: ["us", "usa", "united states of america"] },
  { name: "Germany", lat: 51.16, lon: 10.45, codes: ["de", "deu", "deutschland"] },
  { name: "Brazil", lat: -14.24, lon: -51.93, codes: ["br", "bra", "brasil"] },
  { name: "Singapore", lat: 1.35, lon: 103.82, codes: ["sg", "sgp"] },
  { name: "Australia", lat: -25.27, lon: 133.77, codes: ["au", "aus"] },
  { name: "Japan", lat: 36.2, lon: 138.25, codes: ["jp", "jpn"] },
];

export const locations = [...cities, ...countries.filter(country => country.name !== "Singapore")];
export function hostingCountry(country?: string | null) {
  const code = country?.trim().toLowerCase() ?? "";
  return countries.find(c => c.name.toLowerCase() === code || c.codes.includes(code));
}

export function hostingLocation(source?: string | null, country?: string | null, city?: string | null) {
  if (!source || !["ipapi", "ipwhois", "geoip-country", "geoip-consensus", "geoip-recheck", "nitrado-rental-country", "nitrado"].includes(source)) return null;
  const region = hostingCountry(country);
  if (!region) return null;
  const key = city?.trim().toLowerCase().replace(/^frankfurt am main$/, "frankfurt")
    .replace(/^new york city$/, "new york").replace(/^sao paulo$/, "são paulo");
  // Providers can report the district for the same London host. Do not
  // treat other UK towns as London, or match a district across countries.
  const cityKey = region.name === "United Kingdom" && (key === "canary wharf" || key === "city of london") ? "london" : key;
  const match = source !== "nitrado-rental-country" && source !== "geoip-country" &&
    cities.find(c => c.country === region.name && c.name.toLowerCase() === cityKey);
  return match ? match.name : region.name;
}

export type MapServer = {
  slug: string;
  name: string;
  platform: string;
  mode: string;
  map: string;
  location: string | null;
  pro: boolean;
  state: "Online" | "Offline" | "Restarting" | "Stopping" | "Unconfirmed";
  statusUntil: number;
  players: number | null;
  capacity: number | null;
  playersUntil: number;
};

export function currentServer(row: MapServer, now: number): MapServer {
  const state = row.statusUntil > now ? row.state : "Unconfirmed";
  const players = state === "Online" && row.playersUntil > now ? row.players : null;
  return { ...row, state, players };
}

export function placeLabel(i: number) {
  const place = locations[i];
  if (!place) return "Location unconfirmed";
  return "country" in place
    ? place.name === place.country ? place.name : place.name + " · " + place.country
    : place.name + " · approximate";
}
