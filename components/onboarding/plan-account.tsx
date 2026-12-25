"use client";

import Link from "next/link";
import { CalendarClock, CheckCircle2, ExternalLink, RefreshCw } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { countdown, type PlanSchedule } from "../../lib/billing/plan-schedule";
import { ApiRequestError, createPortalSession, getMe, getPlanSchedule } from "./api";
import styles from "./plan-account.module.css";

type Account =
  | { kind: "loading" | "error" | "guest" | "free" }
  | { kind: "member"; schedule: PlanSchedule; now: number; received: number };

type Access = {
  account: Account;
  retry: () => void;
  manage: () => void;
  opening: boolean;
  failed: boolean;
};

const Context = createContext<Access | null>(null);

export function PlanAccount({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account>({ kind: "loading" });
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision(v => v + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = window.setTimeout(() => {
      controller.abort();
      setAccount({ kind: "error" });
    }, 15000);
    async function load() {
      try {
        const auth = await getMe(signal);
        if (auth.authenticated !== true) {
          if (!signal.aborted) setAccount({ kind: "guest" });
          return;
        }
        const { schedule, now } = await getPlanSchedule(signal);
        if (signal.aborted) return;
        if (schedule === null) {
          // A plan reported by navigation must never fall through to a second checkout.
          const status = auth.navigation?.plan_status;
          setAccount({ kind: status === "trialing" || status === "active" ? "error" : "free" });
        } else if (schedule && ["starter", "pro"].includes(schedule.plan) && Number.isFinite(now)) {
          setAccount({ kind: "member", schedule, now, received: performance.now() });
        } else setAccount({ kind: "error" });
      } catch (error) {
        if (!signal.aborted) setAccount({ kind: error instanceof ApiRequestError && error.status === 401 ? "guest" : "error" });
      } finally { window.clearTimeout(timeout); }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [revision]);

  useEffect(() => {
    let hiddenAt = 0;
    const resume = () => {
      busy.current = false;
      setOpening(false);
      setFailed(false);
      setAccount({ kind: "loading" });
      retry();
    };
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 15000) resume();
    };
    const onPage = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    window.addEventListener("pageshow", onPage);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pageshow", onPage);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [retry]);

  const deadline = account.kind === "member" && account.schedule.at
    ? Date.parse(account.schedule.at) - account.now : 0;
  useEffect(() => {
    if (account.kind !== "member" || !(deadline > 0)) return;
    // Re-read once after a boundary. Long periods must not overflow the browser timeout.
    const wait = deadline - (performance.now() - account.received) + 1000;
    const timer = window.setTimeout(retry, Math.min(2147483647, Math.max(0, wait)));
    return () => window.clearTimeout(timer);
  }, [account, deadline, retry]);

  async function manage() {
    if (account.kind !== "member" || busy.current) return;
    busy.current = true;
    setOpening(true);
    setFailed(false);
    try {
      const session = await createPortalSession();
      const target = new URL(session.url);
      if (target.origin !== "https://billing.stripe.com") throw new Error();
      window.location.assign(target.href);
    } catch {
      busy.current = false;
      setOpening(false);
      setFailed(true);
    }
  }

  return <Context.Provider value={{ account, retry, manage, opening, failed }}>{children}</Context.Provider>;
}

export function usePlanAccount() {
  const value = useContext(Context);
  if (!value) throw new Error("Pricing cards need a PlanAccount");
  return value;
}

export function NewPlanCopy({ children }: { children: ReactNode }) {
  const { account } = usePlanAccount();
  return account.kind === "member" || account.kind === "error" ? null : children;
}

export function ProRate({ children }: { children: ReactNode }) {
  const { account } = usePlanAccount();
  return account.kind === "member" && account.schedule.legacy ? "Legacy rate" : children;
}

export function PlanBadge({ plan }: { plan: PlanSchedule["plan"] }) {
  const { account } = usePlanAccount();
  if (account.kind !== "member" || account.schedule.plan !== plan) return null;
  const label = { trial: "Your trial", renewal: "Your plan", ending: "Ending", attention: "Check billing", ended: "Plan ended" };
  return <span className={styles.badge} data-owner-plan><CheckCircle2 aria-hidden="true" />{label[account.schedule.state]}</span>;
}

function NextDate({ account }: { account: Extract<Account, { kind: "member" }> }) {
  const { schedule, now, received } = account;
  const { state, at } = schedule;
  const [elapsed, setElapsed] = useState(0);
  const target = at ? Date.parse(at) : NaN;
  const remaining = target - now - elapsed;
  const labels = ["Days", "Hrs", "Min", "Sec"];

  useEffect(() => {
    if (!Number.isFinite(target) || target <= now) return;
    function tick() {
      const age = performance.now() - received;
      setElapsed(age);
      if (age >= target - now) window.clearInterval(timer);
    }
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [target, now, received]);

  if (state === "attention") return <p>Check your subscription and payment details in Stripe.</p>;
  if (state === "ended") return <p>Subscription ended. DZN is updating your account.</p>;
  if (!at || !Number.isFinite(target)) return <p>{state === "ending" ? "Renewal is off. Check Stripe for your access end date." : "Check Stripe for your next billing date."}</p>;
  if (remaining <= 0) return <p role="status">This period has ended. Check Stripe for the latest billing status.</p>;
  const format = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  return <>
    <strong>{state === "trial" ? "Trial ends in" : state === "ending" ? "Renewal off · Access ends in" : "Renews in"}</strong>
    <div role="timer" aria-live="off" className={styles.digits}>
      {countdown(remaining / 1000).map((part, i) => <span key={labels[i]}>{part}<small>{labels[i]}</small></span>)}
    </div>
    <div className={styles.date}><CalendarClock aria-hidden="true" /><span>
      {state === "ending" ? "Access ends" : state === "trial" ? "First payment due" : "Next renewal"}{" "}
      <time dateTime={at}>{format.format(target)}</time>
    </span></div>
    {schedule.endsLater && <p>Cancellation scheduled for <time dateTime={schedule.endsLater}>{format.format(Date.parse(schedule.endsLater))}</time></p>}
  </>;
}

export function MemberAction({ plan }: { plan: PlanSchedule["plan"] }) {
  const { account, retry, manage, opening, failed } = usePlanAccount();
  if (account.kind === "loading") return <p role="status">Checking your plan…</p>;
  if (account.kind === "error") return <section className={styles.manage}>
    <p role="status">We couldn’t verify your plan. No payment was started.</p>
    <button type="button" onClick={retry}><RefreshCw aria-hidden="true" /> Retry plan check</button>
    <Link href="/dashboard">Open Dashboard billing</Link>
  </section>;
  if (account.kind !== "member") return null;
  const { schedule } = account;
  const current = schedule.plan === plan;
  const canCancel = current && !schedule.endsLater && ["renewal", "trial"].includes(schedule.state);
  return <section className={styles.manage}>
    {current ? <NextDate key={account.received} account={account} />
      : <p>Your {schedule.plan === "starter" ? "Starter" : "DZN Pro"} subscription is managed in Stripe. Review available plan changes there.</p>}
    <button type="button" onClick={manage} disabled={opening}>
      {opening ? "Opening Stripe…" : canCancel ? "Manage or cancel plan" : current ? "Manage billing" : "Review plan options"}
      <ExternalLink aria-hidden="true" />
    </button>
    {failed ? <p role="alert">Stripe couldn’t open. Try again or use <Link href="/dashboard">Dashboard billing</Link>.</p>
      : current && <p>Changes are confirmed in Stripe.</p>}
  </section>;
}
