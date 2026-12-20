import assert from "node:assert/strict";
import { assessRetiredAdmService, hasCurrentPublicHistoricalEvidence } from "./autodev/adm-retired-evidence";

const pandora = { serviceId: "17428528", linkedStatus: "inactive", lifecycleStatus: "legacy_offline", publicSlug: "pandora-dayz", listingVisibility: "public" };
assert.deepEqual(assessRetiredAdmService(pandora.serviceId, [pandora]), { kind: "retired", publicSlug: "pandora-dayz" });
assert.equal(assessRetiredAdmService("18765761", [pandora]).kind, "not-retired", "A different missing active service must not be excused.");
assert.equal(assessRetiredAdmService(pandora.serviceId, undefined).kind, "not-retired", "Unavailable protected evidence must fail closed.");
assert.equal(assessRetiredAdmService(pandora.serviceId, [pandora, pandora]).kind, "invalid", "Ambiguous identities must fail closed.");
assert.equal(assessRetiredAdmService(pandora.serviceId, [{ ...pandora, lifecycleStatus: "active_live" }]).kind, "invalid");
assert.equal(assessRetiredAdmService(pandora.serviceId, [{ ...pandora, linkedStatus: "suspended" }]).kind, "invalid");
assert.equal(assessRetiredAdmService(pandora.serviceId, [{ ...pandora, linkedStatus: "live" }]).kind, "retired", "Pandora with an explicitly retired lifecycle must still pass public historical evidence.");
assert.equal(assessRetiredAdmService("99999", [{ ...pandora, serviceId: "99999", linkedStatus: "live" }]).kind, "invalid");
assert.equal(assessRetiredAdmService(pandora.serviceId, [{ ...pandora, publicSlug: "other" }]).kind, "invalid");
assert.equal(assessRetiredAdmService(pandora.serviceId, [{ ...pandora, listingVisibility: "hidden" }]).kind, "invalid");
assert.deepEqual(assessRetiredAdmService("99999", [{ ...pandora, serviceId: "99999", publicSlug: null, listingVisibility: "private" }]),
  { kind: "retired", publicSlug: null }, "Other deliberately retired services need not be made public.");

const archive = { ok: true, servers: [{ slug: "pandora-dayz" }] };
const profile = { ok: true, selected_slug: "pandora-dayz", source: "live", stale: false,
  server: { public_slug: "pandora-dayz", status: "historical", total_kills: 2,
    lifecycle: { status: "legacy_offline", historical: true } } };
assert.equal(hasCurrentPublicHistoricalEvidence("pandora-dayz", archive, profile), true);
assert.equal(hasCurrentPublicHistoricalEvidence("pandora-dayz", { ok: true, servers: [] }, profile), false);
assert.equal(hasCurrentPublicHistoricalEvidence("pandora-dayz", archive, { ...profile, stale: true }), false);
assert.equal(hasCurrentPublicHistoricalEvidence("pandora-dayz", archive, { ...profile, source: "fallback" }), false);
assert.equal(hasCurrentPublicHistoricalEvidence("pandora-dayz", archive, { ...profile, selected_slug: "other" }), false);
assert.equal(hasCurrentPublicHistoricalEvidence("pandora-dayz", archive, { ...profile, server: { ...profile.server, total_kills: 0 } }), false);
assert.equal(hasCurrentPublicHistoricalEvidence("pandora-dayz", archive, { ...profile, server: { ...profile.server, status: "live" } }), false);
assert.equal(hasCurrentPublicHistoricalEvidence("pandora-dayz", archive, { ...profile, server: { ...profile.server, lifecycle: { status: "active_live", historical: false } } }), false);
console.log("ADM retired service evidence tests passed.");
