import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";

const base = "https://api.cloudflare.com/client/v4/accounts/1b612169d3cfb134587e8a68fd3888eb";
const sandbox = "3159400b-a1fd-4ab1-b8f7-d727c3ffd044";
const production = "37515c66-2787-49e4-8568-a461517e975e";
const checkoutProduction = "e8563ccb-7f30-4950-8137-6a7eb3a8cc3c";

async function request(fetcher, url, token, options = {}) {
  let response;
  try {
    response = await fetcher(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  } catch { throw new Error("Cloudflare request failed; no credential details are logged."); }
  return response;
}

async function envelope(response) {
  if (!response.ok) throw new Error(`Cloudflare rejected the operation (HTTP ${response.status}).`);
  let body;
  try { body = await response.json(); } catch { throw new Error("Cloudflare returned an invalid response."); }
  if (body?.success !== true) throw new Error("Cloudflare did not confirm the operation.");
  return body.result;
}

export async function verifyD1(pagesToken, d1Token, fetcher = fetch, suffix = randomBytes(8).toString("hex")) {
  if (!pagesToken || !d1Token || !/^[a-f0-9]{16}$/.test(suffix)) throw new Error("D1 probe configuration unavailable.");
  const [main, checkout] = await Promise.all(["dzn-network", "dzn-network-checkout-sandbox"].map(async name => {
    const result = await envelope(await request(fetcher, `${base}/pages/projects/${name}`, pagesToken));
    if (result?.name !== name) throw new Error("Unexpected Pages project.");
    return result.deployment_configs;
  }));
  if (main?.production?.d1_databases?.DB?.id !== production || checkout?.production?.d1_databases?.DB?.id !== checkoutProduction || checkout?.preview?.d1_databases?.DB?.id !== sandbox || sandbox === production || sandbox === checkoutProduction) throw new Error("Sandbox isolation could not be verified.");
  const table = `__dzn_credential_probe_${suffix}`;
  const url = `${base}/d1/database/${sandbox}/query`;
  const query = async sql => envelope(await request(fetcher, url, d1Token, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sql }) }));
  const lookup = `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${table}'`;
  const before = await query(lookup);
  if (!Array.isArray(before) || before.length !== 1 || before[0].success !== true || !Array.isArray(before[0].results) || before[0].results.length !== 0) throw new Error("Sandbox probe table was not available.");
  console.log(`Temporary sandbox table: ${table}`);
  const sql = `CREATE TABLE ${table} (value INTEGER); INSERT INTO ${table} VALUES (1); DROP TABLE ${table};`;
  try {
    const result = await query(sql);
    if (!Array.isArray(result) || result.length !== 3 || result.some(x => x.success !== true)) throw new Error("Sandbox D1 write probe did not complete.");
  } catch (error) {
    try {
      const cleanup = await query(`DROP TABLE IF EXISTS ${table}`);
      const check = await query(lookup);
      if (!Array.isArray(cleanup) || cleanup.length !== 1 || cleanup[0].success !== true || !Array.isArray(check) || check.length !== 1 || check[0]?.success !== true || !Array.isArray(check[0].results) || check[0].results.length !== 0) throw new Error();
    } catch { throw new Error(`Sandbox probe cleanup could not be confirmed: ${table}`); }
    throw error;
  }
  const after = await query(lookup);
  if (!Array.isArray(after) || after.length !== 1 || after[0].success !== true || !Array.isArray(after[0].results) || after[0].results.length !== 0) throw new Error(`Sandbox probe cleanup could not be verified: ${table}`);
}

export async function verifyWorker(token, runId, fetcher = fetch) {
  if (!token || !/^[0-9]{1,20}$/.test(runId)) throw new Error("Worker probe configuration unavailable.");
  const name = `dzn-credential-probe-${runId}`;
  const url = `${base}/workers/scripts/${name}`;
  const exists = await request(fetcher, url, token);
  if (exists.status !== 404) throw new Error("Worker probe target was not available; no upload attempted.");
  console.log(`Temporary test worker with no configured routes or bindings: ${name}`);
  let uploadError;
  try {
    const response = await request(fetcher, url, token, { method: "PUT", headers: { "Content-Type": "application/javascript" }, body: "addEventListener('fetch', event => event.respondWith(new Response('', { status: 404 })))" });
    await envelope(response);
    await envelope(await request(fetcher, `${url}/secrets`, token, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "DZN_PROBE_VALUE", type: "secret_text", text: "disposable-test-value" }) }));
    const names = await envelope(await request(fetcher, `${url}/secrets`, token));
    if (!Array.isArray(names) || !names.some(x => x.name === "DZN_PROBE_VALUE")) throw new Error("Worker test binding was not visible.");
  } catch (error) { uploadError = error; }
  let deleted;
  try { deleted = await request(fetcher, url, token, { method: "DELETE" }); } catch { throw new Error(`Worker probe cleanup could not be confirmed: ${name}`); }
  if (!deleted.ok && deleted.status !== 404) throw new Error(`Worker probe cleanup failed: ${name}`);
  const check = await request(fetcher, url, token);
  if (check.status !== 404) throw new Error(`Worker probe cleanup could not be verified: ${name}`);
  if (uploadError) throw uploadError;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === "d1") await verifyD1(process.env.CF_PAGES_READ_TOKEN, process.env.CF_TOKEN);
    else if (process.argv[2] === "worker") await verifyWorker(process.env.CF_TOKEN, process.env.GITHUB_RUN_ID || "");
    else throw new Error("Unknown write probe.");
    console.log("Isolated credential write and cleanup completed.");
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
