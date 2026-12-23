import { createPrivateKey, sign } from "node:crypto";
import { createGitHubTargetReader } from "./github-target";
import { heartbeatBudgetReadiness } from "./fixed-request-budget";
import { windowsOfflineDispatchEnabled } from "./host-runner-session";
import { isProtectedAuthorityStore, type openProtectedAuthorityStore } from "./protected-authority-store";
import { consumeProtectedOwnerDecision } from "./protected-owner-decision";
import { readProtectedGitHubAppKey } from "./protected-github-app-key";
import { ownerPublishEnabled } from "./protected-publisher-readiness";

const REPOSITORY = "rafaeldeak-lab/dzn-network";
const API = "https://api.github.com";
const SHA = /^[a-f0-9]{40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHECKS = Object.freeze([Object.freeze({ context: "Local performance foundation checks", appId: 15368 })]);
const PERMISSIONS = Object.freeze({ administration: "read", checks: "read", contents: "write", pull_requests: "read", statuses: "read" });
const HEADERS = Object.freeze({ Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });
export type PublisherConfirmation = Readonly<{ authorizationId: string; authorityId: string; taskId: string;
  pullRequestNumber: number; baseSha: string; headSha: string; mergeCommitSha: string }>;
const liveConfirmations = new WeakSet<object>();

/** A confirmation exists only during this process's verified provider call. */
export function isPublisherConfirmation(value: unknown): value is PublisherConfirmation {
  return typeof value === "object" && value !== null && liveConfirmations.has(value);
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("unavailable");
  return value as Record<string, unknown>;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok || !response.body) throw new Error("unavailable");
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d{1,6}$/.test(length) || Number(length) > 131_072)) throw new Error("unavailable");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.length;
      if (total > 131_072) throw new Error("unavailable");
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
}

/**
 * Fixed-repository host publisher. The journal and both credentials come from
 * the protected Windows host; no caller supplies a token, policy or transport.
 * An uncertain intent blocks retries across restart. A submitted response is
 * not a verified release: merge reconciliation is still required.
 */
