import { isProtectedAuthorityStore, type openProtectedAuthorityStore } from "./protected-authority-store";
import { readProtectedOwnerCredential } from "./protected-owner-credential";

/**
 * Consume the owner's exact-candidate decision from the installed runner.
 * The caller cannot select the credential or the journal. This is not a
 * publisher: the returned decision alone cannot authorize a GitHub write.
 */
export async function consumeProtectedOwnerDecision(options: {
  store: ReturnType<typeof openProtectedAuthorityStore>;
  authorityId: string;
  taskId: string;
  id: string;
  ownerDiscordId: string;
  pullRequestNumber: number;
  baseSha: string;
  headSha: string;
}): Promise<"denied" | "uncertain" | "consumed"> {
  let credential: Buffer | undefined;
  let consumptionStarted = false;
  try {
    if (!options || !isProtectedAuthorityStore(options.store)) return "denied";
    const { store, authorityId, taskId, id, ownerDiscordId, pullRequestNumber, baseSha, headSha } = options;
    if (typeof authorityId !== "string" || !authorityId || authorityId.length > 200
      || typeof taskId !== "string" || !taskId || taskId.length > 200
      || typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
      || typeof ownerDiscordId !== "string" || !/^\d{1,25}$/.test(ownerDiscordId)
      || !Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1
      || typeof baseSha !== "string" || !/^[a-f0-9]{40}$/.test(baseSha)
      || typeof headSha !== "string" || !/^[a-f0-9]{40}$/.test(headSha) || headSha === baseSha) return "denied";
    credential = readProtectedOwnerCredential();
    const consumerSecret = credential.toString("ascii");
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(consumerSecret)) return "denied";
    consumptionStarted = true;
    return await store.consumeOwnerDecision(authorityId, taskId,
      { id, ownerDiscordId, pullRequestNumber, baseSha, headSha, consumerSecret });
  } catch { return consumptionStarted ? "uncertain" : "denied"; }
  finally { credential?.fill(0); }
}
