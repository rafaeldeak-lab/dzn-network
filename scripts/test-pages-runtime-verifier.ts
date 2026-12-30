import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFileSync } from "node:fs";
import { isProtectedAppPagePath } from "../functions/_middleware";

const workflow = readFileSync(".github/workflows/dzn-pages-runtime-production-deploy.yml", "utf8");
const branchStep = workflow.split("      - name: Ensure Pages production branch is main")[1]?.split("      - name: Deploy production Pages runtime only")[0];
const branchScript = branchStep?.match(/node <<'NODE'\s*\r?\n([\s\S]*?)^\s*NODE\s*$/m)?.[1];
assert.ok(branchScript, "The Pages production-branch check must exist.");
for (const scenario of ["main", "wrong-branch", "api-failure", "wrong-project", "missing-success"]) {
  const fixture = `
    globalThis.fetch = async (_url, options) => {
      if (options?.method && options.method !== 'GET') throw new Error('Branch verification must not mutate Cloudflare');
      const result = ${JSON.stringify(scenario)} === 'wrong-branch' ? 'preview' : 'main';
      const scenario = ${JSON.stringify(scenario)};
      const body = {success: scenario !== 'api-failure', result:{production_branch:result, name:scenario === 'wrong-project' ? 'other-project' : 'dzn-network'}};
      if (scenario === 'missing-success') delete body.success;
      return Response.json(body);
    };
  `;
  const result: SpawnSyncReturns<string> = spawnSync(process.execPath, ["--input-type=module", "-"], {
    input: fixture + branchScript,
    encoding: "utf8",
    timeout: 10_000,
    env: { NODE_ENV: "test", CLOUDFLARE_ACCOUNT_ID: "fixture", CLOUDFLARE_API_TOKEN: "fixture", PRODUCTION_PAGES_PROJECT_NAME: "dzn-network", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
  });
  assert.equal(result.status === 0, scenario === "main", `Production branch check failed for ${scenario}: ${result.stderr}`);
}
const verification = workflow.split("      - name: Verify production public routes")[1];
assert.ok(verification, "The production route verifier must exist.");
const script = verification.match(/node <<'NODE'\s*\r?\n([\s\S]*?)^\s*NODE\s*$/m)?.[1];
assert.ok(script, "The route verifier must contain a Node script.");
const publicList = script.match(/const paths = \[([\s\S]*?)\];/)?.[1];
const protectedList = script.match(/for \(const path of \[([^\]]+)\]\)\s*\{\s*const result = await fetchProtectedPage/)?.[1];
assert.ok(publicList && protectedList, "Public and protected probes must be discoverable.");
const strings = (source: string) => [...source.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
const publicPaths = strings(publicList), protectedPaths = strings(protectedList);
for (const path of ["/", "/servers", "/leaderboards"]) {
  assert.ok(publicPaths.includes(path), `${path} must be checked as a public page.`);
  assert.equal(isProtectedAppPagePath(path), false, `${path} must match the actual access policy.`);
}
for (const path of ["/dashboard", "/events", "/owner", "/player", "/setup", "/dzn-pulse", "/seasons"]) {
  assert.ok(protectedPaths.includes(path), `${path} must retain its logged-out redirect check.`);
  assert.equal(isProtectedAppPagePath(path), true, `${path} must match the actual access policy.`);
}
assert.ok(publicPaths.every((path) => !protectedPaths.includes(path)), "A route cannot be both public and protected.");

function runScenario(scenario: string) {
  const fixture = `
    const scenario = ${JSON.stringify(scenario)};
    const protectedPages = new Set(${JSON.stringify(protectedPaths)});
    const seen = new Set();
    if (scenario === 'hung-fetch') { const timeout = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = () => timeout(40); }
    globalThis.setTimeout = (callback) => { queueMicrotask(callback); return 0; };
    globalThis.fetch = async (input, options) => {
      const url = new URL(input); const path = url.pathname; seen.add(path);
      if (!url.searchParams.get('dzn_release_probe') || options?.redirect !== 'manual' || !(options?.signal instanceof AbortSignal)) throw new Error('Probe must be fresh, bounded and not follow redirects');
      if (scenario === 'hung-fetch' && path === '/') return new Promise((_, reject) => { const keeper = setInterval(() => {}, 1000); options.signal.addEventListener('abort', () => { clearInterval(keeper); reject(new Error('fixture network timeout')); }, {once:true}); });
      if (scenario === 'public-redirect' && path === '/servers') return new Response('', {status:302,headers:{location:'/login'}});
      if (scenario === 'protected-page-open' && path === '/owner') return new Response('PRIVATE-FIXTURE-DO-NOT-LOG');
      if (scenario === 'foreign-login' && path === '/owner') return new Response('', {status:302,headers:{location:'https://other.invalid/login'}});
      if (scenario === 'owner-api-open' && path === '/api/owner/overview') return new Response('PRIVATE-FIXTURE-DO-NOT-LOG');
      if (protectedPages.has(path)) return new Response('', {status:302,headers:{location:'/login'}});
      if (path.startsWith('/api/owner/')) return new Response('', {status:401});
      if (path === '/api/dzn-pulse/config') return Response.json({dznPulseEnabled:true,discordNotificationsEnabled:scenario === 'notifications-missing' ? undefined : scenario !== 'notifications-off'});
      return new Response('fixture');
    };
    process.on('exit', () => { if (scenario === 'success' && !['/servers','/leaderboards','/owner','/player'].every(p => seen.has(p))) process.exitCode = 9; });
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-"], { input: fixture + script, encoding: "utf8", timeout: 10_000,
    env: { NODE_ENV: "test", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR } });
}
const success = runScenario("success");
assert.equal(success.status, 0, success.stderr);
assert.match(success.stdout, /Production public route verification passed/);
for (const scenario of ["public-redirect", "protected-page-open", "foreign-login", "owner-api-open", "notifications-off", "notifications-missing", "hung-fetch"]) {
  const result = runScenario(scenario);
  assert.notEqual(result.status, 0, `${scenario} must fail the verifier.`);
  assert.match(result.stderr, /expected a local login redirect|expected protected 401\/403|returned HTTP 302|Discord notifications are not enabled|fixture network timeout/);
  assert.doesNotMatch(result.stderr, /PRIVATE-FIXTURE-DO-NOT-LOG/, "Protected response bodies must not be logged.");
}
console.log("Pages runtime public and protected route verifier: passed");
