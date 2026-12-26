import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Crown, Search, Users, X } from "lucide-react";
import { locations, placeLabel } from "../../lib/server-map";
import { SERVER_MODES } from "../../lib/server-modes";
import { MAP_PAGE_SIZE, mapNumber, statusGroup, type Counts, type MapFilter } from "../../lib/server-map-directory";
import { useServerPage } from "./use-server-map";

export type Filters = { state: MapFilter; pro: boolean };
export const initialFilters: Filters = { state: "", pro: false };

function Signal({ state }: { state: Exclude<MapFilter, ""> }) {
  return <i aria-hidden="true" className="earth-signal" data-state={state}>{state === "Unconfirmed" ? "?" : ""}</i>;
}

export function StatusFilters({ counts, filters, change, title }: {
  counts: Counts; filters: Filters; change: (filters: Filters) => void; title: string;
}) {
  const numbers = { Online: counts.online, Offline: counts.offline, Unconfirmed: counts.total - counts.online - counts.offline };
  return (
    <div role="group" aria-label={"Filter " + title + " by status and Pro membership"} className="earth-legend">
      {(["Online", "Offline", "Unconfirmed"] as const).map(state => (
        <button type="button" key={state} aria-pressed={filters.state === state}
          onClick={() => change({ ...filters, state: filters.state === state ? "" : state })}>
          <Signal state={state} />{state} <b>{mapNumber(numbers[state])}</b>
        </button>
      ))}
      <button type="button" aria-pressed={filters.pro} onClick={() => change({ ...filters, pro: !filters.pro })}>
        <Crown aria-hidden /> Pro <b>{mapNumber(counts.pro)}</b>
      </button>
    </div>
  );
}

function PageJump({ page, pages, go }: { page: number; pages: number; go: (page: number) => void }) {
  const [draft, setDraft] = useState(String(page));
  return <label className="earth-jump">Page
    <input aria-label="Jump to page" inputMode="numeric" maxLength={6} value={draft}
      onFocus={event => event.target.select()}
      onChange={event => setDraft(event.target.value.replace(/\D/g, ""))}
      onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
      onBlur={() => {
        const value = Math.min(pages, Math.max(1, Number(draft) || page));
        setDraft(String(value));
        if (value !== page) go(value);
      }} />
    / {mapNumber(pages)}
  </label>;
}

export function ServerPanel({ title, places, counts, close, filters, clear, snapshot, visible, unavailable, lock }: {
  title: string; places: string; counts: Counts; close: () => void; filters: Filters; clear: () => void; snapshot?: number; visible: boolean; unavailable: boolean; lock: () => void;
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("");
  const [platform, setPlatform] = useState("");
  const [cursor, setCursor] = useState({ key: "", page: 1 });
  const [attempt, setAttempt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const city = places && !places.includes(",") ? locations[Number(places)]?.name : null;
  const placeholder = city ? "Search " + city + " servers" : "Search servers";
  useEffect(() => {
    const timeout = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [search]);
  const params = new URLSearchParams({ places, mode, platform, q: query, state: filters.state, pro: filters.pro ? "1" : "0" });
  const key = params.toString();
  if (cursor.key !== key) setCursor({ key, page: 1 });
  const requested = cursor.key === key ? cursor.page : 1;
  const go = (page: number) => setCursor({ key, page });
  const result = useServerPage(key + "&page=" + requested, visible, snapshot && snapshot + attempt);
  const page = result.page ?? requested;
  const total = result.total ?? 0;
  const pages = Math.ceil(total / MAP_PAGE_SIZE);
  const start = (page - 1) * MAP_PAGE_SIZE;
  const rows = result.rows.filter(row => !filters.state || statusGroup(row.state) === filters.state);
  const loading = !result.failed && (result.total === undefined || query !== search.trim());
  useEffect(() => { list.current?.scrollTo(0, 0); }, [key, page]);
  const parts = title.split(" · ");
  return (
    <section className="earth-results" aria-label="Selected servers" data-large={counts.total > 4}
      onFocus={lock} onPointerDown={lock}>
      <header>
        <div>
          <strong>{parts[0]}{parts[1] && <span> · {parts[1]}</span>}</strong>
          <small>{mapNumber(counts.total)} {counts.total === 1 ? "server" : "servers"}</small>
        </div>
        <button type="button" aria-label="Close server details" onClick={close}><X /></button>
      </header>
      <div className="earth-search">
        <label><Search aria-hidden /><input type="search" placeholder={placeholder} aria-label={placeholder}
          maxLength={96} autoComplete="off" value={search} onChange={e => setSearch(e.target.value)} /></label>
        <select aria-label="Platform" value={platform} onChange={e => setPlatform(e.target.value)}>
          <option value="">All platforms</option><option>Xbox</option><option>PSN</option>
        </select>
        <select aria-label="Game mode" value={mode} onChange={e => setMode(e.target.value)}>
          <option value="">All modes</option>
          {SERVER_MODES.map(m => <option key={m.value}>{m.label}</option>)}
        </select>
      </div>
      <div className="earth-results-list" ref={list} aria-busy={loading}>
        {unavailable ? <p role="status">Live data unavailable</p> : result.failed ? <p role="alert">Couldn’t load servers. <button type="button" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>
          : loading ? <p role="status">Finding servers…</p>
          : !rows.length ? <p role="status">No matching servers. <button type="button" onClick={() => {
            setSearch(""); setQuery(""); setMode(""); setPlatform(""); setCursor({ key: "", page: 1 }); clear();
          }}>Clear filters</button></p>
          : rows.map(row => {
            const location = placeLabel(locations.findIndex(p => p.name === row.location));
            const state = statusGroup(row.state);
            return (
              <a key={row.slug} href={"/servers/profile?slug=" + encodeURIComponent(row.slug)}
                title={[row.name, row.map, location].join(" · ")}>
                <div><strong>{row.name}</strong>
                  <span className="earth-status" data-state={state}><Signal state={state} />{row.state}</span>
                </div>
                <div className="earth-info">
                  {row.pro && <b><Crown aria-hidden />PRO</b>}
                  <span>{row.platform} · {row.mode}</span>
                  <span className="earth-pop"><Users aria-hidden /><span className="sr-only">Players </span>
                    {row.players === null ? "—" : row.players + (row.capacity ? "/" + row.capacity : "")}</span>
                </div>
                {!city && <small>{row.map} · {location}</small>}
              </a>
            );
          })}
      </div>
      <div className="earth-pages">
        <span aria-live="polite">{!loading && !result.failed && (total ? mapNumber(start + 1) + "–" +
          mapNumber(start + result.rows.length) + " of " + mapNumber(total) : "0 results")}</span>
        {pages > 1 && <>
          <PageJump key={page} page={page} pages={pages} go={go} />
          <button type="button" disabled={page <= 1} aria-label="Previous page" onClick={() => go(page - 1)}><ChevronLeft /></button>
          <button type="button" disabled={page >= pages} aria-label="Next page" onClick={() => go(page + 1)}><ChevronRight /></button>
        </>}
      </div>
    </section>
  );
}
