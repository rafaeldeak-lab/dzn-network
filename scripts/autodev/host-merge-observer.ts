import { closeSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { openAuthorityRecordStore } from "./authority-record-store";
import { createGitHubAppTargetReader } from "./github-app-target";

/** Defence in depth only: the host still must protect this file and its parents. */
function readHostPrivateKey(path: string): Buffer {
  const before = lstatSync(path);
  if (!before.isFile() || before.nlink !== 1 || before.size < 1 || before.size > 32_768) throw new Error("Invalid host private key file.");
  const descriptor = openSync(path, "r");
  try {
    const opened = fstatSync(descriptor);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs) throw new Error("Host private key changed during opening.");
    const contents = readFileSync(descriptor), after = fstatSync(descriptor), current = lstatSync(path);
    if (!current.isFile() || current.nlink !== 1 || after.nlink !== 1 || current.dev !== opened.dev || current.ino !== opened.ino
      || after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size || contents.length !== opened.size
      || after.mtimeMs !== opened.mtimeMs || current.mtimeMs !== opened.mtimeMs) throw new Error("Host private key changed during reading.");
    return contents;
  } finally { closeSync(descriptor); }
}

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
  const key = readHostPrivateKey(options.privateKeyPath);
  let app: ReturnType<typeof createGitHubAppTargetReader>;
  try {
    app = createGitHubAppTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main",
      appId: options.appId, installationId: options.installationId, privateKey: key, fetchImpl: options.fetchImpl });
  } finally { key.fill(0); }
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
