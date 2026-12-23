import { readSync } from "node:fs";
import { heartbeatBudgetReadiness } from "./fixed-request-budget";
import { reportHostSnapshot } from "./host-status-reporter";
import { openProtectedAuthorityStore } from "./protected-authority-store";
import { readProtectedBrokerCredential } from "./protected-broker-credential";
import { readProtectedOwnerCredential } from "./protected-owner-credential";
import { ownerPublishEnabled } from "./protected-publisher-readiness";
import { windowsOfflineDispatchEnabled } from "./host-runner-session";

// The Windows runner starts this exact host program with a private stdin pipe.
// The broker owns the observations; workers never receive this pipe or the
// protected runner identity. A service heartbeat is not permission to run jobs.
async function main(): Promise<boolean> {
  if (process.platform !== "win32" || process.argv.length !== 2) return false;
  const input = Buffer.alloc(513);
  let used = 0;
  try {
    while (used < input.length) {
      const length = readSync(0, input, used, input.length - used, null);
      if (length === 0) break;
      used += length;
    }
    if (used < 1 || used > 512 || !heartbeatBudgetReadiness().networkEnabled) return false;
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input.subarray(0, used)));
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const item = value as Record<string, unknown>;
    if (Object.keys(item).length !== 2 || !("runner" in item) || !("watchdog" in item)
      || !(item.runner === null || typeof item.runner === "string")
      || !(item.watchdog === null || typeof item.watchdog === "string")) return false;
    const store = openProtectedAuthorityStore();
    let credential: Buffer | undefined, ownerCredential: Buffer | undefined;
    try {
      credential = readProtectedBrokerCredential();
      const secret = credential.toString("ascii");
      const snapshot = { runner: item.runner, watchdog: item.watchdog };
      let probe: Parameters<typeof reportHostSnapshot>[3];
      if (ownerPublishEnabled() && windowsOfflineDispatchEnabled()) {
        const authorityId = store.singleDispatchAuthority();
        const candidate = authorityId && store.nextOwnerPublishCandidate(authorityId);
        if (authorityId && candidate && store.reserveOwnerDecisionProbe(authorityId, candidate.taskId, candidate.baseSha, candidate.headSha)) {
          ownerCredential = readProtectedOwnerCredential();
          probe = { baseSha: candidate.baseSha, headSha: candidate.headSha, secret: ownerCredential.toString("ascii"),
            record: (available) => store.recordOwnerDecisionProbe(authorityId, candidate.taskId, candidate.baseSha, candidate.headSha, available) };
        }
      }
      // The reporter derives the same reservation identity for this exact
      // payload. Each attempt reserves separately, including failed requests.
      return await reportHostSnapshot(snapshot, secret, store, probe) || await reportHostSnapshot(snapshot, secret, store, probe);
    } finally { ownerCredential?.fill(0); credential?.fill(0); store.close(); }
  } catch { return false; }
  finally { input.fill(0); }
}

// No diagnostic or credential is written to stdout or stderr.
void main().then((success) => { process.exitCode = success ? 0 : 1; }, () => { process.exitCode = 1; });
