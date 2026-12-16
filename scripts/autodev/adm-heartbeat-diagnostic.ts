/** Do not confuse a failed heartbeat query with a successful query returning no row. */
export function describeMissingHeartbeat(warnings: string[] | undefined) {
  const failure = warnings?.find((warning) => /^ADM Worker heartbeat:\s/i.test(warning));
  if (failure && /D1 DB is overloaded|too many resources consumed/i.test(failure)) {
    return {
      title: "ADM database overloaded",
      detail: "The heartbeat query failed because the database was overloaded. The worker's heartbeat could not be verified.",
    };
  }
  if (failure) {
    return {
      title: "ADM heartbeat query failed",
      detail: "The database query for the worker heartbeat failed. The worker's heartbeat could not be verified.",
    };
  }
  return { title: "worker heartbeat missing", detail: "No ADM Worker heartbeat row was found." };
}
