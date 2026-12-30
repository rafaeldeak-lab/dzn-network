# Owner-controlled Pages operations

Normal releases are merged through the protected `main` branch and built by the existing Cloudflare Pages Git integration. The `DZN Git production deployment verification` workflow waits for the successful Cloudflare check for that exact commit, verifies `main` has not moved, and runs signed-out production readiness checks. It verifies an existing deployment; it does not initiate a rebuild. The independent `DZN ADM Post Deploy Verify` workflow continues to run its production smoke and ADM checks.

The old direct-upload and Pages secret-changing workflows are retired after the credential cutover. They must stay disabled; do not restore their account-wide Pages Write token in GitHub. Preview upload workflows and preview builds remain disabled.

## Owner-operated repair

1. Identify the precise production fault and the smallest necessary configuration change. Use the Cloudflare dashboard or the owner's connected Cloudflare operator; never put credentials in GitHub, a ticket, logs, or chat.
2. Confirm the account, `dzn-network` Pages project, production environment and existing settings before making the explicitly authorised change. Do not alter unrelated feature flags, Discord/Stripe configuration, preview bindings, or production D1 data.
3. If the repair changes Pages settings that require a rebuild, merge a reviewed change to `main` and allow the normal Git integration to build it. A production redeploy in the Cloudflare dashboard may also be used when that option is available. Do not use a preview deployment or a direct Pages upload.
4. Run the `DZN owner repair readiness` workflow on `main` and inspect its result. It checks the public homepage, disabled mock login, signed-out Vault protection, and the Discord authorization redirect without submitting a login. It is a readiness check, not a repair or proof of an authenticated login. For code releases, also check the exact-commit Git production verification and the ADM post-deploy verification.
5. Investigate any failed check before considering the repair complete. If a secret needs rotation, provision it through the owner's protected Cloudflare control plane and validate the affected integration without printing its value.

Cloudflare account-level administrators and connected operator sessions retain their own permissions. Removing the GitHub Pages Write token prevents that stored token from being used by GitHub jobs; it does not prevent an account administrator or a different authorized credential from calling Cloudflare directly.
