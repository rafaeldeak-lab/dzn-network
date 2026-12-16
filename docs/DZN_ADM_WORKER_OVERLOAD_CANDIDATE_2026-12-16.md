# ADM worker overload candidate

Status: **review candidate only**. This document does not authorise a deployment or a production database write.

The active `dzn-adm-sync-worker` version displayed by Cloudflare on 16 December 2026 was `d6b419a9-1da0-4dd4-aa2f-57c015cd0638` (deployed 27 September 2026). Its bundled `ensureAutomationCronRunsColumns` runs five legacy history updates repeatedly. The D1 query metrics showed three of those update patterns repeatedly scanning the cron history and writing zero rows; the 16 December health-check artifact recorded a D1 resource-overload error. The metrics identify a significant load source; they do not prove it was the only cause of the incident.

Read-only inspection of the production migration ledger showed `0103_automation_cron_history_backfill.sql` applied at `2026-10-16 01:59:24`. The current repository already moves historical repair to that migration, but the live worker still contains the old calls.

## Candidate and verification

- Capture the active worker source from Cloudflare, without editing or deploying it. Normalize CRLF to LF and verify its SHA-256 equals `a4a110e0e8a3a69958c118592acd783089f7590e89731e57d48e3a40b59e306d`. This is a hash of the editor text, not the original uploaded artifact or deployment metadata.
- `node scripts/prepare-adm-worker-overload-fix.mjs <capture> <new-output>` refuses a different capture, refuses to overwrite an existing file, and removes exactly one known block. The resulting normalized candidate hash is `99018f8dc544d9deb766652dc8898f9436d187c40c63cb63e793074d0bf3c9b6`.
- `node scripts/test-prepare-adm-worker-overload-fix.mjs` tests the patch guard. `node scripts/test-adm-worker-overload-snapshot.mjs <capture>` compares the old and new schema-check function with a fake database: the existing-column case changes from four history updates plus the index check to the index check alone. Syntax check and a Wrangler dry run in a separate empty directory also passed. The dry run had no production bindings and is not a deployed or end-to-end worker test.
- Review the candidate diff: seven deleted lines in `ensureAutomationCronRunsColumns`, with no other source changes after line-ending normalization. No historical data or schema is changed by the candidate.

## Protected release prerequisites

Independent human review and an explicitly scoped production-worker release authorisation are required. Before any such release, recheck that the active version and captured source still match, migration 0103 is applied, the worker's bindings, secrets, schedule and compatibility settings are preserved, and a working rollback to the previous version is available. Do not substitute the latest repository worker build: it contains unrelated changes since the deployed worker.

After an authorised release, check the worker heartbeat and both services' read-only ADM evidence, then monitor D1 query metrics to establish whether the repeated updates stop and database load falls. Pause the release and roll back to the previously active worker version if health or import progress regresses. Rollback restores worker code; it is not a database rollback. The underlying overload issue remains open until post-release evidence verifies the result.
