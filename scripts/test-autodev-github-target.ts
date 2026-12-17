import assert from "node:assert/strict";
import { createGitHubTargetReader } from "./autodev/github-target";

const base = "a".repeat(40), head = "b".repeat(40);
const repo = "rafaeldeak-lab/dzn-network";
const credential = "test-only-not-a-real-token";

function pull() {
  return { number: 12, state: "open", draft: false, merged: false,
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
    return createGitHubTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main", token: credential, fetchImpl });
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
  assert.throws(() => createGitHubTargetReader({ owner: "evil/../x", repository: "repo", targetBranch: "main", token: credential }));
  assert.throws(() => createGitHubTargetReader({ owner: "owner", repository: "repo", targetBranch: "../main", token: credential }));
  assert.throws(() => createGitHubTargetReader({ owner: "owner", repository: "repo", targetBranch: "main", token: "x\r\ny" }));
  console.log("GitHub target reader: passed");
}

void test().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
