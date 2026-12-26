// Process-local provenance for a host that has checked the watchdog's private
// readiness frame. This is not a security boundary against compromised host
// code, evidence of executable provenance, or proof that a job has stopped.
const readyRecords = new WeakSet<object>();
const cleanupProtocolRecords = new WeakSet<object>();

export function markNamedJobReady<T extends object>(record: T): T {
  Object.freeze(record);
  readyRecords.add(record);
  return record;
}

export function isNamedJobReady(record: object): boolean {
  return readyRecords.has(record);
}

// A distinct brand prevents an older readiness-only launcher from marking its
// record as cleanup-capable when code versions coexist in the same host.
export function markCleanupProtocolReady<T extends object>(record: T): T {
  if (!readyRecords.has(record)) throw new Error("Named-job readiness is required.");
  cleanupProtocolRecords.add(record);
  return record;
}

export function isCleanupProtocolReady(record: object): boolean {
  return cleanupProtocolRecords.has(record);
}
