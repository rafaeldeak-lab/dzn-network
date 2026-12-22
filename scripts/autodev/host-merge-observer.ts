import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { openAuthorityRecordStore } from "./authority-record-store";
import { createGitHubAppTargetReader } from "./github-app-target";

/**
 * Trusted-host-only audit connector for the DZN repository. Its key, database,
 * fetch implementation and task selection must never be supplied by a worker.
 * Observations are read-only and cannot issue or authorize a merge or release.
 * The host must separately protect its process, key and database from workers.
 */
export function openDznMergeObservationHost(options: {
  databasePath: string;
  privateKeyPath: string;
  appId: number;
  installationId: number;
  fetchImpl?: typeof fetch;
}) {
  if (!options || !isAbsolute(options.databasePath) || !isAbsolute(options.privateKeyPath)
    || !lstatSync(options.privateKeyPath).isFile()) throw new Error("Invalid host observation configuration.");
  const app = createGitHubAppTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main",
    appId: options.appId, installationId: options.installationId, privateKey: readFileSync(options.privateKeyPath),
    fetchImpl: options.fetchImpl });
  const store = openAuthorityRecordStore(options.databasePath, { mergeObserver: app });
  let closed = false, busy = false;
  async function exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (closed || busy) throw new Error("Host observation is unavailable.");
    busy = true;
    try { return await operation(); } finally { busy = false; }
  }
  return Object.freeze({
    // A successful scope check is a point-in-time read-only observation.
    inspectRepositoryScope: () => exclusive(async () => Boolean(await app.inspectRepositoryReadScope())),
    observeMergedPullRequest: (authorityId: string, taskId: string, pullRequestNumber: number) =>
      exclusive(() => store.observeMergedPullRequest(authorityId, taskId, pullRequestNumber)),
    close() {
      if (busy) throw new Error("Host observation is in progress.");
      if (!closed) { closed = true; store.close(); }
    },
  });
}
