import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyOwnerRepairReadiness } from "./verify-owner-repair-readiness.mjs";

const makeResponse = (status, location = null) => ({ status, headers: { get: key => key === "location" ? location : null } });
const good = {
  "/": makeResponse(200),
  "/api/auth/mock/start": makeResponse(302, "/login?error=mock_disabled"),
  "/api/player/vault": makeResponse(401),
  "/api/auth/discord/start?returnTo=%2Fdashboard": makeResponse(302, "https://discord.com/oauth2/authorize?state=example"),
};

test("checks only the fixed production site with manual redirects", async () => {
  const paths = [];
  await verifyOwnerRepairReadiness(async (url, options) => {
    assert.equal(url.origin, "https://dayz-network.com");
    assert.equal(options.redirect, "manual");
    assert.equal(options.method, undefined);
    paths.push(url.pathname + url.search);
    return good[url.pathname + url.search];
  });
  assert.deepEqual(paths, Object.keys(good));
});

test("fails closed on wrong responses and does not expose provider errors", async () => {
  for (const path of Object.keys(good)) {
    await assert.rejects(verifyOwnerRepairReadiness(async url => url.pathname + url.search === path ? makeResponse(500) : good[url.pathname + url.search]));
  }
  await assert.rejects(verifyOwnerRepairReadiness(async () => { throw new Error("private-error-example"); }), error => !error.message.includes("private-error-example"));
});

test("rejects misleading Discord authorization redirects", async () => {
  const path = "/api/auth/discord/start?returnTo=%2Fdashboard";
  for (const location of ["https://discord.com.evil.example/oauth2/authorize", "https://discord.com@evil.example/oauth2/authorize", "http://discord.com/oauth2/authorize", "https://discord.com:444/oauth2/authorize", "https://user@discord.com/oauth2/authorize"]) {
    await assert.rejects(verifyOwnerRepairReadiness(async url => url.pathname + url.search === path ? makeResponse(302, location) : good[url.pathname + url.search]));
  }
});

test("replacement workflows use no Cloudflare write credential or upload path", () => {
  for (const name of ["dzn-git-production-verification.yml", "dzn-owner-repair-readiness.yml"]) {
    const source = readFileSync(`.github/workflows/${name}`, "utf8");
    assert.match(source, /github\.ref == 'refs\/heads\/main'/);
    assert.match(source, /persist-credentials: false/);
    assert.doesNotMatch(source, /DZN_PROTECTED_PRODUCTION_CF_TOKEN|wrangler|pages deploy|secret put/);
  }
  const deploy = readFileSync(".github/workflows/dzn-git-production-verification.yml", "utf8");
  assert.match(deploy, /node scripts\/wait-for-cloudflare-pages\.mjs/);
  assert.match(deploy, /checks: read/);
});

test("retired upload and repair jobs remain disabled in source", () => {
  const jobs = {
    "dzn-pages-runtime-production-deploy.yml": ["deploy"],
    "dzn-production-discord-auth-repair.yml": ["repair"],
    "dzn-protected-route-auth-repair.yml": ["repair"],
    "dzn-pulse-production-rollout.yml": ["rollout"],
    "dzn-server-advertising-production-rollout.yml": ["migrate", "deploy"],
    "dzn-discord-control-production-rollout.yml": ["rollout"],
    "dzn-owner-console-production-rollout.yml": ["rollout"],
  };
  for (const [name, names] of Object.entries(jobs)) {
    const source = readFileSync(`.github/workflows/${name}`, "utf8");
    for (const job of names) {
      const body = source.split(new RegExp(`^  ${job}:\\s*$`, "m"))[1]?.split(/^  [a-z][a-z0-9_-]*:\s*$/m)[0];
      assert.ok(body, `Missing ${job} in ${name}`);
      assert.match(body, /^    if:\s*(?:\$\{\{\s*false\b|>-\s*\r?\n\s+false\b)/m, `Retired ${name} ${job} must stay disabled`);
    }
  }
});
