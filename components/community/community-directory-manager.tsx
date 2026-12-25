"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Eye, EyeOff, Plus, ShieldCheck, Trash2, Users } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { manageDirectoryHref, useDirectoryServers } from "./use-directory-servers";
import { CommunitySourceQueue } from "./community-source-queue";

type ManagedMember = { id: string; handle: string; username: string | null; role_label: string | null; public_member_enabled: number; member_approved_at: string | null; updated_at: string };

export function CommunityDirectoryManager() {
  const serverId = useSearchParams().get("serverId")?.trim() ?? "";
  const owned = useDirectoryServers();
  const current = owned?.find(server => server.id === serverId);

  if (!serverId) return (
    <main className="mx-auto min-h-screen max-w-3xl px-4 pb-28 pt-6 sm:pt-10 text-white">
      <Link href="/dashboard" className="inline-flex min-h-11 items-center gap-2 text-sm"><ArrowLeft size={16} /> Dashboard</Link>
      <h1 className="mb-4 text-3xl font-black">Manage members</h1>
      {!owned ? <Notice text="Loading your servers…" /> : owned.length ? (
        <div className="grid gap-3">
          <p className="text-zinc-300">Choose a server to manage its directory.</p>
          {owned.map(server => <Link key={server.id} href={manageDirectoryHref(server.id)} className="flex items-center gap-3 break-words rounded-lg border border-violet-300/25 bg-violet-300/10 p-4 font-bold hover:bg-violet-300/20">
            <Users className="shrink-0" size={18} /><span className="min-w-0">{server.name}</span>
          </Link>)}
        </div>
      ) : <Notice text="Sign in as a server owner and choose Manage members on your server dashboard." />}
    </main>
  );
  return <ServerDirectory key={serverId} serverId={serverId} server={current} />;
}

