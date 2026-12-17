import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { HostValidation, HostValidationResult, VerifiedGitRange } from "./standing-authority";

/** Host-only, opt-in syntax check. It is not an AI runner or release evidence. */
export function createMxcSyntaxValidation(options: {
  repositoryPath: string;
  codexExecutable: string;
  nodeExecutable: string;
  expectedCodexSha256: string;
  expectedNodeSha256: string;
}): HostValidation {
  if (process.platform !== "win32") throw new Error("MXC validation requires native Windows.");
  if (![options.repositoryPath, options.codexExecutable, options.nodeExecutable].every(isAbsolute)) {
    throw new Error("The trusted host must supply absolute paths.");
  }
  const repositoryPath = realpathSync(options.repositoryPath);
  const codexInput = options.codexExecutable, nodeInput = options.nodeExecutable;
  const codexExecutable = realpathSync(codexInput);
  const nodeExecutable = realpathSync(nodeInput);
  const expectedCodexSha256 = options.expectedCodexSha256;
  const expectedNodeSha256 = options.expectedNodeSha256;
  if (!lstatSync(repositoryPath).isDirectory() || !lstatSync(codexExecutable).isFile() || !lstatSync(nodeExecutable).isFile()) {
    throw new Error("Trusted host paths are unavailable.");
  }
  function withinRepository(path: string) {
    const part = relative(repositoryPath, path);
    return part === "" || (part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part));
  }
  if (withinRepository(codexExecutable) || withinRepository(nodeExecutable)
    || !/^[a-f0-9]{64}$/.test(expectedCodexSha256) || !/^[a-f0-9]{64}$/.test(expectedNodeSha256)) {
    throw new Error("Executable paths and host-owned SHA-256 pins must be valid and outside the checkout.");
  }
  function digest(path: string) {
    const handle = openSync(path, "r");
    try {
      const before = fstatSync(handle);
      if (!before.isFile() || before.size < 1 || before.size > 512 * 1024 * 1024) throw new Error("Invalid executable.");
      const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024);
      let total = 0, count = 0;
      while ((count = readSync(handle, buffer, 0, buffer.length, null)) > 0) {
        total += count;
        if (total > before.size) throw new Error("Executable changed.");
        hash.update(buffer.subarray(0, count));
      }
      const after = fstatSync(handle);
      if (total !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error("Executable changed.");
      return hash.digest("hex");
    } finally { closeSync(handle); }
  }
  function binariesMatch() {
    try {
      return realpathSync(codexInput) === codexExecutable && realpathSync(nodeInput) === nodeExecutable
        && digest(codexExecutable) === expectedCodexSha256 && digest(nodeExecutable) === expectedNodeSha256;
    } catch { return false; }
  }
  // A digest pin detects changes; it does not prove provenance, immutable paths,
  // account isolation, or protection against replacement between check and use.
  if (!binariesMatch()) throw new Error("Host executable verification failed.");
  // A task must not configure the host's sandbox profile. This prototype also
  // requires a separately controlled checkout and is not suitable for release.
  if (existsSync(join(repositoryPath, ".codex", "config.toml"))) {
    throw new Error("Candidate-controlled Codex configuration is not supported.");
  }
  const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT;
  if (!systemRoot || !isAbsolute(systemRoot)) throw new Error("Windows system root is unavailable.");
  const allowed = ["SystemRoot", "SYSTEMROOT", "WINDIR", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA"];
  const environment: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: `${join(systemRoot, "System32")};${systemRoot}` };
  for (const key of allowed) if (process.env[key]) environment[key] = process.env[key];

  function run(candidate: VerifiedGitRange): HostValidationResult {
    if (existsSync(join(repositoryPath, ".codex", "config.toml"))) {
      return { ok: false, detail: "Candidate-controlled Codex configuration is not supported." };
    }
    if (!candidate.changedFiles.length || candidate.changedFiles.length > 8) {
      return { ok: false, detail: "Syntax validation supports one to eight files." };
    }
    const deadline = Date.now() + 30_000;
    for (const file of candidate.changedFiles) {
      if (!binariesMatch()) return { ok: false, detail: "Host executable verification failed." };
      if (!/\.(?:cjs|mjs|js)$/i.test(file) || isAbsolute(file)) {
        return { ok: false, detail: "Only JavaScript files are supported by this limited validator." };
      }
      let target: string;
      try {
        target = resolve(repositoryPath, file);
        const within = relative(repositoryPath, target);
        if (!within || within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within)) throw new Error("Outside checkout");
        const entry = lstatSync(target);
        if (!entry.isFile() || entry.isSymbolicLink() || entry.size > 2_000_000) throw new Error("Invalid candidate file");
        const actual = relative(repositoryPath, realpathSync(target));
        if (!actual || actual === ".." || actual.startsWith(`..${sep}`) || isAbsolute(actual)) throw new Error("Outside checkout");
      } catch {
        return { ok: false, detail: "A candidate file was unavailable or outside the checkout." };
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return { ok: false, detail: "The validation time limit was reached." };
      const args = [
        "-c", "windows.sandbox=\"mxc\"",
        "-c", "permissions.dznvalidation.extends=\":workspace\"",
        "-c", "permissions.dznvalidation.filesystem={\":root\"=\"deny\",\":minimal\"=\"read\",\":tmpdir\"=\"deny\",\":slash_tmp\"=\"deny\"}",
        "-c", "permissions.dznvalidation.network.enabled=false",
        "sandbox", "--include-managed-config", "--permission-profile", "dznvalidation", "--",
        nodeExecutable, "--check", target,
      ];
      const result = spawnSync(codexExecutable, args, {
        cwd: repositoryPath, env: environment, encoding: "utf8", windowsHide: true,
        timeout: Math.min(remaining, 15_000), maxBuffer: 32_768, stdio: ["ignore", "pipe", "pipe"],
      });
      if (result.error || result.signal || result.status !== 0) {
        return { ok: false, detail: "The isolated JavaScript syntax check failed or could not run." };
      }
    }
    return { ok: true, detail: `Isolated JavaScript syntax checks passed for ${candidate.changedFiles.length} file(s).` };
  }
  return Object.freeze({ repositoryPath, run });
}
