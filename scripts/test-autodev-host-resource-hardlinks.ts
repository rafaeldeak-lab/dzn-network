import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { createWindowsWatchdogLauncher } from "./autodev/windows-watchdog-launcher";

if (process.platform !== "win32" || process.env.DZN_RUN_WATCHDOG_INTEGRATION !== "1") {
  console.log("Windows runtime hard-link isolation: native integration is opt-in");
} else {
  void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}

async function main() {
  const profile = process.env.USERPROFILE, watchdog = process.env.DZN_TEST_WATCHDOG_EXECUTABLE;
  const watchdogSha = process.env.DZN_TEST_WATCHDOG_SHA256, sandbox = process.env.DZN_TEST_CODEX_EXECUTABLE;
  const sandboxSha = process.env.DZN_TEST_CODEX_SHA256;
  if (!profile || !watchdog || !watchdogSha || !sandbox || !sandboxSha) throw new Error("Pinned host test paths are required.");
  const root = realpathSync(join(profile, ".codex", "worktrees"));
  const parent = mkdtempSync(join(root, "dzn-hardlink-test-"));
  const workspace = join(parent, "workspace"), runtime = join(parent, "runtime");
  const outside = join(parent, "host-only.txt"), alias = join(runtime, "linked.txt"), plain = join(runtime, "plain.txt"), extra = join(parent, "extra.txt");
  const executable = join(parent, "synthetic-executable.exe"), workspaceLink = join(workspace, "executable-link.exe");
  try {
    mkdirSync(workspace); mkdirSync(runtime);
    writeFileSync(outside, "synthetic host-only fixture");
    writeFileSync(plain, "synthetic runtime fixture");
    linkSync(outside, alias);
    assert.ok(statSync(alias).nlink > 1, "The platform must expose the synthetic hard-link count.");
    const workerSha = createHash("sha256").update(readFileSync(process.execPath)).digest("hex");
    const options = { workspaceParent: parent, workspace, watchdog: { path: watchdog, sha256: watchdogSha },
      sandbox: { path: sandbox, sha256: sandboxSha }, worker: { path: process.execPath, sha256: workerSha },
      workerArgs: ["-e", "process.exit(0)"] };
    assert.throws(() => createWindowsWatchdogLauncher({ ...options, readOnlyFiles: [alias] }), /hard links/,
      "A directly granted hard link must be rejected.");
    const directoryLauncher = createWindowsWatchdogLauncher({ ...options, readOnlyDirectories: [runtime] });
    async function assertNotLaunched(launcher: ReturnType<typeof createWindowsWatchdogLauncher>) {
      let launched: ReturnType<typeof launcher.start> | undefined;
      try { launched = launcher.start(Date.now() + 5_000, performance.now()); } catch { return; }
      try { await launched.stopTree(); } catch { /* The fixture must still be stopped on an unexpected launch. */ }
      throw new Error("A hard-linked resource was allowed to launch.");
    }
    unlinkSync(alias);
    const baseline = directoryLauncher.start(Date.now() + 5_000, performance.now());
    const baselineExited = once(baseline.child, "close");
    const renew = setInterval(() => baseline.refreshUsage(performance.now()), 500);
    try { await baselineExited; } finally { clearInterval(renew); await baseline.stopTree(); }
    linkSync(outside, alias);
    await assertNotLaunched(directoryLauncher);
    unlinkSync(alias);
    const fileLauncher = createWindowsWatchdogLauncher({ ...options, readOnlyFiles: [plain] });
    linkSync(plain, extra);
    await assertNotLaunched(fileLauncher);
    copyFileSync(watchdog, executable);
    const fixtureExecutable = { path: executable, sha256: createHash("sha256").update(readFileSync(executable)).digest("hex") };
    for (const role of ["watchdog", "sandbox", "worker"] as const) {
      const launcher = createWindowsWatchdogLauncher({ ...options, [role]: fixtureExecutable });
      linkSync(executable, workspaceLink);
      try { await assertNotLaunched(launcher); } finally { unlinkSync(workspaceLink); }
    }
    console.log("Windows runtime hard-link isolation: native fixtures passed");
  } finally {
    const resolved = realpathSync(parent);
    if (lstatSync(parent).isSymbolicLink() || dirname(resolved).toLowerCase() !== root.toLowerCase()
      || !basename(resolved).startsWith("dzn-hardlink-test-")) throw new Error("Unexpected fixture directory.");
    for (const path of [workspaceLink, executable, alias, extra, plain, outside]) if (existsSync(path)) unlinkSync(path);
    if (existsSync(runtime)) rmdirSync(runtime);
    if (existsSync(workspace)) rmdirSync(workspace);
    rmdirSync(parent);
  }
}
