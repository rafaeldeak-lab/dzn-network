import Link from "next/link";
import { ArrowUpRight, Search } from "lucide-react";
import { useState } from "react";
import type { DznOperationalGlobeNode } from "./dzn-operational-globe";

type MapServer = DznOperationalGlobeNode;

export function filterGlobeServers(nodes: MapServer[], text: string) {
  const search = text.trim().toLowerCase();
  return search ? nodes.filter((node) =>
    [node.display_name || node.name, node.platform, node.location_label, node.country]
      .some((field) => field?.toLowerCase().includes(search)),
  ) : nodes;
}

export function GlobeServerList({ nodes, group, onClear }: {
  nodes: MapServer[];
  group: { region: string; members: MapServer[] } | null;
  onClear: () => void;
}) {
  const [text, setText] = useState("");
  const rows = group?.members ?? nodes;
  const searchable = rows.length > 4;
  const matches = filterGlobeServers(rows, searchable ? text : "");
  if (!nodes.length) return null;
  return (
    <section className="mt-2 min-w-0" aria-label="Public map servers">
      {group ? (
        <div className="mb-1 flex items-center justify-between gap-2 text-xs font-bold text-cyan-100">
          <span aria-live="polite">{group.region} &middot; {rows.length} servers</span>
          <button type="button" onClick={onClear} className="min-h-9 rounded-lg border border-cyan-300/30 px-2 text-white hover:bg-cyan-300/10">
            All locations
          </button>
        </div>
      ) : null}
      {searchable ? (
        <label className="mb-2 flex min-h-10 items-center gap-2 rounded-lg border border-white/15 bg-black/25 px-3 focus-within:border-cyan-300">
          <Search className="h-4 w-4 shrink-0 text-cyan-200" aria-hidden="true" />
          <input type="search" value={text} onChange={(event) => setText(event.target.value)}
            aria-label="Find a map server by name, platform or country" placeholder="Find server, platform or country"
            className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-slate-400" />
        </label>
      ) : null}
      <ul className="grid max-h-48 gap-1 overflow-y-auto overscroll-contain">
        {matches.map((node) => {
          const live = node.active || node.sync_status === "active" || node.status === "active";
          const location = node.location_label || node.region || node.country;
          const label = location && !/awaiting|unknown|metadata/i.test(location) ? location : "Location pending";
          const body = (
            <>
              <span className={live ? "h-2 w-2 shrink-0 rounded-full bg-emerald-300" : "h-2 w-2 shrink-0 rounded-full bg-amber-300"} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <strong className="block text-sm font-bold leading-tight text-white [overflow-wrap:anywhere]">{node.display_name || node.name}</strong>
                <span className="block text-xs text-slate-300">{label} &middot; {live ? "Sync active" : "Sync pending"}</span>
              </span>
              {node.platform ? <span className="rounded border border-cyan-200/20 bg-cyan-200/5 px-1.5 py-0.5 text-[0.65rem] font-bold text-cyan-100">{node.platform}</span> : null}
            </>
          );
          const style = "flex min-h-12 min-w-0 items-center gap-2 rounded-lg border border-white/10 bg-slate-950/50 px-2 py-1.5";
          return (
            <li key={node.slug || node.id} className="min-w-0">
              {node.slug ? (
                <Link href={`/servers/profile?slug=${encodeURIComponent(node.slug)}`} prefetch={false}
                  className={`${style} hover:border-cyan-300/50 hover:bg-cyan-300/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-300`}>
                  {body}<ArrowUpRight className="h-4 w-4 shrink-0 text-cyan-200" aria-hidden="true" />
                </Link>
              ) : <div className={style}>{body}</div>}
            </li>
          );
        })}
      </ul>
      {!matches.length ? <p role="status" className="py-2 text-center text-xs text-slate-300">No matching servers in this view.</p> : null}
    </section>
  );
}
