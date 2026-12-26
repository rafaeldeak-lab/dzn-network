import { useState } from "react";
import { ArrowUpRight, Users, X } from "lucide-react";
import { countries, type MapServer } from "../../lib/server-map";

export function ServerPanel({ rows, title, close, auto }: {
  rows: MapServer[]; title: string; close: () => void; auto: boolean;
}) {
  const [query, setQuery] = useState("");
  const searchable = !auto && rows.length > 4;
  const matches = searchable && query.trim() ? rows.filter(row =>
    [row.name, row.location, row.platform, row.map, row.mode].some(value => value?.toLowerCase().includes(query.trim().toLowerCase())),
  ) : rows;
  return (
    <section className="earth-results" aria-label="Selected servers" data-auto={auto}>
      <header>
        <div>
          <strong>{title}</strong>
          <small>{auto ? "Server spotlight" : rows.length === 1 ? "1 server" : rows.length + " servers"}</small>
        </div>
        <button type="button" aria-label="Close server details" onClick={close}><X size={18} /></button>
      </header>
      <div className="earth-results-list">
        {searchable && <input type="search" placeholder="Search servers" aria-label="Search servers" value={query}
          onChange={event => setQuery(event.target.value)} />}
        {!matches.length && <p role="status">No matching servers</p>}
        {matches.map(row => (
          <a key={row.slug} href={"/servers/profile?slug=" + encodeURIComponent(row.slug)}>
            <strong>{row.name}</strong>
            <div className="earth-tags">
              <span data-state={row.state}>{row.state}</span>
              {row.pro && <b>PRO</b>}
              <span>{row.platform}</span>
              <span>{row.mode}</span>
            </div>
            <div className="earth-detail">{row.map} · {row.location || "Location unconfirmed"}{countries.some(c => c.name === row.location && c.name !== "Singapore") && " (approx.)"}</div>
            <div className="earth-open">
              <span><Users size={13} />{row.players === null ? "Players unknown" : row.players + (row.capacity ? "/" + row.capacity : "")}</span>
              View server <ArrowUpRight size={15} />
            </div>
          </a>
        ))}
      </div>
    </section>
  );
}
