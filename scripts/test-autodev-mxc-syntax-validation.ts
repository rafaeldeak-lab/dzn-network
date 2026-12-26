import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createMxcSyntaxValidation } from "./autodev/mxc-syntax-validation";
import { openAuthorityRecordStore } from "./autodev/authority-record-store";
import { createAuthorityController, inspectGitRange, type AuthorityTask, type StandingAuthority } from "./autodev/standing-authority";

if (process.platform !== "win32") {
  assert.throws(() => createMxcSyntaxValidation({ repositoryPath: "/tmp", codexExecutable: "/tmp/codex", nodeExecutable: "/tmp/node", expectedCodexSha256: "", expectedNodeSha256: "" }), /native Windows/);
  console.log("MXC syntax validation: unsupported platform fails closed");
} else if (process.env.DZN_RUN_MXC_INTEGRATION !== "1") {
  console.log("MXC syntax validation: native integration is opt-in");
} else {
  if (!process.env.USERPROFILE) throw new Error("Windows profile is unavailable");
  const parentPath = join(process.env.USERPROFILE, ".codex", "worktrees", "dzn-mxc-validation-tests");
  mkdirSync(parentPath, { recursive: true });
  const parent = realpathSync(parentPath);
  const root = mkdtempSync(join(parent, "fixture-"));
  // These values must be provisioned independently by the host, not discovered
  // or trusted from the checkout whose code this test is exercising.
  const codex = process.env.DZN_TEST_CODEX_EXECUTABLE;
  const expectedCodexSha256 = process.env.DZN_TEST_CODEX_SHA256;
  const expectedNodeSha256 = process.env.DZN_TEST_NODE_SHA256;
  if (!codex || !isAbsolute(codex) || !expectedCodexSha256 || !expectedNodeSha256) {
    throw new Error("Native integration needs a host-provisioned absolute Codex path and trusted Codex/Node digests");
  }
  const pins = { expectedCodexSha256: expectedCodexSha256.toLowerCase(), expectedNodeSha256: expectedNodeSha256.toLowerCase() };
  function git(path: string, ...args: string[]) {
    return execFileSync("git", args, { cwd: path, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "NUL", GIT_TERMINAL_PROMPT: "0" } }).trim();
  }
  function exercise(name: string, content: string, expected: boolean, extension = "mjs") {
    const repo = join(root, name);
    mkdirSync(join(repo, "components", "home"), { recursive: true });
    git(repo, "init", "--quiet");
    git(repo, "config", "user.email", "dzn-tests@example.invalid");
    git(repo, "config", "user.name", "DZN Tests");
    git(repo, "remote", "add", "origin", "https://github.com/rafaeldeak-lab/dzn-network.git");
    const file = `components/home/syntax-test.${extension}`;
    writeFileSync(join(repo, file), "export const before = true;\n");
    git(repo, "add", "."); git(repo, "commit", "--quiet", "-m", "baseline");
    const baseSha = git(repo, "rev-parse", "HEAD");
    git(repo, "update-ref", "refs/remotes/origin/main", baseSha);
    writeFileSync(join(repo, file), content);
    git(repo, "add", "."); git(repo, "commit", "--quiet", "-m", "candidate");
    const candidate = inspectGitRange(repo, baseSha, git(repo, "rev-parse", "HEAD"));
    const now = new Date().toISOString();
    const authority: StandingAuthority = {
      id: name, approvedGoal: "Test isolated syntax validation", state: "active",
      repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", targetBranch: "main",
      allowedSystems: ["ui"], excludedSystems: ["billing", "release"],
      allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"],
      policyVersion: "fixture", maxConcurrentTasks: 1, maxAttemptsPerTask: 2, maxRuntimeMinutes: 2,
      maxChangedFiles: 3, subscriptionOnly: true, maxExtraMonthlySpendUsd: 0,
      approvedTasks: [{ taskId: "task", title: "Test isolated syntax", system: "ui", allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"] }],
      acceptanceCriteria: [{ id: "fixture", description: "Fixture syntax check" }], approvedAt: now,
    };
    const task: AuthorityTask = { id: "task", authorityId: name, title: "Test isolated syntax", system: "ui", requestedActions: authority.allowedActions,
      state: "proposed", attempts: 0, createdAt: now, updatedAt: now, implementerId: "", candidate };
    const store = openAuthorityRecordStore(join(root, `${name}.sqlite`));
    const oldNodeOptions = process.env.NODE_OPTIONS;
    try {
      process.env.NODE_OPTIONS = "--dzn-invalid-test-option";
      store.initialiseAuthority(authority); store.initialiseTask(task);
      const records = { ...store.records, getPullRequestTarget: () => ({ source: "pull-request-provider" as const, repositoryRemote: authority.repositoryRemote, branch: "main", headSha: baseSha }) };
      const options = { repositoryPath: repo, codexExecutable: codex!, nodeExecutable: process.execPath, ...pins };
      assert.throws(() => createMxcSyntaxValidation({ ...options, expectedCodexSha256: "0".repeat(64) }), /verification failed/);
      assert.throws(() => createMxcSyntaxValidation({ ...options, expectedNodeSha256: "0".repeat(64) }), /verification failed/);
      assert.throws(() => createMxcSyntaxValidation({ ...options, nodeExecutable: join(repo, file) }), /outside the checkout/);
      const host = createMxcSyntaxValidation(options);
      const captured = [{ path: file, contentBase64: Buffer.from(content).toString("base64") }];
      const controller = createAuthorityController(name, records, host);
      assert.equal(controller.transitionTask("task", "authorised", "runner").ok, true);
      assert.equal(controller.acquireTaskLease("task", "runner").ok, true);
      assert.equal(controller.transitionTask("task", "implementing", "runner").ok, true);
      assert.equal(controller.runCandidateValidation("task", "runner").ok, expected, "Real MXC syntax result must reach the controller without being treated as release evidence or inheriting NODE_OPTIONS.");
      // Replace the mutable checkout with the opposite syntax result. The
      // validator must still check the captured committed content.
      writeFileSync(join(repo, file), expected ? "export const broken = ;\n" : "export const safe = true;\n");
      assert.equal(host.run(candidate, captured).ok, expected, "Validation must not read substituted checkout bytes.");
      git(repo, "checkout", "--", file);
      assert.equal(host.run({ ...candidate, changedFiles: ["ambiguous.js"] }, [{ path: "ambiguous.js", contentBase64: "" }]).ok, false, "Ambiguous JavaScript module mode must fail closed.");
      assert.equal(host.run(candidate, [{ path: file, contentBase64: "not valid base64" }]).ok, false, "Malformed captured bytes must fail closed.");
      assert.equal(host.run(candidate, [{ path: "another.mjs", contentBase64: captured[0].contentBase64 }]).ok, false, "Captured bytes must match the candidate path.");
      assert.equal(controller.transitionTask("task", "ready-to-release", "runner").ok, false, "The prototype must remain unable to release.");
      if (!expected) assert.equal(controller.transitionTask("task", "blocked", "runner").ok, true, "A failed validation must be blockable.");
      assert.equal(host.run({ ...candidate, changedFiles: ["../outside.mjs"] }, captured).ok, false, "Traversal cannot escape the checkout.");
      assert.equal(host.run({ ...candidate, changedFiles: ["unsupported.ts"] }, captured).ok, false, "Unsupported formats fail closed.");
      assert.equal(host.run({ ...candidate, changedFiles: Array(9).fill(file) }, captured).ok, false, "The host enforces its own file limit.");
      const copiedNode = join(root, `${name}-node.exe`);
      copyFileSync(process.execPath, copiedNode);
      const pinnedCopyHost = createMxcSyntaxValidation({ ...options, nodeExecutable: copiedNode });
      appendFileSync(copiedNode, "fixture tampering");
      assert.match(pinnedCopyHost.run(candidate, captured).detail, /executable verification failed/i, "Tampering after setup must be rejected before launching a validator.");
      mkdirSync(join(repo, ".codex"));
      writeFileSync(join(repo, ".codex", "config.toml"), "# synthetic candidate configuration\n");
      assert.equal(host.run(candidate, captured).ok, false, "A candidate configuration introduced after host setup must be rejected.");
      assert.throws(() => createMxcSyntaxValidation(options), /Candidate-controlled/);
    } finally {
      if (oldNodeOptions === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = oldNodeOptions;
      store.close();
    }
  }
  try {
    const outsideCanary = join(root, "executed.txt");
    exercise("valid", `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(outsideCanary)}, 'must not execute');\nexport const ready = true;\n`, true);
    assert.equal(existsSync(outsideCanary), false, "Syntax checking must not execute candidate code.");
    exercise("invalid", "export const invalid = ;\n", false);
    exercise("commonjs", "module.exports = { ready: true };\n", true, "cjs");
    console.log("MXC syntax validation: controller integration passed");
  } finally {
    const actual = realpathSync(root);
    if (dirname(actual) !== parent || !resolve(actual).startsWith(join(parent, "fixture-"))) throw new Error("Unexpected fixture path");
    rmSync(actual, { recursive: true, force: true });
  }
}
