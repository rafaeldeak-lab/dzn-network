import { createPrivateKey, KeyObject, sign } from "node:crypto";
import { createGitHubTargetReader } from "./github-target";

const MAX_RESPONSE_BYTES = 131_072;
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,99})$/;
const READ_PERMISSIONS = Object.freeze({ administration: "read", checks: "read", contents: "read", pull_requests: "read", statuses: "read" });

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid GitHub app response.");
  return value as Record<string, unknown>;
}

async function json(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) throw new Error("GitHub app request failed.");
  const length = Number(response.headers.get("content-length") ?? 0);
  if (!Number.isFinite(length) || length < 0 || length > MAX_RESPONSE_BYTES) throw new Error("GitHub app response is too large.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) throw new Error("GitHub app response is too large.");
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/**
 * Host-only read adapter. Tokens are limited to one repository and read-only
 * permissions and revoked after each operation. This does not authenticate the
 * host, prove key isolation, satisfy review policy, merge, or authorize release.
 * Never supply a task-controlled fetch implementation, callback or key.
 */
export function createGitHubAppTargetReader(options: {
  owner: string;
  repository: string;
  targetBranch: string;
  appId: number;
  installationId: number;
  privateKey: string | Buffer | KeyObject;
  approvedHumanReviewerIds?: readonly number[];
  fetchImpl?: typeof fetch;
}) {
  if (!options || !NAME.test(options.owner) || !NAME.test(options.repository)
    || !Number.isSafeInteger(options.appId) || options.appId < 1
    || !Number.isSafeInteger(options.installationId) || options.installationId < 1) throw new Error("Invalid GitHub app configuration.");
  const key = options.privateKey instanceof KeyObject ? options.privateKey : createPrivateKey(options.privateKey);
  if (!key || key.type !== "private" || key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error("Invalid GitHub app key.");
  }
  const { owner, repository, targetBranch, appId, installationId } = options;
  const reviewers = [...(options.approvedHumanReviewerIds ?? [])];
  const fetcher = options.fetchImpl ?? fetch;
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };

  async function observe<T>(operation: (reader: ReturnType<typeof createGitHubTargetReader>) => Promise<T>): Promise<T | undefined> {
    let token: string | undefined;
    let value: T | undefined;
    let revoked = false;
    try {
      const now = Math.floor(Date.now() / 1000);
      const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const input = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 60, exp: now + 540, iss: String(appId) })}`;
      const jwt = `${input}.${sign("RSA-SHA256", Buffer.from(input), key).toString("base64url")}`;
      const response = await fetcher(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { ...headers, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
        body: JSON.stringify({ repositories: [repository], permissions: READ_PERMISSIONS }),
      });
      const issued = record(await json(response));
      if (typeof issued.token !== "string" || issued.token.length < 10 || issued.token.length > 4096 || /[\r\n]/.test(issued.token)) {
        throw new Error("Invalid installation token.");
      }
      token = issued.token;
      const perms = record(issued.permissions);
      if (issued.repository_selection !== "selected" || typeof issued.expires_at !== "string"
        || !Number.isFinite(Date.parse(issued.expires_at)) || Date.parse(issued.expires_at) <= Date.now()
        || Date.parse(issued.expires_at) > Date.now() + 65 * 60_000
        || Object.entries(READ_PERMISSIONS).some(([name, value]) => perms[name] !== value)
        || Object.entries(perms).some(([name, value]) => name !== "metadata" && !Object.prototype.hasOwnProperty.call(READ_PERMISSIONS, name) && value !== "none")
        || (perms.metadata !== undefined && perms.metadata !== "read")) throw new Error("Installation token is not read-only.");
      const repositories = record(await json(await fetcher("https://api.github.com/installation/repositories?per_page=100", {
        headers: { ...headers, Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(10_000),
      })));
      if (repositories.total_count !== 1 || !Array.isArray(repositories.repositories) || repositories.repositories.length !== 1
        || String(record(repositories.repositories[0]).full_name).toLowerCase() !== `${owner}/${repository}`.toLowerCase()) {
        throw new Error("Installation token has unexpected repositories.");
      }
      const reader = createGitHubTargetReader({ owner, repository, targetBranch, token, approvedHumanReviewerIds: reviewers, fetchImpl: fetcher });
      value = await operation(reader);
    } catch {
      // Provider failures and malformed responses never authorize an observation.
    } finally {
      if (token) {
        // Retry once to reduce the lifetime of a token after a transient
        // provider or network error. Unknown revocation still fails closed.
        for (let attempt = 0; attempt < 2 && !revoked; attempt++) {
          try {
            const response = await fetcher("https://api.github.com/installation/token", {
              method: "DELETE", headers: { ...headers, Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(10_000),
            });
            revoked = response.status === 204;
          } catch { /* A failed revocation denies the observation. */ }
        }
      }
    }
    return revoked ? value : undefined;
  }

  return Object.freeze({
    // This confirms only the short-lived read token's repository scope. It
    // cannot attest the installation's full scope or authorize a release.
    inspectRepositoryReadScope: () => observe(async () => Object.freeze({
      kind: "read-only-repository-token-observation" as const,
      repository: `${owner}/${repository}`, appId, installationId,
    })),
    read: (...args: Parameters<ReturnType<typeof createGitHubTargetReader>["read"]>) => observe((reader) => reader.read(...args)),
    inspectSingleCommitCandidate: (...args: Parameters<ReturnType<typeof createGitHubTargetReader>["inspectSingleCommitCandidate"]>) => observe((reader) => reader.inspectSingleCommitCandidate(...args)),
    inspectResolvedConversations: (pullRequestNumber: number, expectedHeadSha: string, expectedBaseSha: string) =>
      observe((reader) => reader.inspectResolvedConversations(pullRequestNumber, expectedHeadSha, expectedBaseSha)),
    inspectSuccessfulChecks: (pullRequestNumber: number, expectedHeadSha: string, expectedBaseSha: string,
      checks: Parameters<ReturnType<typeof createGitHubTargetReader>["inspectSuccessfulChecks"]>[3]) => {
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 20) return Promise.resolve(undefined);
      let snapshot: readonly Readonly<{ context: string; appId: number }>[];
      try { snapshot = Object.freeze(checks.map(({ context, appId }) => Object.freeze({ context, appId }))); }
      catch { return Promise.resolve(undefined); }
      return observe((reader) => reader.inspectSuccessfulChecks(pullRequestNumber, expectedHeadSha, expectedBaseSha, snapshot));
    },
    inspectBranchProtection: (checks: Parameters<ReturnType<typeof createGitHubTargetReader>["inspectBranchProtection"]>[0]) => {
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 20) return Promise.resolve(undefined);
      // Token issuance yields before the target reader sees its input. Never
      // let a caller change the expected check identities during that wait.
      let snapshot: readonly Readonly<{ context: string; appId: number }>[];
      try { snapshot = Object.freeze(checks.map(({ context, appId }) => Object.freeze({ context, appId }))); }
      catch { return Promise.resolve(undefined); }
      return observe((reader) => reader.inspectBranchProtection(snapshot));
    },
    inspectOwnerPublishPolicy: (checks: Parameters<ReturnType<typeof createGitHubTargetReader>["inspectOwnerPublishPolicy"]>[0]) => {
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 20) return Promise.resolve(undefined);
      let snapshot: readonly Readonly<{ context: string; appId: number }>[];
      try { snapshot = Object.freeze(checks.map(({ context, appId }) => Object.freeze({ context, appId }))); }
      catch { return Promise.resolve(undefined); }
      return observe((reader) => reader.inspectOwnerPublishPolicy(snapshot));
    },
    readMergedPullRequest: (...args: Parameters<ReturnType<typeof createGitHubTargetReader>["readMergedPullRequest"]>) => observe((reader) => reader.readMergedPullRequest(...args)),
    inspectSquashContent: (...args: Parameters<ReturnType<typeof createGitHubTargetReader>["inspectSquashContent"]>) => observe((reader) => reader.inspectSquashContent(...args)),
    readIndependentHumanReview: (pullRequestNumber: number, expectedHeadSha: string, implementerGithubId: number,
      checks: Parameters<ReturnType<typeof createGitHubTargetReader>["readIndependentHumanReview"]>[3]) => {
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 20) return Promise.resolve(undefined);
      // The token request yields before the reader runs. Freeze the expected
      // check identities before that yield, just as for policy observation.
      let snapshot: readonly Readonly<{ context: string; appId: number }>[];
      try { snapshot = Object.freeze(checks.map(({ context, appId }) => Object.freeze({ context, appId }))); }
      catch { return Promise.resolve(undefined); }
      return observe((reader) => reader.readIndependentHumanReview(pullRequestNumber, expectedHeadSha, implementerGithubId, snapshot));
    },
  });
}
