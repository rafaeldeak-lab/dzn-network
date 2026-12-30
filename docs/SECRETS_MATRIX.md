# DZN Secrets Matrix

## AutoDev scope

DZN AutoDev is planned as a platform-wide assistant. Keep unfinished autonomous execution disabled until its safeguards and real service operation have been verified.

ADM monitoring remains a specialist subsystem for ADM tracking, Nitrado log reading, file-read diagnostics, import jobs, retry/backoff, Sync Health, and ADM production verification.

## GitHub Actions secrets

GitHub Actions should only contain secrets needed by GitHub workflows.

Current workflow credentials include:

- `DZN_CRON_SECRET`
  Used by manual GitHub workflows to call protected DZN cron/admin endpoints.

- `SYNC_CRON_SECRET`
  Legacy/fallback cron secret for manual GitHub workflows.

- `DZN_PROTECTED_WORKER_CF_TOKEN`, `DZN_PROTECTED_D1_READ_CF_TOKEN`, `DZN_PROTECTED_D1_WRITE_CF_TOKEN`, `DZN_PROTECTED_PAGES_READ_CF_TOKEN`, and `DZN_PROTECTED_PRODUCTION_CF_TOKEN`
  Separate Cloudflare credentials stored in the `dzn-production` environment, restricted to `main`. Grant each only the permission it requires. Cloudflare's Pages Write permission is account-scoped: the GitHub environment limits which branches receive the stored credential but cannot restrict a holder's direct API calls to production deployments.

- `CLOUDFLARE_ACCOUNT_ID`
  Cloudflare account identifier used by guarded workflows. This may be a repository variable instead of a secret.

Do not recreate the retired repository-wide `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_PULSE_PREVIEW_TOKEN` secrets.

Do not copy all Cloudflare runtime secrets into GitHub.

Do not add OpenAI API credentials for AutoDev by default. DZN routine development is subscription-only and capped at `$0` extra monthly AI/API spend in `.autodev/config.json`.

Do not add metered AI provider credentials, paid AI GitHub Actions, AI SDK credential wiring, or API-key-backed autonomous AI execution for AutoDev by default. This includes Anthropic, Gemini, Mistral, Cohere, Perplexity, OpenRouter, Together, Fireworks, Groq, DeepSeek, xAI, Replicate, Hugging Face, Bedrock, or similar separately billed AI providers.

Do not assume OpenAI/Codex credits, prepaid balances, pay-as-you-go billing, or auto top-up are available for routine automation. Optional unattended API-key-backed execution is not enabled and requires a high-risk human-approved redesign.

## DZN Pulse preview workflow

The manual `DZN Pulse Preview` workflow and the other preview upload workflows are disabled. Do not enable them, create preview credentials, run preview migrations, or upload previews until the direct-upload and production-data boundaries are independently enforced. A workflow's own name and database checks do not constrain a leaked account-scoped Cloudflare token.

Do not add these to GitHub unless a workflow explicitly requires them:

- `DISCORD_BOT_TOKEN`
- `DISCORD_CLIENT_ID`
- `DISCORD_CLIENT_SECRET`
- `DISCORD_REDIRECT_URI`
- `SESSION_SECRET`
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `TOKEN_ENCRYPTION_KEY`
- Nitrado user tokens
- Nitrado service tokens
- `MOCK_AUTH`
- `MOCK_NITRADO`
- `NEXT_PUBLIC_*` values

## Cloudflare Pages secrets

Cloudflare Pages owns runtime app secrets such as:

- Discord OAuth secrets
- Stripe secrets
- `SESSION_SECRET`
- `DZN_CRON_SECRET`
- `SYNC_CRON_SECRET`
- `TOKEN_ENCRYPTION_KEY` if Pages Functions need to decrypt stored Nitrado tokens
- `NEXT_PUBLIC_*` variables required by the frontend

Feature flags owned by Cloudflare Pages environment variables:

- `DZN_PULSE_ENABLED`
  Enables the authenticated DZN Pulse bell, drawer, event popup manager, `/dzn-pulse` page data, and Pulse notification APIs. Defaults to off when unset or set to `false`.

- `DZN_DISCORD_NOTIFICATIONS_ENABLED`
  Enables optional Discord delivery for Pulse notifications only when a supported dispatcher and user preference also allow it. Defaults to off when unset or set to `false`.

These are booleans, not secrets. Do not expose Cloudflare runtime secrets through these flags, and do not add Nitrado browser/session tokens for Pulse.

## Cloudflare ADM Worker secrets

The Cloudflare ADM Worker owns Worker runtime secrets.

Required:

- `TOKEN_ENCRYPTION_KEY`
- `DZN_CRON_SECRET`

Optional:

- `SYNC_WORKER_HEALTH_TOKEN`

The ADM Worker also requires the D1 DB binding.

The manual `DZN ADM Worker Deploy` GitHub workflow deploys `dzn-adm-sync-worker` from `wrangler.adm-sync.toml`. It verifies that the existing Cloudflare Worker runtime secret name `TOKEN_ENCRYPTION_KEY` is present, but GitHub never receives `TOKEN_ENCRYPTION_KEY` and the workflow never prints its value. The workflow provisions `DZN_CRON_SECRET` safely from the existing GitHub cron secret through standard input.

## Cloudflare auto-update Worker secrets

The Cloudflare auto-update Worker owns only the cron secret needed to call protected Pages routes.

Required:

- `DZN_CRON_SECRET`

Optional fallback in code:

- `SYNC_CRON_SECRET`

Do not add `TOKEN_ENCRYPTION_KEY`, Discord tokens, Stripe secrets, session secrets, or Nitrado tokens to the auto-update Worker. It calls protected Pages routes and does not decrypt Nitrado tokens directly.

## Automatic ADM sync

Automatic ADM sync runs through the Cloudflare Worker:

- Worker name: `dzn-adm-sync-worker`
- Config: `wrangler.adm-sync.toml`
- Cron: Cloudflare Worker scheduled trigger

GitHub Actions is not the primary ADM auto-sync runner.

GitHub Actions may be used only for manual health checks or manual backup triggers.

## Automatic metadata, Server Wars, and Discord automation

Automatic metadata/player-count refresh, Server Wars score refresh/finalization/challenge expiry, and Discord post dispatch run through the Cloudflare auto-update Worker:

- Worker name: `dzn-auto-update-worker`
- Config: `wrangler.auto-update.toml`
- Cron: `* * * * *`
- Metadata/player counts run every minute; Server Wars and Discord tasks run every five minutes inside the Worker.

GitHub Actions is backup/monitoring for these routes, not the primary five-minute scheduler.
