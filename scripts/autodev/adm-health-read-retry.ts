type HealthRead = {
  worker?: { heartbeatState?: string | null; heartbeatAgeSeconds?: number | null };
  services?: Array<{ serviceId?: string | null }>;
  retiredServices?: Array<{ serviceId?: string | null }>;
};

// An HTTP 200 may still contain incomplete health data if a D1 read failed.
// Retry that observation, but never substitute an earlier healthy snapshot.
export async function readCompleteAdmHealth<T extends HealthRead>(
  read: () => Promise<T>,
  expectedServiceIds: readonly string[],
  wait: (milliseconds: number) => Promise<void> = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const health = await read();
    const heartbeatAge = health.worker?.heartbeatAgeSeconds;
    if (health.worker?.heartbeatState === "stale" || (typeof heartbeatAge === "number" && heartbeatAge > 15 * 60)) return health;
    const heartbeatMissing = !health.worker || health.worker.heartbeatState === "missing" || health.worker.heartbeatAgeSeconds == null;
    const knownServices = new Set([...(health.services ?? []), ...(health.retiredServices ?? [])].map((item) => item.serviceId));
    const serviceMissing = expectedServiceIds.some((id) => !knownServices.has(id));
    if ((!heartbeatMissing && !serviceMissing) || attempt === 2) return health;
    await wait((attempt + 1) * 1000);
  }
}
