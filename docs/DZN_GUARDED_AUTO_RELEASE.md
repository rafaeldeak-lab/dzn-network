# Routine artwork release lane

This narrow lane lets Rafael ask once for a routine artwork update, without another Merge click. It activates only after the maintainers adopt this policy and the actual GitHub protection is verified. It does not authorize existing PRs retroactively. The lane can be paused by disabling repository auto-merge, while keeping required checks.

## Before merging

- Check authorization for the current work and use the official GitHub repo and an isolated same-repository branch. No fork, draft, third-party branch, changed base, unresolved review, untrusted test report, or mixed scope qualifies.
- From trusted main, run the read-only script against fetched exact current main and the exact PR head: node scripts/dzn-auto-release-eligibility.mjs BASE_SHA HEAD_SHA. Only up to three small, existing PNG/JPEG/WebP artwork replacements in the listed public media directories qualify. Not added files, SVG, active content, storage, symlinks, code, scripts, migrations, routing, build tooling, billing, Discord, owner permissions, or workflows. Compare the output to the real PR file list; fail closed on any mismatch. A matching file signature is a coarse gate, not proof an image is safe or usable: use trusted, newly decoded/re-encoded media and visibly inspect it.
- Complete four relevant local browser verification rounds for the exact head, including narrow and desktop layouts: check the intended assets load, no layout overlap, and no broken navigation; keep the evidence in the PR. Never fabricate repetition. Check the branch preview and confirm it is the same revision.
- Require GitHub Actions' Local performance foundation checks on main and that the branch must be current. Confirm successful CI attributable to the trusted GitHub Actions app on the exact head/integration revision. Reread the head, base, diff, green checks and preview before queue/merge; any later push or base change invalidates this decision until rechecked.
- Do not leave a PR in GitHub auto-merge while checks are pending: a writer could change the head after the scope and browser tests were recorded. Watch checks without queuing it, then use the normal PR merge only after verifying that all gates are green, passing the expected head SHA so a changed head is refused. Recheck the base immediately before merging and leave the branch protection in effect. No force-push, direct push, bypass, privileged workflow or fresh secrets.
- Verify the built Pages production revision and public page/asset after merge using read-only checks. Report exact failed stage instead of trying alternate deploy routes. Do not dispatch protected Pages Runtime, ADM, Stripe, database or Discord jobs under this lane.

## Still require human review and the existing release gates

Every change outside the allowlist remains on the regular reviewed path. In particular, the Discord command, scheduled Worker, database migration, customer onboarding and checkout work cannot be enrolled by this rule. No bot or assistant approval stands in for human review on those changes.
