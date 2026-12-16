import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { HostValidation, HostValidationResult, VerifiedGitRange } from "./standing-authority";

/** Host-only, opt-in syntax check. It is not an AI runner or release evidence. */
export function createMxcSyntaxValidation(options: {
  repositoryPath: string;
  codexExecutable: string;
  nodeExecutable: string;
}): HostValidation {
  if (process.platform !== "win32") throw new Error("MXC validation requires native Windows.");
  if (![options.repositoryPath, options.codexExecutable, options.nodeExecutable].every(isAbsolute)) {
    throw new Error("The trusted host must supply absolute paths.");
  }
  const repositoryPath = realpathSync(options.repositoryPath);
  const codexExecutable = realpathSync(options.codexExecutable);
  const nodeExecutable = realpathSync(options.nodeExecutable);
  if (!lstatSync(repositoryPath).isDirectory() || !lstatSync(codexExecutable).isFile() || !lstatSync(nodeExecutable).isFile()) {
    throw new Error("Trusted host paths are unavailable.");
  }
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
