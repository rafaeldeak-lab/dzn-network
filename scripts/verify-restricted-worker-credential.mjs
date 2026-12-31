import { pathToFileURL } from 'node:url';

const base = 'https://api.cloudflare.com/client/v4/accounts/1b612169d3cfb134587e8a68fd3888eb';
const workers = Object.freeze(['dzn-adm-sync-worker', 'dzn-auto-update-worker']);

// This validates access without uploading a Worker version or exposing secret names.
export async function verifyRestrictedWorkerCredential(token, fetcher = fetch) {
  if (!token) throw new Error('Restricted Worker credential is unavailable.');
  async function request(path, options = {}) {
    try {
      return await fetcher(`${base}${path}`, {
        ...options,
        headers: { ...options.headers, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20000),
      });
    } catch { throw new Error('Cloudflare credential check could not complete.'); }
  }
  async function result(response) {
    if (!response.ok) throw new Error('Cloudflare rejected an approved Worker check.');
    let body;
    try { body = await response.json(); } catch { throw new Error('Cloudflare returned an invalid response.'); }
    if (body?.success !== true) throw new Error('Cloudflare did not confirm an approved Worker check.');
    return body.result;
  }
  const pages = await request('/pages/projects/dzn-network');
  if (pages.status !== 403) throw new Error('Credential isolation from Pages was not confirmed.');
  for (const name of workers) {
    const state = await result(await request(`/workers/scripts/${name}/subdomain`));
    if (state?.enabled !== true || state?.previews_enabled !== false) throw new Error('Worker URL state is unexpected; no write was attempted.');
    const secrets = await result(await request(`/workers/scripts/${name}/secrets`));
    if (!Array.isArray(secrets)) throw new Error('Worker secret-list response was invalid.');
  }
  for (const name of workers) {
    const path = `/workers/scripts/${name}/subdomain`;
    // Recheck immediately before reapplying the same values. Never turn previews on.
    const current = await result(await request(path));
    if (current?.enabled !== true || current?.previews_enabled !== false) throw new Error('Worker URL state changed; check stopped.');
    const changed = await result(await request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true, previews_enabled: false }) }));
    if (changed?.enabled !== true || changed?.previews_enabled !== false) throw new Error('Worker URL state could not be confirmed after the write.');
    const after = await result(await request(path));
    if (after?.enabled !== true || after?.previews_enabled !== false) throw new Error('Worker URL state could not be verified after the write.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verifyRestrictedWorkerCredential(process.env.CF_TOKEN);
    console.log('Both Worker checks passed; Pages access denied and preview URLs remain disabled. No Worker version was uploaded.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
