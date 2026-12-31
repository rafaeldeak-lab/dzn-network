import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyRestrictedWorkerCredential } from './verify-restricted-worker-credential.mjs';

function fixture({ badPages = false, badWorker = false, changed = false } = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    const path = new URL(url).pathname;
    calls.push({ path, method: options.method || 'GET', body: options.body });
    if (path.endsWith('/pages/projects/dzn-network')) return { ok: badPages, status: badPages ? 200 : 403 };
    if (path.endsWith('/secrets')) return { ok: true, status: 200, json: async () => ({ success: true, result: [] }) };
    const bad = badWorker && path.includes('dzn-auto-update-worker');
    return { ok: !bad, status: bad ? 403 : 200, json: async () => ({ success: true, result: { enabled: true, previews_enabled: changed } }) };
  };
  return { calls, fetcher };
}

test('checks both Workers and denied Pages before reapplying unchanged URL settings', async () => {
  const f = fixture();
  await verifyRestrictedWorkerCredential('fixture-token', f.fetcher);
  const posts = f.calls.filter(x => x.method === 'POST');
  assert.equal(posts.length, 2);
  assert.ok(f.calls.findIndex(x => x.path.includes('dzn-auto-update-worker') && x.path.endsWith('/secrets')) < f.calls.findIndex(x => x.method === 'POST'));
  for (const post of posts) assert.deepEqual(JSON.parse(post.body), { enabled: true, previews_enabled: false });
});

for (const options of [{ badPages: true }, { badWorker: true }, { changed: true }]) {
  test(`fails closed before writing when ${JSON.stringify(options)}`, async () => {
    const f = fixture(options);
    await assert.rejects(verifyRestrictedWorkerCredential('fixture-token', f.fetcher));
    assert.equal(f.calls.filter(x => x.method === 'POST').length, 0);
  });
}

test('does not expose token or provider details on errors', async () => {
  await assert.rejects(verifyRestrictedWorkerCredential('fixture-token', async () => { throw Error('fixture-token'); }), e => !e.message.includes('fixture-token'));
  await assert.rejects(verifyRestrictedWorkerCredential(''));
});

test('runs the credential probe only by dispatch from main in the protected environment', () => {
  const workflow = readFileSync(new URL('../.github/workflows/dzn-restricted-worker-credential-probe.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /environment: dzn-production/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /secrets\.DZN_RESTRICTED_WORKER_CF_TOKEN/);
  assert.doesNotMatch(workflow, /pull_request|DZN_PROTECTED_WORKER_CF_TOKEN/);
});

test('production Worker workflows use the restricted token and never create a probe Worker', () => {
  for (const name of ['dzn-adm-worker-deploy.yml', 'dzn-auto-update-worker-deploy.yml', 'dzn-protected-credential-preflight.yml', 'dzn-protected-write-probe.yml']) {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
    assert.match(workflow, /environment: dzn-production/, name);
    assert.match(workflow, /secrets\.DZN_RESTRICTED_WORKER_CF_TOKEN/, name);
    assert.doesNotMatch(workflow, /secrets\.DZN_PROTECTED_WORKER_CF_TOKEN/, name);
  }
  const probe = readFileSync(new URL('../.github/workflows/dzn-protected-write-probe.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(probe, /verify-protected-writes\.mjs worker/);
  assert.match(probe, /verify-restricted-worker-credential\.mjs/);
});
