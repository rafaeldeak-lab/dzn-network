import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { prepareCandidate, sha256 } from "./prepare-adm-worker-overload-fix.mjs";

const expectedAutoSource = "a596f77f9438859b49bf91abcb6476ba92b7f60ff385fd2c3b04cb80103591ec";
const original = '  if (request.method === "POST" && url.pathname === "/run-now") {\n    if (!isHealthAuthorized(request, env)) {';
const guarded = '  if (request.method === "POST" && url.pathname === "/run-now") {\n    if (typeof env.SYNC_WORKER_HEALTH_TOKEN !== "string" || !env.SYNC_WORKER_HEALTH_TOKEN.trim() || !isHealthAuthorized(request, env)) {';

export function protectManualRun(source) {
  const position = source.indexOf(original);
  if (position < 0 || source.indexOf(original, position + 1) >= 0) throw new Error("Expected exactly one manual-run guard.");
  return source.slice(0, position) + guarded + source.slice(position + original.length);
}
export function prepareWorker(kind, source) {
  const normalized = source.replace(/\r\n/g, "\n");
  if (kind === "adm") return protectManualRun(prepareCandidate(normalized));
  if (kind !== "auto" || sha256(normalized) !== expectedAutoSource) throw new Error("Active worker source does not match the captured version.");
  return protectManualRun(normalized);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [kind, input, output] = process.argv.slice(2);
  if (!input || !output || resolve(input) === resolve(output)) throw new Error("Provide a kind and distinct input and output paths.");
  const result = prepareWorker(kind, readFileSync(input, "utf8"));
  writeFileSync(output, result, { flag: "wx", mode: 0o600 });
  console.log(`${kind} candidate SHA-256: ${sha256(result)}`);
}
