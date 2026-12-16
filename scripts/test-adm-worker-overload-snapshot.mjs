import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { prepareCandidate } from "./prepare-adm-worker-overload-fix.mjs";

const path = process.argv[2];
if (!path) throw new Error("Provide a local capture of the active worker.");
const before = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const after = prepareCandidate(before);
async function runSchemaCheck(source) {
  const start = source.indexOf("async function ensureAutomationCronRunsColumns(db) {");
  const end = source.indexOf('\n__name(ensureAutomationCronRunsColumns,', start);
  if (start < 0 || end < 0) throw new Error("Expected worker function was not found.");
  const statements = [];
  const db = { prepare(sql) { return { async run() { statements.push(sql); } }; } };
  const columns = new Set(["endpoint", "job_type", "started_at", "finished_at", "error_message", "duration_ms", "processed_count", "skipped_count", "failed_count"]);
  const fn = runInNewContext(`(${source.slice(start, end)})`, { getTableColumns: async () => columns });
  await fn(db);
  return statements;
}
const oldStatements = await runSchemaCheck(before);
const newStatements = await runSchemaCheck(after);
assert.equal(oldStatements.filter((sql) => sql.startsWith("UPDATE automation_cron_runs")).length, 4);
assert.equal(newStatements.filter((sql) => sql.startsWith("UPDATE automation_cron_runs")).length, 0);
assert.deepEqual(newStatements, ["CREATE INDEX IF NOT EXISTS idx_automation_cron_runs_job_type ON automation_cron_runs(job_type)"]);
console.log("Captured worker schema-check comparison: passed");
