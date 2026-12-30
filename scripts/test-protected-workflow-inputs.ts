import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

type Guard = { file: string; step: string; variable: string; expected: string; stop: string; marker?: string };
const guards: Guard[] = [
  { file: "dzn-archive-test-server.yml", step: "Validate archive guard", variable: "ARCHIVE_CONFIRMATION", expected: "ARCHIVE_TEST_SERVER_900002", stop: 'CF_TOKEN="${DZN_PROTECTED_D1_WRITE_CF_TOKEN:-}"' },
  { file: "dzn-production-discord-auth-repair.yml", step: "Validate production Discord auth repair guard", variable: "REPAIR_CONFIRMATION", expected: "DZN_PRODUCTION_DISCORD_AUTH_REPAIR", stop: 'if [ "${GITHUB_REF_NAME}" != "main" ]; then', marker: "[run-dzn-production-discord-auth-repair]" },
  { file: "dzn-protected-route-auth-repair.yml", step: "Validate protected auth repair guard", variable: "REPAIR_CONFIRMATION", expected: "DZN_PROTECTED_AUTH_REPAIR", stop: 'if [ "${GITHUB_REF_NAME}" != "main" ]; then', marker: "[run-dzn-protected-auth-repair]" },
  { file: "dzn-pulse-production-rollout.yml", step: "Validate rollout guard", variable: "ROLLOUT_CONFIRMATION", expected: "DZN_PULSE_PRODUCTION_ROLLOUT", stop: 'if [ "${GITHUB_REF_NAME}" != "main" ]; then', marker: "[run-dzn-pulse-production-rollout]" },
  { file: "dzn-server-advertising-production-rollout.yml", step: "Select Cloudflare token", variable: "ROLLOUT_CONFIRMATION", expected: "DZN_SERVER_ADVERTISING_PRODUCTION_ROLLOUT", stop: 'if [ "${GITHUB_REF_NAME}" != "main" ]; then' },
  { file: "dzn-server-advertising-production-rollout.yml", step: "Validate deploy guard", variable: "ROLLOUT_CONFIRMATION", expected: "DZN_SERVER_ADVERTISING_PRODUCTION_ROLLOUT", stop: 'if [ "${GITHUB_REF_NAME}" != "main" ]; then' },
];

const gitPath = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
assert.equal(gitPath.status, 0, "Git must be available to locate Bash");
const bash = process.platform === "win32" ? resolve(gitPath.stdout.trim(), "..", "..", "..", "bin", "bash.exe") : "bash";
const work = mkdtempSync(join(tmpdir(), "dzn-workflow-guard-"));
try {
  for (const guard of guards) {
    const source = readFileSync(join(".github/workflows", guard.file), "utf8").replace(/\r\n/g, "\n");
    const section = source.split(`      - name: ${guard.step}\n`)[1]?.split("\n      - name:")[0];
    const run = section?.split("        run: |\n")[1];
    assert.ok(run, `Missing ${guard.step} shell block`);
    const stopAt = run.indexOf(`          ${guard.stop}`);
    assert.ok(stopAt >= 0, `Missing safe stop point in ${guard.step}`);
    const prefix = run.slice(0, stopAt).replace(/^ {10}/gm, "") + "\nprintf 'guard-accepted\\n'\n";
    const invoke = (event: string, confirmation: string, message = "") => spawnSync(bash, ["-s"], {
      cwd: work,
      input: prefix,
      encoding: "utf8",
      timeout: 10_000,
      env: { NODE_ENV: "test", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, GITHUB_EVENT_NAME: event, GITHUB_REF_NAME: "main", GITHUB_SHA: "fixture", GITHUB_OUTPUT: "output.txt", GITHUB_STEP_SUMMARY: "summary.txt", [guard.variable]: confirmation, HEAD_COMMIT_MESSAGE: message },
    });
    const accepted = invoke("workflow_dispatch", guard.expected);
    assert.equal(accepted.status, 0, `${guard.file}: expected confirmation must pass: ${accepted.stderr}`);
    assert.match(accepted.stdout, /guard-accepted/);
    const rejected = invoke("workflow_dispatch", '$(touch injected-file)');
    assert.equal(rejected.status, 1, `${guard.file}: malicious confirmation must fail`);
    assert.equal(existsSync(join(work, "injected-file")), false, `${guard.file}: confirmation must remain data`);
    if (guard.marker) {
      const pushed = invoke("push", "", `${guard.marker} $(touch injected-file)`);
      assert.equal(pushed.status, 0, `${guard.file}: valid push marker must pass: ${pushed.stderr}`);
      assert.match(pushed.stdout, /guard-accepted/);
      assert.equal(existsSync(join(work, "injected-file")), false, `${guard.file}: commit message must remain data`);
    }
  }
} finally {
  for (const name of ["output.txt", "summary.txt", "injected-file"]) rmSync(join(work, name), { force: true });
  rmdirSync(work);
}
console.log("Protected workflow dispatch and commit-message shell tests passed.");
