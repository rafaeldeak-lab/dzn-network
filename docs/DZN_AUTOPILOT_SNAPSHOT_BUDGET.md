# Autopilot snapshot budget

The status ledger is separate from the job ledger. Its fixed rolling 32-day
allowance is 46,080 combined snapshots and 4,608 retries. It permits one new
snapshot per UTC minute and one retry of that snapshot within 60 seconds. Each
attempt uses a reservation even when its outcome is unknown. Existing legacy
status reservations prevent the new ledger from sending until they age out or
are reconciled. Restarting the protected store does not reset reservations.

`npm run profile:autopilot-snapshot` runs the actual snapshot handler against
ephemeral local workerd and D1. In two 500-request local profiles, V8's sampled
non-idle time averaged approximately 2.19–2.27 ms per request. This is a local
profiling estimate, not Cloudflare's measured CPU time. The planning allowance
is 25 ms per attempt; this margin is not an enforceable CPU ceiling. The local
D1 tests measured a maximum of six rows read and four rows written for the
tested calls. The planning allowance is 12 reads and eight writes per attempt,
which is not an enforceable D1 ceiling.

At 50,688 attempts those planning figures total 1,267,200 ms of CPU, 50,688 D1
statements, 608,256 rows read and 405,504 rows written. Actual endpoint and
shared website traffic may differ. The ledger limits Autopilot's reserved
attempts; it does not prove included account capacity, limit other DZN traffic,
or guarantee a particular charge. The remote-reporting gate remains closed
until the production connection and cost boundary are independently verified.
