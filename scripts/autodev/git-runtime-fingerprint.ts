import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";

/**
 * Fingerprint every file and directory in a Git distribution. This detects
 * changes; it does not authenticate the supplied root or verify Windows ACLs.
 * The installed host must authenticate the expected fingerprint and protect
 * the complete tree before it executes any of its programs.
 */
export function scanGitRuntime(root: string): Readonly<{ sha256: string; files: number; directories: number; bytes: number; paths: readonly string[] }> {
  if (typeof root !== "string" || !isAbsolute(root)) throw new Error("Git runtime unavailable.");
  // Windows file IDs can exceed Number's exact integer range. BigInt is
  // necessary to distinguish unrelated files when accounting for hard links.
  const initialRoot = lstatSync(root, { bigint: true });
  if (!initialRoot.isDirectory() || initialRoot.isSymbolicLink()) throw new Error("Git runtime unavailable.");
  const resolvedRoot = realpathSync(root), hash = createHash("sha256");
  const names = new Set<string>(), required = new Set(["cmd/git.exe", "mingw64/bin/git.exe", "mingw64/libexec/git-core/git-remote-https.exe"]);
  const links = new Map<string, { expected: number; seen: number }>();
  const paths = [resolvedRoot];
  let files = 0, directories = 0, bytes = 0;
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  hash.update("DZN-GIT-RUNTIME-V1\0", "utf8");
  function walk(directory: string, relative: string, depth: number): void {
    if (depth > 32) throw new Error("Git runtime unavailable.");
    const before = lstatSync(directory, { bigint: true });
    if (!before.isDirectory() || before.isSymbolicLink()) throw new Error("Git runtime unavailable.");
    const entries = readdirSync(directory).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    for (const name of entries) {
      if (!name || name === "." || name === ".." || /[\x00-\x1f\\/:]/.test(name) || /[. ]$/.test(name)) throw new Error("Git runtime unavailable.");
      const part = relative ? `${relative}/${name}` : name;
      if (Buffer.byteLength(part, "utf8") > 2048 || names.has(part.toLowerCase()) || names.size >= 30_000) throw new Error("Git runtime unavailable.");
      names.add(part.toLowerCase());
      const path = join(directory, name), item = lstatSync(path, { bigint: true });
      paths.push(path);
      if (item.isSymbolicLink()) throw new Error("Git runtime unavailable.");
      if (item.isDirectory()) {
        directories++;
        hash.update(`d\0${Buffer.byteLength(part, "utf8")}\0${part}\0`, "utf8");
        walk(path, part, depth + 1);
      } else if (item.isFile() && item.nlink >= BigInt(1) && item.nlink <= BigInt(30_000)
        && item.size >= BigInt(0) && item.size <= BigInt(536_870_912)) {
        const fd = openSync(path, "r");
        try {
          const opened = fstatSync(fd, { bigint: true });
          if (!opened.isFile() || opened.nlink !== item.nlink || opened.dev !== item.dev || opened.ino !== item.ino
            || opened.size !== item.size || opened.mtimeNs !== item.mtimeNs) throw new Error("Git runtime unavailable.");
          const id = `${opened.dev}:${opened.ino}`, previous = links.get(id);
          if (previous && previous.expected !== Number(opened.nlink)) throw new Error("Git runtime unavailable.");
          links.set(id, { expected: Number(opened.nlink), seen: (previous?.seen ?? 0) + 1 });
          const contents = createHash("sha256"); let count: number, total = 0;
          while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
            total += count;
            if (total > Number(item.size)) throw new Error("Git runtime unavailable.");
            contents.update(buffer.subarray(0, count));
          }
          const after = fstatSync(fd, { bigint: true }), current = lstatSync(path, { bigint: true });
          if (total !== Number(item.size) || after.size !== opened.size || after.mtimeNs !== opened.mtimeNs
            || after.nlink !== opened.nlink || !current.isFile() || current.isSymbolicLink() || current.nlink !== opened.nlink || current.dev !== opened.dev
            || current.ino !== opened.ino || current.size !== opened.size || current.mtimeNs !== opened.mtimeNs) throw new Error("Git runtime unavailable.");
          files++; bytes += total;
          if (!Number.isSafeInteger(bytes) || bytes > 2_147_483_648) throw new Error("Git runtime unavailable.");
          hash.update(`f\0${Buffer.byteLength(part, "utf8")}\0${part}\0${total}\0${contents.digest("hex")}\0`, "utf8");
          required.delete(part.toLowerCase());
        } finally { closeSync(fd); }
      } else throw new Error("Git runtime unavailable.");
    }
    const after = lstatSync(directory, { bigint: true });
    if (!after.isDirectory() || after.isSymbolicLink() || after.dev !== before.dev || after.ino !== before.ino
      || after.mtimeNs !== before.mtimeNs) throw new Error("Git runtime unavailable.");
  }
  walk(resolvedRoot, "", 0);
  // A hard link outside the pinned tree could change a verified helper via an
  // unchecked path. Require every link to be present in this same snapshot.
  if ([...links.values()].some((item) => item.seen !== item.expected)) throw new Error("Git runtime unavailable.");
  const finalRoot = lstatSync(root, { bigint: true });
  if (required.size || !files || !finalRoot.isDirectory() || finalRoot.isSymbolicLink() || finalRoot.dev !== initialRoot.dev
    || finalRoot.ino !== initialRoot.ino || finalRoot.mtimeNs !== initialRoot.mtimeNs || realpathSync(root) !== resolvedRoot) throw new Error("Git runtime unavailable.");
  return Object.freeze({ sha256: hash.digest("hex"), files, directories, bytes, paths: Object.freeze(paths) });
}

/** Compact form for a manifest; the directory paths are not trusted metadata. */
export function fingerprintGitRuntime(root: string): Readonly<{ sha256: string; files: number; directories: number; bytes: number }> {
  const { sha256, files, directories, bytes } = scanGitRuntime(root);
  return Object.freeze({ sha256, files, directories, bytes });
}
