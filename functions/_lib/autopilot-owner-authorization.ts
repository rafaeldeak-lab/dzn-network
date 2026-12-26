import { json } from "./http";
import type { Env } from "./types";

export const AUTOPILOT_REPOSITORY = "rafaeldeak-lab/dzn-network";
const SHA = /^[a-f0-9]{40}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_GITHUB_BYTES = 262_144;

export type OwnerCandidate = Readonly<{ pullRequestNumber: number; baseSha: string; headSha: string }>;
export function candidate(value: unknown): OwnerCandidate | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (!Number.isSafeInteger(item.pullRequestNumber) || (item.pullRequestNumber as number) < 1
    || typeof item.baseSha !== "string" || typeof item.headSha !== "string"
    || !SHA.test(item.baseSha) || !SHA.test(item.headSha) || item.baseSha === item.headSha) return null;
  return Object.freeze({ pullRequestNumber: item.pullRequestNumber as number, baseSha: item.baseSha, headSha: item.headSha });
}
export function validAuthorizationId(value: unknown): value is string { return typeof value === "string" && ID.test(value); }
export function ownerAuthorizationEnabled(env: Env): boolean { return env.DZN_AUTOPILOT_OWNER_AUTH_ENABLED === "true"; }
export function unavailable(): Response { return json({ ok: false, error: "owner authorization unavailable" }, { status: 503 }); }
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("sec-fetch-site") === "cross-site") return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}
export function consumerAuthorized(request: Request, env: Env): boolean {
  return consumerTokenAuthorized(request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1], env);
}
export function consumerTokenAuthorized(supplied: string | undefined, env: Env): boolean {
  const expected = env.DZN_AUTOPILOT_OWNER_AUTH_CONSUMER_SECRET;
  if (!expected || !/^[A-Za-z0-9_-]{32,256}$/.test(expected) || !supplied || supplied.length !== expected.length
    || expected === env.DZN_AUTOPILOT_RUNNER_STATUS_SECRET || expected === env.DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET
    || expected === env.DZN_AUTOPILOT_BROKER_STATUS_SECRET
    || expected === env.DZN_CRON_SECRET || expected === env.SYNC_CRON_SECRET || expected === env.SESSION_SECRET
    || expected === env.TOKEN_ENCRYPTION_KEY || expected === env.DISCORD_CLIENT_SECRET || expected === env.DISCORD_BOT_TOKEN
    || expected === env.STRIPE_SECRET_KEY || expected === env.STRIPE_WEBHOOK_SECRET) return false;
  let different = 0;
  for (let index = 0; index < expected.length; index++) different |= expected.charCodeAt(index) ^ supplied.charCodeAt(index);
  return different === 0;
}

/** Reads no more than the configured bytes, even for a chunked body. */
export async function boundedJson(request: Request | Response, limit: number): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d{1,7}$/.test(declared) || Number(declared) > limit)) throw new Error("body too large");
  if (!request.body) throw new Error("body missing");
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > limit) { await reader.cancel().catch(() => undefined); throw new Error("body too large"); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } finally { reader.releaseLock(); }
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid provider response");
  return value as Record<string, unknown>;
}
async function github(path: string): Promise<unknown> {
  const response = await fetch(`https://api.github.com/repos/${AUTOPILOT_REPOSITORY}${path}`, {
    method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
    headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "cache-control": "no-cache" },
  });
  if (!response.ok || /(?:^|,)\s*<[^>]+>\s*;[^,]*\brel\s*=\s*"?next"?/i.test(response.headers.get("link") ?? "")) throw new Error("provider unavailable");
  return boundedJson(response, MAX_GITHUB_BYTES);
}

/** Observation only; the merge provider must independently re-check at publish. */
export async function githubCandidateReady(expected: OwnerCandidate): Promise<boolean> {
  try {
    const nonce = crypto.randomUUID();
    const matches = (value: unknown) => {
      const pull = object(value), base = object(pull.base), head = object(pull.head);
      return pull.number === expected.pullRequestNumber && pull.state === "open" && pull.draft === false && pull.merged === false
        && base.ref === "main" && base.sha === expected.baseSha && head.sha === expected.headSha
        && object(base.repo).full_name === AUTOPILOT_REPOSITORY && object(head.repo).full_name === AUTOPILOT_REPOSITORY;
    };
    if (!matches(await github(`/pulls/${expected.pullRequestNumber}?dzn=${nonce}`))) return false;
    const result = object(await github(`/commits/${expected.headSha}/check-runs?per_page=100&filter=latest&dzn=${nonce}`));
    if (!Array.isArray(result.check_runs) || result.check_runs.length >= 100) return false;
    const runs = result.check_runs.map(object).filter((run) => run.name === "Local performance foundation checks" && object(run.app).id === 15368);
    if (runs.length === 0 || !runs.every((run) => run.head_sha === expected.headSha && run.status === "completed" && run.conclusion === "success")
      || !matches(await github(`/pulls/${expected.pullRequestNumber}?dzn=${crypto.randomUUID()}`))) return false;
    const branch = object(await github(`/git/ref/heads/main?dzn=${crypto.randomUUID()}`));
    const target = object(branch.object);
    return branch.ref === "refs/heads/main" && target.type === "commit" && target.sha === expected.baseSha;
  } catch { return false; }
}
