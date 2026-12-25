"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { ApiRequestError, createCheckoutSession, getBillingPlans, getMe } from "./api";
import { canStartOwnerSetup } from "./owner-setup-access";
import { usePlanAccount, MemberAction } from "./plan-account";
import { StarterCheckoutButton } from "./starter-checkout-button";
import { PAYMENT_COPY, pricingReturnTo } from "../../lib/billing/payment-copy";

const CHECKOUT_CONFIRMATION_RETURN = "/pricing?billing=confirmation_pending";
const STATUS_PANEL_CLASS = "my-4 border border-amber-300/40 bg-amber-300/10 px-4 py-3 text-sm font-semibold leading-6 text-amber-50";
const STATUS_ACTION_CLASS = "mt-2 inline-flex min-h-11 items-center gap-2 rounded border border-cyan-200/40 px-3 text-cyan-100 hover:bg-cyan-400/10";

export function PricingCheckout({ planKey }: { planKey: "starter" | "pro" }) {
  return <Suspense fallback={null}><PricingCheckoutGate planKey={planKey} /></Suspense>;
}

function PricingCheckoutGate({ planKey }: { planKey: "starter" | "pro" }) {
  const billing = useSearchParams().get("billing");
  const { account } = usePlanAccount();
  if (billing === "confirmation_pending") return null;
  if (account.kind !== "free" && account.kind !== "guest") return <MemberAction plan={planKey} />;
  return <PricingCheckoutAction key={account.kind} planKey={planKey} guest={account.kind === "guest"} />;
}

function PricingCheckoutAction({ planKey, guest }: { planKey: "starter" | "pro"; guest: boolean }) {
  const [state, setState] = useState<"loading" | "login" | "ready" | "paused" | "error">("loading");
  const [returnTo, setReturnTo] = useState("/setup");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { plans } = await getBillingPlans();
        if (!active) return;
        setReturnTo(pricingReturnTo(new URLSearchParams(window.location.search).get("returnTo")));
        const plan = plans.find(p => p.plan_key === planKey);
        // Unknown or omitted readiness never enables checkout.
        if (plan?.configured !== true || plan.checkout_enabled !== true) { setState("paused"); return; }
        setState(guest ? "login" : "ready");
      } catch (failure) {
        if (!active) return;
        if (!(failure instanceof ApiRequestError) || failure.status !== 401) setState("error");
        else setState(guest ? "login" : "error");
      }
    }
    void load();
    return () => { active = false; };
  }, [planKey, retry, guest]);

  async function proCheckout() {
    if (inFlight.current || state !== "ready") return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      const session = await createCheckoutSession("pro", returnTo, undefined, "/pricing");
      window.location.assign(session.url);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Checkout is unavailable. Please try again."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded border border-cyan-200/35 bg-cyan-400/10 px-4 py-3 text-sm font-bold text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-50";
  if (state === "login") return <Link href={`/login?returnTo=${encodeURIComponent(`/pricing?returnTo=${encodeURIComponent(returnTo)}`)}`} className={buttonClass}>Sign in to choose {planKey === "starter" ? "Starter" : "Pro"}<ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" /></Link>;
  return <div>
    {planKey === "starter" ? <StarterCheckoutButton disabled={state !== "ready"} returnTo={returnTo} cancelReturnTo="/pricing" /> : <button type="button" className={buttonClass} disabled={state !== "ready" || busy} onClick={() => void proCheckout()}>{busy ? "Opening checkout..." : "Choose Pro"}<ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" /></button>}
    <p role="status" className="mt-3 text-sm leading-6 text-zinc-300">{state === "loading" ? "Checking checkout availability..." : state === "paused" ? PAYMENT_COPY.paused : state === "error" ? "We could not check checkout availability. No payment has been started." : "Review your plan and recurring payment in Stripe before confirming."}</p>
    {state === "paused" || state === "error" ? <button type="button" className="mt-2 inline-flex min-h-10 items-center gap-2 text-sm text-cyan-200" onClick={() => { setState("loading"); setRetry(n => n + 1); }}><RefreshCw aria-hidden="true" className="h-4 w-4" />Check again</button> : null}
    {error ? <p role="alert" className="mt-2 text-sm text-red-200">{error}</p> : null}
  </div>;
}

export function PricingCheckoutStatus() {
  const billing = useSearchParams().get("billing");
  if (billing === "confirmation_pending") return <CheckoutConfirmation />;

  const message = billing === "cancelled"
    ? "Checkout cancelled. No payment was taken and no trial was started. Your existing DZN access has not changed."
    : billing === "setup_required"
      ? "Owner setup starts only after Starter or Pro is active or trialing. Choose a plan and complete Stripe Checkout first; signing in or visiting setup does not start a payment or trial."
      : null;

  return message ? <div role="status" className={STATUS_PANEL_CLASS}>{message}</div> : null;
}

function CheckoutConfirmation() {
  const [state, setState] = useState<"checking" | "pending" | "ready" | "login" | "error">("checking");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    let active = true;
    async function check() {
      try {
        const auth = await getMe(controller.signal);
        if (!active) return;
        setState(auth.authenticated !== true ? "login" : canStartOwnerSetup(auth.navigation) ? "ready" : "pending");
      } catch (error) {
        if (active) setState(error instanceof ApiRequestError && error.status === 401 ? "login" : "error");
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void check();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [retry]);

  const message = state === "ready" ? "DZN has confirmed your plan access. You can continue setup."
    : state === "login" ? "Sign back in to check this subscription and continue setup."
      : state === "error" ? "DZN couldn’t check your subscription. Check again in a moment. You don’t need to start another checkout."
        : state === "checking" ? "Checking your DZN subscription..."
          : "DZN hasn’t confirmed your subscription yet. Wait a moment, then check again. You don’t need to start another checkout.";

  return (
    <div className={STATUS_PANEL_CLASS}>
      <p role="status">{message}</p>
      {state === "ready" ? <Link className={STATUS_ACTION_CLASS} href="/setup?billing=success">Continue setup<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link> : null}
      {state === "login" ? <Link className={STATUS_ACTION_CLASS} href={`/login?returnTo=${encodeURIComponent(CHECKOUT_CONFIRMATION_RETURN)}`}>Sign in to check subscription<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link> : null}
      {state === "pending" || state === "error" ? <button type="button" className={STATUS_ACTION_CLASS} onClick={() => { setState("checking"); setRetry(n => n + 1); }}><RefreshCw aria-hidden="true" className="h-4 w-4" />Check again</button> : null}
    </div>
  );
}
