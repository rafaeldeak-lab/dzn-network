import { pathToFileURL } from "node:url";

const ACCOUNT = "1b612169d3cfb134587e8a68fd3888eb";
const PRODUCTION_DB = "37515c66-2787-49e4-8568-a461517e975e";
const PREVIEW_DB = "8fea27d9-cf90-4afc-bd23-bbf0b9d43ad2";

export function validateProductionTarget(response) {
  const project = response?.result;
  if (response?.success !== true || project?.name !== "dzn-network" ||
      project.production_branch !== "main" || project.source?.type !== "github" ||
      project.source.config?.preview_deployment_setting !== "none" ||
      project.source.config?.production_deployments_enabled !== true ||
      project.deployment_configs?.production?.d1_databases?.DB?.id !== PRODUCTION_DB ||
      project.deployment_configs?.preview?.d1_databases?.DB?.id !== PREVIEW_DB) {
    throw new Error("Pages target or database isolation does not match the approved production configuration.");
  }
}

export async function verifyProductionTarget({ accountId, token, fetchImpl = fetch }) {
  if (accountId !== ACCOUNT || !token) throw new Error("Production account or credential is unavailable.");
  let response;
  try {
    response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/pages/projects/dzn-network`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error();
    response = await response.json();
  } catch {
    throw new Error("Unable to verify the production Pages target.");
  }
  validateProductionTarget(response);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verifyProductionTarget({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN });
    console.log("Production Pages target and database separation verified.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
