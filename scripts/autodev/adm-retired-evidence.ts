/** Only services deliberately retired in authenticated DZN state may skip live ADM gates. */
export type RetiredAdmService = {
  serviceId: string | null;
  linkedStatus: string | null;
  lifecycleStatus: string | null;
  publicSlug: string | null;
  listingVisibility: string | null;
};

type RetiredAssessment =
  | { kind: "not-retired" }
  | { kind: "invalid"; reason: string }
  | { kind: "retired"; publicSlug: string | null };

// The owner requested that this retired server remain publicly discoverable.
const REQUIRED_PUBLIC_ARCHIVE: Readonly<Record<string, string>> = Object.freeze({ "17428528": "pandora-dayz" });

export function assessRetiredAdmService(serviceId: string, records: unknown): RetiredAssessment {
  if (!Array.isArray(records)) return { kind: "not-retired" };
  const matches = records.filter((value): value is RetiredAdmService =>
    Boolean(value) && typeof value === "object" && (value as RetiredAdmService).serviceId === serviceId);
  if (matches.length === 0) return { kind: "not-retired" };
  if (matches.length !== 1) return { kind: "invalid", reason: "Retired service identity is ambiguous." };
  const record = matches[0];
  if (record.lifecycleStatus !== "legacy_offline" && record.lifecycleStatus !== "final_sync_complete") {
    return { kind: "invalid", reason: "Service is not confirmed as a retired lifecycle state." };
  }
  const expectedSlug = REQUIRED_PUBLIC_ARCHIVE[serviceId];
  if (record.linkedStatus !== "inactive" && record.linkedStatus !== "legacy_offline"
    && !(expectedSlug && record.linkedStatus === "live")) {
    return { kind: "invalid", reason: "Service status does not confirm deliberate retirement." };
  }
  if (expectedSlug && (record.publicSlug !== expectedSlug || record.listingVisibility !== "public")) {
    return { kind: "invalid", reason: "The expected public historical listing is not configured." };
  }
  return { kind: "retired", publicSlug: expectedSlug ?? null };
}

/** Check live public evidence rather than treating a missing ADM service as proof of retirement. */
export function hasCurrentPublicHistoricalEvidence(slug: string, archive: unknown, profile: unknown): boolean {
  if (!archive || typeof archive !== "object" || !profile || typeof profile !== "object") return false;
  const listing = archive as { ok?: unknown; servers?: unknown };
  const page = profile as { ok?: unknown; selected_slug?: unknown; source?: unknown; stale?: unknown; server?: unknown };
  if (listing.ok !== true || !Array.isArray(listing.servers)
    || !listing.servers.some((entry) => Boolean(entry) && typeof entry === "object" && (entry as { slug?: unknown }).slug === slug)) return false;
  if (page.ok !== true || page.selected_slug !== slug || page.source !== "live" || page.stale !== false
    || !page.server || typeof page.server !== "object") return false;
  const server = page.server as { public_slug?: unknown; status?: unknown; lifecycle?: unknown; total_kills?: unknown };
  if (server.public_slug !== slug || server.status !== "historical" || typeof server.total_kills !== "number"
    || !Number.isFinite(server.total_kills) || server.total_kills <= 0 || !server.lifecycle || typeof server.lifecycle !== "object") return false;
  const lifecycle = server.lifecycle as { status?: unknown; historical?: unknown };
  return (lifecycle.status === "legacy_offline" || lifecycle.status === "final_sync_complete") && lifecycle.historical === true;
}
