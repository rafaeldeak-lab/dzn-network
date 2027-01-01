import { heartbeatBudgetReadiness } from "./fixed-request-budget";
import { windowsOfflineDispatchEnabled } from "./host-runner-session";
import { openProtectedAuthorityStore } from "./protected-authority-store";
import { lookupProtectedOwnerDecision } from "./protected-owner-lookup";
import { publishProtectedOwnerCandidate } from "./protected-github-publisher";
import { ownerPublishEnabled } from "./protected-publisher-readiness";

// Fixed app installation observed for DZN; the provider still verifies the
// repository, permissions and token scope before issuing any merge request.
const APP_ID = 6317634, INSTALLATION_ID = 195395034;

// This entry has no caller-selected task, credential, provider or endpoint.
// It remains blocked until the installed host and spend gates are verified.
async function main(): Promise<boolean> {
  if (process.platform !== "win32" || process.argv.length !== 2 || !ownerPublishEnabled() || !windowsOfflineDispatchEnabled()
    || !heartbeatBudgetReadiness().networkEnabled) return false;
  try {
    const store = openProtectedAuthorityStore();
    try {
      const authorityId = store.singleDispatchAuthority();
      if (!authorityId) return false;
      const candidate = store.nextOwnerPublishCandidate(authorityId);
      if (!candidate) return false;
      const lookup = await lookupProtectedOwnerDecision({ store, authorityId, ...candidate });
      if (lookup.kind !== "pending") return false;
      const decision = lookup.decision;
      const outcome = await publishProtectedOwnerCandidate({ store, authorityId, taskId: candidate.taskId,
        authorizationId: decision.id, ownerDiscordId: decision.ownerDiscordId, pullRequestNumber: decision.pullRequestNumber,
        baseSha: decision.baseSha, headSha: decision.headSha, appId: APP_ID, installationId: INSTALLATION_ID });
      // A confirmed GitHub merge still does not prove a live deployment.
      return outcome === "confirmed";
    } finally { store.close(); }
  } catch { return false; }
}

void main().then((success) => { process.exitCode = success ? 0 : 1; }, () => { process.exitCode = 1; });
