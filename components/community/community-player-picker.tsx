"use client";

import { Check, ChevronDown, ChevronLeft, ChevronRight, Gamepad2, Loader2, Search, UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

type Player = { handle: string; display_name: string | null; gamertags: string | null; saved: boolean };
type Results = { players: Player[]; more: boolean };

export function CommunityPlayerPicker({ serverId, disabled, handle, onChange }: {
  serverId: string;
  disabled: boolean;
  handle: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [manual, setManual] = useState(false);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Player | null>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return <div ref={root} className="mt-4 min-w-0" onKeyDown={event => {
    if (event.key === "Escape" && open) { event.preventDefault(); close(); }
  }}>
    <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
      <label htmlFor={id} className="text-xs font-black uppercase text-zinc-300">{manual ? "Public profile handle" : "Player or gamertag"}</label>
      <button type="button" disabled={disabled} className="min-h-10 text-xs font-bold text-cyan-200 underline underline-offset-4" onClick={() => {
        setOpen(false);
        setManual(!manual);
        setSelected(null);
        onChange("");
      }}>{manual ? "Choose from list" : "Enter handle"}</button>
    </div>
    {manual ? (
      <input id={id} disabled={disabled} value={handle} onChange={event => onChange(event.target.value)} maxLength={49} autoCapitalize="none" spellCheck={false} placeholder="@player-handle" className="min-h-12 w-full rounded-lg border border-white/15 bg-black/30 px-3 text-base text-white focus:border-cyan-300" />
    ) : <>
      <button type="button" id={id} ref={trigger} disabled={disabled} aria-expanded={open} aria-controls={open ? id + "-players" : undefined}
        className="flex min-h-12 w-full items-center gap-2 rounded-lg border border-cyan-300/30 bg-cyan-300/[.06] px-3 py-2 text-left text-sm text-white hover:border-cyan-200 focus-visible:outline-cyan-200"
        onClick={() => setOpen(!open)} onKeyDown={event => {
          if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); }
        }}>
        {selected ? <PlayerLabel player={selected} /> : <><Search size={17} className="text-cyan-200" /><span className="flex-1 font-semibold">Choose a player</span></>}
        <ChevronDown size={17} className={open ? "shrink-0 rotate-180 text-cyan-200" : "shrink-0 text-cyan-200"} />
      </button>
      {open && <PlayerResults id={id + "-players"} serverId={serverId} selected={handle} choose={player => {
        setSelected(player);
        onChange("@" + player.handle);
        close();
      }} />}
    </>}
  </div>;
}

function PlayerLabel({ player }: { player: Player }) {
  const Icon = player.gamertags ? Gamepad2 : UserRound;
  const name = player.gamertags || player.display_name;
  return <>
    <Icon size={17} aria-hidden="true" className={player.gamertags ? "shrink-0 text-cyan-200" : "shrink-0 text-violet-300"} />
    <span className="min-w-0 flex-1 break-words text-left normal-case">
      <strong className="block text-sm">{name || "@" + player.handle}</strong>
      {name && <span className="block text-xs text-slate-300">@{player.handle}</span>}
    </span>
  </>;
}

function PlayerResults({ serverId, id, selected, choose }: {
  serverId: string; id: string; selected: string; choose: (player: Player) => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Results | "error" | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => { search.current?.focus(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ picker: "1", q: query.trim(), page: String(page) });
        const response = await fetch(`/api/servers/${encodeURIComponent(serverId)}/community-members?${params}`, {
          signal: controller.signal, credentials: "include", cache: "no-store",
        });
        const payload = await response.json() as Results & { ok?: boolean };
        if (!response.ok || !payload.ok || !Array.isArray(payload.players)) throw new Error();
        if (!controller.signal.aborted) setResult(payload);
      } catch { if (!controller.signal.aborted) setResult("error"); }
    }, query ? 200 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [serverId, query, page, attempt]);

  function showPage(next: number) {
    setResult(null);
    setPage(next);
    search.current?.focus({ preventScroll: true });
  }

  return <div id={id} className="mt-1 overflow-hidden rounded-lg border border-cyan-300/25 bg-[#060d19] shadow-lg" onKeyDown={event => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ?? []);
    event.preventDefault();
    const index = buttons.findIndex(item => item === event.target);
    const next = index + (event.key === "ArrowDown" ? 1 : -1);
    if (next < 0) search.current?.focus();
    else buttons[next]?.focus();
  }}>
    <div className="p-2">
      <input ref={search} aria-label="Search players" type="search" value={query} maxLength={64} autoComplete="off" spellCheck={false}
        className="min-h-11 w-full rounded-md border border-white/15 bg-white/5 px-3 text-base text-white placeholder:text-slate-400 focus:border-cyan-200"
        placeholder="Gamertag, name or @handle" onChange={event => {
          setQuery(event.target.value);
          setPage(0);
          setResult(null);
        }} onKeyDown={event => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          const only = result && result !== "error" && !result.more && result.players.length === 1 && result.players[0];
          if (only && !only.saved) choose(only);
          else list.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
        }} />
      <p className="px-1 pt-2 text-xs leading-5 text-slate-300">Public DZN profiles. Linked gamertags on this server appear first.</p>
    </div>
    <div role="status" className="px-3 text-sm text-slate-300">
      {!result ? <span className="flex items-center gap-2 py-3"><Loader2 size={16} className="animate-spin motion-reduce:animate-none" /> Loading players…</span>
        : result === "error" ? <div className="py-2">Couldn’t load players. <button type="button" className="min-h-10 text-cyan-200 underline" onClick={() => { setResult(null); setAttempt(value => value + 1); }}>Try again</button></div>
        : !result.players.length ? <p className="py-3">{query ? "No matches. Check the spelling or try a public @handle." : "No public profiles yet. Players can enable Public profile in Privacy & Sharing."}</p>
        : <span className="sr-only">{result.players.length} players on this page</span>}
    </div>
    {result && result !== "error" && <>
      <div ref={list} role="group" aria-label="Player results" className="max-h-56 overflow-y-auto overscroll-contain">
        {result.players.map(player => <button key={player.handle} type="button" disabled={player.saved} onClick={() => choose(player)}
          className="flex min-h-12 w-full items-center gap-2 border-t border-white/10 px-3 py-2 text-white hover:bg-violet-400/10 focus-visible:bg-violet-400/20 focus-visible:outline-offset-[-2px] disabled:cursor-default disabled:opacity-60">
          <PlayerLabel player={player} />
          {player.saved ? <span className="text-xs">Saved</span> : selected === "@" + player.handle ? <Check size={15} aria-label="Selected" /> : null}
        </button>)}
      </div>
      {(page > 0 || result.more) && <div className="flex items-center justify-between border-t border-white/10 px-2 text-xs font-bold text-cyan-200">
        <button type="button" disabled={!page} onClick={() => showPage(page - 1)} className="flex min-h-11 items-center disabled:opacity-40"><ChevronLeft size={15} /> Prev</button>
        <span className="text-slate-300">Page {page + 1}</span>
        <button type="button" disabled={!result.more} onClick={() => showPage(page + 1)} className="flex min-h-11 items-center disabled:opacity-40">Next <ChevronRight size={15} /></button>
      </div>}
    </>}
  </div>;
}
