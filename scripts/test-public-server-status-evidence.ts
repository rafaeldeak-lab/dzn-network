import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { publicServerStatusEvidence, publicServerStatusPresentation } from "../lib/public-server-status";

const metadataSource = readFileSync("functions/_lib/server-metadata.ts", "utf8");
const publicServersSource = readFileSync("functions/api/public/servers.ts", "utf8");

assert.match(
  metadataSource,
  /const refreshLinkedServer = db[\s\S]*?UPDATE linked_servers SET/,
  "A complete metadata update must be prepared for the shared status-evidence transaction.",
);
assert.match(
  metadataSource,
  /const refreshStatusEvidence = metadata\.server_status[\s\S]*?: db\.prepare\("DELETE FROM dzn_server_status_evidence WHERE server_id = \?"\)\.bind\(linkedServer\.id\);/,
  "An incomplete provider status must clear prior confirmation evidence in the same transaction.",
);
assert.match(metadataSource, /INSERT INTO dzn_server_status_evidence/, "Successful full metadata refreshes must write isolated status evidence.");
assert.match(metadataSource, /ON CONFLICT\(server_id\) DO UPDATE SET server_status_confirmed_at/, "A later complete refresh must replace only its own confirmation timestamp.");
assert.match(
  metadataSource,
  /await db\.batch\(\[refreshLinkedServer, refreshStatusEvidence\]\);/,
  "Status and confirmation evidence must commit atomically so public reads cannot pair different refreshes.",
);

assert.doesNotMatch(publicServersSource, /COALESCE\(server_public_cache\.server_status, linked_servers\.server_status\)/, "Public status must not be taken from a lagging cache.");
assert.doesNotMatch(publicServersSource, /COALESCE\(server_public_cache\.server_online, linked_servers\.is_online\)/, "Public online state must not be taken from a lagging cache.");
assert.match(publicServersSource, /linked_servers\.server_status AS server_status/, "Public status must come from the linked server record.");
assert.match(publicServersSource, /linked_servers\.is_online AS is_online/, "Public online state must come from the linked server record.");
assert.match(publicServersSource, /LEFT JOIN dzn_server_status_evidence ON dzn_server_status_evidence\.server_id = linked_servers\.id/, "Public status must require isolated confirmation evidence.");

const verificationNow = Date.parse("2026-12-03T08:30:00Z");
assert.equal(publicServerStatusEvidence(null, verificationNow), null);
assert.equal(publicServerStatusEvidence("invalid evidence", verificationNow), null);
assert.equal(publicServerStatusEvidence("2026-12-03T08:31:00Z", verificationNow), null);
assert.deepEqual(publicServerStatusEvidence("2026-12-03T08:15:00Z", verificationNow), {
  confirmedAt: Date.parse("2026-12-03T08:15:00Z"), isFresh: true,
});
assert.deepEqual(publicServerStatusEvidence("2026-12-03T08:14:59Z", verificationNow), {
  confirmedAt: Date.parse("2026-12-03T08:14:59Z"), isFresh: false,
});

const confirmedAt = new Date().toISOString();
assert.deepEqual(publicServerStatusPresentation({ status: "live", is_online: true, server_status_confirmed_at: confirmedAt }), { label: "Online", tone: "emerald" });
assert.deepEqual(publicServerStatusPresentation({ status: "live", is_online: false, server_status_confirmed_at: confirmedAt }), { label: "Offline", tone: "zinc" });
assert.deepEqual(
  publicServerStatusPresentation({ status: "live", is_online: true, server_status_confirmed_at: new Date(Date.now() - 16 * 60 * 1000).toISOString() }),
  { label: "Status not checked", tone: "zinc" },
  "Expired provider evidence must not claim a live status.",
);

for (const [status, expected] of [
  ["started", "Online"], ["  RUNNING ", "Online"], ["stopped", "Offline"], ["suspended", "Offline"],
  ["restarting", "Restarting"], ["starting", "Restarting"], ["stopping", "Stopping"],
  ["failure", "Status unavailable"], [null, "Status unavailable"],
] as const) {
  const server = { status: "live", server_status: status, is_online: expected !== "Online",
    server_status_confirmed_at: confirmedAt, metadata_last_checked_at: confirmedAt };
  assert.equal(publicServerStatusPresentation(server).label, expected);
  assert.equal(publicServerStatusPresentation({ ...server, server_status_confirmed_at: null }).label, "Status unavailable");
}
console.log("Public server status evidence tests passed.");
