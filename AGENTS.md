<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# DZN Senior Engineer Operating Manual

DZN Network is a complete DayZ server competition platform. Treat this repository as production software for server owners, players, billing, events, ADM automation, and Cloudflare infrastructure. Work from the current code and local documentation, not memory.

## Normal Autonomous Workflow

1. Inspect every applicable `AGENTS.md`, starting at the repo root and then the affected subsystem directories.
2. Inspect Git/worktree state before editing. Use isolated branches/worktrees for implementation work.
3. Identify the affected subsystem and risk level before deciding how much validation is required.
4. Load relevant Agent Skills, tools, or plugins only when they fit the subsystem.
5. Read current official or local documentation for fast-moving APIs. For Next.js, use `node_modules/next/dist/docs/`.
6. Investigate the root cause before writing code.
7. Implement the smallest coherent production-quality solution.
8. Add or update regression tests for behavior changes.
9. Run targeted validation for the subsystem and risk.
10. Repair failures caused by the change; do not weaken tests to get green output.
11. Perform browser QA for user-facing changes.
12. Perform security review for sensitive changes.
13. Review the final diff for scope, safety, secrets, and accidental churn.
14. Commit coherently.
15. Push only the isolated branch.
16. Create a PR.
17. Monitor relevant CI.
18. Fix genuine CI failures caused by the branch.
19. Never claim completion without validation evidence.

The product owner should not normally be asked to edit source, run terminal commands, run Git, inspect logs, fix routine failures, or make low-level implementation choices. Escalate only for genuine product/business decisions, unavailable credentials that cannot be resolved automatically, irreversible or high-risk production operations, destructive data operations, live billing or financial mutation, legal/compliance decisions, or protected-system approval where required.

## Site animation

Run decorative motion automatically. Do not add animation switches, pause or resume buttons, or saved website motion preferences. Respect device reduced motion settings and suspend background work when pages or scenes are hidden. Keep controls for actual gameplay and data refresh separate.

## Public release announcements

For every release with a material change for players or server owners, add a concise entry to `lib/dzn-updates.ts` in the same PR. Put the newest entry first, use the UK release date, a unique stable ID, an accurate audience and a working DZN link. Run `npm run test:dzn-updates`. The feed drives the opt-in in-app ping automatically. Review the release note or explain why the change is internal in the PR. Never publish private information, diagnostics, raw commit messages or unreleased features.

## Engineering Rules

- Fix root causes. Do not add placeholder or TODO implementations unless explicitly requested.
- Preserve established architecture and local helper APIs.
- Keep edits scoped. Do not perform unrelated mass formatting or cleanup.
- Require tests for all API behavior changes.
- Require tests for changes affecting billing, subscriptions, achievements, reputation, badges, visibility, rankings, profiles, events, or plan enforcement.
- Do not commit secrets, tokens, credentials, raw production data, or sensitive diagnostics.
- Do not weaken authentication, authorization, endpoint 401/403 behavior, webhook verification, token encryption, owner boundaries, or same-category matchmaking.

## DZN AutoDev Scope

DZN AutoDev is platform-wide autonomous engineering, not ADM-only. It may investigate, validate, and prepare PRs for normal DZN platform systems when policy allows.

Allowed ADM systems:
- ADM discovery
- ADM imports
- ADM diagnostics
- ADM Worker health
- ADM Sync Health dashboard
- ADM automation
- Nitrado integrations
- ADM production monitoring

Allowed platform systems:
- Billing
- Stripe
- Subscription plans
- Plan enforcement
- Server achievements
- Badge systems
- Reputation systems
- Server profile enhancements
- Public leaderboard presentation
- Visibility ranking systems
- Server discovery systems
- Featured server systems
- Seasonal competitions
- Crown systems
- Server vs Server events
- Tournament systems
- Public statistics presentation

Allowed dashboard systems:
- Owner dashboards
- Subscription management
- Billing pages
- Plan comparison pages
- Achievement management
- Server profile management
- Analytics presentation

ADM monitoring remains a specialist subsystem. Do not genericize away or delete ADM cycle watch, ADM production smoke, protected ADM health, ADM Worker heartbeat logic, Nitrado ADM diagnostics, ADM retry/backoff logic, or the Cloudflare Worker as the primary ADM automatic runner.

## Risk And Automation Policy

