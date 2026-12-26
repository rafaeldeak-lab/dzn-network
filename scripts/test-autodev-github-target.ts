import assert from "node:assert/strict";
import { createGitHubTargetReader } from "./autodev/github-target";

const base = "a".repeat(40), head = "b".repeat(40);
const repo = "rafaeldeak-lab/dzn-network";
const credential = "test-only-not-a-real-token";

function pull() {
  return { number: 12, state: "open", draft: false, merged: false, user: { id: 1 },
    base: { ref: "main", sha: base, repo: { full_name: repo } },
    head: { sha: head, repo: { full_name: repo } } };
}

async function test() {
  const paths: string[] = [];
  const okFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    paths.push(url);
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${credential}`);
    assert.ok(url.startsWith(`https://api.github.com/repos/${repo}/`));
    return Response.json(url.endsWith("/pulls/12") ? pull() : { name: "main", commit: { sha: base } });
  };
  function reader(fetchImpl: typeof fetch) {
    return createGitHubTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main", token: credential, approvedHumanReviewerIds: [1, 2, 9], fetchImpl });
  }
  const expected = { source: "pull-request-provider", repositoryRemote: `https://github.com/${repo}.git`, branch: "main", headSha: base };
  assert.deepEqual(await reader(okFetch).read(12, head), expected);
  assert.deepEqual(paths, [`https://api.github.com/repos/${repo}/pulls/12`, `https://api.github.com/repos/${repo}/branches/main`]);
  assert.equal(await reader(okFetch).read(0, head), undefined);
  assert.equal(await reader(okFetch).read(12, "HEAD"), undefined);

  const cases = [
    { ...pull(), number: 13 }, { ...pull(), state: "closed" }, { ...pull(), draft: true },
    { ...pull(), merged: true }, { ...pull(), base: { ...pull().base, ref: "other" } },
    { ...pull(), base: { ...pull().base, sha: "not-a-sha" } },
    { ...pull(), head: { ...pull().head, sha: "c".repeat(40) } },
    { ...pull(), head: { ...pull().head, repo: { full_name: "attacker/fork" } } },
    { ...pull(), base: { ...pull().base, repo: null } },
  ];
  for (const value of cases) {
    let requests = 0;
    const result = await reader(async () => { requests++; return Response.json(value); }).read(12, head);
    assert.equal(result, undefined, "Invalid PR data must fail closed.");
    assert.equal(requests, 1, "Invalid PR data must not reach the branch lookup.");
  }
  assert.equal(await reader(async (input) => Response.json(String(input).endsWith("/pulls/12")
    ? pull() : { name: "main", commit: { sha: "c".repeat(40) } })).read(12, head), undefined, "A changed base cannot pass.");
  assert.equal(await reader(async () => new Response("private upstream detail", { status: 403 })).read(12, head), undefined);
  assert.equal(await reader(async () => { throw new Error(credential); }).read(12, head), undefined, "Errors must not escape with credentials.");
  assert.equal(await reader(async () => new Response("x".repeat(131_073))).read(12, head), undefined);

  // A single-parent candidate can later be combined with server-enforced
  // strict checks, but this observation alone is not merge authorization.
  const candidateTree = "d".repeat(40);
  const candidate = { sha: head, parents: [{ sha: base }], tree: { sha: candidateTree } };
  const candidateFetch = (commit: unknown): typeof fetch => async (input) => {
    const url = String(input);
    if (url.endsWith("/pulls/12")) return Response.json(pull());
    if (url.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: base } });
    if (url.endsWith(`/git/commits/${head}`)) return Response.json(commit);
    throw new Error("Unexpected request.");
  };
  const oneCommit = await reader(candidateFetch(candidate)).inspectSingleCommitCandidate(12, head, base);
  assert.deepEqual(oneCommit, { kind: "single-commit-candidate-observation", pullRequestNumber: 12,
    candidateBaseSha: base, candidateHeadSha: head, treeSha: candidateTree });
  assert.equal(Object.isFrozen(oneCommit), true);
  assert.equal("source" in oneCommit!, false, "A preflight observation is not merge or release authority.");
  for (const commit of [
    { ...candidate, parents: [] }, { ...candidate, parents: [{ sha: base }, { sha: base }] },
    { ...candidate, parents: [{ sha: "c".repeat(40) }] }, { ...candidate, parents: [null] },
    { ...candidate, sha: "c".repeat(40) }, { ...candidate, tree: { sha: "HEAD" } },
  ]) assert.equal(await reader(candidateFetch(commit)).inspectSingleCommitCandidate(12, head, base), undefined);
  let candidateBranchReads = 0;
  const candidateMovingBase = reader(async (input) => {
    const url = String(input);
    if (url.endsWith("/pulls/12")) return Response.json(pull());
    if (url.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: ++candidateBranchReads === 1 ? base : "c".repeat(40) } });
    return Response.json(candidate);
  });
  assert.equal(await candidateMovingBase.inspectSingleCommitCandidate(12, head, base), undefined,
    "A base change during the preflight must fail closed.");
  let candidatePullReads = 0;
  const changedAuthor = reader(async (input) => {
    const url = String(input);
    if (url.endsWith("/pulls/12")) return Response.json({ ...pull(), user: { id: ++candidatePullReads === 1 ? 1 : 2 } });
    if (url.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: base } });
    return Response.json(candidate);
  });
  assert.equal(await changedAuthor.inspectSingleCommitCandidate(12, head, base), undefined,
    "A changed pull request identity during preflight must fail closed.");
  assert.equal(await reader(candidateFetch(candidate)).inspectSingleCommitCandidate(12, head, head), undefined);
  assert.equal(await reader(candidateFetch(candidate)).inspectSingleCommitCandidate(12, "HEAD", base), undefined);
  assert.equal(await reader(candidateFetch(candidate)).inspectSingleCommitCandidate(12, Symbol("head") as unknown as string, base), undefined);
  assert.equal(await reader(candidateFetch(candidate)).inspectSingleCommitCandidate(12, head, { toString() { throw new Error("unsafe coercion"); } } as unknown as string), undefined);

  const requiredChecks = [{ context: "Local performance foundation checks", appId: 15368 }];
  const successfulRun = { name: requiredChecks[0].context, app: { id: 15368 }, head_sha: head, status: "completed", conclusion: "success" };
  const checkFetch = (runs: unknown[], changedBase = false): typeof fetch => {
    let branchReads = 0;
    return async (input) => {
      const url = String(input);
      if (url.endsWith("/pulls/12")) return Response.json(pull());
      if (url.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: changedBase && ++branchReads > 1 ? "c".repeat(40) : base } });
      if (url.endsWith(`/commits/${head}/check-runs?per_page=100&filter=latest`)) return Response.json({ total_count: runs.length, check_runs: runs });
      throw new Error("Unexpected request.");
    };
  };
  assert.deepEqual(await reader(checkFetch([successfulRun])).inspectSuccessfulChecks(12, head, base, requiredChecks), {
    kind: "successful-checks-observation", pullRequestNumber: 12, baseSha: base, headSha: head, checks: requiredChecks,
  });
  for (const runs of [[], [{ ...successfulRun, status: "in_progress", conclusion: null }],
    [{ ...successfulRun, conclusion: "failure" }], [{ ...successfulRun, head_sha: base }],
    [{ ...successfulRun, app: { id: 9 } }], [successfulRun, successfulRun]]) {
    assert.equal(await reader(checkFetch(runs)).inspectSuccessfulChecks(12, head, base, requiredChecks), undefined);
  }
  assert.equal(await reader(checkFetch([successfulRun], true)).inspectSuccessfulChecks(12, head, base, requiredChecks), undefined);
  const requiredPolicy = { enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: false },
    required_conversation_resolution: { enabled: true },
    required_status_checks: { strict: true, checks: [{ context: requiredChecks[0].context, app_id: 15368 }] },
    required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true, require_last_push_approval: true, require_code_owner_reviews: false,
      bypass_pull_request_allowances: { users: [], teams: [], apps: [] } } };
  const protectionReader = (policy: unknown) => reader(async (input, init) => {
    if (String(input).endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json([]);
    assert.equal(String(input), `https://api.github.com/repos/${repo}/branches/main/protection`);
    assert.equal(init?.method, "GET");
    return Response.json(policy);
  });
  const observedProtection = await protectionReader(requiredPolicy).inspectBranchProtection(requiredChecks);
  assert.deepEqual(observedProtection, { kind: "branch-protection-observation", branch: "main", requiredChecks, minimumApprovals: 1 });
  assert.equal(Object.isFrozen(observedProtection), true);
  assert.equal(Object.isFrozen(observedProtection?.requiredChecks), true);
  assert.equal(Object.isFrozen(observedProtection?.requiredChecks[0]), true);
  assert.equal("source" in observedProtection!, false, "A policy snapshot must not masquerade as a merge receipt.");
  const rulesetReader = (response: Response) => reader(async (input) => String(input).endsWith("/branches/main/protection")
    ? Response.json(requiredPolicy) : response);
  assert.equal(await rulesetReader(Response.json([{ id: 1, enforcement: "active" }])).inspectBranchProtection(requiredChecks), undefined,
    "An unverified ruleset must block the policy observation.");
  assert.equal(await rulesetReader(Response.json({})).inspectBranchProtection(requiredChecks), undefined,
    "Malformed ruleset responses must fail closed.");
  assert.equal(await rulesetReader(new Response("forbidden", { status: 403 })).inspectBranchProtection(requiredChecks), undefined,
    "Unavailable rulesets must fail closed.");
  assert.equal(await rulesetReader(Response.json([], { headers: { link: '<https://api.github.com/next>; rel="next"' } })).inspectBranchProtection(requiredChecks), undefined,
    "Partial ruleset listings must fail closed.");
  for (const policy of [
    { ...requiredPolicy, enforce_admins: { enabled: false } },
    { ...requiredPolicy, allow_force_pushes: { enabled: true } },
    { ...requiredPolicy, allow_deletions: { enabled: true } },
    { ...requiredPolicy, required_conversation_resolution: { enabled: false } },
    { ...requiredPolicy, required_conversation_resolution: null },
    { ...requiredPolicy, required_status_checks: { ...requiredPolicy.required_status_checks, strict: false } },
    { ...requiredPolicy, required_status_checks: { strict: true, checks: [{ context: requiredChecks[0].context, app_id: 99 }] } },
    { ...requiredPolicy, required_status_checks: { strict: true, checks: [] } },
    { ...requiredPolicy, required_pull_request_reviews: null },
    { ...requiredPolicy, required_pull_request_reviews: { ...requiredPolicy.required_pull_request_reviews, required_approving_review_count: 0 } },
    { ...requiredPolicy, required_pull_request_reviews: { ...requiredPolicy.required_pull_request_reviews, dismiss_stale_reviews: false } },
    { ...requiredPolicy, required_pull_request_reviews: { ...requiredPolicy.required_pull_request_reviews, require_last_push_approval: false } },
    { ...requiredPolicy, required_pull_request_reviews: { ...requiredPolicy.required_pull_request_reviews, bypass_pull_request_allowances: { users: [{ id: 7 }], teams: [], apps: [] } } },
    { ...requiredPolicy, required_pull_request_reviews: { ...requiredPolicy.required_pull_request_reviews, bypass_pull_request_allowances: { users: [], teams: [] } } },
    { ...requiredPolicy, required_pull_request_reviews: { ...requiredPolicy.required_pull_request_reviews, bypass_pull_request_allowances: null } },
    { ...requiredPolicy, required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true, require_last_push_approval: true } },
  ]) assert.equal(await protectionReader(policy).inspectBranchProtection(requiredChecks), undefined, "Missing or bypassable protections must fail closed.");
  assert.equal(await reader(async () => new Response("forbidden", { status: 403 })).inspectBranchProtection(requiredChecks), undefined);
  assert.equal(await reader(async () => { throw new Error(credential); }).inspectBranchProtection(requiredChecks), undefined);
  const withoutAllowances = { ...requiredPolicy, required_pull_request_reviews: { required_approving_review_count: 1,
    dismiss_stale_reviews: true, require_last_push_approval: true } };
  const personalPolicy = (ownerType: string, fullName = repo): typeof fetch => async (input) => {
    const url = String(input);
    if (url.endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json([]);
    if (url.endsWith("/branches/main/protection")) return Response.json(withoutAllowances);
    if (url === `https://api.github.com/repos/${repo}`) return Response.json({ full_name: fullName, owner: { login: "rafaeldeak-lab", type: ownerType } });
    throw new Error("Unexpected path");
  };
  assert.equal((await reader(personalPolicy("User")).inspectBranchProtection(requiredChecks))?.kind, "branch-protection-observation",
    "A confirmed personal repository cannot have branch review bypass actors.");
  assert.equal(await reader(personalPolicy("Organization")).inspectBranchProtection(requiredChecks), undefined,
    "Missing allowances on an organization repository are ambiguous.");
  assert.equal(await reader(personalPolicy("User", "other/repo")).inspectBranchProtection(requiredChecks), undefined,
    "Ownership must belong to the same repository.");
  assert.equal(await protectionReader(requiredPolicy).inspectBranchProtection([]), undefined);
  assert.equal(await protectionReader(requiredPolicy).inspectBranchProtection([{ context: "checks", appId: 0 }]), undefined);
  assert.equal(await protectionReader(requiredPolicy).inspectBranchProtection([requiredChecks[0], requiredChecks[0]]), undefined);
  const mutableChecks = [{ ...requiredChecks[0] }];
  const pendingPolicy = protectionReader(requiredPolicy).inspectBranchProtection(mutableChecks);
  mutableChecks[0].appId = 99;
  assert.equal((await pendingPolicy)?.requiredChecks[0].appId, 15368, "Later changes cannot expand the host's check selection.");

  const ownerPolicy = { ...requiredPolicy, required_pull_request_reviews: { required_approving_review_count: 0,
    dismiss_stale_reviews: true, require_last_push_approval: false, require_code_owner_reviews: false } };
  const ownerPolicyFetch = (policy: unknown, rulesets: unknown = []): typeof fetch => async (input) => {
    const url = String(input);
    if (url.endsWith("/branches/main/protection")) return Response.json(policy);
    if (url.endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json(rulesets);
    if (url === `https://api.github.com/repos/${repo}`) return Response.json({ full_name: repo, owner: { login: "rafaeldeak-lab", type: "User" } });
    throw new Error("Unexpected path");
  };
  const ownerObservation = await reader(ownerPolicyFetch(ownerPolicy)).inspectOwnerPublishPolicy(requiredChecks);
  assert.deepEqual(ownerObservation, { kind: "owner-publish-policy-observation", branch: "main", requiredChecks, githubReviewRequired: false });
  assert.equal("reviewerId" in ownerObservation!, false, "Owner policy must not invent a GitHub reviewer.");
  assert.equal((await reader(ownerPolicyFetch(requiredPolicy)).inspectOwnerPublishPolicy(requiredChecks))?.githubReviewRequired, true,
    "A GitHub review requirement must remain visible rather than being bypassed.");
  assert.equal((await reader(ownerPolicyFetch({ ...ownerPolicy, required_pull_request_reviews: { ...ownerPolicy.required_pull_request_reviews,
    require_code_owner_reviews: true } })).inspectOwnerPublishPolicy(requiredChecks))?.githubReviewRequired, true,
  "A code-owner requirement must not be treated as owner-only authorization.");
  for (const policy of [
    { ...ownerPolicy, enforce_admins: { enabled: false } },
    { ...ownerPolicy, required_conversation_resolution: { enabled: false } },
    { ...ownerPolicy, required_status_checks: { ...ownerPolicy.required_status_checks, strict: false } },
    { ...ownerPolicy, required_status_checks: { strict: true, checks: [{ context: requiredChecks[0].context, app_id: 99 }] } },
    { ...ownerPolicy, required_pull_request_reviews: { required_approving_review_count: -1, require_last_push_approval: false } },
    { ...ownerPolicy, required_pull_request_reviews: { required_approving_review_count: 0, require_last_push_approval: false } },
  ]) assert.equal(await reader(ownerPolicyFetch(policy)).inspectOwnerPublishPolicy(requiredChecks), undefined);
  assert.equal(await reader(ownerPolicyFetch(ownerPolicy, [{ id: 1 }])).inspectOwnerPublishPolicy(requiredChecks), undefined);
  assert.equal(await reader(ownerPolicyFetch(ownerPolicy)).inspectOwnerPublishPolicy([]), undefined);

  const mergedAt = "2026-12-17T08:00:00Z", mergeSha = "c".repeat(40);
  const merged = { ...pull(), state: "closed", merged: true, merged_at: mergedAt, merge_commit_sha: mergeSha };
  let mergeRequests = 0;
  const mergedFetch: typeof fetch = async (input, init) => {
    mergeRequests++;
    const url = String(input);
    assert.ok([`https://api.github.com/repos/${repo}/pulls/12`, `https://api.github.com/repos/${repo}/git/commits/${mergeSha}`].includes(url));
    assert.equal(init?.method, "GET", "Observing a merge must never issue a merge request.");
    assert.equal(init?.redirect, "error");
    assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${credential}`);
    return Response.json(url.endsWith("/pulls/12") ? merged : { sha: mergeSha, parents: [{ sha: base }, { sha: head }] });
  };
  const receipt = await reader(mergedFetch).readMergedPullRequest(12, head, base);
  assert.deepEqual(receipt, { source: "pull-request-provider", repositoryRemote: `https://github.com/${repo}.git`,
    branch: "main", candidateBaseSha: base, candidateHeadSha: head, mergeCommitSha: mergeSha, pullRequestNumber: 12, mergedAt });
  assert.equal(Object.isFrozen(receipt), true);
  assert.equal(mergeRequests, 2);
  assert.equal(await reader(mergedFetch).readMergedPullRequest(0, head, base), undefined);
  assert.equal(await reader(mergedFetch).readMergedPullRequest(12, "HEAD", base), undefined);
  assert.equal(await reader(mergedFetch).readMergedPullRequest(12, head, "HEAD"), undefined);
  assert.equal(await reader(mergedFetch).readMergedPullRequest(12, head, head), undefined);
  assert.equal(mergeRequests, 2, "Invalid identifiers must not trigger a provider request.");
  for (const value of [
    { ...merged, number: 13 }, { ...merged, state: "open" }, { ...merged, merged: false },
    { ...merged, merged_at: null }, { ...merged, merged_at: "2026-02-31T08:00:00Z" },
    { ...merged, merged_at: "2026-12-17T08:00:00+00:00" }, { ...merged, merge_commit_sha: "HEAD" },
    { ...merged, base: { ...merged.base, ref: "other" } },
    { ...merged, base: { ...merged.base, repo: { full_name: "attacker/fork" } } },
    { ...merged, head: { ...merged.head, sha: base } },
    { ...merged, head: { ...merged.head, repo: { full_name: "attacker/fork" } } },
    { ...merged, head: { ...merged.head, repo: null } },
  ]) {
    let requests = 0;
    const malformedPullFetch: typeof fetch = async (input) => {
      requests++;
      return Response.json(String(input).endsWith("/pulls/12") ? value : { sha: mergeSha, parents: [{ sha: base }, { sha: head }] });
    };
    assert.equal(await reader(malformedPullFetch).readMergedPullRequest(12, head, base), undefined,
      "A missing, stale or mismatched merge observation must fail closed.");
    assert.equal(requests, 1, "Invalid pull request data must be rejected before the commit lookup.");
  }
  assert.equal(await reader(async () => new Response("private upstream detail", { status: 403 })).readMergedPullRequest(12, head, base), undefined);
  assert.equal(await reader(async () => { throw new Error(credential); }).readMergedPullRequest(12, head, base), undefined,
    "Provider errors must not disclose credentials.");
  assert.equal(await reader(async () => new Response("x".repeat(131_073))).readMergedPullRequest(12, head, base), undefined);
  assert.equal(await reader(async () => Response.json(merged, { headers: { link: '<https://api.github.com/next>; rel="next"' } })).readMergedPullRequest(12, head, base), undefined);
  for (const commit of [
    { sha: mergeSha, parents: [{ sha: base }, { sha: "d".repeat(40) }] },
    { sha: mergeSha, parents: [{ sha: "d".repeat(40) }, { sha: head }] },
    { sha: mergeSha, parents: [{ sha: base }] },
    { sha: "d".repeat(40), parents: [{ sha: base }, { sha: head }] },
    { sha: mergeSha, parents: [null, { sha: head }] },
  ]) {
    assert.equal(await reader(async (input) => Response.json(String(input).endsWith("/pulls/12") ? merged : commit)).readMergedPullRequest(12, head, base), undefined,
      "A moved branch or unproven merge ancestry must not produce a receipt.");
  }
  const directMerge = { ...merged, merge_commit_sha: head };
  assert.equal((await reader(async (input) => Response.json(String(input).endsWith("/pulls/12")
    ? directMerge : { sha: head, parents: [{ sha: base }] })).readMergedPullRequest(12, head, base))?.mergeCommitSha, head);
  assert.equal(await reader(async (input) => Response.json(String(input).endsWith("/pulls/12")
    ? directMerge : { sha: head, parents: [{ sha: "d".repeat(40) }] })).readMergedPullRequest(12, head, base), undefined,
  "A direct merge must descend immediately from the approved base.");

  const tree = "d".repeat(40);
  const squashCommit = { sha: mergeSha, parents: [{ sha: base }], tree: { sha: tree } };
  const candidateCommit = { sha: head, parents: [{ sha: base }], tree: { sha: tree } };
  function squashFetch(pullData: unknown, mergeData: unknown, candidateData: unknown): typeof fetch {
    return async (input, init) => {
      assert.equal(init?.method, "GET");
      const url = String(input);
      if (url.endsWith("/pulls/12")) return Response.json(pullData);
      if (url.endsWith(`/git/commits/${mergeSha}`)) return Response.json(mergeData);
      if (url.endsWith(`/git/commits/${head}`)) return Response.json(candidateData);
      throw new Error("Unexpected path");
    };
  }
  const squash = await reader(squashFetch(merged, squashCommit, candidateCommit)).inspectSquashContent(12, head, base);
  assert.deepEqual(squash, { kind: "squash-content-match-only", pullRequestNumber: 12, candidateBaseSha: base,
    candidateHeadSha: head, mergeCommitSha: mergeSha, treeSha: tree });
  assert.equal(Object.isFrozen(squash), true);
  assert.equal("source" in squash!, false, "A content comparison must not masquerade as a trusted merge receipt.");
  for (const [pullData, mergeData, candidateData] of [
    [{ ...merged, merged: false }, squashCommit, candidateCommit],
    [merged, { ...squashCommit, parents: [{ sha: "e".repeat(40) }] }, candidateCommit],
    [merged, squashCommit, { ...candidateCommit, parents: [{ sha: "e".repeat(40) }] }],
    [merged, squashCommit, { ...candidateCommit, parents: [{ sha: base }, { sha: head }] }],
    [merged, squashCommit, { ...candidateCommit, tree: { sha: "e".repeat(40) } }],
    [merged, { ...squashCommit, tree: null }, candidateCommit],
    [merged, squashCommit, { ...candidateCommit, sha: "e".repeat(40) }],
    [merged, { ...squashCommit, parents: [{ sha: base }, { sha: head }] }, candidateCommit],
  ]) assert.equal(await reader(squashFetch(pullData, mergeData, candidateData)).inspectSquashContent(12, head, base), undefined,
    "The content-only comparison must reject an unmerged, changed-base or changed-tree result.");
  assert.equal(await reader(async () => { throw new Error(credential); }).inspectSquashContent(12, head, base), undefined,
    "Provider failures must not expose credentials.");

  const approved = { id: 10, state: "APPROVED", commit_id: head, submitted_at: "2026-12-17T08:00:00Z", user: { id: 2, type: "User" } };
  function reviewFetch(reviews: unknown, link?: string): typeof fetch {
    return async (input) => {
      const url = String(input);
      if (url.endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json([]);
      if (url.includes("/reviews?")) return Response.json(reviews, { headers: link ? { link } : {} });
      if (url.endsWith("/branches/main/protection")) return Response.json(requiredPolicy);
      return Response.json(url.endsWith("/pulls/12") ? pull() : { name: "main", commit: { sha: base } });
    };
  }
  assert.deepEqual(await reader(reviewFetch([approved])).readIndependentHumanReview(12, head, 9, requiredChecks), { reviewerId: 2, headSha: head });
  const noKnownHumans = createGitHubTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main", token: credential, fetchImpl: reviewFetch([approved]) });
  assert.equal(await noKnownHumans.readIndependentHumanReview(12, head, 9, requiredChecks), undefined, "A GitHub User type alone does not prove a reviewer is human.");
  const provisioned = [1];
  const boundReader = createGitHubTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main", token: credential, approvedHumanReviewerIds: provisioned, fetchImpl: reviewFetch([approved]) });
  provisioned.push(2);
  assert.equal(await boundReader.readIndependentHumanReview(12, head, 9, requiredChecks), undefined, "Later mutation must not expand the host reviewer allowlist.");
  for (const review of [
    { ...approved, user: { id: 1, type: "User" } },
    { ...approved, user: { id: 9, type: "User" } },
    { ...approved, user: { id: 2, type: "Bot" } },
    { ...approved, commit_id: "c".repeat(40) },
    { ...approved, state: "DISMISSED" },
    { ...approved, submitted_at: null },
  ]) assert.equal(await reader(reviewFetch([review])).readIndependentHumanReview(12, head, 9, requiredChecks), undefined);
  const newerDismissal = { ...approved, id: 11, state: "DISMISSED", submitted_at: "2026-12-17T08:01:00Z" };
  assert.equal(await reader(reviewFetch([newerDismissal, approved])).readIndependentHumanReview(12, head, 9, requiredChecks), undefined, "An older approval cannot replace a later dismissal.");
  const changesRequested = { ...approved, id: 12, state: "CHANGES_REQUESTED", user: { id: 3, type: "User" } };
  assert.equal(await reader(reviewFetch([approved, changesRequested])).readIndependentHumanReview(12, head, 9, requiredChecks), undefined);
  const laterComment = { ...changesRequested, id: 13, state: "COMMENTED", submitted_at: "2026-12-17T08:02:00Z" };
  assert.equal(await reader(reviewFetch([approved, changesRequested, laterComment])).readIndependentHumanReview(12, head, 9, requiredChecks), undefined, "A comment must not clear a request for changes.");
  const approvingComment = { ...approved, id: 14, state: "COMMENTED", submitted_at: "2026-12-17T08:02:00Z" };
  assert.deepEqual(await reader(reviewFetch([approved, approvingComment])).readIndependentHumanReview(12, head, 9, requiredChecks), { reviewerId: 2, headSha: head }, "A later comment must not discard an approval.");
  assert.equal(await reader(reviewFetch([approved], '<https://api.github.com/next>; rel="next"')).readIndependentHumanReview(12, head, 9, requiredChecks), undefined);
  assert.equal(await reader(reviewFetch(Array(100).fill(approved))).readIndependentHumanReview(12, head, 9, requiredChecks), undefined);
  let branchReads = 0;
  const movingBase: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json([]);
    if (url.includes("/reviews?")) return Response.json([approved]);
    if (url.endsWith("/branches/main/protection")) return Response.json(requiredPolicy);
    if (url.endsWith("/pulls/12")) return Response.json(pull());
    return Response.json({ name: "main", commit: { sha: ++branchReads === 1 ? base : "c".repeat(40) } });
  };
  assert.equal(await reader(movingBase).readIndependentHumanReview(12, head, 9, requiredChecks), undefined, "A target that moved while reading reviews must fail closed.");
  let protectionReads = 0;
  const weakeningPolicy: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json([]);
    if (url.endsWith("/branches/main/protection")) {
      return Response.json(++protectionReads === 1 ? requiredPolicy : { ...requiredPolicy, enforce_admins: { enabled: false } });
    }
    if (url.includes("/reviews?")) return Response.json([approved]);
    return Response.json(url.endsWith("/pulls/12") ? pull() : { name: "main", commit: { sha: base } });
  };
  assert.equal(await reader(weakeningPolicy).readIndependentHumanReview(12, head, 9, requiredChecks), undefined,
    "A policy weakened while the review is being read must fail closed.");
  assert.equal(protectionReads, 2);
  assert.equal(await reader(reviewFetch([approved])).readIndependentHumanReview(12, head, 9, []), undefined,
    "Human review observation requires an explicit trusted check identity.");
  const threadPage = (nodes: unknown[], hasNextPage = false, endCursor: string | null = null) => ({ data: {
    repository: { nameWithOwner: repo, pullRequest: { number: 12, state: "OPEN", isDraft: false, baseRefName: "main",
      baseRefOid: base, headRefOid: head, reviewThreads: { nodes, pageInfo: { hasNextPage, endCursor } } } },
  } });
  function threadFetch(pages: unknown[], moveBase = false): typeof fetch {
    let index = 0, branchReads = 0;
    return async (input, init) => {
      const url = String(input);
      if (url === "https://api.github.com/graphql") {
        assert.equal(init?.method, "POST"); assert.equal(init?.redirect, "error");
        const data = JSON.parse(String(init?.body));
        assert.equal(data.variables.cursor, index ? "cursor1" : null);
        return Response.json(pages[index++]);
      }
      if (url.endsWith("/pulls/12")) return Response.json(pull());
      if (url.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: moveBase && ++branchReads > 1 ? "c".repeat(40) : base } });
      throw new Error("Unexpected path");
    };
  }
  const resolved = await reader(threadFetch([threadPage([{ isResolved: true }], true, "cursor1"), threadPage([{ isResolved: true }])]))
    .inspectResolvedConversations(12, head, base);
  assert.deepEqual(resolved, { kind: "resolved-conversations-observation", pullRequestNumber: 12, baseSha: base, headSha: head });
  assert.equal(Object.isFrozen(resolved), true);
  for (const page of [threadPage([{ isResolved: false }]), threadPage([{}]), threadPage([], true, null),
    { errors: [{ message: "access denied" }] }, { data: { repository: null } }]) {
    assert.equal(await reader(threadFetch([page])).inspectResolvedConversations(12, head, base), undefined);
  }
  assert.equal(await reader(threadFetch([threadPage([], true, "cursor1"), threadPage([], true, "cursor1")]))
    .inspectResolvedConversations(12, head, base), undefined, "Repeated pagination cursors must fail closed.");
  assert.equal(await reader(threadFetch([threadPage([])], true)).inspectResolvedConversations(12, head, base), undefined,
    "The base must still match after the conversation query.");
  assert.throws(() => createGitHubTargetReader({ owner: "evil/../x", repository: "repo", targetBranch: "main", token: credential }));
  assert.throws(() => createGitHubTargetReader({ owner: "owner", repository: "repo", targetBranch: "../main", token: credential }));
  assert.throws(() => createGitHubTargetReader({ owner: "owner", repository: "repo", targetBranch: "main", token: "x\r\ny" }));
  console.log("GitHub target reader: passed");
}

void test().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
