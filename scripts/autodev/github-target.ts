import type { TrustedPullRequestTarget } from "./standing-authority";

type JsonObject = Record<string, unknown>;
const SHA = /^[0-9a-f]{40}$/;
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,99})$/;
const BRANCH = /^(?!.*(?:\.\.|\/\/|@\{|\.lock(?:\/|$)))[A-Za-z0-9_./-]{1,128}$/;
const MAX_RESPONSE_BYTES = 131_072;

function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid provider response.");
  return value as JsonObject;
}

/**
 * Host-only, read-only observation. This is not review evidence, a merge
 * authorisation, or an atomic guarantee that the target cannot move later.
 * The caller must keep the returned client and credential away from task code.
 */
export function createGitHubTargetReader(options: {
  owner: string;
  repository: string;
  targetBranch: string;
  token: string;
  fetchImpl?: typeof fetch;
}) {
  const { owner, repository, targetBranch, token } = options;
  if (!NAME.test(owner) || !NAME.test(repository) || !BRANCH.test(targetBranch)
    || targetBranch.startsWith("/") || targetBranch.endsWith("/") || !token.trim()
    || /[\r\n]/.test(token)) throw new Error("Invalid host configuration.");
  const request = options.fetchImpl ?? fetch;
  const apiRoot = `https://api.github.com/repos/${owner}/${repository}`;
  const expectedRepo = `${owner}/${repository}`.toLowerCase();

  async function get(path: string): Promise<JsonObject> {
    const response = await request(`${apiRoot}${path}`, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
    });
    if (!response.ok || !response.body) throw new Error("Provider request failed.");
    const declaredLength = Number(response.headers.get("content-length") ?? 0);
    if (!Number.isFinite(declaredLength) || declaredLength > MAX_RESPONSE_BYTES) throw new Error("Provider response is too large.");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > MAX_RESPONSE_BYTES) throw new Error("Provider response is too large.");
        chunks.push(part.value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  }

  async function read(pullRequestNumber: number, expectedHeadSha: string): Promise<TrustedPullRequestTarget | undefined> {
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 || !SHA.test(expectedHeadSha)) return undefined;
    try {
      const pull = await get(`/pulls/${pullRequestNumber}`);
      const base = object(pull.base), head = object(pull.head);
      const baseRepo = object(base.repo), headRepo = object(head.repo);
      if (pull.number !== pullRequestNumber || pull.state !== "open" || pull.draft !== false || pull.merged !== false
        || base.ref !== targetBranch || typeof base.sha !== "string" || !SHA.test(base.sha)
        || head.sha !== expectedHeadSha || typeof baseRepo.full_name !== "string" || baseRepo.full_name.toLowerCase() !== expectedRepo
        || typeof headRepo.full_name !== "string" || headRepo.full_name.toLowerCase() !== expectedRepo) return undefined;
      const branch = await get(`/branches/${encodeURIComponent(targetBranch)}`);
      const commit = object(branch.commit);
      if (branch.name !== targetBranch || commit.sha !== base.sha) return undefined;
      return { source: "pull-request-provider", repositoryRemote: `https://github.com/${owner}/${repository}.git`, branch: targetBranch, headSha: base.sha };
    } catch {
      // Do not surface upstream responses or errors: they may contain credentials.
      return undefined;
    }
  }
  return Object.freeze({ read });
}
