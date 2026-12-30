# DZN Automation Setup

This is the simple checklist for keeping DZN automatic server updates running in production.

## 1. Cloudflare Pages environment variables

Set these on the DZN Network Pages project:

```text
DZN_CRON_SECRET=use-one-long-random-secret
DZN_APP_URL=https://dzn-network.pages.dev
DZN_PULSE_ENABLED=false
DZN_DISCORD_NOTIFICATIONS_ENABLED=false
```

`DZN_CRON_SECRET` must match the Worker secret exactly. `DZN_APP_URL` should point to production, not a preview deploy.

`DZN_PULSE_ENABLED` and `DZN_DISCORD_NOTIFICATIONS_ENABLED` are feature flags, not secrets. Both default off when unset or `false`. Enable Pulse only after the additive Pulse migration has been applied to the target environment.

## 2. Cloudflare Worker environment variables

Set these on the ADM sync Cloudflare Worker:

```text
TOKEN_ENCRYPTION_KEY=the-pages-token-encryption-key
DZN_CRON_SECRET=the-same-long-random-secret
```

The ADM Worker runs every minute and executes ADM sync only with its own D1 binding and subrequest budget. The backend decides which servers are actually due, so Starter, Pro, and legacy subscriptions are not pulled every minute.

Set these on the auto-update Cloudflare Worker:

```text
DZN_CRON_SECRET=the-same-long-random-secret
DZN_APP_URL=https://dzn-network.pages.dev
```

The auto-update Worker runs every minute. It calls the protected metadata/player-count route on every tick, and calls Server Wars refresh/finalization/challenge expiry plus Discord post dispatch only on five-minute ticks. It must not run ADM imports and it does not need `TOKEN_ENCRYPTION_KEY`.

The manual deployment workflow `.github/workflows/dzn-auto-update-worker-deploy.yml` can deploy `dzn-auto-update-worker` and provision `DZN_CRON_SECRET` into that Worker from GitHub Actions without printing the secret. It uses `DZN_PROTECTED_WORKER_CF_TOKEN` from the protected `dzn-production` GitHub environment and `CLOUDFLARE_ACCOUNT_ID`. The environment is restricted to `main`; do not restore a repository-wide Cloudflare write token.

## 3. GitHub manual backup trigger

GitHub Actions is not the primary automatic ADM sync, metadata, Server Wars, or Discord runner. Normal automatic ADM sync runs through the Cloudflare ADM Worker scheduled trigger. Normal metadata, Server Wars, and Discord automation runs through the Cloudflare auto-update Worker scheduled trigger.

The manual health/backup workflows use these GitHub Actions secrets when needed:

```text
DZN_CRON_SECRET=the-same-long-random-secret
SYNC_CRON_SECRET=legacy-fallback-secret-if-needed
```

The Worker deployment credential belongs only in the protected `dzn-production` environment as `DZN_PROTECTED_WORKER_CF_TOKEN`, not in repository-wide secrets. Follow the existing guarded workflows and never print or paste credential values.

Optional repository variable:

```text
DZN_APP_URL=https://dzn-network.pages.dev
CLOUDFLARE_ACCOUNT_ID=cloudflare-account-id
```

The DZN ADM GitHub workflow is manual-only. The DZN Auto Update Schedulers workflow is backup/monitoring only. Do not add Cloudflare runtime secrets such as Discord, Stripe, session, token encryption, or Nitrado tokens to GitHub unless a specific workflow explicitly requires them.

Preview upload workflows are disabled. Do not restore `CLOUDFLARE_PULSE_PREVIEW_TOKEN` or a repository-wide `CLOUDFLARE_API_TOKEN`, enable preview builds, or upload a preview until an independently enforced production-data boundary is in place. The Pages Write credential is account-scoped and can create deployments outside the GitHub guards if exposed. Existing preview access controls and separate preview databases reduce exposure; they do not limit what a holder of that credential can upload or reconfigure.

## 4. Stripe environment variables

Set these in Cloudflare Pages:

```text
STRIPE_SECRET_KEY=sk_test_or_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_or_live_...
STRIPE_PRICE_STARTER=price_...
STRIPE_PRICE_PRO=price_...
```

Active public checkout plans are Starter and Pro only. Starter is a 2-day free trial with payment method collection, then £2/month. Pro is £10/month and is the full DZN access tier.

Live checkout stays paused unless `DZN_LIVE_CHECKOUT_ENABLED=true` is set in a separate approved go-live step. Do not add that flag during sandbox/test readiness; test-mode checkout can be validated without it.

DZN Premium, Network, and Partner are legacy-only. Keep `STRIPE_PRICE_PREMIUM`, `STRIPE_PRICE_NETWORK`, and `STRIPE_PRICE_PARTNER` only while existing legacy subscriptions can still emit Stripe webhook events using archived Price IDs; they map to effective Pro compatibility and are not used for new checkout. The old `NEXT_PUBLIC_STRIPE_PREMIUM_PRICE_ID`, `NEXT_PUBLIC_STRIPE_NETWORK_PRICE_ID`, and `NEXT_PUBLIC_STRIPE_PARTNER_PRICE_ID` variables are not needed by new DZN checkout.

## 5. Production D1 migrations

Do not run a blanket remote migration command against production. For each explicitly authorised migration, use the tracked, guarded production release workflow, verify the target and pending migration in order, and perform the associated read-only verification. Never use a preview migration path against the production database.

## 6. Local verification commands

Run:

```bash
npm run lint
npm run test
npm run build
npm run test:automation-health
npm run worker:adm-sync:dry-run
```

## 7. Dashboard verification

Open Dashboard -> Automation Health.

Confirm:

- Latest source is `Cloudflare`
- Pro server status interval is 5 minutes
- Pro ADM processing interval is 30 minutes
- No failed jobs are building up
- Stuck locks are zero
- Migration warnings are investigated against the recorded production migration history and resolved only through an authorised guarded release

Healthy wording should say:

```text
Cloudflare Worker Cron is active. Automation is running.
```