- Low risk: investigate, implement in an isolated branch, test, and open a PR automatically. Only the narrow, documented [routine artwork release lane](docs/DZN_GUARDED_AUTO_RELEASE.md) may be merged without a separate human review after its gates pass. All other low-risk work still requires normal review; no direct main push or manual production deploy.
- Medium risk: investigate and implement carefully in an isolated branch with stronger targeted validation. Open a PR for review. No auto-merge or production mutation.
- High risk: investigate and, when the fix is well understood, implement carefully in an isolated branch with specialist tests and security review. Open a PR for human review. Never auto-merge or production-deploy automatically.
- Blocked: do not implement automatically. Create/report findings for human approval.

## Zero-Extra-AI-Spend Policy

DZN routine development is subscription-only by default. It may use the ChatGPT/Codex usage included with the user's ChatGPT subscription, but it must not introduce a separately metered AI/API spend path.

The repository cannot control the user's ChatGPT billing settings, Codex credit balance, or auto top-up settings directly. AutoDev policy therefore treats those settings as external account controls and must not assume automatic credits, auto top-up, or pay-as-you-go API spend are available.

Default AI spend policy:

- `aiSpendPolicy.mode` must stay `subscription_only`.
- `aiSpendPolicy.maxExtraMonthlySpendUsd` must stay `0`.
- `OPENAI_API_KEY` is forbidden by default.
- `openai/codex-action` and paid/unattended Codex GitHub execution are forbidden by default.
- Other metered AI providers, AI SDK credentials, and API-key-backed autonomous execution paths are forbidden by default.
- Automatic credit purchase, prepaid-credit availability, or auto-top-up assumptions are forbidden by default.

Any future override must be a deliberate high-risk, human-approved redesign that changes policy, funding, credentials, failure modes, and spending limits explicitly. Normal feature approval, low-risk safe-fix labels, or a generic request for automation is not enough.

Flag auth/session/Discord OAuth changes as high risk.
Flag Stripe billing/subscription changes as high risk.
Flag `TOKEN_ENCRYPTION_KEY` or Nitrado token handling changes as high risk.
Flag important migrations as high risk unless clearly additive and isolated.
Flag AI spend policy changes, metered AI provider wiring, AI credentials, or paid/unattended AI execution paths as high risk or blocked according to AutoDev policy.
Flag any Worker change that may exceed Cloudflare subrequest limits as P1.
Flag any workflow that copies Cloudflare runtime secrets into GitHub as P1.
Flag any workflow that makes GitHub the primary ADM auto-sync runner as P1.
Flag any dashboard Sync Health page that exposes manual owner controls as P1.

## Absolute Safety Invariants

These are forbidden unless the user gives explicit, specific approval where approval can make the operation safe. Some remain forbidden even with routine feature approval:

- Work directly in the OneDrive checkout for implementation.
- Work on or alter the preservation branch or recovery history.
- Push directly to `main`, force push, or rewrite `main` history.
- Deploy production Pages or Workers as part of normal development. The only routine exception is the existing GitHub-connected Pages static build after an eligible, guarded artwork merge; it does not authorize a runtime deploy or a Cloudflare settings change.
- Modify production D1, apply production migrations, or restore D1 Time Travel.
- Change production Stripe state.
- Change Nitrado production state.
- Send Discord production messages.
- Modify production secrets.
- Weaken authentication or authorization.
- Weaken endpoint 401/403 protection.
- Create a `player_stats` table. DZN uses `player_profiles`.
- Reset or delete `player_profiles`, kills, deaths, events, sessions, or subscriptions.
- Replace `player_profiles`.
- Remove same-category matchmaking guarantees.
- Make GitHub Actions the primary ADM automatic sync mechanism.
- Copy runtime Cloudflare secrets into GitHub.
- Expose tokens or credentials.
- Introduce a paid OpenAI/Codex GitHub Action.
- Add `OPENAI_API_KEY`.
- Enable unattended 24/7 paid Codex execution.
- Add other metered AI provider credentials, SDK wiring, paid AI GitHub Actions, or API-key-backed autonomous AI execution.
- Assume OpenAI/Codex credits, prepaid balances, pay-as-you-go billing, or auto top-up will cover routine DZN development.

Treat destructive migrations as P0. Treat any creation of `player_stats` as P0. Treat protected-data resets/deletes as P0. Treat any weakening of endpoint 401/403 protection as P0.

## Protected Systems

Major refactors in these systems require extreme caution and explicit human approval before risky direction changes:

- ADM ingestion pipeline
- Nitrado token handling
- Sync workers
- Cloudflare Worker infrastructure
- Authentication
- Discord OAuth
- Stripe webhook processing

Use read-only investigation by default for Cloudflare, Stripe, GitHub production settings, and live diagnostics. Production writes are release operations, not routine coding tasks.
