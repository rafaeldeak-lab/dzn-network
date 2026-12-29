"use client";

import { useEffect, useState } from "react";
import { BadgeCheck, ChevronRight, Gamepad2 } from "lucide-react";
import type { LinkSummary } from "@/lib/player-link-status";
import { ShareHandle } from "./share-handle";

const game = "/player/profile#game-account";
const fair = "/player/fair-play";
function nextStep(info: LinkSummary) {
  const { verification, state, mismatch } = info;
  if (verification === "review") return ["Fair Play review in progress", "Check review", fair + "#cases"];
  if (verification === "verified") return ["DayZ verified · Stats linked", "View linked servers", game];
  if (state === "required") return ["DayZ name needed", "Save main name", "/player/main-account"];
  if (mismatch) return ["Saved name differs from your confirmed PSN", "Check name", "/player/main-account"];
  if (verification === "expired") return [state === "linked" ? "Stats linked · PSN check expired" : "PSN check expired", "Recheck PSN", fair + "#psn"];
  if (info.waiting) return ["PlayStation confirmed · Waiting for server activity", "View automatic link", game];
  if (state === "pending") return ["Game link pending review", "View request", game];
  if (state === "linked") return ["Stats linked · Fair Play incomplete", "Check Fair Play", fair];
  if (verification === "confirmed") return ["PlayStation confirmed · Stats not linked", "Match server stats", game];
  if (state === "exempt") return ["Game verification is optional for browsing", "Game account", game];
  return ["DayZ name saved · Stats not linked", "Choose your server", game];
}

export function PlayerLinkStatus({ share, inGame }: {share?: boolean; inGame?: boolean}) {
  const [info, setInfo] = useState<LinkSummary | null>();
  const [attempt, refresh] = useState(0);
  useEffect(() => {
    let seq = 0;
    const controller = new AbortController();
    async function load() {
      const id = ++seq;
      try {
        const response = await fetch("/api/player/main-account?summary=1", { cache:"no-store", signal:controller.signal });
        const data = await response.json();
        if (!response.ok || !data?.ok || !data.verification) throw Error();
        if (!controller.signal.aborted && seq === id) setInfo(data);
      } catch { if (!controller.signal.aborted && seq === id) setInfo(null); }
    }
    function update() { if (!document.hidden) void load(); }
    void load();
    document.addEventListener("visibilitychange", update);
    window.addEventListener("dzn:game-link", update);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("dzn:game-link", update);
    };
  }, [attempt]);
  const [status, label, href] = info ? nextStep(info) : [];
  return <section aria-label="Your account status" className="my-2 grid min-w-0 gap-2 rounded-xl border border-cyan-200/15 bg-[#08121efa] px-4 py-2 text-sm text-slate-100">
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
      {!share && inGame === undefined && <span className="inline-flex items-center gap-2 font-bold text-emerald-200"><BadgeCheck size={16}/>Discord signed in</span>}
      <span role="status" className="inline-flex min-w-0 flex-1 basis-48 items-center gap-2 font-semibold">
        <Gamepad2 className="shrink-0 text-cyan-200" size={17}/>
        {info ? status : info === null ? "Game status unavailable" : "Checking game status…"}
      </span>
      {info === null ? <button type="button" className="min-h-11 text-cyan-200" onClick={() => refresh(n => n+1)}>Retry</button>
        : href && !(inGame && href === game) && <a href={href} className="inline-flex min-h-11 items-center gap-1 font-bold text-cyan-200 hover:underline">{label}<ChevronRight size={16}/></a>}
    </div>
    {share && <ShareHandle />}
  </section>;
}
