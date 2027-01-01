import { reserveProtectedRequest } from "./protected-request-guard";

/** Host-only receipt. This is an owner decision, never a GitHub review or a merge receipt. */
export type ConsumedOwnerAuthorization = Readonly<{
  id: string; ownerDiscordId: string; pullRequestNumber: number; baseSha: string; headSha: string;
  authorizedAt: string; expiresAt: string; consumedAt: string;
}>;
export type OwnerAuthorizationAttempt = Readonly<{ kind: "denied" | "uncertain" }>
  | Readonly<{ kind: "consumed"; receipt: ConsumedOwnerAuthorization }>;

const SHA = /^[a-f0-9]{40}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const consumedReceipts = new WeakSet<object>();

/** Module-local identity distinguishes a live host response from caller data. */
export function isConsumedOwnerAuthorization(value: unknown): value is ConsumedOwnerAuthorization {
  return typeof value === "object" && value !== null && consumedReceipts.has(value);
}

async function readResponse(response: Response): Promise<unknown> {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d{1,4}$/.test(length) || Number(length) > 8192)) throw new Error("response too large");
  if (!response.body) throw new Error("response missing");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > 8192) { await reader.cancel().catch(() => undefined); throw new Error("response too large"); }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } finally { reader.releaseLock(); }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid receipt");
  return value as Record<string, unknown>;
}
function time(value: unknown): number {
  if (typeof value !== "string" || !ISO.test(value)) return NaN;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : NaN;
}

/**
 * Consume once using a dedicated host credential. Any failure after the POST
 * is uncertain: the caller must journal and reconcile it, never retry blindly.
 * A successful receipt does not prove host isolation, zero spend, CI at merge
 * time, protected branch state or a completed merge.
 */
export async function consumeOwnerAuthorization(options: {
  id: string; ownerDiscordId: string; pullRequestNumber: number; baseSha: string; headSha: string; consumerSecret: string;
}, protectedStore?: unknown, jobKey?: string): Promise<OwnerAuthorizationAttempt> {
  const input = options && { id: options.id, ownerDiscordId: options.ownerDiscordId, pullRequestNumber: options.pullRequestNumber,
    baseSha: options.baseSha, headSha: options.headSha, consumerSecret: options.consumerSecret };
  if (!input || typeof input.id !== "string" || !ID.test(input.id)
    || typeof input.ownerDiscordId !== "string" || !/^\d{1,25}$/.test(input.ownerDiscordId)
    || !Number.isSafeInteger(input.pullRequestNumber) || input.pullRequestNumber < 1
    || typeof input.baseSha !== "string" || !SHA.test(input.baseSha) || typeof input.headSha !== "string" || !SHA.test(input.headSha)
    || input.baseSha === input.headSha || typeof input.consumerSecret !== "string" || !/^[A-Za-z0-9_-]{32,256}$/.test(input.consumerSecret)) {
    return Object.freeze({ kind: "denied" });
  }
  if (typeof jobKey !== "string" || !/^owner:[a-f0-9]{64}$/.test(jobKey)
    || !reserveProtectedRequest(protectedStore, "owner-authorization", jobKey)) return Object.freeze({ kind: "denied" });
  try {
    const response = await fetch("https://dayz-network.com/api/autodev/owner-authorization-consume", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${input.consumerSecret}` },
      body: JSON.stringify({ id: input.id, pullRequestNumber: input.pullRequestNumber, baseSha: input.baseSha, headSha: input.headSha }),
    });
    if (response.status !== 200) return Object.freeze({ kind: "uncertain" });
    const body = record(await readResponse(response)), receipt = record(body.receipt);
    const authorized = time(receipt.authorizedAt), expires = time(receipt.expiresAt), consumed = time(receipt.consumedAt), now = Date.now();
    if (body.ok !== true || body.published !== false || receipt.id !== input.id || receipt.ownerDiscordId !== input.ownerDiscordId
      || receipt.pullRequestNumber !== input.pullRequestNumber || receipt.baseSha !== input.baseSha || receipt.headSha !== input.headSha
      || !Number.isFinite(authorized) || !Number.isFinite(expires) || !Number.isFinite(consumed)
      || authorized > consumed || consumed >= expires || expires - authorized !== 15 * 60_000
      || consumed > now + 5_000 || consumed < now - 120_000) return Object.freeze({ kind: "uncertain" });
    const validated = Object.freeze({ id: input.id, ownerDiscordId: input.ownerDiscordId,
      pullRequestNumber: input.pullRequestNumber, baseSha: input.baseSha, headSha: input.headSha,
      authorizedAt: receipt.authorizedAt as string, expiresAt: receipt.expiresAt as string, consumedAt: receipt.consumedAt as string });
    consumedReceipts.add(validated);
    return Object.freeze({ kind: "consumed", receipt: validated });
  } catch { return Object.freeze({ kind: "uncertain" }); }
}
