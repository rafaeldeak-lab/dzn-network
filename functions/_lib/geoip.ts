import { hostingCountry, hostingLocation } from "../../lib/server-map";

const GEO_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const GEO_RETRY_MS = 60 * 60 * 1000;

// Public game host only. The ipapi.co trial is for development, so use
// two keyless HTTPS providers with one shared latency window in production.
const providers = [
  (ip: string) => "https://ipwho.is/" + ip,
  (ip: string) => "https://get.geojs.io/v1/ip/geo/" + ip + ".json",
];

export type ServerGeoLocation = {
  latitude: number | null;
  longitude: number | null;
  country: string | null;
  region: string | null;
  city: string | null;
  timezone: string | null;
  source: string;
  approximate: boolean;
};

export type ServerGeoFields = {
  ip_address?: string | null;
  geo_latitude?: number | null;
  geo_longitude?: number | null;
  geo_last_checked_at?: string | null;
  geo_country?: string | null;
  geo_city?: string | null;
  geo_region?: string | null;
  geo_timezone?: string | null;
  geo_source?: string | null;
};

type GeoLookupOptions = {
  regionHint?: string | null;
  previous?: ServerGeoFields;
  fetcher?: typeof fetch;
};

type GeoIpPayload = {
  ip?: string;
  error?: boolean;
  success?: boolean;
  reason?: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  country_name?: string | null;
  country?: string | null;
  region?: string | null;
  region_name?: string | null;
  city?: string | null;
  timezone?: string | { id?: string | null; name?: string | null } | null;
};

export async function geolocateServerIp(ip: string | null | undefined, options: GeoLookupOptions = {}): Promise<ServerGeoLocation> {
  const normalizedIp = normalizeIp(ip);
  if (!normalizedIp) return fallbackLocation(options.regionHint, "invalid");
  if (!isPublicIpv4(normalizedIp)) return fallbackLocation(options.regionHint, "private");

  const results = await Promise.all(providers.map(url =>
    lookupGeoIpProvider(normalizedIp, url(normalizedIp), options.fetcher ?? fetch)));
  const [primary, secondary] = results.filter(row => row !== null);
  // An unlisted place still counts as evidence against a prior pin. Keep the
  // original city presence separate from the curated public location.
  const first = primary?.location;
  const second = secondary?.location;
  if ((primary && !first) || (secondary && !second)) return fallbackLocation(null, "geoip-conflict");
  if (first && second) {
    if (first.country !== second.country) return fallbackLocation(null, "geoip-conflict");
    if (first.city && first.city === second.city) {
      return { ...first, source: "geoip-consensus", approximate: false };
    }
  }

  // A temporary outage is not a move. Retain corroborated data only for
  // the same address, and only if no current result contradicts it.
  const old = options.previous;
  if (!second && old && normalizeIp(old.ip_address) === normalizedIp &&
      (!first || (old.geo_country === first.country && (!primary.reportedCity || old.geo_city === first.city)))) {
    if ((old.geo_source === "geoip-consensus" || old.geo_source === "geoip-recheck") && old.geo_city && old.geo_country) {
      return { ...storedLocation(old), source: "geoip-recheck" };
    }
    if (!first && old.geo_country && (old.geo_source === "nitrado-rental-country" || old.geo_source === "geoip-country")) {
      return countryOnly(old.geo_country, old.geo_source);
    }
  }
  return first ? countryOnly(first.country, "geoip-country") : fallbackLocation(options.regionHint, "geoip-unavailable");
}

function countryOnly(country: string, source: string): ServerGeoLocation {
  return { latitude: null, longitude: null, country, city: null, timezone: null, region: null, source, approximate: true };
}

function storedLocation(row: ServerGeoFields): ServerGeoLocation {
  return {
    country: row.geo_country ?? null, city: row.geo_city ?? null, region: row.geo_region ?? null,
    latitude: row.geo_latitude ?? null, longitude: row.geo_longitude ?? null, timezone: row.geo_timezone ?? null,
    source: row.geo_source ?? "geoip-unavailable",
    approximate: !row.geo_city,
  };
}

