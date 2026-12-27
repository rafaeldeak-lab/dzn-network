import { getSessionUser, requireDb } from "../../_lib/db";
import { json, methodNotAllowed } from "../../_lib/http";
import { getPlanFromStripePriceId } from "../../_lib/plans";
import {
  isTestStripeModeOnProductionHost, retrieveStripeSubscription, stripeId,
  stripeSubscriptionPeriodEnd, stripeSubscriptionPriceId,
} from "../../_lib/stripe";
import type { PagesFunction } from "../../_lib/types";
import { getSubscriptionPlanPublicContract } from "../../../lib/billing/plans";
import type { PlanSchedule } from "../../../lib/billing/plan-schedule";

type Account = {
  plan_key: string;
  plan_status: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  duplicate: number;
};

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

function dateAt(seconds: number | null | undefined) {
  return typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 253402300799
    ? new Date(seconds * 1000).toISOString() : null;
}

// Display only. Session ownership and the stored subscription select the single
// record to read. Neither the URL nor the client supplies an account identifier.
export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "GET") return methodNotAllowed();
  const unavailable = () => json({ error: "Unable to verify this subscription." }, { status: 503, headers });
  const send = (schedule: PlanSchedule | null) => json({ schedule, now: Date.now() }, { headers });
  try {
    const user = await getSessionUser(env, request);
    if (!user) return json({ error: "Unauthorized" }, { status: 401, headers });
    const account = await requireDb(env).prepare(`SELECT a.plan_key, a.plan_status, a.stripe_customer_id, a.stripe_subscription_id,
      EXISTS(SELECT 1 FROM owner_billing_accounts b WHERE b.discord_user_id != a.discord_user_id
        AND (b.stripe_customer_id = a.stripe_customer_id OR b.stripe_subscription_id = a.stripe_subscription_id)) AS duplicate
      FROM owner_billing_accounts a WHERE a.discord_user_id = ? LIMIT 1`).bind(user.discord_id).first<Account>();
    if (!account) return send(null);
    if (account.duplicate) return unavailable();
    if (["canceled", "incomplete_expired"].includes(account.plan_status)) return send(null);
    if (!account.stripe_subscription_id) {
      if (account.plan_status === "free" || account.plan_key === "free") return send(null);
      return unavailable();
    }
    if (!account.stripe_customer_id || isTestStripeModeOnProductionHost(env, request)) return unavailable();
    const live = env.STRIPE_SECRET_KEY?.startsWith("sk_live_");
    if (!live && !env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) return unavailable();

    // A trial can finish before the stored billing period ends. Fetch Stripe's
    // actual trial_end and cancel_at, without creating an invoice or a session.
    const sub = await retrieveStripeSubscription(env, account.stripe_subscription_id);
    if (sub.id !== account.stripe_subscription_id || stripeId(sub.customer) !== account.stripe_customer_id ||
        sub.livemode !== live || (sub.metadata?.discord_user_id != null && sub.metadata.discord_user_id !== user.discord_id) ||
        sub.items?.data?.length !== 1) return unavailable();
    const tier = getPlanFromStripePriceId(env, stripeSubscriptionPriceId(sub));
    const plan = getSubscriptionPlanPublicContract(tier)?.key;
    if (!plan) return unavailable();
    const display = tier === "premium" ? { plan, legacy: true } : { plan };

    if (["canceled", "incomplete_expired"].includes(sub.status)) {
      // Keep checkout blocked until the existing webhook updates the account.
      return send({ ...display, state: "ended", at: null });
    }
    if (sub.pause_collection != null || !["trialing", "active"].includes(sub.status)) {
      return send({ ...display, state: "attention", at: null });
    }
    const state = sub.status === "trialing" ? "trial" : "renewal";
    const at = state === "trial" ? dateAt(sub.trial_end) : stripeSubscriptionPeriodEnd(sub);
    const cancel = dateAt(sub.cancel_at);
    if (sub.cancel_at != null && !cancel) return unavailable();
    if (cancel && at && cancel > at) {
      // A future cancellation may still leave another invoice due first.
      return send({ ...display, state, at, endsLater: cancel });
    }
    if (cancel || sub.cancel_at_period_end === true) {
      return send({ ...display, state: "ending", at: cancel ?? stripeSubscriptionPeriodEnd(sub) });
    }
    if (sub.cancel_at_period_end !== false) return unavailable();
    return send({ ...display, state, at });
  } catch {
    return unavailable();
  }
};
