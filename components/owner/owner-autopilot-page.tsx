"use client";

import Link from "next/link";
import { Activity, ArrowLeft, ExternalLink, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { auditRunLabel, isAuditRunStale, parseAutopilotAuditRun, type AutopilotAuditRun } from "@/lib/autopilot-audit";
import { parseAutopilotStatus, reportIsFresh, type AutopilotReport, type AutopilotStatus } from "@/lib/autopilot-status";

const AUDIT_API = "https://api.github.com/repos/rafaeldeak-lab/dzn-network/actions/workflows/dzn-autodev-audit.yml/runs?per_page=1";
const AUDIT_URL = "https://github.com/rafaeldeak-lab/dzn-network/actions/workflows/dzn-autodev-audit.yml";
const WORK_URL = "https://github.com/rafaeldeak-lab/dzn-network/pulls?q=is%3Apr+autopilot";

type AuditState = { kind: "loading" } | { kind: "available"; run: AutopilotAuditRun } | { kind: "unavailable" };

export function OwnerAutopilotPage() {
  const [audit, setAudit] = useState<AuditState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState<number | null>(null);
  const [status, setStatus] = useState<AutopilotStatus | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") setNow(Date.now()); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch("/api/owner/autopilot-status", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Status unavailable");
        const result = parseAutopilotStatus(await response.json());
        if (!result) throw new Error("Invalid status");
        if (active) { setNow(Date.now()); setStatus(result); }
      } catch { if (active) { setNow(Date.now()); setStatus(null); } }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 30_000);
    return () => { active = false; controller?.abort(); clearInterval(timer); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 8_000);
    void (async () => {
      try {
        const response = await fetch(AUDIT_API, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal });
        if (!response.ok) throw new Error("Audit unavailable");
        const run = parseAutopilotAuditRun(await response.json());
        if (!run) throw new Error("Audit unavailable");
        if (active) { setNow(Date.now()); setAudit({ kind: "available", run }); }
      } catch {
        if (active) setAudit({ kind: "unavailable" });
      } finally {
        clearTimeout(timeout);
      }
    })();
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [attempt]);

  const auditLabel = audit.kind === "loading" ? "Checking" : audit.kind === "available"
    ? isAuditRunStale(audit.run, now ?? Number.NaN) ? "Out of date" : auditRunLabel(audit.run) : "Unavailable";
  const auditHref = audit.kind === "available" ? `https://github.com/rafaeldeak-lab/dzn-network/actions/runs/${audit.run.id}` : AUDIT_URL;

  return (
    <main className="min-h-screen bg-[#050611] px-4 py-6 text-zinc-100 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <Link href="/owner" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 text-sm font-bold text-zinc-300 hover:border-violet-300/40 hover:text-white">
          <ArrowLeft size={16} aria-hidden="true" /> Owner console
        </Link>

        <header className="overflow-hidden rounded-2xl border border-violet-300/20 bg-[radial-gradient(circle_at_top_right,rgba(139,92,246,0.22),transparent_48%),linear-gradient(135deg,#15102a,#090c19)] p-6 sm:p-8">
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-violet-300"><Sparkles size={15} aria-hidden="true" /> DZN owner tools</p>
          <h1 className="mt-3 text-3xl font-black text-white sm:text-4xl">Autopilot &amp; Watchdog</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-300">See the latest AutoDev audit and the connection status of the tools being prepared for your network.</p>
        </header>

        <section aria-label="Autopilot status" className="grid gap-4 md:grid-cols-3">
          <ComponentStatus icon={<Sparkles size={19} />} title="Autopilot" report={status?.runner ?? null} now={now} />
          <ComponentStatus icon={<ShieldAlert size={19} />} title="Watchdog" report={status?.watchdog ?? null} now={now} />
          <article className="rounded-2xl border border-white/10 bg-[#101321] p-5">
            <div className="flex items-center gap-3 text-violet-300"><Activity size={19} aria-hidden="true" /><h2 className="font-bold text-white">AutoDev audit</h2></div>
            <p className="mt-5 text-lg font-black text-white" aria-live="polite">{auditLabel}</p>
            <p className="mt-2 min-h-12 text-sm leading-6 text-zinc-400">
              {audit.kind === "available" ? `Last result: ${auditRunLabel(audit.run).toLowerCase()}, updated ${new Date(audit.run.updatedAt).toLocaleString()}. This is the audit result, not the runner status.`
                : audit.kind === "loading" ? "Checking the latest public GitHub audit run."
                : "The latest audit could not be loaded. Open GitHub to check it directly."}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <a href={auditHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-2 text-sm font-bold text-violet-300 hover:text-violet-100">Open audit <ExternalLink size={14} aria-hidden="true" /></a>
              <button type="button" disabled={audit.kind === "loading"} onClick={() => { setAudit({ kind: "loading" }); setAttempt((value) => value + 1); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/10 px-3 text-sm font-bold text-zinc-300 hover:border-white/30 disabled:opacity-50"><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
            </div>
          </article>
        </section>

        <section className="rounded-2xl border border-amber-300/20 bg-amber-300/[0.06] p-5">
          <h2 className="font-bold text-amber-100">Under development</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-300">A recent heartbeat shows that a component reported in; it does not confirm that automatic changes or releases are enabled. The audit runs independently.</p>
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#101321] p-5">
          <h2 className="text-lg font-bold text-white">Development work</h2>
          <p className="mt-2 text-sm leading-6 text-zinc-400">Review the current Autopilot changes and their checks on GitHub.</p>
          <a href={WORK_URL} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-violet-300/30 bg-violet-300/10 px-4 text-sm font-bold text-violet-100 hover:bg-violet-300/20">Open Autopilot work <ExternalLink size={15} aria-hidden="true" /></a>
        </section>
      </div>
    </main>
  );
}

function StatusCard({ icon, title, label, detail }: { icon: React.ReactNode; title: string; label: string; detail: string }) {
  return (
    <article className="rounded-2xl border border-white/10 bg-[#101321] p-5">
      <div className="flex items-center gap-3 text-violet-300"><span aria-hidden="true">{icon}</span><h2 className="font-bold text-white">{title}</h2></div>
      <p className="mt-5 text-lg font-black text-zinc-200">{label}</p>
      <p className="mt-2 text-sm leading-6 text-zinc-400">{detail}</p>
    </article>
  );
}

function ComponentStatus({ icon, title, report, now }: { icon: React.ReactNode; title: string; report: AutopilotReport | null; now: number | null }) {
  const fresh = reportIsFresh(report, now ?? Number.NaN);
  const label = !fresh ? "Status not connected" : report?.state === "blocked" ? "Blocked" : "Connected";
  const detail = !fresh ? "No recent authenticated heartbeat is available."
    : `Last heartbeat: ${new Date(report!.receivedAt).toLocaleString()}. ${report!.state === "active" ? "Work in progress." : report!.state === "blocked" ? "This component reports a block." : "Component reports ready."}`;
  return <StatusCard icon={icon} title={title} label={label} detail={detail} />;
}
