import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { openAuthorityRecordStore } from "./authority-record-store";
import { createGitHubAppTargetReader } from "./github-app-target";
import { readProtectedGitHubAppKey } from "./protected-github-app-key";
import { openProtectedAuthorityStore } from "./protected-authority-store";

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

/** Reject obvious worker-accessible aliases; host-owned ACLs remain required. */
function validateHostDatabasePath(path: string) {
  if (process.platform === "win32" && (!/^[A-Za-z]:\\/.test(path) || path.slice(2).includes(":"))) {
    throw new Error("Invalid host database path.");
  }
  const parent = realpathSync(dirname(path));
  const resolved = join(parent, basename(path));
  if (process.platform === "win32") {
    const profile = process.env.USERPROFILE;
    if (!profile || !isAbsolute(profile)) throw new Error("Host worktree root is unavailable.");
    const rootPath = join(profile, ".codex", "worktrees");
    const root = existsSync(rootPath) ? realpathSync(rootPath) : rootPath;
    const part = relative(root, resolved);
    if (!part || (part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part))) {
      throw new Error("Host database must not be inside worker worktrees.");
    }
  }
  let file: ReturnType<typeof lstatSync> | undefined;
  try { file = lstatSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (file && (!file.isFile() || file.nlink !== 1)) throw new Error("Invalid host database file.");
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
  /** Host-provisioned GitHub user IDs, independently confirmed to be human. */
  approvedHumanReviewerIds?: readonly number[];
  fetchImpl?: typeof fetch;
}) {
  if (!options || !isAbsolute(options.databasePath) || !isAbsolute(options.privateKeyPath)
    || !lstatSync(options.privateKeyPath).isFile()) throw new Error("Invalid host observation configuration.");
  validateHostDatabasePath(options.databasePath);
  if (existsSync(options.databasePath) && realpathSync(options.databasePath).toLowerCase() === realpathSync(options.privateKeyPath).toLowerCase()) {
    throw new Error("Host database and private key must be separate files.");
  }
  const reviewers = options.approvedHumanReviewerIds ?? [];
  if (!Array.isArray(reviewers) || reviewers.length > 50
    || reviewers.some((id) => !Number.isSafeInteger(id) || id < 1)
    || new Set(reviewers).size !== reviewers.length) throw new Error("Invalid trusted reviewer configuration.");
  const approvedHumanReviewerIds = Object.freeze([...reviewers]);
  const key = readHostPrivateKey(options.privateKeyPath);
  let app: ReturnType<typeof createGitHubAppTargetReader>;
  try {
    app = createGitHubAppTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main",
      appId: options.appId, installationId: options.installationId, privateKey: key,
      approvedHumanReviewerIds, fetchImpl: options.fetchImpl });
  } finally { key.fill(0); }
  const store = openAuthorityRecordStore(options.databasePath, { mergeObserver: app });
  return createObservationHost(app, store);
}

/**
 * Dedicated service path. Credentials and journal are opened only through
 * their fixed, protected Windows locations. This connector is still read-only;
 * it is not a merge provider or a zero-spend authorization.
 */
export function openProtectedDznMergeObservationHost(options: { appId: number; installationId: number }) {
  if (!options || !Number.isSafeInteger(options.appId) || options.appId < 1
    || !Number.isSafeInteger(options.installationId) || options.installationId < 1) throw new Error("Invalid host observation configuration.");
  const key = readProtectedGitHubAppKey();
  let app: ReturnType<typeof createGitHubAppTargetReader>;
  try {
    app = createGitHubAppTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main",
      appId: options.appId, installationId: options.installationId, privateKey: key });
  } finally { key.fill(0); }
  return createObservationHost(app, openProtectedAuthorityStore({ mergeObserver: app }));
}

function createObservationHost(app: ReturnType<typeof createGitHubAppTargetReader>, store: ReturnType<typeof openAuthorityRecordStore>) {
  let closed = false, busy = false;
  async function exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (closed || busy) throw new Error("Host observation is unavailable.");
    busy = true;
    try { return await operation(); } finally { busy = false; }
  }
  return Object.freeze({
    // A successful scope check is a point-in-time read-only observation.
    inspectRepositoryScope: () => exclusive(async () => Boolean(await app.inspectRepositoryReadScope())),
    // This observation cannot replace GitHub's required conversation rule at merge time.
    inspectResolvedConversations: (pullRequestNumber: number, expectedHeadSha: string, expectedBaseSha: string) =>
      exclusive(() => app.inspectResolvedConversations(pullRequestNumber, expectedHeadSha, expectedBaseSha)),
    inspectSuccessfulChecks: (pullRequestNumber: number, expectedHeadSha: string, expectedBaseSha: string,
      checks: Parameters<typeof app.inspectSuccessfulChecks>[3]) => {
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 20) throw new Error("Invalid expected branch checks.");
      const expected = Object.freeze(checks.map(({ context, appId }) => Object.freeze({ context, appId })));
      return exclusive(() => app.inspectSuccessfulChecks(pullRequestNumber, expectedHeadSha, expectedBaseSha, expected));
    },
    // The host supplies the expected check identities. This remains only a
    // snapshot, not proof of non-bypassable merge enforcement or a review.
    inspectBranchProtection: (checks: Parameters<typeof app.inspectBranchProtection>[0]) => {
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 20) throw new Error("Invalid expected branch checks.");
      // The app issues a token before it reads branch policy. Capture the
      // host's check identities before that asynchronous boundary.
      const expected = Object.freeze(checks.map(({ context, appId }) => Object.freeze({ context, appId })));
      return exclusive(() => app.inspectBranchProtection(expected));
    },
    // This policy observation is not the owner's authorization and cannot
    // trigger or approve a merge. It only describes the GitHub-side gates.
    inspectOwnerPublishPolicy: (checks: Parameters<typeof app.inspectOwnerPublishPolicy>[0]) => {
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 20) throw new Error("Invalid expected branch checks.");
      const expected = Object.freeze(checks.map(({ context, appId }) => Object.freeze({ context, appId })));
      return exclusive(() => app.inspectOwnerPublishPolicy(expected));
    },
    // This remains a read-only, point-in-time observation. Only host-owned
    // configuration may choose the expected checks, implementer and humans.
    // A current approval never initiates or authorises a merge by itself.
    inspectIndependentReview: (pullRequestNumber: number, expectedHeadSha: string, implementerGithubId: number,
      checks: Parameters<typeof app.inspectBranchProtection>[0]) => {
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 20) throw new Error("Invalid expected branch checks.");
      const expected = Object.freeze(checks.map(({ context, appId }) => Object.freeze({ context, appId })));
      return exclusive(() => app.readIndependentHumanReview(pullRequestNumber, expectedHeadSha, implementerGithubId, expected));
    },
    observeMergedPullRequest: (authorityId: string, taskId: string, pullRequestNumber: number) =>
      exclusive(() => store.observeMergedPullRequest(authorityId, taskId, pullRequestNumber)),
    close() {
      if (busy) throw new Error("Host observation is in progress.");
      if (!closed) { closed = true; store.close(); }
    },
  });
}
