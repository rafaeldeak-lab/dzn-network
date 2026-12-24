"use client";

import { useSyncExternalStore } from "react";

type Quote = { currency: string; rate: number; asOf: string; formatter: Intl.NumberFormat };
let quote: Quote | null = null;
let refreshAfter = 0;
let loading = false;
let timer: number | undefined;
const listeners = new Set<() => void>();

function parseQuote(input: unknown): Quote | null {
  if (!input || typeof input !== "object") return null;
  const { currency, rate, asOf } = input as Partial<Quote>;
  if (typeof currency !== "string" || currency === "GBP" || !/^[A-Z]{3}$/.test(currency) || typeof asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)
    || typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate >= 1e9) return null;
  const formatter = new Intl.NumberFormat(navigator.language, { style: "currency", currency });
  return { currency, rate, asOf, formatter };
}

// Share one anonymous request between the visible price components. SSR and
// hydration start from the real GBP price. Location is never saved on disk.
async function refresh() {
  if (loading || !listeners.size || document.hidden) return;
  window.clearTimeout(timer);
  if (Date.now() >= refreshAfter) {
    loading = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch("/api/display-currency", {
        cache: "no-store", credentials: "omit", signal: controller.signal, referrerPolicy: "no-referrer",
      });
      quote = response.ok ? parseQuote(await response.json()) : null;
    } catch {
      quote = null;
    } finally {
      window.clearTimeout(timeout);
      loading = false;
      refreshAfter = Date.now() + (quote ? 6 * 3600_000 : 15 * 60_000);
      listeners.forEach(listener => listener());
    }
  }
  if (listeners.size) timer = window.setTimeout(refresh, Math.max(0, refreshAfter - Date.now()));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", refresh);
    void refresh();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      document.removeEventListener("visibilitychange", refresh);
      window.clearTimeout(timer);
    }
  };
}

const snapshot = () => quote;
const serverSnapshot = () => null;
export function useLocalPrices() {
  const current = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  function estimate(pence: number) {
    return current ? current.formatter.format(pence * current.rate / 100) : null;
  }
  function compact(pence: number) {
    const local = estimate(pence);
    return local ? "≈ " + local : "£" + pence / 100;
  }
  return { currency: current?.currency ?? "GBP", asOf: current?.asOf, estimate, compact };
}

export function CurrencyNote() {
  const { currency, asOf } = useLocalPrices();
  if (!asOf) return null;
  return <span className="mt-2 block text-xs font-medium leading-5 text-zinc-300">
    <strong className="text-cyan-200">≈ {currency}</strong> estimates · Charged in GBP. Your bank’s rate and fees may vary.
    <span className="ml-1 text-zinc-400">Rates as of {asOf}.</span>
  </span>;
}

// Keep the exact settlement amount alongside the more prominent estimate.
export function LocalPrice({ pence, children, monthly = false, source = "GBP" }: {
  pence: number; children: string; monthly?: boolean; source?: string;
}) {
  const { estimate, currency } = useLocalPrices();
  const local = estimate(pence);
  if (!local || source.toUpperCase() !== "GBP") return children;
  return <span className="inline-block max-w-full align-top [overflow-wrap:anywhere]">
    <span className="flex flex-wrap items-baseline gap-x-1">
      <span className={local.length > 8 ? "text-[.8em]" : undefined}>≈&nbsp;<bdi>{local}</bdi></span>
      {monthly && <span className="text-[.6em]">/month</span>}
    </span>
    <span className="mt-1 block text-xs font-semibold leading-5 text-zinc-300">{currency} estimate · Billed {children} in GBP</span>
  </span>;
}

// Only for DZN's own billing copy. Leave order amounts, consent snapshots,
// historical receipts and all user-generated text untouched.
export function PriceCopy({ children }: { children: string }) {
  const { estimate, asOf, currency } = useLocalPrices();
  if (!asOf) return children;
  const shown = new Set<number>();
  const copy = children.replace(/(?:£|\bGBP )(\d+(?:\.\d{1,2})?)(?:\/month| per month)?/g,
    (original, pounds) => {
      const pence = Math.round(Number(pounds) * 100);
      if (shown.has(pence)) return original;
      shown.add(pence);
      return original + " (≈ " + estimate(pence) + ")";
    });
  return <span title={currency + " estimate as of " + asOf + " · Billed in GBP"}>{copy}</span>;
}
