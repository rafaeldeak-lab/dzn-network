import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

// A check from another app, commit, or earlier attempt cannot authorize a probe.
export function deploymentState(payload, sha) {
  if (!payload || !Array.isArray(payload.check_runs)) return "pending";
  const checks = payload.check_runs.filter((check) => check?.name === "Cloudflare Pages"
    && check?.app?.slug === "cloudflare-workers-and-pages" && check?.head_sha === sha
    && Number.isSafeInteger(check?.id));
  checks.sort((a, b) => b.id - a.id);
  const latest = checks[0];
  if (!latest || latest.status !== "completed") return "pending";
  return latest.conclusion === "success" ? "success" : "failed";
}

export function requireMainRevision(payload, sha) {
  if (payload?.commit?.sha !== sha) throw new Error("Main moved or its revision could not be verified.");
}

export async function waitForDeployment({ fetchChecks, now = () => performance.now(), wait = sleep, timeoutMs = 720_000, intervalMs = 10_000 }) {
  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    let state;
    try { state = await fetchChecks(Math.max(1, Math.floor(Math.min(15_000, deadline - now())))); }
    catch { state = "pending"; }
    if (state === "success" && now() < deadline) return true;
    if (state === "failed") throw new Error("Cloudflare Pages deployment failed for this commit.");
    const remaining = deadline - now();
    if (remaining > 0) await wait(Math.min(intervalMs, remaining));
  }
  throw new Error("Timed out waiting for the matching Cloudflare Pages deployment.");
}

async function main() {
  const { GITHUB_REPOSITORY: repository = "", GITHUB_SHA: sha = "", GITHUB_REF: ref = "", GH_TOKEN: token = "" } = process.env;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^[a-f0-9]{40}$/.test(sha) || ref !== "refs/heads/main" || !token) {
    throw new Error("A main-branch GitHub repository, commit, and token are required.");
  }
  const api = `https://api.github.com/repos/${repository}`;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "dzn-post-deploy-verifier" };
  const requireCurrentMain = async () => {
    const response = await fetch(`${api}/branches/main`, { headers, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error("Main moved or its revision could not be verified.");
    requireMainRevision(await response.json(), sha);
  };
  await requireCurrentMain();
  await waitForDeployment({ fetchChecks: async (timeoutMs) => {
    const response = await fetch(`${api}/commits/${sha}/check-runs?per_page=100`, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error("GitHub check lookup unavailable.");
    return deploymentState(await response.json(), sha);
  } });
  // The check proves deployment completion; allow a short edge propagation delay.
  await sleep(15_000);
  await requireCurrentMain();
  console.log(`Cloudflare Pages deployed commit ${sha}; starting live verification.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
