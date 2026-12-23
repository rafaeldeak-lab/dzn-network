import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathsAreProtected } from "./protected-install-paths";

const BIN = "C:\\Program Files\\DZN-Autopilot\\bin";
const MANIFEST = join(BIN, "offline-runtime-manifest.json");
const PIN = join(BIN, "offline-runtime-manifest.sha256");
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
