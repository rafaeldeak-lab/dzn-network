import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { pathsAreProtected } from "./protected-install-paths";
import { scanGitRuntime } from "./git-runtime-fingerprint";

const BIN = "C:\\Program Files\\DZN-Autopilot\\bin";
const MANIFEST = join(BIN, "offline-runtime-manifest.json");
const PIN = join(BIN, "offline-runtime-manifest.sha256");
const BUNDLE = join(BIN, "service-bundle-manifest.json");
const BUNDLE_PIN = join(BIN, "service-bundle-manifest.sha256");
const HASH = /^[a-f0-9]{64}$/;

function readProtectedFile(path: string, maximum: number): Buffer {
  let fd: number | undefined;
  try {
    const before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size < 1 || before.size > maximum
      || realpathSync(path).toLowerCase() !== path.toLowerCase()) throw new Error("unavailable");
    fd = openSync(path, "r");
    const opened = fstatSync(fd);
    const bytes = readFileSync(fd);
    const after = fstatSync(fd), current = lstatSync(path);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs || bytes.length !== opened.size
      || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || !current.isFile() || current.isSymbolicLink()
      || current.nlink !== 1 || current.dev !== opened.dev || current.ino !== opened.ino
      || current.size !== opened.size || current.mtimeMs !== opened.mtimeMs) throw new Error("unavailable");
    return bytes;
  } finally { if (fd !== undefined) closeSync(fd); }
}

/** Parsing and hashing alone do not authenticate the caller-supplied pin. */
export function parseOfflineManifest(bytes: Uint8Array, pin: string): Readonly<{ modelSha256: string; runtime: readonly Readonly<{ relativePath: string; sha256: string }>[] }> {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length < 2 || bytes.length > 65_536 || typeof pin !== "string"
      || !HASH.test(pin) || createHash("sha256").update(bytes).digest("hex") !== pin) throw new Error("unavailable");
    const manifest: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)
      || Object.keys(manifest).sort().join(",") !== "model,runtime,version") throw new Error("unavailable");
    const data = manifest as { version: unknown; model: unknown; runtime: unknown };
    if (data.version !== 1 || !Array.isArray(data.runtime) || data.runtime.length < 1 || data.runtime.length > 128) throw new Error("unavailable");
    function entry(value: unknown, model: boolean): { name: string; sha256: string } {
      if (!value || typeof value !== "object" || Array.isArray(value)
        || Object.keys(value).sort().join(",") !== "name,sha256,size") throw new Error("unavailable");
      const item = value as { name: unknown; sha256: unknown; size: unknown };
      if (typeof item.name !== "string" || typeof item.sha256 !== "string" || !HASH.test(item.sha256)
        || !Number.isSafeInteger(item.size) || (item.size as number) < 1
        || (item.size as number) > (model ? 68_719_476_736 : 536_870_912)
        || (model ? item.name !== "model.gguf" : item.name !== "llama-cli.exe" && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.dll$/.test(item.name))
        || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(item.name)) throw new Error("unavailable");
      return { name: item.name, sha256: item.sha256 };
    }
    const model = entry(data.model, true), seen = new Set<string>();
    const runtime = data.runtime.map((item: unknown) => {
      const file = entry(item, false), name = file.name.toLowerCase();
      if (seen.has(name)) throw new Error("unavailable");
      seen.add(name);
      return Object.freeze({ relativePath: file.name, sha256: file.sha256 });
    });
    if (!seen.has("llama-cli.exe")) throw new Error("unavailable");
    return Object.freeze({ modelSha256: model.sha256, runtime: Object.freeze(runtime) });
  } catch { throw new Error("Installed offline manifest unavailable."); }
}

/** The pin is installed last by the authenticated elevated staging path. */
export function readInstalledOfflineManifest(): ReturnType<typeof parseOfflineManifest> {
  if (process.platform !== "win32" || !pathsAreProtected([BIN, PIN, MANIFEST])) throw new Error("Installed offline manifest unavailable.");
  try {
    const pin = new TextDecoder("utf-8", { fatal: true }).decode(readProtectedFile(PIN, 64));
    return parseOfflineManifest(readProtectedFile(MANIFEST, 65_536), pin);
  } catch { throw new Error("Installed offline manifest unavailable."); }
}

type ExecutablePin = Readonly<{ path: string; sha256: string }>;

