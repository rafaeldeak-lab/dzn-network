import type { TrustedMergedPullRequestReceipt, TrustedPullRequestTarget } from "./standing-authority";

type JsonObject = Record<string, unknown>;
/** A read-only preflight observation, never a merge or release authorisation. */
export type SingleCommitCandidateObservation = Readonly<{
  kind: "single-commit-candidate-observation";
  pullRequestNumber: number;
  candidateBaseSha: string;
  candidateHeadSha: string;
  treeSha: string;
}>;
/** A content comparison only: never a merge receipt or release authorisation. */
export type SquashContentObservation = Readonly<{
  kind: "squash-content-match-only";
  pullRequestNumber: number;
  candidateBaseSha: string;
  candidateHeadSha: string;
  mergeCommitSha: string;
  treeSha: string;
}>;
/** A point-in-time policy observation; it cannot authorize a merge. */
export type BranchProtectionObservation = Readonly<{
  kind: "branch-protection-observation";
  branch: string;
  requiredChecks: readonly Readonly<{ context: string; appId: number }>[];
  minimumApprovals: number;
}>;
/** Policy snapshot only. An authenticated owner authorization is separate. */
export type OwnerPublishPolicyObservation = Readonly<{
  kind: "owner-publish-policy-observation";
  branch: string;
  requiredChecks: readonly Readonly<{ context: string; appId: number }>[];
  githubReviewRequired: boolean;
}>;
/** Snapshot only; GitHub must enforce conversation resolution at merge time. */
export type ResolvedConversationsObservation = Readonly<{
  kind: "resolved-conversations-observation"; pullRequestNumber: number; baseSha: string; headSha: string;
}>;
/** Read-only snapshot; GitHub must still enforce its protections at merge time. */
export type SuccessfulChecksObservation = Readonly<{
  kind: "successful-checks-observation"; pullRequestNumber: number; baseSha: string; headSha: string;
  checks: readonly Readonly<{ context: string; appId: number }>[];
}>;
const SHA = /^[0-9a-f]{40}$/;
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,99})$/;
const BRANCH = /^(?!.*(?:\.\.|\/\/|@\{|\.lock(?:\/|$)))[A-Za-z0-9_./-]{1,128}$/;
const MAX_RESPONSE_BYTES = 131_072;
const GITHUB_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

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
  /** Provisioned by the host after independently verifying human identities. */
  approvedHumanReviewerIds?: readonly number[];
  fetchImpl?: typeof fetch;
}) {
  const { owner, repository, targetBranch, token } = options;
  const reviewers = options.approvedHumanReviewerIds ?? [];
  if (!NAME.test(owner) || !NAME.test(repository) || !BRANCH.test(targetBranch)
    || targetBranch.startsWith("/") || targetBranch.endsWith("/") || !token.trim()
    || /[\r\n]/.test(token) || reviewers.length > 50
    || reviewers.some((id) => !Number.isSafeInteger(id) || id < 1)) throw new Error("Invalid host configuration.");
  const approvedHumanReviewerIds = new Set(reviewers);
  const request = options.fetchImpl ?? fetch;
  const apiRoot = `https://api.github.com/repos/${owner}/${repository}`;
  const expectedRepo = `${owner}/${repository}`.toLowerCase();

  async function get(path: string): Promise<unknown> {
    const response = await request(`${apiRoot}${path}`, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
    });
    if (!response.ok || !response.body || /(?:^|,)\s*<[^>]+>\s*;[^,]*\brel\s*=\s*"?next"?/i.test(response.headers.get("link") ?? "")) {
      throw new Error("Provider request failed or is incomplete.");
    }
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
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  }

  async function readCandidate(pullRequestNumber: number, expectedHeadSha: string): Promise<{ target: TrustedPullRequestTarget; authorId: number } | undefined> {
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 || !SHA.test(expectedHeadSha)) return undefined;
    try {
      const pull = object(await get(`/pulls/${pullRequestNumber}`));
      const base = object(pull.base), head = object(pull.head);
      const baseRepo = object(base.repo), headRepo = object(head.repo);
      const author = object(pull.user);
      if (pull.number !== pullRequestNumber || pull.state !== "open" || pull.draft !== false || pull.merged !== false
        || base.ref !== targetBranch || typeof base.sha !== "string" || !SHA.test(base.sha)
        || head.sha !== expectedHeadSha || typeof baseRepo.full_name !== "string" || baseRepo.full_name.toLowerCase() !== expectedRepo
        || typeof headRepo.full_name !== "string" || headRepo.full_name.toLowerCase() !== expectedRepo
        || !Number.isSafeInteger(author.id) || (author.id as number) < 1) return undefined;
      const branch = object(await get(`/branches/${encodeURIComponent(targetBranch)}`));
      const commit = object(branch.commit);
      if (branch.name !== targetBranch || commit.sha !== base.sha) return undefined;
      return { target: { source: "pull-request-provider", repositoryRemote: `https://github.com/${owner}/${repository}.git`, branch: targetBranch, headSha: base.sha }, authorId: author.id as number };
    } catch {
      // Do not surface upstream responses or errors: they may contain credentials.
      return undefined;
    }
  }
  async function read(pullRequestNumber: number, expectedHeadSha: string): Promise<TrustedPullRequestTarget | undefined> {
    return (await readCandidate(pullRequestNumber, expectedHeadSha))?.target;
  }

  /** Observe required check runs, never authorization to publish. */
  async function inspectSuccessfulChecks(pullRequestNumber: number, expectedHeadSha: string, expectedBaseSha: string,
    requiredChecks: readonly Readonly<{ context: string; appId: number }>[]): Promise<SuccessfulChecksObservation | undefined> {
    try {
      if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 || typeof expectedHeadSha !== "string"
        || typeof expectedBaseSha !== "string" || !SHA.test(expectedHeadSha) || !SHA.test(expectedBaseSha)
        || expectedHeadSha === expectedBaseSha || !Array.isArray(requiredChecks) || requiredChecks.length < 1 || requiredChecks.length > 20) return undefined;
      const expected = requiredChecks.map(({ context, appId }) => Object.freeze({ context, appId }));
      if (expected.some(({ context, appId }) => typeof context !== "string" || !context.trim() || context.length > 150
        || /[\r\n]/.test(context) || !Number.isSafeInteger(appId) || appId < 1)
        || new Set(expected.map(({ context }) => context)).size !== expected.length) return undefined;
      const before = await readCandidate(pullRequestNumber, expectedHeadSha);
      if (!before || before.target.headSha !== expectedBaseSha) return undefined;
      const response = object(await get(`/commits/${expectedHeadSha}/check-runs?per_page=100&filter=latest`));
      if (!Number.isSafeInteger(response.total_count) || (response.total_count as number) > 100
        || !Array.isArray(response.check_runs) || response.check_runs.length !== response.total_count) return undefined;
      const runs = response.check_runs.map(object);
      for (const check of expected) {
        const matching = runs.filter((run) => run.name === check.context && object(run.app).id === check.appId);
        if (matching.length !== 1 || matching[0].head_sha !== expectedHeadSha
          || matching[0].status !== "completed" || matching[0].conclusion !== "success") return undefined;
      }
      const after = await readCandidate(pullRequestNumber, expectedHeadSha);
      if (!after || after.target.headSha !== expectedBaseSha || after.authorId !== before.authorId) return undefined;
      return Object.freeze({ kind: "successful-checks-observation", pullRequestNumber, baseSha: expectedBaseSha,
        headSha: expectedHeadSha, checks: Object.freeze(expected) });
    } catch { return undefined; }
  }

  /** Observe every review thread on the exact candidate. This is not merge
   * authority: new discussions or branch changes can occur after the query. */
  async function inspectResolvedConversations(pullRequestNumber: number, expectedHeadSha: string,
    expectedBaseSha: string): Promise<ResolvedConversationsObservation | undefined> {
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 || typeof expectedHeadSha !== "string"
      || typeof expectedBaseSha !== "string" || !SHA.test(expectedHeadSha) || !SHA.test(expectedBaseSha)
      || expectedHeadSha === expectedBaseSha) return undefined;
    try {
      const before = await readCandidate(pullRequestNumber, expectedHeadSha);
      if (!before || before.target.headSha !== expectedBaseSha) return undefined;
      const query = `query DznResolvedThreads($owner:String!, $repo:String!, $number:Int!, $cursor:String) {
        repository(owner:$owner, name:$repo) { nameWithOwner pullRequest(number:$number) {
          number state isDraft baseRefName baseRefOid headRefOid
          reviewThreads(first:100, after:$cursor) { nodes { isResolved } pageInfo { hasNextPage endCursor } }
        } }
      }`;
      let cursor: string | null = null;
      const seen = new Set<string>();
      let complete = false;
      for (let page = 0; page < 10; page++) {
        const response = await request("https://api.github.com/graphql", { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
          headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28" },
          body: JSON.stringify({ query, variables: { owner, repo: repository, number: pullRequestNumber, cursor } }) });
        if (!response.ok || !response.body) return undefined;
        const length = response.headers.get("content-length");
        if (length !== null && (!/^\d{1,6}$/.test(length) || Number(length) > MAX_RESPONSE_BYTES)) return undefined;
        const reader = response.body.getReader(), chunks: Uint8Array[] = [];
        let total = 0;
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            total += next.value.byteLength;
            if (total > MAX_RESPONSE_BYTES) return undefined;
            chunks.push(next.value);
          }
        } finally { await reader.cancel().catch(() => undefined); }
        const bytes = new Uint8Array(total); let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const payload = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
        if (payload.errors !== undefined) return undefined;
        const repositoryData = object(object(payload.data).repository), pull = object(repositoryData.pullRequest);
        if (typeof repositoryData.nameWithOwner !== "string" || repositoryData.nameWithOwner.toLowerCase() !== expectedRepo
          || pull.number !== pullRequestNumber || pull.state !== "OPEN" || pull.isDraft !== false || pull.baseRefName !== targetBranch
          || pull.baseRefOid !== expectedBaseSha || pull.headRefOid !== expectedHeadSha) return undefined;
        const threads = object(pull.reviewThreads), info = object(threads.pageInfo);
        if (!Array.isArray(threads.nodes) || threads.nodes.length > 100
          || threads.nodes.some((thread) => object(thread).isResolved !== true) || typeof info.hasNextPage !== "boolean") return undefined;
        if (!info.hasNextPage) { complete = true; break; }
        if (typeof info.endCursor !== "string" || !info.endCursor || info.endCursor.length > 1024 || seen.has(info.endCursor)) return undefined;
        seen.add(info.endCursor); cursor = info.endCursor;
      }
      if (!complete) return undefined;
      const after = await readCandidate(pullRequestNumber, expectedHeadSha);
      if (!after || after.authorId !== before.authorId || after.target.headSha !== expectedBaseSha) return undefined;
      return Object.freeze({ kind: "resolved-conversations-observation", pullRequestNumber, baseSha: expectedBaseSha, headSha: expectedHeadSha });
    } catch { return undefined; }
  }

  /**
   * Observe a candidate with exactly one parent, the expected base. Combined
   * with strict, non-bypassable branch protection this is a useful input to a
   * future merge protocol. The PR, branch, checks, reviews and policy can all
   * change after this returns: it does not authorize a merge or prove that a
   * provider enforces those requirements atomically.
   */
  async function inspectSingleCommitCandidate(pullRequestNumber: number, expectedHeadSha: string,
    expectedBaseSha: string): Promise<SingleCommitCandidateObservation | undefined> {
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 || typeof expectedHeadSha !== "string"
      || typeof expectedBaseSha !== "string" || !SHA.test(expectedHeadSha)
      || !SHA.test(expectedBaseSha) || expectedHeadSha === expectedBaseSha) return undefined;
    try {
      const before = await readCandidate(pullRequestNumber, expectedHeadSha);
      if (!before || before.target.headSha !== expectedBaseSha) return undefined;
      const commit = object(await get(`/git/commits/${expectedHeadSha}`));
      if (commit.sha !== expectedHeadSha || !Array.isArray(commit.parents) || commit.parents.length !== 1
        || object(commit.parents[0]).sha !== expectedBaseSha) return undefined;
      const treeSha = object(commit.tree).sha;
      if (typeof treeSha !== "string" || !SHA.test(treeSha)) return undefined;
      const after = await readCandidate(pullRequestNumber, expectedHeadSha);
      if (!after || after.authorId !== before.authorId || after.target.headSha !== expectedBaseSha) return undefined;
      return Object.freeze({ kind: "single-commit-candidate-observation", pullRequestNumber,
        candidateBaseSha: expectedBaseSha, candidateHeadSha: expectedHeadSha, treeSha });
    } catch { return undefined; }
  }

  /**
   * Observe strict checks and review protections through GitHub. This is only
   * a snapshot: the host must keep credentials away from worker code, prove
   * the merge actor cannot modify or bypass the policy, and enforce the same
   * conditions at merge time. This method does not produce release evidence.
   */
  async function inspectBranchProtection(requiredChecks: readonly Readonly<{ context: string; appId: number }>[]): Promise<BranchProtectionObservation | undefined> {
    if (!Array.isArray(requiredChecks) || requiredChecks.length < 1 || requiredChecks.length > 20
      || requiredChecks.some((check) => !check || typeof check.context !== "string" || !check.context.trim()
        || check.context.length > 150 || /[\r\n]/.test(check.context)
        || !Number.isSafeInteger(check.appId) || check.appId < 1)
      || new Set(requiredChecks.map((check) => check.context)).size !== requiredChecks.length) return undefined;
    // Clone before the first await; task code cannot alter the host's request.
    const expected = requiredChecks.map(({ context, appId }) => Object.freeze({ context, appId }));
    try {
      const protection = object(await get(`/branches/${encodeURIComponent(targetBranch)}/protection`));
      const statuses = object(protection.required_status_checks), reviews = object(protection.required_pull_request_reviews);
      const admins = object(protection.enforce_admins), forcePush = object(protection.allow_force_pushes);
      const deletions = object(protection.allow_deletions), conversations = object(protection.required_conversation_resolution);
      if (admins.enabled !== true || forcePush.enabled !== false || deletions.enabled !== false || conversations.enabled !== true
        || statuses.strict !== true || !Array.isArray(statuses.checks)
        || !Number.isSafeInteger(reviews.required_approving_review_count) || (reviews.required_approving_review_count as number) < 1
        || reviews.dismiss_stale_reviews !== true || reviews.require_last_push_approval !== true) return undefined;
      const allowances = reviews.bypass_pull_request_allowances;
      if (allowances === null || allowances === undefined) {
        // GitHub only supports review bypass actors on organization-owned
        // repositories. An omitted field is usable solely when the same
        // provider confirms the expected repository is user-owned.
        const repository = object(await get("")), ownerInfo = object(repository.owner);
        if (typeof repository.full_name !== "string" || repository.full_name.toLowerCase() !== expectedRepo
          || typeof ownerInfo.login !== "string" || ownerInfo.login.toLowerCase() !== owner.toLowerCase()
          || ownerInfo.type !== "User") return undefined;
      } else {
        const allowed = object(allowances);
        for (const key of ["users", "teams", "apps"]) {
          if (!Array.isArray(allowed[key]) || (allowed[key] as unknown[]).length !== 0) return undefined;
        }
      }
      const checks = statuses.checks.map(object);
      if (!expected.every((expectedCheck) => checks.some((check) => check.context === expectedCheck.context && check.app_id === expectedCheck.appId))) return undefined;
      // Classic branch protection is not the only policy that can govern a
      // merge. Until ruleset targeting and bypass actors are verified by a
      // trusted provider, reject every repository with any visible ruleset.
      // An unavailable or paginated response also fails closed in get().
      const rulesets = await get("/rulesets?includes_parents=true&per_page=100");
      if (!Array.isArray(rulesets) || rulesets.length !== 0) return undefined;
      return Object.freeze({ kind: "branch-protection-observation", branch: targetBranch,
        requiredChecks: Object.freeze(expected), minimumApprovals: reviews.required_approving_review_count as number });
    } catch {
      // A missing policy, insufficient permission, or malformed response denies observation.
      return undefined;
    }
  }

  /**
   * Observe the owner-controlled lane without treating the repository owner's
   * action as a GitHub review. This is neither an approval nor merge authority.
   * The host must separately verify and consume an authenticated authorization
   * bound to the exact repository, pull request, base and head commits.
   */
  async function inspectOwnerPublishPolicy(requiredChecks: readonly Readonly<{ context: string; appId: number }>[]): Promise<OwnerPublishPolicyObservation | undefined> {
    if (!Array.isArray(requiredChecks) || requiredChecks.length < 1 || requiredChecks.length > 20
      || requiredChecks.some((check) => !check || typeof check.context !== "string" || !check.context.trim()
        || check.context.length > 150 || /[\r\n]/.test(check.context) || !Number.isSafeInteger(check.appId) || check.appId < 1)
      || new Set(requiredChecks.map((check) => check.context)).size !== requiredChecks.length) return undefined;
    const expected = requiredChecks.map(({ context, appId }) => Object.freeze({ context, appId }));
    try {
      const protection = object(await get(`/branches/${encodeURIComponent(targetBranch)}/protection`));
      const statuses = object(protection.required_status_checks), admins = object(protection.enforce_admins);
      const forcePush = object(protection.allow_force_pushes), deletions = object(protection.allow_deletions);
      const conversations = object(protection.required_conversation_resolution);
      if (admins.enabled !== true || forcePush.enabled !== false || deletions.enabled !== false || conversations.enabled !== true
        || statuses.strict !== true || !Array.isArray(statuses.checks)) return undefined;
      const checks = statuses.checks.map(object);
      if (!expected.every((item) => checks.some((check) => check.context === item.context && check.app_id === item.appId))) return undefined;
      const repository = object(await get("")), ownerInfo = object(repository.owner);
      if (typeof repository.full_name !== "string" || repository.full_name.toLowerCase() !== expectedRepo
        || typeof ownerInfo.login !== "string" || ownerInfo.login.toLowerCase() !== owner.toLowerCase() || ownerInfo.type !== "User") return undefined;
      const rulesets = await get("/rulesets?includes_parents=true&per_page=100");
      if (!Array.isArray(rulesets) || rulesets.length !== 0) return undefined;
      const rawReview = protection.required_pull_request_reviews;
      let githubReviewRequired = false;
      if (rawReview !== null && rawReview !== undefined) {
        const review = object(rawReview), count = review.required_approving_review_count;
        if (!Number.isSafeInteger(count) || (count as number) < 0 || (count as number) > 6
          || typeof review.require_last_push_approval !== "boolean" || typeof review.require_code_owner_reviews !== "boolean") return undefined;
        githubReviewRequired = (count as number) > 0 || review.require_last_push_approval === true || review.require_code_owner_reviews === true;
        if (review.bypass_pull_request_allowances !== null && review.bypass_pull_request_allowances !== undefined) {
          const allowances = object(review.bypass_pull_request_allowances);
          if (["users", "teams", "apps"].some((key) => !Array.isArray(allowances[key]) || (allowances[key] as unknown[]).length !== 0)) return undefined;
        }
      }
      return Object.freeze({ kind: "owner-publish-policy-observation", branch: targetBranch,
        requiredChecks: Object.freeze(expected), githubReviewRequired });
    } catch { return undefined; }
  }

  /**
   * Observe an already completed merge through GitHub. This does not issue a
   * merge, approve one, establish its safety, or prove current branch health.
   * Only the host may choose the expected PR and candidate, call this reader,
   * and forward its result to an independently protected audit/record adapter.
   */
  async function readMergedPullRequest(pullRequestNumber: number, expectedHeadSha: string, expectedBaseSha: string): Promise<TrustedMergedPullRequestReceipt | undefined> {
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 || !SHA.test(expectedHeadSha)
      || !SHA.test(expectedBaseSha) || expectedBaseSha === expectedHeadSha) return undefined;
    try {
      const pull = object(await get(`/pulls/${pullRequestNumber}`));
      const base = object(pull.base), head = object(pull.head);
      const baseRepo = object(base.repo), headRepo = object(head.repo);
      if (pull.number !== pullRequestNumber || pull.state !== "closed" || pull.merged !== true
        || base.ref !== targetBranch || head.sha !== expectedHeadSha
        || typeof baseRepo.full_name !== "string" || baseRepo.full_name.toLowerCase() !== expectedRepo
        || typeof headRepo.full_name !== "string" || headRepo.full_name.toLowerCase() !== expectedRepo
        || typeof pull.merge_commit_sha !== "string" || !SHA.test(pull.merge_commit_sha)
        || typeof pull.merged_at !== "string" || !GITHUB_TIMESTAMP.test(pull.merged_at)
        || !Number.isFinite(Date.parse(pull.merged_at))
        || new Date(pull.merged_at).toISOString().replace(".000Z", "Z") !== pull.merged_at) return undefined;
      // The branch referenced by a merged PR can subsequently move. Bind the
      // observation to both approved commits in immutable merge ancestry.
      // Squash/rebase and multi-commit fast-forward merges fail closed here.
      const commit = object(await get(`/git/commits/${pull.merge_commit_sha}`));
      const direct = pull.merge_commit_sha === expectedHeadSha;
      if (commit.sha !== pull.merge_commit_sha || !Array.isArray(commit.parents) || commit.parents.length !== (direct ? 1 : 2)) return undefined;
      if (object(commit.parents[0]).sha !== expectedBaseSha || (!direct && object(commit.parents[1]).sha !== expectedHeadSha)) return undefined;
      return Object.freeze({ source: "pull-request-provider", repositoryRemote: `https://github.com/${owner}/${repository}.git`,
        branch: targetBranch, candidateBaseSha: expectedBaseSha, candidateHeadSha: expectedHeadSha, mergeCommitSha: pull.merge_commit_sha,
        pullRequestNumber, mergedAt: pull.merged_at });
    } catch {
      return undefined;
    }
  }

  /**
   * Compare a single-commit squash merge's final tree with the candidate tree.
   * Equal content does not establish which head GitHub accepted at merge time,
   * prove review/check status, or permit a release. It is diagnostic only and
   * deliberately returns a different type from TrustedMergedPullRequestReceipt.
   */
  async function inspectSquashContent(pullRequestNumber: number, expectedHeadSha: string, expectedBaseSha: string): Promise<SquashContentObservation | undefined> {
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 || !SHA.test(expectedHeadSha)
      || !SHA.test(expectedBaseSha) || expectedBaseSha === expectedHeadSha) return undefined;
    try {
      const pull = object(await get(`/pulls/${pullRequestNumber}`));
      const base = object(pull.base), head = object(pull.head);
      const baseRepo = object(base.repo), headRepo = object(head.repo);
      if (pull.number !== pullRequestNumber || pull.state !== "closed" || pull.merged !== true
        || base.ref !== targetBranch || head.sha !== expectedHeadSha
        || typeof baseRepo.full_name !== "string" || baseRepo.full_name.toLowerCase() !== expectedRepo
        || typeof headRepo.full_name !== "string" || headRepo.full_name.toLowerCase() !== expectedRepo
        || typeof pull.merge_commit_sha !== "string" || !SHA.test(pull.merge_commit_sha)
        || pull.merge_commit_sha === expectedHeadSha || typeof pull.merged_at !== "string"
        || !GITHUB_TIMESTAMP.test(pull.merged_at) || !Number.isFinite(Date.parse(pull.merged_at))
        || new Date(pull.merged_at).toISOString().replace(".000Z", "Z") !== pull.merged_at) return undefined;
      const merge = object(await get(`/git/commits/${pull.merge_commit_sha}`));
      const candidate = object(await get(`/git/commits/${expectedHeadSha}`));
      if (merge.sha !== pull.merge_commit_sha || candidate.sha !== expectedHeadSha
        || !Array.isArray(merge.parents) || merge.parents.length !== 1 || object(merge.parents[0]).sha !== expectedBaseSha
        || !Array.isArray(candidate.parents) || candidate.parents.length !== 1 || object(candidate.parents[0]).sha !== expectedBaseSha) return undefined;
      const mergeTree = object(merge.tree).sha, candidateTree = object(candidate.tree).sha;
      if (typeof mergeTree !== "string" || !SHA.test(mergeTree) || candidateTree !== mergeTree) return undefined;
      return Object.freeze({ kind: "squash-content-match-only", pullRequestNumber, candidateBaseSha: expectedBaseSha,
        candidateHeadSha: expectedHeadSha, mergeCommitSha: pull.merge_commit_sha, treeSha: mergeTree });
    } catch { return undefined; }
  }

  /** Read-only observation; approvals and branch state may change immediately after reading. */
  async function readIndependentHumanReview(pullRequestNumber: number, expectedHeadSha: string, implementerGithubId: number,
    requiredChecks: readonly Readonly<{ context: string; appId: number }>[]): Promise<{ reviewerId: number; headSha: string } | undefined> {
    if (!Number.isSafeInteger(implementerGithubId) || implementerGithubId < 1) return undefined;
    try {
      const beforePolicy = await inspectBranchProtection(requiredChecks);
      if (!beforePolicy) return undefined;
      const before = await readCandidate(pullRequestNumber, expectedHeadSha);
      if (!before) return undefined;
      const reviews = await get(`/pulls/${pullRequestNumber}/reviews?per_page=100`);
      if (!Array.isArray(reviews) || reviews.length >= 100) return undefined;
      const latest = new Map<number, { state: string; head: string; type: string; at: number; id: number }>();
      for (const value of reviews) {
        const review = object(value), author = object(review.user);
        const at = typeof review.submitted_at === "string" ? Date.parse(review.submitted_at) : NaN;
        if (!Number.isSafeInteger(author.id) || (author.id as number) < 1 || !Number.isSafeInteger(review.id) || (review.id as number) < 1
          || (author.type !== "User" && author.type !== "Bot")
          || (review.state !== "APPROVED" && review.state !== "CHANGES_REQUESTED" && review.state !== "COMMENTED" && review.state !== "DISMISSED")
          || typeof review.commit_id !== "string" || !SHA.test(review.commit_id) || !Number.isFinite(at)) return undefined;
        // A comment does not withdraw an approval or resolve a request for changes.
        if (review.state === "COMMENTED") continue;
        const id = author.id as number, reviewId = review.id as number, previous = latest.get(id);
        if (!previous || at > previous.at || (at === previous.at && reviewId > previous.id)) {
          latest.set(id, { state: review.state, head: review.commit_id, type: author.type, at, id: reviewId });
        }
      }
      if ([...latest.values()].some((review) => review.state === "CHANGES_REQUESTED")) return undefined;
      const approval = [...latest].find(([id, review]) => approvedHumanReviewerIds.has(id) && id !== implementerGithubId && id !== before.authorId
        && review.type === "User" && review.state === "APPROVED" && review.head === expectedHeadSha);
      if (!approval) return undefined;
      const after = await readCandidate(pullRequestNumber, expectedHeadSha);
      if (!after || after.authorId !== before.authorId || after.target.headSha !== before.target.headSha) return undefined;
      const afterPolicy = await inspectBranchProtection(beforePolicy.requiredChecks);
      if (!afterPolicy || afterPolicy.minimumApprovals !== beforePolicy.minimumApprovals) return undefined;
      return { reviewerId: approval[0], headSha: expectedHeadSha };
    } catch { return undefined; }
  }
  return Object.freeze({ read, inspectSingleCommitCandidate, inspectResolvedConversations, inspectSuccessfulChecks, readMergedPullRequest, inspectSquashContent, readIndependentHumanReview, inspectBranchProtection, inspectOwnerPublishPolicy });
}
