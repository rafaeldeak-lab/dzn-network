
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const artwork = /^(?:public\/images\/games(?:\/cards)?|public\/media\/(?:player-hub|competition-centre))\/[a-z0-9][a-z0-9-]*\.(png|jpe?g|webp)$/;
const sha = /^[0-9a-f]{40}$/;
const maxFileBytes = 2 * 1024 * 1024;
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function matchesRaster(filePath, bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.length > maxFileBytes) return false;
  if (filePath.endsWith(".png")) return bytes.subarray(0, 8).equals(pngHeader);
  if (/\.jpe?g$/.test(filePath)) return bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (filePath.endsWith(".webp")) {
    return bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP" &&
      bytes.readUInt32LE(4) + 8 === bytes.length;
  }
  return false;
}

export function assessChangeSet(raw, readBlob) {
  const parts = raw.split("\0");
  if (parts.pop() !== "" || parts.length === 0 || parts.length % 2 !== 0 || parts.length > 6) {
    return { eligible: false, reason: "scope_or_size" };
  }
  const paths = [];
  for (let i = 0; i < parts.length; i += 2) {
    const fields = /^:100644 100644 [0-9a-f]{40} ([0-9a-f]{40}) M$/.exec(parts[i]);
    const filePath = parts[i + 1];
    if (!fields || !artwork.test(filePath) || paths.includes(filePath)) {
      return { eligible: false, reason: "not_an_existing_allowlisted_raster" };
    }
    if (!matchesRaster(filePath, readBlob(fields[1]))) {
      return { eligible: false, reason: "not_a_supported_small_raster" };
    }
    paths.push(filePath);
  }
  return { eligible: true, reason: "artwork_scope_only", paths };
}

export function assessGitRange(base, head, cwd = process.cwd()) {
  if (!sha.test(base ?? "") || !sha.test(head ?? "") || base === head) {
    return { eligible: false, reason: "exact_distinct_commit_ids_required" };
  }
  const git = (args, encoding = undefined) => execFileSync("git", args, {
    cwd, encoding, maxBuffer: 3 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    for (const id of [base, head]) {
      if (git(["cat-file", "-t", id], "utf8").trim() !== "commit") {
        return { eligible: false, reason: "not_commits" };
      }
    }
    git(["merge-base", "--is-ancestor", base, head]);
    const raw = git(["diff", "--raw", "--no-renames", "--no-abbrev", "-z", base, head, "--"], "utf8");
    return assessChangeSet(raw, (blob) => {
      const length = Number(git(["cat-file", "-s", blob], "utf8").trim());
      return length > 0 && length <= maxFileBytes ? git(["cat-file", "blob", blob]) : null;
    });
  } catch {
    return { eligible: false, reason: "cannot_verify_exact_range" };
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = process.argv.length === 4
    ? assessGitRange(process.argv[2], process.argv[3])
    : { eligible: false, reason: "pass_exact_current_main_and_pr_head" };
  console.log(JSON.stringify(result));
  process.exitCode = result.eligible ? 0 : 2;
}

