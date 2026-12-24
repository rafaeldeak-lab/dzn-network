"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { parsePlayer } from "@/lib/player-card";
import s from "./player-matchup.module.css";

type Rival = { handle: string; name: string };
type Page = { players: Rival[]; next: string | null };
export function RivalPicker({ current, choose }: { current?: string | null; choose: (id: string) => void }) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState("");
  const [page, setPage] = useState<Page>({ players: [], next: null });
  const [status, setStatus] = useState("");
  const [active, setActive] = useState(-1);
  const [error, setError] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const query = value.includes("/") ? parsePlayer(value) ?? "" : value.trim().slice(0,80);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, after: cursor });
        const response = await fetch("/api/player/rivals?" + params, { credentials: "include", cache: "no-store", signal: abort.signal });
        if (abort.signal.aborted) return;
        if (!response.ok) {
          setStatus(response.status === 401 ? "Sign in to browse players, or paste a public link." : "Search unavailable. You can still paste a public link.");
          return;
        }
        const data: Page = await response.json();
        if (abort.signal.aborted) return;
        const fresh = data.players.filter(item => item.handle !== current);
        setPage(prior => ({ players: cursor ? [...prior.players, ...fresh] : fresh, next: data.next }));
        setStatus(!cursor && !fresh.length && !data.next ? query ? "No matches. Try fewer letters." : "No other players have shared a public profile yet." : "");
      } catch {
        if (!abort.signal.aborted) setStatus("Search unavailable. Try a public profile link.");
      }
    }, query && !cursor ? 220 : 0);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [open, query, value, cursor, current]);
  function search(term: string) {
    setValue(term); setError(""); setOpen(true); setCursor(""); setActive(-1);
    setPage({ players: [], next: null }); setStatus("Looking up players…");
  }
  function select(id: string) {
    if (id === current) return setError("Choose a different handle.");
    setOpen(false); choose(id);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const pick = page.players[active] ?? (query && !value.includes("/") && !value.trim().startsWith("@") && !page.next && page.players.length === 1 ? page.players[0] : null);
    if (pick && open) return select(pick.handle);
    const handle = parsePlayer(value);
    if (!handle) { field.current?.focus(); return setError("Select a player or paste a public profile link."); }
    select(handle);
  }
  return <form onSubmit={submit} onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); setActive(-1); }
  }}>
    <label htmlFor="rival">Find a player or paste a profile link</label>
    <div>
      <input id="rival" role="combobox" aria-expanded={open} aria-controls="rival-choices" aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? "rival-" + active : undefined} ref={field} autoComplete="off"
        name="handle" maxLength={512} autoCapitalize="none" spellCheck={false} placeholder="Name or @handle"
        value={value} onFocus={() => { if (!open) search(value); }} onChange={e => search(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Escape") { setOpen(false); setActive(-1); }
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          if (!open) { search(value); return; }
          if (!page.players.length) return;
          const i = Math.min(page.players.length - 1, Math.max(0, active + (e.key === "ArrowDown" ? 1 : -1)));
          setActive(i); list.current?.children[i]?.scrollIntoView({ block: "nearest" });
        }}/>
      <button type="button" aria-label="Browse players" aria-expanded={open} onMouseDown={e => e.preventDefault()}
        onClick={() => { if (open) { setOpen(false); setActive(-1); } else { search(value); field.current?.focus(); } }}><ChevronDown size={16}/></button>
      <button type="submit">{current !== undefined ? "Compare" : "View card"}<ChevronRight size={16}/></button>
    </div>
    {open && <>
      <ul role="listbox" aria-label="Linked public players" id="rival-choices" ref={list} className={s.rivals}>
        {page.players.map((item, i) => <li key={item.handle} id={"rival-" + i} role="option" aria-selected={active === i}
          onMouseDown={e => e.preventDefault()} onClick={() => select(item.handle)}>
          <b>{item.name}</b><span>@{item.handle}</span>
        </li>)}
      </ul>
      {status && <p role="status">{status}</p>}
      {page.next && <button type="button" disabled={!!status} onMouseDown={e => e.preventDefault()} onClick={() => { setCursor(page.next!); setStatus("Loading more…"); field.current?.focus(); }}>More players</button>}
    </>}
    {error && <p role="alert">{error}</p>}
  </form>;
}
