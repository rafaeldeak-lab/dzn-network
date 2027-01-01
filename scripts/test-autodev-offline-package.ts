import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseOfflineManifest, parseServiceBundle } from "./autodev/installed-offline-manifest";

if (process.platform !== "win32") {
  console.log("Offline package validation: Windows is required.");
} else {
  const windows = process.env.SystemRoot;
  assert.ok(windows);
  const powershell = join(windows, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const root = realpathSync(tmpdir()), directory = mkdtempSync(join(root, "dzn-offline-package-test-"));
  const modelDir = join(directory, "model"), runtimeDir = join(directory, "runtime");
  const model = join(modelDir, "model.gguf"), executable = join(runtimeDir, "llama-cli.exe"), dll = join(runtimeDir, "runtime.dll");
  const extra = join(runtimeDir, "extra.dll"), manifestFile = join(directory, "offline-runtime-manifest.json");
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const sourceHash = (file: string) => hash(readFileSync(resolve("scripts/autodev", file), "utf8").replace(/\r\n/g, "\n"));
  const publicCertificate = readFileSync(resolve("scripts/autodev/dzn-autopilot-release-public.cer"));
  const signer = new X509Certificate(publicCertificate);
  assert.equal(createHash("sha256").update(publicCertificate).digest("hex"), "b0370b1104e18ad31e0225806889b977a2db251ddb37cf21b91e04179ec48ec1");
  assert.equal(signer.subject, "CN=DZN Autopilot Release Signing");
  assert.equal(signer.ca, false);
  assert.deepEqual(signer.keyUsage, ["1.3.6.1.5.5.7.3.3"], "The published identity is restricted to code signing.");
  const stager = readFileSync(resolve("scripts/autodev/stage-windows-offline-package.ps1"), "utf8");
  const installer = readFileSync(resolve("scripts/autodev/install-windows-offline-package.template.ps1"), "utf8");
  const credentialPreflight = installer.indexOf("$credentialFrames = Read-DznInstallFrames ([Console]::OpenStandardInput())");
  const stageInvocation = installer.indexOf("$result = & $powershell -NoProfile -NonInteractive -File $stagePath");
  assert.ok(credentialPreflight >= 0 && stageInvocation > credentialPreflight,
    "Credential frames must be validated before any installation staging occurs.");
  assert.ok(stager.includes(sourceHash("read-windows-offline-package.ps1")), "The installer must pin its validator.");
  assert.ok(stager.includes(sourceHash("stage-windows-host-file.ps1")), "The installer must pin its file stager.");
  assert.ok(stager.includes(sourceHash("create-windows-host-layout.ps1")), "The installer must pin its protected layout builder.");
  for (const file of ["build-windows-service-bundle.ps1", "stage-windows-offline-package.ps1", "stage-windows-host-file.ps1"]) {
    assert.ok(readFileSync(resolve("scripts/autodev", file), "utf8").includes("get-windows-owner-credential.ps1"),
      `${file} must include the fixed owner credential reader.`);
    assert.ok(readFileSync(resolve("scripts/autodev", file), "utf8").includes("provision-windows-status-permit.ps1"),
      `${file} must include the protected status-permit provisioner.`);
    assert.ok(readFileSync(resolve("scripts/autodev", file), "utf8").includes("provision-windows-recovery-permit.ps1"),
      `${file} must include the protected recovery-permit provisioner.`);
    assert.ok(readFileSync(resolve("scripts/autodev", file), "utf8").includes("watchdog-recovery.cjs"),
      `${file} must include the pinned watchdog recovery bridge.`);
  }
  mkdirSync(modelDir); mkdirSync(runtimeDir);
  const modelContents = "synthetic model", exeContents = "synthetic executable", dllContents = "synthetic library";
  writeFileSync(model, modelContents); writeFileSync(executable, exeContents); writeFileSync(dll, dllContents);
  const entry = (name: string, value: string) => ({ name, size: Buffer.byteLength(value), sha256: hash(value) });
  const valid = { version: 1, model: entry("model.gguf", modelContents),
    runtime: [entry("llama-cli.exe", exeContents), entry("runtime.dll", dllContents)] };
  const validBytes = Buffer.from(JSON.stringify(valid));
  const validPin = createHash("sha256").update(validBytes).digest("hex");
  assert.equal(parseOfflineManifest(validBytes, validPin).modelSha256, valid.model.sha256);
  assert.throws(() => parseOfflineManifest(validBytes, "0".repeat(64)), /unavailable/, "Changed manifest digest must fail closed.");
  const duplicate = Buffer.from(JSON.stringify({ ...valid, runtime: [...valid.runtime, entry("RUNTIME.dll", dllContents)] }));
  assert.throws(() => parseOfflineManifest(duplicate, createHash("sha256").update(duplicate).digest("hex")), /unavailable/);
  const serviceBundle = { version: 1, kind: "release-service-bundle", readyToInstall: true,
    files: [entry("job-watchdog.exe", exeContents), entry("offline-proposal-worker.mjs", dllContents)],
    hostExecutables: { node: { path: "C:\\Program Files\\nodejs\\node.exe", sha256: hash(exeContents) },
      sandbox: { path: "C:\\Program Files\\DZN\\codex.exe", sha256: hash(exeContents) },
      git: { root: "C:\\Program Files\\DZN-Autopilot\\git", sha256: hash(exeContents), files: 3, directories: 3, bytes: 42 } } };
  const serviceBytes = Buffer.from(JSON.stringify(serviceBundle));
  const servicePin = createHash("sha256").update(serviceBytes).digest("hex");
  assert.equal(parseServiceBundle(serviceBytes, servicePin).watchdog.sha256, hash(exeContents));
  assert.throws(() => parseServiceBundle(serviceBytes, "0".repeat(64)), /unavailable/, "A changed service manifest must be rejected.");
  const wrongSandbox = Buffer.from(JSON.stringify({ ...serviceBundle, hostExecutables: { ...serviceBundle.hostExecutables,
    sandbox: { path: "C:\\Program Files\\DZN\\other.exe", sha256: hash(exeContents) } } }));
  assert.throws(() => parseServiceBundle(wrongSandbox, createHash("sha256").update(wrongSandbox).digest("hex")), /unavailable/);
  const missingGit = Buffer.from(JSON.stringify({ ...serviceBundle, hostExecutables: { node: serviceBundle.hostExecutables.node, sandbox: serviceBundle.hostExecutables.sandbox } }));
  assert.throws(() => parseServiceBundle(missingGit, createHash("sha256").update(missingGit).digest("hex")), /unavailable/, "A release without the complete Git pin must be rejected.");
  const wrongGitRoot = Buffer.from(JSON.stringify({ ...serviceBundle, hostExecutables: { ...serviceBundle.hostExecutables,
    git: { ...serviceBundle.hostExecutables.git, root: "D:\\Git" } } }));
  assert.throws(() => parseServiceBundle(wrongGitRoot, createHash("sha256").update(wrongGitRoot).digest("hex")), /unavailable/);
  function check(manifest: unknown, expected?: string) {
    const json = JSON.stringify(manifest);
    writeFileSync(manifestFile, json);
    return spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", resolve("scripts/test-windows-offline-package.ps1"),
      "-PackageDirectory", directory, "-ExpectedManifestSha256", expected ?? hash(json)],
    { encoding: "utf8", windowsHide: true, timeout: 15_000, maxBuffer: 8_192 });
  }
  try {
    const accepted = check(valid);
    assert.ifError(accepted.error);
    assert.equal(accepted.status, 0, `Valid package was rejected: ${accepted.stderr || accepted.stdout}`);
    assert.equal(JSON.parse(accepted.stdout).count, 4, "The installer must receive individual staging entries.");
    assert.equal(JSON.parse(accepted.stdout).firstEntryIsArray, false, "A nested plan cannot be staged.");
    assert.deepEqual(JSON.parse(accepted.stdout).targets, ["model\\model.gguf", "runtime\\llama-cli.exe", "runtime\\runtime.dll", "bin\\offline-runtime-manifest.json"]);
    assert.equal(check(valid, "0".repeat(64)).status, 1, "A wrong manifest pin must be denied.");
    writeFileSync(model, "malicious model");
    assert.equal(check(valid).status, 1, "Changed model bytes must be denied.");
    writeFileSync(model, modelContents);
    writeFileSync(extra, "unexpected");
    assert.equal(check(valid).status, 1, "Unexpected runtime files must be denied.");
    unlinkSync(extra);
    assert.equal(check({ ...valid, runtime: [entry("../bad.dll", dllContents)] }).status, 1, "Traversal must be denied.");
    assert.equal(check({ ...valid, runtime: [...valid.runtime, entry("RUNTIME.dll", dllContents)] }).status, 1, "Case-insensitive duplicate names must be denied.");
    assert.equal(check({ ...valid, runtime: [entry("runtime.dll", dllContents)] }).status, 1, "The executable is mandatory.");
    const admin = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-Command",
      "if (([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 0 } else { exit 1 }"],
    { encoding: "utf8", windowsHide: true, timeout: 10_000 });
    if (admin.status === 1) {
      const denied = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", resolve("scripts/autodev/stage-windows-offline-package.ps1"),
        "-PackageDirectory", directory, "-ExpectedManifestSha256", "0".repeat(64), "-ExpectedBundleManifestSha256", "0".repeat(64)], { encoding: "utf8", windowsHide: true, timeout: 10_000 });
      assert.equal(denied.status, 1, "A non-administrator must not stage the package.");
      assert.deepEqual(JSON.parse(denied.stdout.trim()), { ok: false });
      const deniedPermit = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", resolve("scripts/autodev/provision-windows-status-permit.ps1")],
        { encoding: "utf8", windowsHide: true, timeout: 10_000 });
      assert.equal(deniedPermit.status, 1, "A non-administrator must not enable status reporting.");
      assert.deepEqual(JSON.parse(deniedPermit.stdout.trim()), { ok: false });
      const deniedRecovery = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", resolve("scripts/autodev/provision-windows-recovery-permit.ps1")],
        { encoding: "utf8", windowsHide: true, timeout: 10_000 });
      assert.equal(deniedRecovery.status, 1, "A non-administrator must not enable watchdog recovery.");
      assert.deepEqual(JSON.parse(deniedRecovery.stdout.trim()), { ok: false });
    }
    for (const script of ["test-windows-signed-release.ps1", "test-windows-outer-installer.ps1", "test-windows-offline-bootstrap.ps1", "test-windows-install-credential-frames.ps1"]) {
      const test = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", resolve("scripts", script)],
        { encoding: "utf8", windowsHide: true, timeout: 30_000, maxBuffer: 8_192 });
      assert.ifError(test.error);
      assert.equal(test.status, 0, `${script} failed: ${test.stderr || test.stdout}`);
      console.log(test.stdout.trim());
    }
    console.log("Offline package: pinned manifest and file validation passed; no installation was performed.");
  } finally {
    const actual = realpathSync(directory);
    if (lstatSync(directory).isSymbolicLink() || dirname(actual).toLowerCase() !== root.toLowerCase()
      || !basename(actual).startsWith("dzn-offline-package-test-")) throw new Error("Unexpected fixture directory");
    for (const path of [manifestFile, model, executable, dll, extra]) if (existsSync(path)) unlinkSync(path);
    rmdirSync(modelDir); rmdirSync(runtimeDir); rmdirSync(actual);
  }
}
