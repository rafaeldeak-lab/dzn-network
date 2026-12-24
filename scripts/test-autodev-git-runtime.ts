import assert from "node:assert/strict";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fingerprintGitRuntime, scanGitRuntime } from "./autodev/git-runtime-fingerprint";

const parent = realpathSync(tmpdir()), root = mkdtempSync(join(parent, "dzn-git-runtime-test-"));
const dirs = ["cmd", "mingw64", "mingw64/bin", "mingw64/libexec", "mingw64/libexec/git-core"].map((path) => join(root, path));
const files = ["cmd/git.exe", "mingw64/bin/git.exe", "mingw64/libexec/git-core/git-remote-https.exe", "mingw64/bin/helper.dll"].map((path) => join(root, path));
const extra = join(root, "cmd", "extra.dll"), outside = join(parent, `dzn-git-runtime-link-${basename(root)}`);
try {
  for (const dir of dirs) mkdirSync(dir);
  for (const [index, file] of files.entries()) writeFileSync(file, `synthetic helper ${index}`);
  const first = fingerprintGitRuntime(root);
  assert.deepEqual(fingerprintGitRuntime(root), first);
  assert.equal(first.files, 4);
  assert.equal(scanGitRuntime(root).paths.length, 1 + first.files + first.directories);
  writeFileSync(files[3], "tampered helper");
  assert.notEqual(fingerprintGitRuntime(root).sha256, first.sha256, "Changing a helper must change the whole-tree pin.");
  writeFileSync(files[3], "synthetic helper 3");
  writeFileSync(extra, "unexpected helper");
  assert.notEqual(fingerprintGitRuntime(root).sha256, first.sha256, "Adding a helper must change the whole-tree pin.");
  unlinkSync(extra);
  linkSync(files[0], extra);
  assert.equal(fingerprintGitRuntime(root).files, 5, "Hard-linked helpers are allowed only when all their links remain inside the tree.");
  unlinkSync(extra);
  unlinkSync(files[2]);
  assert.throws(() => fingerprintGitRuntime(root), /unavailable/, "A missing Git transport must fail closed.");
  writeFileSync(files[2], "synthetic helper 2");
  linkSync(files[0], outside);
  assert.throws(() => fingerprintGitRuntime(root), /unavailable/, "A hard link outside the pinned tree must fail closed.");
  unlinkSync(outside);
  assert.deepEqual(fingerprintGitRuntime(root), first);
  assert.throws(() => fingerprintGitRuntime(join(root, "missing")), /ENOENT|unavailable/, "A missing Git root must fail closed.");
} finally {
  const actual = realpathSync(root);
  if (lstatSync(root).isSymbolicLink() || dirname(actual).toLowerCase() !== parent.toLowerCase()
    || !basename(actual).startsWith("dzn-git-runtime-test-")) throw new Error("Unexpected test directory.");
  if (existsSync(outside)) unlinkSync(outside);
  for (const file of [...files, extra]) if (existsSync(file)) unlinkSync(file);
  for (const dir of [...dirs].reverse()) rmdirSync(dir);
  rmdirSync(actual);
}
console.log("Git runtime fingerprint: helper tampering, extra files, missing transport and external hard links denied; no installed host verified.");
