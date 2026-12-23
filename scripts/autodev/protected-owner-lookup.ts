import { createHash } from "node:crypto";
import { windowsOfflineDispatchEnabled } from "./host-runner-session";
import { isProtectedAuthorityStore, type openProtectedAuthorityStore } from "./protected-authority-store";
import { readProtectedOwnerCredential } from "./protected-owner-credential";
import { reserveProtectedRequest } from "./protected-request-guard";

type Decision = Readonly<{ id: string; ownerDiscordId: string; pullRequestNumber: number; baseSha: string; headSha: string }>;
type Lookup = Readonly<{ kind: "pending"; decision: Decision }> | Readonly<{ kind: "none" | "unavailable" }>;
const SHA = /^[a-f0-9]{40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Discover only the host journal's exact candidate. A lookup is neither
 * consumption nor permission to publish, and each attempt reserves locally. */
export async function lookupProtectedOwnerDecision(options: {
  store: ReturnType<typeof openProtectedAuthorityStore>; authorityId: string; taskId: string; baseSha: string; headSha: string;
}): Promise<Lookup> {
  let credential: Buffer | undefined;
  try {
    if (!options || !isProtectedAuthorityStore(options.store) || !windowsOfflineDispatchEnabled()) return { kind: "unavailable" };
    const { store, authorityId, taskId, baseSha, headSha } = options;
    if (typeof authorityId !== "string" || !authorityId || authorityId.length > 200 || typeof taskId !== "string" || !taskId || taskId.length > 200
      || typeof baseSha !== "string" || !SHA.test(baseSha) || typeof headSha !== "string" || !SHA.test(headSha) || baseSha === headSha) {
      return { kind: "unavailable" };
    }
    const selected = store.nextOwnerPublishCandidate(authorityId);
    if (!selected || selected.taskId !== taskId || selected.baseSha !== baseSha || selected.headSha !== headSha) return { kind: "unavailable" };
    if (!store.hasFreshOwnerDecisionProbe(authorityId, taskId, baseSha, headSha)) return { kind: "unavailable" };
    credential = readProtectedOwnerCredential();
    const secret = credential.toString("ascii");
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return { kind: "unavailable" };
    const job = `owner-lookup:${createHash("sha256").update(JSON.stringify([authorityId, taskId, baseSha, headSha])).digest("hex")}`;
    if (!reserveProtectedRequest(store, "owner-lookup", job)) return { kind: "unavailable" };
    const response = await fetch("https://dayz-network.com/api/autodev/owner-authorization-pending", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` }, body: JSON.stringify({ baseSha, headSha }),
    });
    if (response.status !== 200 || !response.body) return { kind: "unavailable" };
    const length = response.headers.get("content-length");
    if (length !== null && (!/^\d{1,4}$/.test(length) || Number(length) > 4096)) return { kind: "unavailable" };
    const reader = response.body.getReader(), chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        total += next.value.length;
        if (total > 4096) return { kind: "unavailable" };
        chunks.push(next.value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!body || typeof body !== "object" || Array.isArray(body)) return { kind: "unavailable" };
    const record = body as Record<string, unknown>;
    if (Object.keys(record).sort().join(",") !== "decision,ok" || record.ok !== true) return { kind: "unavailable" };
    if (record.decision === null) return { kind: "none" };
    if (!record.decision || typeof record.decision !== "object" || Array.isArray(record.decision)) return { kind: "unavailable" };
    const item = record.decision as Record<string, unknown>;
    if (Object.keys(item).sort().join(",") !== "authorizedAt,baseSha,expiresAt,headSha,id,ownerDiscordId,pullRequestNumber"
      || typeof item.id !== "string" || !UUID.test(item.id) || typeof item.ownerDiscordId !== "string" || !/^\d{1,25}$/.test(item.ownerDiscordId)
      || !Number.isSafeInteger(item.pullRequestNumber) || (item.pullRequestNumber as number) < 1
      || item.baseSha !== baseSha || item.headSha !== headSha || typeof item.authorizedAt !== "string" || !ISO.test(item.authorizedAt)
      || typeof item.expiresAt !== "string" || !ISO.test(item.expiresAt)) return { kind: "unavailable" };
    const authorized = Date.parse(item.authorizedAt), expires = Date.parse(item.expiresAt), now = Date.now();
    if (!Number.isFinite(authorized) || !Number.isFinite(expires) || new Date(authorized).toISOString() !== item.authorizedAt
      || new Date(expires).toISOString() !== item.expiresAt || authorized > now + 5_000 || expires <= now || expires - authorized !== 15 * 60_000) {
      return { kind: "unavailable" };
    }
    return { kind: "pending", decision: Object.freeze({ id: item.id, ownerDiscordId: item.ownerDiscordId,
      pullRequestNumber: item.pullRequestNumber as number, baseSha, headSha }) };
  } catch { return { kind: "unavailable" }; }
  finally { credential?.fill(0); }
}