async function lookupGeoIpProvider(ip: string, requestUrl: string, fetcher: typeof fetch) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetcher(requestUrl, {
      credentials: "omit",
      headers: { accept: "application/json" },
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) return null;

    const payload = (await response.json().catch(() => null)) as GeoIpPayload | null;
    if (!payload || payload.error || payload.success === false) return null;

    if (payload.ip !== ip) return null;
    const latitude = finiteNumber(payload.latitude);
    const longitude = finiteNumber(payload.longitude);
    if (
      latitude === null ||
      longitude === null ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) return null;

    const reportedCountry = cleanText(payload.country_name ?? payload.country);
    if (!reportedCountry) return null;
    const country = hostingCountry(reportedCountry);
    const reportedCity = cleanText(payload.city)?.toLowerCase();
    if (!country) return { reportedCity, location: null };
    const label = hostingLocation("geoip-consensus", country.name, reportedCity);
    const isCity = label !== country.name || (country.name === "Singapore" && reportedCity === "singapore");
    return {
      reportedCity,
      location: {
        latitude,
        longitude,
        country: country.name,
        region: cleanText(payload.region ?? payload.region_name),
        city: isCity ? label : null,
        timezone: cleanTimezone(payload.timezone),
      },
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function shouldRefreshServerGeo(row: ServerGeoFields, nextIp: string | null | undefined, now = Date.now()) {
  const currentIp = normalizeIp(row.ip_address);
  const normalizedNext = normalizeIp(nextIp);
  if (currentIp !== normalizedNext || !row.geo_last_checked_at) return true;
  const checkedAt = Date.parse(row.geo_last_checked_at);
  if (!Number.isFinite(checkedAt) || checkedAt > now) return true;
  if (!normalizedNext || !isPublicIpv4(normalizedNext)) return !!row.geo_city || !!row.geo_country;
  const complete = (row.geo_source === "geoip-consensus" || row.geo_source === "nitrado") &&
    !!row.geo_city && !!row.geo_country && Number.isFinite(row.geo_latitude) && Number.isFinite(row.geo_longitude);
  return now - checkedAt >= (complete ? GEO_STALE_MS : GEO_RETRY_MS);
}

// The direct token link and the full onboarding form can run back-to-back.
// Reuse only an exact same-service, same-IP result. Never extend its expiry on a save.
export async function onboardingLocation(db: D1Database, service: { id: string; ipAddress?: string }, linkedId?: string) {
  const previous = linkedId ? await db.prepare(
    `SELECT ip_address, geo_country, geo_region, geo_city, geo_timezone, geo_latitude, geo_longitude,
            geo_source, geo_last_checked_at FROM linked_servers WHERE id = ? AND nitrado_service_id = ?`,
  ).bind(linkedId, service.id).first<ServerGeoFields>().catch(() => null) : null;
  if (previous?.geo_last_checked_at && !shouldRefreshServerGeo(previous, service.ipAddress)) {
    return { ...storedLocation(previous), checkedAt: previous.geo_last_checked_at };
  }
  const geo = await geolocateServerIp(service.ipAddress, { previous: previous ?? undefined });
  return { ...geo, checkedAt: new Date().toISOString() };
}

export function normalizeIp(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === "localhost") return null;
  const withoutProtocol = trimmed.replace(/^https?:\/\//, "");
  const host = withoutProtocol.startsWith("[")
    ? withoutProtocol.slice(1).split("]")[0]
    : withoutProtocol.split("/")[0]?.split(":")[0];
  if (!host || !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  const parts = host.split(".").map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return parts.join(".");
}

export function isPublicIpv4(ip: string) {
  const normalized = normalizeIp(ip);
  if (!normalized) return false;
  const [a, b] = normalized.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0) return false;
  if (a === 192 && b === 88) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51) return false;
  if (a === 203 && b === 0) return false;
  return true;
}

export function fallbackLocation(regionHint: string | null | undefined, reason = "region-fallback"): ServerGeoLocation {
  const region = cleanText(regionHint);
  const location = approximateRegionCoordinates(region);
  if (!location) {
    return {
      latitude: null,
      longitude: null,
      country: null,
      region,
      city: null,
      timezone: null,
      source: reason,
      approximate: true,
    };
  }

  return {
    latitude: location.latitude,
    longitude: location.longitude,
    country: location.country,
    region: location.label,
    city: null,
    timezone: null,
    source: "region-fallback",
    approximate: true,
  };
}

export function locationLabel(location: Pick<ServerGeoLocation, "city" | "region" | "country" | "approximate">) {
  const parts = [location.city, location.region, location.country]
    .map((value) => cleanText(value))
    .filter((value): value is string => Boolean(value));
  const label = parts.length > 0 ? dedupe(parts).join(", ") : null;
  if (!label) return location.approximate ? "Approx. region" : "Location available";
  return location.approximate ? `Approx. region: ${label}` : label;
}

function approximateRegionCoordinates(value: string | null) {
  const text = ` ${value?.toLowerCase() ?? ""} `;
  if (!text.trim()) return null;
  const checks: Array<{ terms: string[]; latitude: number; longitude: number; label: string; country: string | null }> = [
    { terms: ["united kingdom", "great britain", " gb ", " uk ", "london", "england", "scotland", "wales"], latitude: 54.3, longitude: -2.5, label: "United Kingdom", country: "United Kingdom" },
    { terms: ["eu-west", "europe", " eu ", "germany", "deutschland", "berlin", "frankfurt", "france", "spain", "italy", "netherlands", "poland"], latitude: 50.8, longitude: 10.2, label: "Europe", country: null },
    { terms: ["north america", " usa", " us ", "united states", "america", "canada", "mexico", "us-east", "us-west"], latitude: 39.5, longitude: -98.35, label: "North America", country: null },
    { terms: ["south america", "brazil", "argentina", "chile"], latitude: -15.7, longitude: -58.4, label: "South America", country: null },
    { terms: ["asia", "singapore", "japan", "korea", "china", "india"], latitude: 32.4, longitude: 88.2, label: "Asia", country: null },
    { terms: ["oceania", "australia", "sydney", "new zealand"], latitude: -25.3, longitude: 134.5, label: "Oceania", country: null },
  ];
  return checks.find((check) => check.terms.some((term) => text.includes(term))) ?? null;
}

function cleanText(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 120) : null;
}

function cleanTimezone(value: GeoIpPayload["timezone"]) {
  if (typeof value === "object" && value) return cleanText(value.id ?? value.name);
  return cleanText(value);
}

function finiteNumber(value: unknown) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function dedupe(values: string[]) {
  return values.filter((value, index) => values.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index);
}