/** Parsing and hashing do not establish trust in a caller-supplied pin. */
type GitRuntimePin = Readonly<{ root: string; sha256: string; files: number; directories: number; bytes: number }>;
export function parseServiceBundle(bytes: Uint8Array, pin: string): Readonly<{ watchdog: ExecutablePin; node: ExecutablePin; sandbox: ExecutablePin; worker: ExecutablePin; git: GitRuntimePin }> {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length < 2 || bytes.length > 131_072 || typeof pin !== "string"
      || !HASH.test(pin) || createHash("sha256").update(bytes).digest("hex") !== pin) throw new Error("unavailable");
    const manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as {
      version?: unknown; kind?: unknown; readyToInstall?: unknown; files?: unknown; hostExecutables?: unknown;
    };
    if (!manifest || manifest.version !== 1 || manifest.kind !== "release-service-bundle" || manifest.readyToInstall !== true
      || !Array.isArray(manifest.files) || manifest.files.length < 1 || manifest.files.length > 256
      || !manifest.hostExecutables || typeof manifest.hostExecutables !== "object" || Array.isArray(manifest.hostExecutables)
      || Object.keys(manifest.hostExecutables).sort().join(",") !== "git,node,sandbox") throw new Error("unavailable");
    function hostPin(value: unknown, expectedName: string): ExecutablePin {
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== "path,sha256") throw new Error("unavailable");
      const item = value as { path?: unknown; sha256?: unknown };
      if (typeof item.path !== "string" || !/^[A-Za-z]:\\/.test(item.path) || !isAbsolute(item.path)
        || item.path.slice(2).includes(":") || /[\x00-\x1f]/.test(item.path) || basename(item.path).toLowerCase() !== expectedName
        || typeof item.sha256 !== "string" || !HASH.test(item.sha256)) throw new Error("unavailable");
      return Object.freeze({ path: item.path, sha256: item.sha256 });
    }
    function bundlePin(name: string): ExecutablePin {
      const matches = (manifest.files as unknown[]).filter((value) => value && typeof value === "object"
        && typeof (value as { name?: unknown }).name === "string" && (value as { name: string }).name.toLowerCase() === name);
      if (matches.length !== 1) throw new Error("unavailable");
      const item = matches[0] as { name: string; sha256?: unknown; size?: unknown };
      if (item.name !== name || typeof item.sha256 !== "string" || !HASH.test(item.sha256)
        || !Number.isSafeInteger(item.size) || (item.size as number) < 1 || (item.size as number) > 536_870_912) throw new Error("unavailable");
      return Object.freeze({ path: join(BIN, name), sha256: item.sha256 });
    }
    const host = manifest.hostExecutables as { node: unknown; sandbox: unknown; git: unknown };
    if (!host.git || typeof host.git !== "object" || Array.isArray(host.git)
      || Object.keys(host.git).sort().join(",") !== "bytes,directories,files,root,sha256") throw new Error("unavailable");
    const git = host.git as { root: unknown; sha256: unknown; files: unknown; directories: unknown; bytes: unknown };
    if (typeof git.root !== "string" || git.root.toLowerCase() !== "c:\\program files\\dzn-autopilot\\git"
      || typeof git.sha256 !== "string" || !HASH.test(git.sha256)
      || !Number.isSafeInteger(git.files) || (git.files as number) < 3 || (git.files as number) > 30_000
      || !Number.isSafeInteger(git.directories) || (git.directories as number) < 1 || (git.directories as number) > 30_000
      || !Number.isSafeInteger(git.bytes) || (git.bytes as number) < 1 || (git.bytes as number) > 2_147_483_648) throw new Error("unavailable");
    return Object.freeze({ watchdog: bundlePin("job-watchdog.exe"), worker: bundlePin("offline-proposal-worker.mjs"),
      node: hostPin(host.node, "node.exe"), sandbox: hostPin(host.sandbox, "codex.exe"),
      git: Object.freeze({ root: git.root, sha256: git.sha256, files: git.files as number, directories: git.directories as number, bytes: git.bytes as number }) });
  } catch { throw new Error("Installed service bundle unavailable."); }
}

/** Read only configuration authenticated by the signed release installer. */
export function readInstalledServiceBundle(): ReturnType<typeof parseServiceBundle> {
  if (process.platform !== "win32" || !pathsAreProtected([BIN, BUNDLE_PIN, BUNDLE])) throw new Error("Installed service bundle unavailable.");
  try {
    const pin = new TextDecoder("utf-8", { fatal: true }).decode(readProtectedFile(BUNDLE_PIN, 64));
    const bundle = parseServiceBundle(readProtectedFile(BUNDLE, 131_072), pin);
    const first = scanGitRuntime(bundle.git.root);
    if (first.sha256 !== bundle.git.sha256 || first.files !== bundle.git.files || first.directories !== bundle.git.directories
      || first.bytes !== bundle.git.bytes || !pathsAreProtected(first.paths)) throw new Error("unavailable");
    // Re-scan after the ACL check so a concurrent insertion or replacement
    // cannot be accepted as part of the verified distribution.
    const after = scanGitRuntime(bundle.git.root);
    if (after.sha256 !== first.sha256 || after.files !== first.files || after.directories !== first.directories || after.bytes !== first.bytes) throw new Error("unavailable");
    return bundle;
  } catch { throw new Error("Installed service bundle unavailable."); }
}
