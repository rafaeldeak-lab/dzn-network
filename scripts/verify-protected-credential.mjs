import { pathToFileURL } from "node:url";

const base = "https://api.cloudflare.com/client/v4/accounts/1b612169d3cfb134587e8a68fd3888eb";
const endpoints = Object.freeze({
  pages: `${base}/pages/projects/dzn-network`,
  d1: `${base}/d1/database/37515c66-2787-49e4-8568-a461517e975e`,
  worker: Object.freeze([
    `${base}/workers/scripts/dzn-adm-sync-worker/schedules`,
    `${base}/workers/scripts/dzn-auto-update-worker/schedules`,
  ]),
});

export async function verifyCredential(kind, token, fetchImpl = fetch) {
  if (!Object.hasOwn(endpoints, kind) || !token) throw new Error("Credential or approved target unavailable.");
  const targets = Array.isArray(endpoints[kind]) ? endpoints[kind] : [endpoints[kind]];
  for (const target of targets) {
    let result;
    try {
      const response = await fetchImpl(target, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      result = await response.json();
    } catch {
      throw new Error("Credential preflight could not read its approved target.");
    }
    if (result?.success !== true || result.result == null ||
        (kind === "pages" && result.result.name !== "dzn-network") ||
        (kind === "d1" && result.result.uuid !== "37515c66-2787-49e4-8568-a461517e975e")) {
      throw new Error("Credential preflight returned an unexpected target.");
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verifyCredential(process.argv[2], process.env.CF_TOKEN);
    console.log("Credential can read all approved targets; write access was not tested.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
