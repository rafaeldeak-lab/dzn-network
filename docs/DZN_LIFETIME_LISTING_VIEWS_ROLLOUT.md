# Lifetime listing view release

The displayed count is a lifetime total of recorded listing impressions, not unique visitors, page opens, clicks or seven-day impressions. Home and the public directory use the same rail and the owner Promotion Results panel reads the same lifetime total. The separate seven-day metric remains labelled and unchanged. Public cached responses can be briefly behind the owner read; each browser tab keeps its last confirmed higher value across pages if a later response is old or unavailable.

The additive migration uses the existing impression ledger as the baseline; it does not manufacture unverified counts. It keeps per-record totals and listing lineage apart from raw analytics, so aging or removing raw analytics rows, ordinary visibility changes, or removal of an old linked row do not reset the count. An existing provider identity is retained, and explicit canonical merges retain historical lineage. Intentional re-attribution of a listing, whole-database restores and manual removal of the totals store are separate recovery operations; never lower the public baseline as normal maintenance.

## Reviewed rollout order

1. Have a maintainer review this migration and run the local rail, lifetime, owner settings, and promotion tests. Recheck that 0117 is still unclaimed on the target branch.
2. Record a D1 recovery bookmark and read-only counts of the public listing and existing impressions. After approved release preparation, use the Single Migration Production Rollout on main for exactly 0117 and its approved main revision. It pins the SQL and verifies that seeded counters cover every existing source and listing without printing any rows. No edits or deletions of impressions or linked servers are needed. Existing code can keep running against its old reads while the trigger records new events.
3. Compare the seeded lifetime total with the existing ledger, then deploy the reviewed application. Compare the public rail on home and the directory against the exact selected owner listing after the cache has settled. Do not generate test impressions in production or backfill the reported 1,000+ without matching historical evidence.
4. Keep the additive ledger during application rollback. If data recovery is necessary, preserve the highest verified count and reconcile new events on a separate copy before any production restore.

The Git-connected production build label alone does not prove which Pages Functions bundle is serving. Do not dispatch the legacy Pages Runtime workflow using its old pinned default commit. Use a release operator's approved current-revision path for the actual Functions bundle and verify it before updating a dependent Worker.