export async function publishProtectedOwnerCandidate(options: {
  store: ReturnType<typeof openProtectedAuthorityStore>;
  authorityId: string; taskId: string; authorizationId: string; ownerDiscordId: string;
  pullRequestNumber: number; baseSha: string; headSha: string; appId: number; installationId: number;
}): Promise<"denied" | "uncertain" | "confirmed"> {
  let token: string | undefined, reserved = false, wrote = false, decisionConsumed = false;
  let intent: { pullRequestNumber: number; baseSha: string; headSha: string; expiresAt: string } | undefined;
  let verified: PublisherConfirmation | undefined;
  let trustedStore: ReturnType<typeof openProtectedAuthorityStore> | undefined;
  async function perform(): Promise<"denied" | "uncertain" | "submitted"> {
   try {
    if (!options || !isProtectedAuthorityStore(options.store) || !ownerPublishEnabled() || !windowsOfflineDispatchEnabled()
      || !heartbeatBudgetReadiness().networkEnabled) return "denied";
    const { store, authorityId, taskId, authorizationId, ownerDiscordId, pullRequestNumber, baseSha, headSha, appId, installationId } = options;
    trustedStore = store;
    if (typeof authorityId !== "string" || !authorityId || authorityId.length > 200
      || typeof taskId !== "string" || !taskId || taskId.length > 200 || typeof authorizationId !== "string" || !UUID.test(authorizationId)
      || typeof ownerDiscordId !== "string" || !/^\d{1,25}$/.test(ownerDiscordId)
      || !Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1 || typeof baseSha !== "string" || !SHA.test(baseSha)
      || typeof headSha !== "string" || !SHA.test(headSha) || baseSha === headSha
      || !Number.isSafeInteger(appId) || appId < 1 || !Number.isSafeInteger(installationId) || installationId < 1) return "denied";
    const keyBytes = readProtectedGitHubAppKey();
    let jwt: string;
    try {
      const key = createPrivateKey(keyBytes);
      if (key.type !== "private" || key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return "denied";
      const now = Math.floor(Date.now() / 1000);
      const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 60, exp: now + 540, iss: String(appId) })}`;
      jwt = `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), key).toString("base64url")}`;
    } finally { keyBytes.fill(0); }
    const issued = await readJson(await fetch(`${API}/app/installations/${installationId}/access_tokens`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { ...HEADERS, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ repositories: ["dzn-network"], permissions: PERMISSIONS }),
    }));
    if (typeof issued.token !== "string" || issued.token.length < 10 || issued.token.length > 4096 || /[\r\n]/.test(issued.token)) return "denied";
    token = issued.token;
    const permissions = record(issued.permissions), expiry = typeof issued.expires_at === "string" ? Date.parse(issued.expires_at) : NaN;
    if (issued.repository_selection !== "selected" || !Number.isFinite(expiry) || expiry <= Date.now() + 30_000 || expiry > Date.now() + 65 * 60_000
      || Object.entries(PERMISSIONS).some(([name, value]) => permissions[name] !== value)
      || Object.entries(permissions).some(([name, value]) => name !== "metadata" && !Object.prototype.hasOwnProperty.call(PERMISSIONS, name) && value !== "none")
      || (permissions.metadata !== undefined && permissions.metadata !== "read")) return "denied";
    const repositories = await readJson(await fetch(`${API}/installation/repositories?per_page=100`, {
      headers: { ...HEADERS, Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(10_000),
    }));
    if (repositories.total_count !== 1 || !Array.isArray(repositories.repositories) || repositories.repositories.length !== 1
      || record(repositories.repositories[0]).full_name !== REPOSITORY) return "denied";
    const reader = createGitHubTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main", token });
    async function preflight(): Promise<boolean> {
      const policy = await reader.inspectOwnerPublishPolicy(CHECKS);
      if (!policy || policy.githubReviewRequired) return false;
      return Boolean(await reader.inspectSingleCommitCandidate(pullRequestNumber, headSha, baseSha)
        && await reader.inspectSuccessfulChecks(pullRequestNumber, headSha, baseSha, CHECKS)
        && await reader.inspectResolvedConversations(pullRequestNumber, headSha, baseSha));
    }
    if (!await preflight()) return "denied";
    const decision = await consumeProtectedOwnerDecision({ store, authorityId, taskId, id: authorizationId,
      ownerDiscordId, pullRequestNumber, baseSha, headSha });
    if (decision !== "consumed") return decision === "uncertain" ? "uncertain" : "denied";
    decisionConsumed = true;
    if (!store.reserveOwnerPublishIntent(authorityId, taskId, authorizationId)) return "denied";
    reserved = true;
    intent = store.takeReservedOwnerPublishIntent(authorityId, taskId, authorizationId);
    if (!intent || intent.pullRequestNumber !== pullRequestNumber || intent.baseSha !== baseSha || intent.headSha !== headSha
      || !await preflight() || Date.parse(intent.expiresAt) <= Date.now() + 5_000) return "uncertain";
    // Persist the unknown outcome before the write: a crash or lost response
    // cannot cause a duplicate merge attempt after service restart.
    if (!store.claimOwnerPublishWrite(authorityId, taskId, authorizationId, intent)) return "uncertain";
    reserved = false;
    if (Date.parse(intent.expiresAt) <= Date.now() || expiry <= Date.now()) return "uncertain";
    wrote = true;
    const response = await fetch(`${API}/repos/${REPOSITORY}/pulls/${pullRequestNumber}/merge`, {
      method: "PUT", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { ...HEADERS, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sha: headSha, merge_method: "squash" }),
    });
    const result = await readJson(response);
    if (result.merged !== true || typeof result.sha !== "string" || !SHA.test(result.sha)) return "uncertain";
    const observed = await reader.inspectSquashContent(pullRequestNumber, headSha, baseSha);
    if (observed?.mergeCommitSha !== result.sha) return "uncertain";
    verified = Object.freeze({ authorizationId, authorityId, taskId, pullRequestNumber, baseSha, headSha, mergeCommitSha: result.sha });
    return "submitted";
   } catch { return wrote || reserved || decisionConsumed ? "uncertain" : "denied"; }
  }
  const outcome = await perform();
  let revoked = false;
  try {
    if (reserved && options && isProtectedAuthorityStore(options.store)) {
      try { options.store.markOwnerPublishUncertain(options.authorityId, options.taskId, options.authorizationId); } catch { /* journal remains reserved */ }
    }
    if (token) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await fetch(`${API}/installation/token`, { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(10_000),
            headers: { ...HEADERS, Authorization: `Bearer ${token}` } });
          if (response.status === 204) { revoked = true; break; }
        } catch { /* token expiry remains a backstop */ }
      }
    }
  } catch { /* a journal or revocation failure leaves the attempt untrusted */ }
  if (token && !revoked) return wrote || decisionConsumed ? "uncertain" : "denied";
  if (outcome !== "submitted") return outcome;
  if (!verified || !trustedStore) return "uncertain";
  liveConfirmations.add(verified);
  try { return trustedStore.confirmOwnerPublish(verified) ? "confirmed" : "uncertain"; }
  catch { return "uncertain"; }
  finally { liveConfirmations.delete(verified); }
}