function ServerDirectory({ serverId, server }: { serverId: string; server?: { name: string; slug: string; listed: boolean } }) {
  const [members, setMembers] = useState<ManagedMember[]>([]);
  const [handle, setHandle] = useState("");
  const [role, setRole] = useState("");
  const [publish, setPublish] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [memberBusy, setMemberBusy] = useState<string | null>(null);

  const [request, setRequest] = useState(0);
  const [access, setAccess] = useState<"loading" | "ready" | "denied" | "error">("loading");
  useEffect(() => {
    const controller = new AbortController();
    loadMembers(serverId, controller.signal).then(list => {
      if (controller.signal.aborted) return;
      if (!list) return setAccess("denied");
      setMembers(list);
      setAccess("ready");
    }).catch(() => { if (!controller.signal.aborted) setAccess("error"); });
    return () => controller.abort();
  }, [serverId, request]);

  function reload() {
    setAccess("loading");
    setRequest(previous => previous + 1);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!handle.trim() || busy || memberBusy) return;
    const profile = handle.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(profile)) {
      setMessage("Ask the player to copy their @handle in Player Hub → Privacy & Sharing.");
      return;
    }
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/servers/${encodeURIComponent(serverId)}/community-members`, {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "include",
        body: JSON.stringify({ handle: profile, role_label: role.trim(), publish }),
      });
      const payload = await response.json() as { ok?: boolean; message?: string };
      if (!response.ok || !payload.ok) throw new Error(payload.message ?? "The member could not be added.");
      setHandle(""); setRole(""); setPublish(false); setMessage(publish ? "Saved. The player must also approve in Privacy & Sharing." : "Saved privately. Select Publish when you’re ready.");
      reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The member could not be added."); }
    finally { setBusy(false); }
  }

  async function changeMember(member: ManagedMember, action: "publish" | "hide" | "remove") {
    if (memberBusy || busy) return;
    setMemberBusy(member.id); setMessage("");
    try {
      const response = await fetch(`/api/servers/${encodeURIComponent(serverId)}/community-members`, {
        method: action === "remove" ? "DELETE" : "PATCH",
        headers: { "content-type": "application/json" }, credentials: "include",
        body: JSON.stringify({ id: member.id, publish: action === "publish" }),
      });
      const payload = await response.json() as { ok?: boolean };
      if (!response.ok || !payload.ok) throw new Error("The directory change could not be saved.");
      setMessage(action === "remove" ? "Member removed from this server directory."
        : action === "hide" ? "Member moved back to private."
        : member.member_approved_at ? "Listing enabled." : "Waiting for player approval in Privacy & Sharing.");
      reload();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The directory change could not be saved."); }
    finally { setMemberBusy(null); }
  }

  return (
    <main className="min-h-screen bg-[#030711] px-4 pb-28 pt-6 sm:pt-10 text-white sm:px-6">
      <div className="mx-auto max-w-5xl">
        <Link href="/dashboard" className="inline-flex min-h-10 items-center gap-2 text-xs font-black uppercase text-zinc-300"><ArrowLeft size={15} /> Dashboard</Link>
        <div className="mt-5 border-b border-cyan-300/15 pb-6">
          <p className="text-xs font-black uppercase text-cyan-200">Owner controls</p>
          <h1 className="mt-2 break-words text-3xl font-black sm:text-5xl">{server?.name ?? "Community Directory"}</h1>
          {server && <div className="mt-3 flex flex-wrap items-center gap-4 text-sm font-bold">
            {server.listed ? <Link className="inline-flex min-h-10 items-center gap-2 text-cyan-200 underline underline-offset-4" href={`/servers/${encodeURIComponent(server.slug)}/community`}>View public directory</Link> : <span className="text-amber-200">Your server needs a live public listing to show members.</span>}
            <Link className="inline-flex min-h-10 items-center text-zinc-300 underline underline-offset-4" href="/dashboard/community">Switch server</Link>
          </div>}
        </div>
        {access === "loading" ? <Notice text="Loading saved members…" /> : access === "denied" ? <Notice text="You need permission to manage this server. Check the account and server in your dashboard." /> : access === "error" ? (
          <div role="alert"><Notice text="Couldn’t load saved members. Check the list before making changes." /><button className="p-3 text-cyan-200" type="button" onClick={reload}>Try again</button></div>
        ) : (<>
          <div className="mt-6 grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
            <form onSubmit={submit} className="self-start rounded-md border border-white/10 bg-[#08101d] p-4">
              <h2 className="flex items-center gap-2 font-black uppercase"><Plus size={18} className="text-cyan-300" /> Add a member</h2>
              <p className="mt-3 text-sm leading-6 text-zinc-300">Ask the player to copy their handle in Player Hub → Privacy &amp; Sharing. New entries stay private unless you explicitly publish them.</p>
              <label className="mt-4 block text-xs font-black uppercase text-zinc-300">Public profile handle<input value={handle} onChange={(event) => setHandle(event.target.value)} maxLength={49} autoCapitalize="none" spellCheck={false} placeholder="@player-handle" className="mt-2 min-h-11 w-full rounded-md border border-white/15 bg-black/30 px-3 text-sm font-semibold normal-case text-white outline-none focus:border-cyan-300/60" /></label>
              <label className="mt-4 block text-xs font-black uppercase text-zinc-300">Community role (optional)<input value={role} onChange={(event) => setRole(event.target.value)} maxLength={36} placeholder="Member, moderator, builder..." className="mt-2 min-h-11 w-full rounded-md border border-white/15 bg-black/30 px-3 text-sm font-semibold normal-case text-white outline-none focus:border-cyan-300/60" /></label>
              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-md border border-white/10 bg-black/20 p-3 text-sm font-semibold text-zinc-200"><input type="checkbox" checked={publish} onChange={(event) => setPublish(event.target.checked)} className="mt-1" /><span><strong className="block text-white">Publish after approval</strong>Players approve in Privacy &amp; Sharing. They also need an active public profile to appear.</span></label>
              <button disabled={busy || !!memberBusy || !handle.trim()} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-cyan-300 px-4 text-sm font-black uppercase text-slate-950 disabled:opacity-50"><ShieldCheck size={17} />{busy ? "Saving..." : "Save member"}</button>
              {message ? <p role="status" className="mt-3 text-sm font-semibold text-cyan-100">{message}</p> : null}
            </form>
            <section className="min-w-0 rounded-md border border-white/10 bg-[#08101d] p-4"><h2 className="flex items-center gap-2 font-black uppercase"><Users size={18} className="text-cyan-300" /> Saved members</h2><div className="mt-4 grid gap-2">{members.length === 0 ? <Notice text="No community profiles have been added to this server yet." /> : members.map((member) => { const publicNow = member.public_member_enabled === 1 && Boolean(member.member_approved_at); const awaitingPlayer = member.public_member_enabled === 1 && !member.member_approved_at; return <div key={member.id} className="min-w-0 rounded-md border border-white/10 bg-black/20 p-3"><div className="flex min-w-0 flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="truncate font-black">{member.username ?? member.handle}</p><p className="truncate text-xs font-bold text-zinc-400">@{member.handle} · {member.role_label ?? "Community member"}</p></div><span className={`inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[10px] font-black uppercase ${publicNow ? "bg-emerald-300/10 text-emerald-200" : awaitingPlayer ? "bg-amber-300/10 text-amber-200" : "bg-zinc-300/10 text-zinc-400"}`}><Eye size={13} />{publicNow ? "Approved" : awaitingPlayer ? "Awaiting player" : "Private"}</span></div><div className="mt-3 grid grid-cols-2 gap-2 border-t border-white/10 pt-3">{member.public_member_enabled === 1 ? <button type="button" disabled={!!memberBusy || busy} onClick={() => void changeMember(member, "hide")} className="inline-flex min-h-9 items-center justify-center gap-2 rounded border border-white/10 text-xs font-black uppercase text-zinc-200 disabled:opacity-50"><EyeOff size={14} /> Make private</button> : <button type="button" disabled={!!memberBusy || busy} onClick={() => void changeMember(member, "publish")} className="inline-flex min-h-9 items-center justify-center gap-2 rounded border border-emerald-300/20 text-xs font-black uppercase text-emerald-200 disabled:opacity-50"><Eye size={14} /> Publish</button>}<button type="button" disabled={!!memberBusy || busy} onClick={() => void changeMember(member, "remove")} className="inline-flex min-h-9 items-center justify-center gap-2 rounded border border-red-300/20 text-xs font-black uppercase text-red-200 disabled:opacity-50"><Trash2 size={14} /> Remove</button></div></div>; })}</div></section>
          </div>
          <CommunitySourceQueue serverId={serverId} onImported={async () => {
            const list = await loadMembers(serverId);
            if (list) setMembers(list);
            else setAccess("denied");
          }} />
        </>)}
      </div>
    </main>
  );
}

async function loadMembers(serverId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/servers/${encodeURIComponent(serverId)}/community-members`, {
    credentials: "include", cache: "no-store", signal,
  });
  if ([401, 403, 404].includes(response.status)) return null;
  const payload = await response.json() as { ok?: boolean; members?: ManagedMember[] };
  if (!response.ok || !payload.ok || !Array.isArray(payload.members)) throw new Error("Could not load members");
  return payload.members;
}

function Notice({ text }: { text: string }) { return <div className="rounded-md border border-white/10 bg-white/[0.03] p-5 text-sm font-semibold text-zinc-300">{text}</div>; }
