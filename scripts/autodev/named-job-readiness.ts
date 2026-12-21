// Process-local provenance for a host that has checked the watchdog's private
// readiness frame. This is not a security boundary against compromised host
// code, evidence of executable provenance, or proof that a job has stopped.
const readyRecords = new WeakSet<object>();

export function markNamedJobReady<T extends object>(record: T): T {
  Object.freeze(record);
  readyRecords.add(record);
  return record;
}

export function isNamedJobReady(record: object): boolean {
  return readyRecords.has(record);
}
