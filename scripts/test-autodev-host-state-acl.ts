import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// This exercises the actual Windows security descriptors on the current host.
// It deliberately creates no privileged directory and provisions no secrets.
if (process.platform !== "win32") {
  console.log("Windows host ACL checks skipped: Windows is required.");
} else {
  const root = process.env.SystemRoot;
  const programFiles = process.env.ProgramFiles;
  if (!root || !programFiles) throw new Error("Windows system paths are unavailable.");
  const powershell = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = resolve("scripts/autodev/check-windows-host-state.ps1");
  function check(path: string, confidential = false, serviceReader?: "runner" | "watchdog", runnerState = false, runnerWorkspace = false) {
    const command = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", script, "-Path", path,
      ...(confidential ? ["-Confidential"] : []), ...(serviceReader ? ["-ServiceReader", serviceReader] : []),
      ...(runnerState ? ["-RunnerState"] : []), ...(runnerWorkspace ? ["-RunnerWorkspace"] : [])],
    { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(command.error);
    assert.equal(command.signal, null);
    const result = JSON.parse(command.stdout.trim()) as { ok: boolean; reason: string; confidential: boolean };
    assert.equal(command.status, result.ok ? 0 : 1);
    assert.equal(result.confidential, confidential);
    return result;
  }
  const publicCheck = check(programFiles);
  assert.deepEqual({ ok: publicCheck.ok, reason: publicCheck.reason },
    { ok: true, reason: "protected_acl_observed" }, "Program Files and every parent must pass the integrity check on this host.");
  const privateCheck = check(programFiles, true);
  assert.equal(privateCheck.ok, false, "The public Program Files root must not be accepted for credential storage.");
  assert.equal(privateCheck.reason, "untrusted_read_access");
  for (const component of ["runner", "watchdog"] as const) {
    const publicWithReader = check(programFiles, true, component);
    assert.equal(publicWithReader.ok, false, "Allowing a service reader must not allow the public Program Files root.");
    assert.equal(publicWithReader.reason, "untrusted_read_access");
  }
  const relative = check(".\\credentials", true);
  assert.equal(relative.ok, false);
  assert.equal(relative.reason, "invalid_path");
  const misplacedState = check(programFiles, true, "runner", true);
  assert.equal(misplacedState.ok, false, "Runner write permissions cannot be accepted outside the fixed state directory.");
  assert.equal(misplacedState.reason, "invalid_path");
  const wrongStateReader = check(join(programFiles, "DZN-Autopilot", "state"), true, "watchdog", true);
  assert.equal(wrongStateReader.ok, false);
  assert.equal(wrongStateReader.reason, "invalid_path");
  const misplacedWorkspace = check(programFiles, true, "runner", false, true);
  assert.equal(misplacedWorkspace.reason, "invalid_path", "Workspace write access is limited to the fixed service directory.");
  const serviceWorkspace = join(programFiles, "DZN-Autopilot", "workspaces");
  assert.equal(check(serviceWorkspace, true, "watchdog", false, true).reason, "invalid_path", "Only the runner may own the workspace.");
  assert.equal(check(serviceWorkspace, false, "runner", false, true).reason, "invalid_path", "Workspace verification requires confidentiality.");
  assert.equal(check(serviceWorkspace, true, "runner", true, true).reason, "invalid_path", "State and workspace modes cannot be combined.");
  const missing = check(join(programFiles, "DZN-DOES-NOT-EXIST-ACL-TEST"), true);
  assert.equal(missing.ok, false, "An unavailable path must fail closed.");

  const reporter = resolve("scripts/autodev/send-windows-service-status.ps1");
  const reporterSource = readFileSync(reporter, "utf8");
  const provisioner = resolve("scripts/autodev/provision-windows-status-credential.ps1");
  const provisionerSource = readFileSync(provisioner, "utf8");
  const layout = resolve("scripts/autodev/create-windows-host-layout.ps1");
  const layoutSource = readFileSync(layout, "utf8");
  const stager = resolve("scripts/autodev/stage-windows-host-file.ps1");
  const stagerSource = readFileSync(stager, "utf8");
  const offlineLauncherSource = readFileSync(resolve("scripts/autodev/offline-proposal-launcher.ts"), "utf8");
  const protectedInstallSource = readFileSync(resolve("scripts/autodev/protected-install-paths.ts"), "utf8");
  const protectedStoreSource = readFileSync(resolve("scripts/autodev/protected-authority-store.ts"), "utf8");
  const protectedWorkspaceSource = readFileSync(resolve("scripts/autodev/protected-service-workspace.ts"), "utf8");
  const watchdogServiceSource = readFileSync(resolve("scripts/autodev/windows-watchdog-service.cs"), "utf8");
  const runnerServiceSource = readFileSync(resolve("scripts/autodev/windows-runner-service.cs"), "utf8");
  const appKeyReader = resolve("scripts/autodev/get-windows-github-app-key.ps1");
  const appKeyReaderSource = readFileSync(appKeyReader, "utf8");
  const appKeyHostSource = readFileSync(resolve("scripts/autodev/protected-github-app-key.ts"), "utf8");
  const brokerReader = resolve("scripts/autodev/get-windows-broker-credential.ps1");
  const brokerReaderSource = readFileSync(brokerReader, "utf8");
  const brokerHostSource = readFileSync(resolve("scripts/autodev/protected-broker-credential.ts"), "utf8");
  const ownerReader = resolve("scripts/autodev/get-windows-owner-credential.ps1");
  const ownerReaderSource = readFileSync(ownerReader, "utf8");
  const ownerHostSource = readFileSync(resolve("scripts/autodev/protected-owner-credential.ts"), "utf8");
  const offlineWorker = readFileSync(resolve("scripts/autodev/offline-proposal-worker.mjs"), "utf8").replace(/\r\n/g, "\n");
  const guardHash = createHash("sha256").update(readFileSync(script, "utf8").replace(/\r\n/g, "\n"), "utf8").digest("hex");
  assert.ok(reporterSource.includes(`$checkerHash -ne '${guardHash}'`), "The reporter must pin the actual ACL checker contents.");
  assert.ok(provisionerSource.includes(`$checkerHash -ne '${guardHash}'`), "The provisioner must pin the actual ACL checker contents.");
  assert.ok(layoutSource.includes(`$checkerHash -ne '${guardHash}'`), "The layout builder must pin the actual ACL checker contents.");
  assert.ok(stagerSource.includes(`$checkerHash -ne '${guardHash}'`), "The file stager must pin the actual ACL checker contents.");
  assert.ok(offlineLauncherSource.includes('from "./protected-install-paths"') && offlineLauncherSource.includes("pathsAreProtected("),
    "The offline launcher must use the protected-path verifier.");
  assert.ok(protectedInstallSource.includes(guardHash), "The protected-path verifier must pin the ACL checker contents.");
  assert.ok(protectedStoreSource.includes(guardHash), "The protected journal must pin the ACL checker contents.");
  assert.ok(protectedWorkspaceSource.includes(guardHash), "The service workspace must pin the ACL checker contents.");
  assert.ok(watchdogServiceSource.includes(guardHash), "The watchdog service must pin the ACL checker contents.");
  assert.ok(runnerServiceSource.includes(guardHash), "The runner service must pin the ACL checker contents.");
  assert.ok(appKeyReaderSource.includes(guardHash), "The GitHub key reader must pin the ACL checker contents.");
  assert.ok(appKeyHostSource.includes(guardHash), "The GitHub host must pin the ACL checker contents.");
  assert.ok(brokerReaderSource.includes(guardHash), "The broker credential reader must pin the ACL checker contents.");
  assert.ok(brokerHostSource.includes(guardHash), "The broker host must pin the ACL checker contents.");
  assert.ok(brokerHostSource.includes(createHash("sha256").update(brokerReaderSource.replace(/\r\n/g, "\n"), "utf8").digest("hex")),
    "The broker host must pin the actual credential reader.");
  assert.ok(ownerReaderSource.includes(guardHash) && ownerHostSource.includes(guardHash), "The owner credential path must pin its ACL checker.");
  assert.ok(ownerHostSource.includes(createHash("sha256").update(ownerReaderSource.replace(/\r\n/g, "\n"), "utf8").digest("hex")),
    "The owner host must pin the actual credential reader.");
  assert.ok(appKeyHostSource.includes(createHash("sha256").update(appKeyReaderSource.replace(/\r\n/g, "\n"), "utf8").digest("hex")),
    "The GitHub host must pin the actual key reader.");
  assert.ok(watchdogServiceSource.includes("DznContainedProcess.Run"), "Watchdog helper processes must use containment.");
  assert.ok(runnerServiceSource.includes("DznContainedProcess.Run"), "Runner helper processes must use containment.");
  assert.ok(watchdogServiceSource.includes("DznSnapshotPins.PowerShellSha256"), "The watchdog must pin PowerShell.");
  for (const name of ["PowerShellSha256", "NodeSha256", "BridgeSha256", "PublishBridgeSha256"]) {
    assert.ok(runnerServiceSource.includes(`DznSnapshotPins.${name}`), `The runner must pin ${name}.`);
  }
  assert.ok(offlineLauncherSource.includes(createHash("sha256").update(offlineWorker, "utf8").digest("hex")),
    "The offline launcher must pin the worker contents.");
  // An ordinary user cannot construct the privileged layout. This test does
  // not create the directory or stand in for an elevated installation test.
  const privileged = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-Command",
    "if (([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 0 } else { exit 1 }"],
  { encoding: "utf8", windowsHide: true, timeout: 10_000 });
  assert.ifError(privileged.error);
  if (privileged.status === 1) {
    const attempt = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", layout],
      { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(attempt.error);
    assert.equal(attempt.status, 1);
    assert.deepEqual(JSON.parse(attempt.stdout.trim()), { ok: false });
    const stageAttempt = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", stager,
      "-Source", join(root, "System32", "notepad.exe"), "-Target", "runtime\\llama-cli.exe", "-Sha256", "0".repeat(64), "-Size", "1"],
    { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(stageAttempt.error);
    assert.equal(stageAttempt.status, 1);
    assert.deepEqual(JSON.parse(stageAttempt.stdout.trim()), { ok: false });
  } else assert.equal(privileged.status, 0);
  const keyRead = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", appKeyReader],
    { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
  assert.ifError(keyRead.error);
  assert.equal(keyRead.status, 1, "An ordinary user must not read the service's GitHub key.");
  assert.equal(keyRead.stdout, "", "A denied key read must not print data.");
  assert.equal(keyRead.stderr, "", "A denied key read must not print errors.");
  const brokerRead = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", brokerReader],
    { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
  assert.ifError(brokerRead.error);
  assert.equal(brokerRead.status, 1, "An ordinary user must not read the broker credential.");
  assert.equal(brokerRead.stdout, "");
  assert.equal(brokerRead.stderr, "");
  const ownerRead = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", ownerReader],
    { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
  assert.ifError(ownerRead.error);
  assert.equal(ownerRead.status, 1, "An ordinary user must not read the owner authorization credential.");
  assert.equal(ownerRead.stdout, "");
  assert.equal(ownerRead.stderr, "");
  for (const helper of ["provision-windows-credential-bundle.ps1", "register-windows-services.ps1"]) {
    const attempt = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", resolve("scripts/autodev", helper)],
      { encoding: "utf8", input: "", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(attempt.error);
    assert.equal(attempt.status, 1, "An uninstalled or unprivileged installer helper must fail closed.");
    assert.deepEqual(JSON.parse(attempt.stdout.trim()), { ok: false });
    assert.equal(attempt.stderr, "");
  }
  for (const [component, serviceName, sid] of [
    ["runner", "DznAutopilotRunner", "S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350"],
    ["watchdog", "DznAutopilotWatchdog", "S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292"],
  ] as const) {
    const identity: SpawnSyncReturns<string> = spawnSync(join(root, "System32", "sc.exe"), ["showsid", serviceName], { encoding: "utf8", windowsHide: true, timeout: 10_000 });
    assert.ifError(identity.error);
    assert.equal(identity.status, 0);
    assert.ok(identity.stdout.includes(sid), "The Windows-generated service SID must match the fixed credential reader.");
    const attempt = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", reporter, "-Component", component, "-State", "ready"],
      { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(attempt.error);
    assert.equal(attempt.status, 1, "A normal user must not send a service heartbeat.");
    assert.deepEqual(JSON.parse(attempt.stdout.trim()), { ok: false });
    const provisioning = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", provisioner, "-Component", component],
      { encoding: "utf8", input: "", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(provisioning.error);
    assert.equal(provisioning.status, 1, "An uninstalled or unprivileged provisioner must fail without writing a credential.");
    assert.deepEqual(JSON.parse(provisioning.stdout.trim()), { ok: false });
    const brokerProvision = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", provisioner,
      "-Component", component, "-CredentialKind", "broker-status"],
    { encoding: "utf8", input: "", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(brokerProvision.error);
    assert.equal(brokerProvision.status, 1, "Unprivileged or watchdog broker provisioning must be rejected.");
    assert.deepEqual(JSON.parse(brokerProvision.stdout.trim()), { ok: false });
  }
  console.log("Windows host ACL check: real integrity, confidentiality and unavailable-path checks passed.");
}
