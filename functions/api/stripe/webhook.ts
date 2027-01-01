import { reconcileBillingWebhook } from "../../_lib/billing-webhook";
import { syncRolesAfterBillingEvent } from "../../_lib/central-billing-role-sync";
import { json, methodNotAllowed } from "../../_lib/http";
import { isTestStripeModeOnProductionHost, verifyStripeWebhook } from "../../_lib/stripe";
import type { PagesFunction } from "../../_lib/types";

export const onRequest: PagesFunction = async ({ request, env, waitUntil }) => {
  if (request.method !== "POST") return methodNotAllowed();
  if (isTestStripeModeOnProductionHost(env, request)) {
    return json({ error: "Stripe webhook is unavailable in this environment." }, {
      status: 403, headers: { "Cache-Control": "private, no-store" },
    });
  }
  if (!env.STRIPE_WEBHOOK_SECRET) return json({ error: "Stripe webhook is not configured." }, { status: 503 });
  let event;
  try { event = await verifyStripeWebhook(request, env.STRIPE_WEBHOOK_SECRET); }
  catch { return json({ error: "Invalid Stripe webhook signature or payload." }, { status: 400 }); }
  try {
    await reconcileBillingWebhook(env, event);
    // This work is optional and never affects payment reconciliation. The
    // synchronizer still independently checks its feature flag and privacy.
    try {
      if (typeof waitUntil === "function") waitUntil(syncRolesAfterBillingEvent(env, event).then((outcome) => {
        if (outcome === "unavailable" || outcome === "invalid_configuration") {
          // Do not log customer IDs, billing events, or provider payloads.
          console.warn("DZN BILLING ROLE SYNC SKIPPED", { reason: outcome });
        }
        return outcome;
      }));
    } catch { /* Payment was committed; do not ask Stripe to redeliver. */ }
    return json({ received: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return json({ error: "Could not verify or reconcile Stripe payment. Retry delivery." }, {
      status: 500, headers: { "Cache-Control": "private, no-store", "Retry-After": "5" },
    });
  }
};
