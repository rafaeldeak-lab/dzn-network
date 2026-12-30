import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

async function run() {
  const script = join(process.cwd(), "scripts", "verify-production-adm-live.ts");
  const tsx = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  const parent = realpathSync(tmpdir());
  const workspace = mkdtempSync(join(parent, "dzn-adm-retired-"));
  const actualWorkspace = realpathSync(workspace);
  const fakeWranglerDir = join(actualWorkspace, "node_modules", "wrangler", "bin");
  mkdirSync(fakeWranglerDir, { recursive: true });
  copyFileSync(join(process.cwd(), "scripts", "fixtures", "adm-retired-wrangler.cjs"), join(fakeWranglerDir, "wrangler.js"));
  let scenario = "healthy";
  let healthReads = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const send = (status: number, body: unknown) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
    if (url.pathname === "/api/autodev/adm-health" && request.headers.authorization === "Bearer fixture-secret") {
      healthReads += 1;
      if (scenario === "fallback-transient-read" && healthReads === 1) {
        return send(200, { ok: true, worker: { heartbeatState: "missing", heartbeatAgeSeconds: null }, services: [], retiredServices: [] });
      }
      const now = new Date().toISOString();
      const active = { serviceId: "18765761", serverName: "Active fixture", metadataLastCheckedAt: now, lastWorkerSelectedAt: now,
        sourceMatrix: [{ sourceName: "gameserver_details_log_files_noftp_download", works: true, preferred: true }],
        latestFileState: { fileName: "fixture.ADM", cursorLine: 1 }, recentEventCount: 1 };
      const retired = { serviceId: "17428528", linkedStatus: scenario.includes("legacy-live") ? "live" : "inactive", lifecycleStatus: "legacy_offline", publicSlug: "pandora-dayz", listingVisibility: "public" };
      const worker = scenario === "fallback-missing-heartbeat" ? { heartbeatState: "missing", heartbeatAgeSeconds: null }
        : scenario === "fallback-stale-heartbeat" ? { heartbeatState: "stale", heartbeatAgeSeconds: 1000 } : { heartbeatState: "fresh", heartbeatAgeSeconds: 1 };
      return send(200, { ok: true, worker,
        services: scenario.endsWith("missing-active") ? [] : [active], retiredServices: scenario.endsWith("missing-retirement") ? [] : [retired] });
    }
    if (url.pathname === "/api/public/server-archive") {
      if (scenario.endsWith("archive-unavailable")) return send(503, { ok: false });
      return send(200, { ok: true, servers: scenario.endsWith("missing-archive") ? [] : [{ slug: "pandora-dayz" }] });
    }
    if (url.pathname === "/api/public/servers/pandora-dayz") return send(200, { ok: true, selected_slug: "pandora-dayz", source: "live", stale: scenario.endsWith("stale-profile"),
      server: { public_slug: "pandora-dayz", status: "historical", total_kills: scenario.endsWith("missing-history") ? 0 : 5,
        lifecycle: { status: "legacy_offline", historical: true } } });
    if (url.pathname === "/api/public/home-stats") return send(200, { ok: true, source: "live", totals: { killsTracked: 10 } });
    if (url.pathname.startsWith("/api/")) return send(401, { error: "unauthorized" });
    return send(404, { error: "not found" });
  });
  try {
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Synthetic server did not bind to loopback.");
    const baseEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", GITHUB_ACTIONS: "true", DZN_APP_URL: `http://127.0.0.1:${address.port}`, DZN_CRON_SECRET: "fixture-secret" };
    for (const key of ["PATH", "SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) baseEnv[key] = process.env[key];
    for (scenario of ["fallback-healthy", "fallback-transient-read", "fallback-stale-heartbeat", "fallback-missing-heartbeat", "fallback-legacy-live", "fallback-legacy-live-missing-history", "fallback-missing-active", "fallback-missing-retirement", "fallback-missing-archive", "fallback-archive-unavailable", "fallback-stale-profile", "fallback-missing-history",
      "direct-healthy", "direct-legacy-live", "direct-legacy-live-missing-history", "direct-missing-active", "direct-missing-retirement", "direct-missing-archive", "direct-archive-unavailable", "direct-stale-profile", "direct-missing-history", "direct-ambiguous", "direct-suspended"]) {
      healthReads = 0;
      const env = { ...baseEnv, DZN_SYNTHETIC_SCENARIO: scenario,
        ...(scenario.startsWith("direct-") ? { CLOUDFLARE_API_TOKEN: "fixture-token", CLOUDFLARE_ACCOUNT_ID: "fixture-account" } : {}) };
      const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [tsx, script], { cwd: workspace, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let output = "";
        child.stdout.on("data", (chunk) => { output += String(chunk); });
        child.stderr.on("data", (chunk) => { output += String(chunk); });
        const timer = setTimeout(() => { child.kill(); reject(new Error(`Synthetic ${scenario} verifier timed out.`)); }, 20000);
        child.once("error", (error) => { clearTimeout(timer); reject(error); });
        child.once("close", (code) => { clearTimeout(timer); resolve({ code, output }); });
      });
      const success = scenario.endsWith("healthy") || scenario.endsWith("legacy-live") || scenario === "fallback-transient-read";
      assert.equal(result.code, success ? 0 : 1, `${scenario} returned unexpected exit code.\n${result.output}`);
      if (scenario === "fallback-transient-read") assert.equal(healthReads, 2, "The verifier must fetch a fresh snapshot after an incomplete read.");
      if (scenario === "fallback-stale-heartbeat") assert.equal(healthReads, 1, "A stale heartbeat must remain a failure.");
      if (scenario === "fallback-missing-heartbeat") {
        assert.equal(healthReads, 3, "A missing heartbeat must remain a failure after bounded retries.");
        assert.match(result.output, /FAIL ADM Worker heartbeat: Heartbeat is missing/);
      }
      if (success) assert.match(result.output, /Retired lifecycle, public archive and nonzero historical kill evidence are verified/);
      else assert.match(result.output, /FAIL /, `${scenario} must fail with an explicit check.`);
    }
    console.log("ADM retired service synthetic integration tests passed.");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (realpathSync(workspace) !== actualWorkspace || dirname(actualWorkspace) !== parent) throw new Error("Unexpected synthetic test directory.");
    const reports = join(actualWorkspace, ".autodev", "reports");
    for (const name of ["adm-live.json", "adm-live.md"]) { const path = join(reports, name); if (existsSync(path)) unlinkSync(path); }
    if (existsSync(reports)) rmdirSync(reports);
    const state = join(actualWorkspace, ".autodev");
    if (existsSync(state)) rmdirSync(state);
    unlinkSync(join(fakeWranglerDir, "wrangler.js"));
    rmdirSync(fakeWranglerDir);
    rmdirSync(dirname(fakeWranglerDir));
    rmdirSync(join(actualWorkspace, "node_modules"));
    rmdirSync(actualWorkspace);
  }
}
void run().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
