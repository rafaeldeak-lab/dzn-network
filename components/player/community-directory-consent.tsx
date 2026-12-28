"use client";

import { ShareHandle } from "./share-handle";
import { Check, Copy, Eye, EyeOff, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { formatPublicServerName } from "@/lib/public-display-text";

type Invitation = { id: string; server_name: string; public_slug: string | null; role_label: string | null; public_member_enabled: number; member_approved_at: string | null };

export function CommunityDirectoryConsent({ handle, canCopy }: { handle: string | null; canCopy: boolean }) {
  const [items, setItems] = useState<Invitation[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [request, setRequest] = useState(0);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/player/community-directory", { credentials: "include", cache: "no-store", signal: controller.signal })
      .then(async response => {
        const payload = await response.json() as { ok?: boolean; invitations?: Invitation[] };
        if (!response.ok || !payload.ok || !Array.isArray(payload.invitations)) throw new Error();
        if (!controller.signal.aborted) setItems(payload.invitations);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [request]);

  function refresh() {
    setFailed(false);
    setItems(null);
    setRequest(previous => previous + 1);
  }

  async function copyHandle() {
    if (!handle || !canCopy) return;
    try {
      await navigator.clipboard.writeText("@" + handle);
      setCopied(handle);
      setMessage("Handle copied. Share it with the server owner.");
    } catch {
      setMessage("Select your @handle and copy it manually.");
    }
  }

  async function decide(item: Invitation, approve: boolean) {
    if (busy) return;
    setBusy(item.id);
    setMessage("");
    try {
      const response = await fetch("/api/player/community-directory", {
        method: "PATCH", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: item.id, approve }),
      });
      if (!response.ok || !(await response.json()).ok) throw new Error();
      setMessage(approve ? "Community listing approved." : "Community listing permission removed.");
      refresh();
    } catch { setMessage("The community listing choice could not be saved."); }
    finally { setBusy(null); }
  }

  return (
    <section className="min-w-0 rounded-md border border-cyan-300/20 bg-cyan-300/[0.05] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-black text-white"><Users size={17} className="shrink-0 text-cyan-200" /> Community directory approvals</h3>
        {handle && <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="select-all break-all font-bold text-cyan-100">@{handle}</span>
          <button type="button" disabled={!canCopy} title={canCopy ? "Copy handle" : "Available once your public profile is verified"} onClick={copyHandle} className="disabled:opacity-50 inline-flex min-h-10 items-center gap-2 rounded-lg border border-cyan-300/25 bg-cyan-300/10 px-3 text-sm font-bold text-cyan-100">
            {copied === handle ? <Check size={15} /> : <Copy size={15} />} Copy handle
          </button>
        </div>}
      </div>
      <p className="mt-2 text-sm leading-6 text-slate-300">{handle ? "Share your handle with the server owner." : "Turn on Public profile below to get a shareable handle."} Your listing remains hidden until you approve it here. You can revoke approval at any time.</p>
      {handle && <div className="mt-3"><ShareHandle key={handle} expected={handle} disabled={!canCopy}/></div>}
      {failed ? <p role="alert" className="mt-3 text-sm text-amber-100">Couldn’t load approvals. <button type="button" className="underline" onClick={refresh}>Try again</button></p>
        : !items ? <p role="status" className="mt-2 text-sm">Loading approvals…</p>
        : <div className="mt-3 grid gap-2">
          {items.length === 0 && <p className="text-sm text-slate-400">No requests yet.</p>}
          {items.map(item => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/20 p-3">
              <div className="min-w-0 break-words">
                <p className="font-bold text-white">{formatPublicServerName(item.server_name)}</p>
                <p className="text-xs font-semibold text-slate-300">{item.role_label ?? "Community member"} · {item.public_member_enabled !== 1 ? "Private on server" : !handle ? "Profile hidden" : item.member_approved_at ? "Approved" : "Awaiting your approval"}</p>
              </div>
              {item.member_approved_at ? (
                <button type="button" disabled={!!busy} onClick={() => void decide(item, false)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/15 px-3 text-sm font-bold text-slate-200"><EyeOff size={14} /> Revoke</button>
              ) : (
                <button type="button" disabled={!!busy || !handle} onClick={() => void decide(item, true)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-emerald-300/25 bg-emerald-300/10 px-3 text-sm font-bold text-emerald-100 disabled:opacity-50"><Eye size={14} /> Approve</button>
              )}
            </div>
          ))}
        </div>}
      <p className="text-sm font-semibold text-cyan-100 empty:hidden mt-3" role="status">{message}</p>
    </section>
  );
}
