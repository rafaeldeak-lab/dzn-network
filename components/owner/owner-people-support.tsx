"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { getOnboardingStepLabel } from "@/lib/onboarding-steps";

import type { OwnerSupportPerson as PersonSummary } from "../../functions/_lib/owner-support-people";

const setupLabels = {
  linked: "Server linked and verified",
  setup_incomplete: "Setup incomplete",
  not_linked: "No linked server yet",
};

export function OwnerPeopleSupport() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ people: PersonSummary[]; truncated: boolean } | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function search(event: FormEvent) {
    event.preventDefault();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setResult(null);
    setMessage("");
    try {
      const response = await fetch("/api/owner/support-people", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        signal: controller.signal,
        body: JSON.stringify({ query: query.trim() }),
      });
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setMessage(response.status === 401 ? "Sign in as the platform owner to search."
          : response.status === 403 ? "This lookup is available only to the platform owner."
          : response.status === 400 ? "Enter the exact Discord username or ID."
          : "The private setup search is unavailable. Try again shortly.");
        return;
      }
      const payload = await response.json() as { ok?: boolean; people?: PersonSummary[]; truncated?: boolean };
      if (controller.signal.aborted) return;
      if (!payload.ok || !Array.isArray(payload.people)) {
        setMessage("The private setup search did not return valid results.");
        return;
      }
      setResult({ people: payload.people, truncated: payload.truncated === true });
    } catch {
      if (!controller.signal.aborted) setMessage("The private setup search is unavailable. Try again shortly.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <section className="min-w-0 rounded-xl lg:h-full lg:min-h-0 lg:overflow-auto border border-white/10 bg-black/30 p-4 sm:p-6">
      <p className="text-xs font-bold uppercase tracking-widest text-cyan-200">Owner support</p>
      <h2 className="mt-1 text-xl font-black text-white sm:text-2xl">People and setup</h2>
      <p className="mt-2 max-w-2xl text-sm text-zinc-300">Find a player or owner by exact Discord username or ID, including people who haven’t finished linking a server. Lookups are audited. Contact details and credentials aren’t shown.</p>
      <form className="mt-4 flex max-w-xl flex-wrap items-end gap-2" onSubmit={(event) => void search(event)}>
        <label className="grid min-w-0 flex-1 gap-1 text-sm font-bold text-zinc-200">
          Exact Discord username or ID
          <input required minLength={3} maxLength={64} autoComplete="off" spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)}
            className="min-h-11 w-full min-w-0 rounded-lg border border-white/15 bg-zinc-950 px-3 text-white focus-visible:outline-2 focus-visible:outline-cyan-300" />
        </label>
        <button type="submit" disabled={loading || query.trim().length < 3}
          className="min-h-11 rounded-lg border border-cyan-300/30 bg-cyan-300/10 px-4 text-sm font-bold text-cyan-100 disabled:opacity-50">Search setup</button>
      </form>
      <div className="mt-4 text-sm text-zinc-300" aria-live="polite">
        {loading ? <p>Looking up stored setup status…</p> : null}
        {message ? <p>{message}</p> : null}
        {result?.people.length === 0 ? <p>No exact match found.</p> : null}
        {result?.truncated ? <p>Multiple people matched. Search by exact Discord ID to narrow the results.</p> : null}
      </div>
      {result?.people.length ? <ul className="mt-3 grid gap-2 md:grid-cols-2">
        {result.people.map((person, index) => {
          const stage = getOnboardingStepLabel(person.onboardingStep);
          const savedAt = person.lastSetupAt ? new Date(person.lastSetupAt) : null;
          return (
          <li key={(person.discordIdMasked ?? person.username ?? "person") + index} className="min-w-0 rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <h3 className="break-words font-bold text-white">{person.username ?? "Discord user"}</h3>
            {person.discordIdMasked ? <p className="mt-1 text-xs text-zinc-400">Discord ID: {person.discordIdMasked}</p> : null}
            <p className="mt-2 text-sm font-bold text-cyan-100">{setupLabels[person.setupState]}</p>
            <p className="mt-1 text-xs text-zinc-300">{person.verifiedServerCount} verified / {person.linkedServerCount} saved</p>
            {person.billing ? (
              <dl className="mt-3 space-y-1 border-t border-white/10 pt-2 text-xs">
                <div><dt className="font-bold text-zinc-300">Stored plan access</dt>
                  <dd className="text-zinc-200">{person.billing.accountState === "recorded"
                    ? [person.billing.planKey, person.billing.accessStatus].filter((value): value is string => value != null).map(formatBillingLabel).join(" · ") || "Status not recorded"
                    : person.billing.accountState === "not_found" ? "No billing account found" : "Plan access unavailable"}</dd></div>
                <div><dt className="font-bold text-zinc-300">Latest live invoice notice</dt>
                  <dd className="text-zinc-200">{invoiceLabel(person.billing.paymentEvidence.status)}
                    {person.billing.paymentEvidence.recordedAt ? " · " + new Date(person.billing.paymentEvidence.recordedAt).toLocaleString() : ""}</dd></div>
              </dl>
            ) : null}
            {stage ? <p className="mt-1 text-xs text-zinc-300">Last saved step: {stage}</p> : null}
            {typeof person.completionPercent === "number" ? <p className="mt-1 text-xs text-zinc-300">Setup progress: {person.completionPercent}%</p> : null}
            {savedAt && Number.isFinite(savedAt.getTime()) ? <p className="mt-1 text-xs text-zinc-400">Setup last saved: <time dateTime={savedAt.toISOString()}>{savedAt.toLocaleString()}</time></p> : null}
          </li>
          );
        })}
      </ul> : null}
    </section>
  );
}

function formatBillingLabel(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (character) => character.toUpperCase());
}

function invoiceLabel(status: NonNullable<PersonSummary["billing"]>["paymentEvidence"]["status"]) {
  switch (status) {
    case "invoice_recorded": return "Paid invoice notice recorded";
    case "payment_failure_recorded": return "Payment failed notice recorded";
    case "unavailable": return "Invoice history unavailable";
    default: return "No verified invoice notice";
  }
}
