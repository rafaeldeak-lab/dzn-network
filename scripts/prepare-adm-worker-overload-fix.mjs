import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// This hash is the captured d6b419a9 source with line endings normalized to LF.
// It is deliberately not a hash of Cloudflare's original uploaded artifact.
export const EXPECTED_NORMALIZED_SHA256 = "a4a110e0e8a3a69958c118592acd783089f7590e89731e57d48e3a40b59e306d";
export const LEGACY_BLOCK = `  if (!columns.has("job_type") && columns.has("endpoint")) {
    await db.prepare("UPDATE automation_cron_runs SET job_type = COALESCE(job_type, endpoint)").run();
  }
  await db.prepare("UPDATE automation_cron_runs SET job_type = COALESCE(job_type, 'metadata') WHERE job_type IS NULL").run();
  await db.prepare("UPDATE automation_cron_runs SET started_at = COALESCE(started_at, created_at) WHERE started_at IS NULL").run();
  await db.prepare("UPDATE automation_cron_runs SET finished_at = COALESCE(finished_at, created_at) WHERE finished_at IS NULL").run();
  await db.prepare("UPDATE automation_cron_runs SET status = 'success' WHERE status IN ('completed', 'manual')").run();
`;

export function sha256(text) { return createHash("sha256").update(text).digest("hex"); }
export function removeLegacyBlock(text) {
  const start = text.indexOf(LEGACY_BLOCK);
  if (start < 0 || text.indexOf(LEGACY_BLOCK, start + 1) >= 0) throw new Error("Expected exactly one legacy repair block.");
  return text.slice(0, start) + text.slice(start + LEGACY_BLOCK.length);
}
export function prepareCandidate(source) {
  const normalized = source.replace(/\r\n/g, "\n");
  if (sha256(normalized) !== EXPECTED_NORMALIZED_SHA256) throw new Error("Source does not match the captured active worker; recheck deployment before preparing a patch.");
  return removeLegacyBlock(normalized);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output || resolve(input) === resolve(output)) throw new Error("Provide distinct input and output paths.");
  const result = prepareCandidate(readFileSync(input, "utf8"));
  writeFileSync(output, result, { flag: "wx", mode: 0o600 });
  console.log(`Candidate SHA-256: ${sha256(result)}`);
}
