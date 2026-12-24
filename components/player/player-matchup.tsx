"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight, Copy, Crosshair, Gamepad2, Palette, ShieldCheck, Swords, Trophy } from "lucide-react";
import { cardStyle, compareScores, defaultCard, displayScore, foilTarget, isTracker, parsePlayer, scores, trackers, type Gameplay, type Tracker } from "@/lib/player-card";
import type { PublicVaultResponse, VaultCabinetResponse } from "@/lib/vault";
import { ownedShowcaseProjection } from "@/components/vault/vault-state";
import { useCardRefresh } from "./card-sync";
import { metrics, SurvivorCard, type PlayerCard } from "./survivor-card";
import s from "./player-matchup.module.css";

type Loaded = PlayerCard & { owned?: number; message?: string };
type Profile = { ok: boolean; handle: string; display_name: string;
  sections: { gameplay_summary: { visible: boolean; totals: Gameplay | null } } };
type Entry = { status: "ready"; player: Loaded } | { status: "guest" | "failed" | "loading" | "hidden" | "empty"; player?: never };

async function loadCard(handle: string | null, signal: AbortSignal): Promise<Entry> {
  if (!handle) {
    const response = await fetch("/api/player/vault?card=1", { credentials: "include", cache: "no-store", signal });
    if (response.status === 401) return { status: "guest" };
    if (!response.ok) return { status: "failed" };
    const data: VaultCabinetResponse = await response.json();
    if (!data.ok || data.scope !== "player" || !data.cardRead) return { status: "failed" };
    const { progress, gameplay, xpVisible } = data.cardRead;
    const { slots, published } = data.showcase;
    return { status: "ready", player: {
      name: data.displayName, mine: true, gameplay, progress,
      handle: data.publicProfileEnabled && data.publicProfilePath ? parsePlayer(data.publicProfilePath) : null,
      style: cardStyle(slots.card ?? defaultCard, progress.earned, data.items),
      showcase: ownedShowcaseProjection(data.items, slots),
      owned: data.purchaseSource === "ready" ? new Set(data.items.map(i => i.catalog.id)).size : undefined,
      message: !data.publicProfileEnabled ? "Your profile is private." : !published ? "Your Vault showcase is private."
        : !slots.card?.share || !xpVisible ? "XP and earned totals are private." : "XP and earned totals are public.",
    } };
  }
  const options: RequestInit = { credentials: "omit", cache: "no-store", signal };
  const base = "/api/public/players/" + encodeURIComponent(handle);
  const [response, vault] = await Promise.all([
    fetch(base, options), fetch(base + "/vault?card=1", options).catch(() => null),
  ]);
  if (!response.ok) return { status: response.status === 404 ? "hidden" : "failed" };
  const data: Profile = await response.json();
  if (!data.ok || data.handle !== handle) return { status: "failed" };
  const body: PublicVaultResponse | null = vault?.ok ? await vault.json().catch(() => null) : null;
  const showcase = body?.ok ? body.showcase : null;
  const summary = data.sections.gameplay_summary;
  const gameplay = summary.visible && summary.totals?.linked_public_servers ? summary.totals : null;
  return { status: "ready", player: {
    name: data.display_name, handle, mine: false, gameplay, progress: showcase?.progress ?? null,
    showcase, style: showcase?.card ?? defaultCard,
    message: !body ? "Vault unavailable." : undefined,
  } };
}

const path = "/survivor-cards";
function link(a?: string | null, b?: string | null, stat?: Tracker) {
  const query = new URLSearchParams();
  if (a) query.set("a", a);
  if (b) query.set("b", b);
  if (stat) query.set("stat", stat);
  return path + (query.size ? "?" + query.toString() : "");
}

export function PlayerMatchup() {
  const params = useSearchParams();
  const a = params.get("a"), b = params.get("b"), filter = params.get("stat");
  const first = a && parsePlayer(a), second = b && parsePlayer(b);
  return <main className={s.shell}>
    <div className={s.wrap}>
      <nav><Link href="/player"><ArrowLeft size={16}/> Player Hub</Link><Link href="/player/cabinet#card"><Palette size={16}/> Edit my card</Link></nav>
      <header><small>DZN NETWORK &nbsp; / &nbsp; FIELD RECORDS</small><h1>Survivor cards</h1></header>
      {(a !== null && !first) || (b !== null && !second) || (first && first === second)
        ? <p role="alert">Choose two different DZN player handles. <Link href={path}>Start again</Link></p>
        : <Match key={params.toString()} a={first} b={second} initial={isTracker(filter) ? filter : null}/>}
    </div>
  </main>;
}

function Match({ a, b, initial }: { a: string | null; b: string | null; initial: Tracker | null }) {
  const [pair, setPair] = useState<[Entry, Entry]>([{ status: "loading" }, { status: "empty" }]);
  const [picked, pick] = useState<Tracker | null>(initial);
  const revision = useCardRefresh();
  const [attempt, retry] = useState(0);
  const [copied, copy] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const read = (id: string | null) => loadCard(id, controller.signal).catch((): Entry => ({ status: "failed" }));
    void Promise.all([read(a), b ? read(b) : { status: "empty" } as const]).then(([one, two]) => {
      if (!controller.signal.aborted) setPair([one, two]);
    });
    return () => controller.abort();
  }, [a, b, attempt, revision]);
  const [one, two] = pair;
  if (one.status === "loading") return <p role="status" className={s.panel}>Reading field records…</p>;
  const left = one.player, right = two.player;
  const same = !!left && !!right && left.handle === right.handle;
  const lead = left ?? right;
  const rival = left && !same ? right : undefined;
  const publicA = left?.handle;
  const suggestions = ["kills", "xp", "earned", "distance", "ratio", "elite"] as const;
  const x = scores(lead?.gameplay ?? null, lead?.progress ?? null);
  const y = scores(rival?.gameplay ?? null, rival?.progress ?? null);
  const enabled = (key: Tracker) => x[key] !== null && (!rival || y[key] !== null);
  const focus = lead?.style.tracker ?? "kills";
  const stat = picked ?? (enabled(focus) ? focus : suggestions.find(enabled) ?? focus);
  const result = rival ? compareScores(x, y, stat) : null;
  const winner = result?.winner === "left" ? lead : result?.winner === "right" ? rival : null;
  const sharePath = publicA ? rival ? link(publicA, rival.handle, stat) : link(null, publicA, stat) : null;
  async function share() {
    if (!sharePath) return;
    const url = window.location.origin + sharePath;
    try { await navigator.clipboard.writeText(url); copy("Public link copied"); }
    catch { copy(url); }
  }
  const failed = pair.some(item => item.status === "failed");
  return <>
    <div className={s.intro}>
      {rival ? <label className={s.pick}>Compare
        <select value={stat} onChange={event => { pick(event.target.value as Tracker); copy(""); }}>
          {metrics.map(metric => <option key={metric} value={metric}>{trackers[metric]}</option>)}
        </select>
      </label> : <p>Compare DayZ stats and earned rewards with another player.</p>}
      {sharePath && <button onClick={() => void share()}><Copy size={15}/>{rival ? "Copy public matchup" : "Copy challenge link"}</button>}
    </div>
    {copied && <p className={s.feedback} role="status">{copied}</p>}
    {failed && <p className={s.notice} role="alert">A card could not load. <button onClick={() => { setPair([{ status: "loading" }, { status: "empty" }]); retry(attempt+1); }}>Try again</button></p>}
    {pair.some(item => item.status === "hidden") && <p className={s.notice} role="alert">That profile is private or unavailable. Try another public handle.</p>}
    {same && <p role="alert" className={s.notice}>That’s your card. Pick a different player to compare.</p>}
    <div className={rival ? s.pair : s.solo}>
      {lead && <SurvivorCard player={lead} stat={stat} leading={winner === lead}/>}
      {rival ? <><span className={s.versus} aria-hidden="true">VS</span>
        <SurvivorCard player={rival} stat={stat} leading={winner === rival}/></> :
        <section className={s.panel}>
          <small><Swords size={16}/> Head to head</small>
          <h2>{lead ? "Choose a rival" : "Find a player"}</h2>
          <Search first={!!left} other={a && left ? a : right?.handle ?? null} current={lead?.handle} stat={picked}/>
          {lead?.mine && <>
            <div className={s.progress}>
              <small><Trophy size={16}/> Your Vault</small>
              <strong>{lead.owned == null ? "Total unavailable" : lead.owned.toLocaleString("en-GB") + " collected"} · {x.earned} earned</strong>
              <progress value={Math.min(x.earned ?? 0, foilTarget)} max={foilTarget} aria-label="Aurora finish progress"/>
              <p>{(x.earned ?? 0) < foilTarget ? foilTarget - (x.earned ?? 0) + " more earned items to unlock Aurora foil." : "Aurora foil unlocked."} <Link href="/player/cabinet#crates">Open crates</Link></p>
            </div>
            {!lead.gameplay && <Link href="/player/profile#game-account"><Gamepad2 size={17}/> Link a game account for DayZ stats</Link>}
          </>}
          {one.status === "guest" && <Link className={s.login} href={"/login?returnTo=" + encodeURIComponent(link(null, b, initial ?? undefined))}>Sign in to use my card <ChevronRight size={16}/></Link>}
          {a && left && <Link href={link(null, a, stat)}>Compare with my card <ChevronRight size={16}/></Link>}
          {lead?.message && <p>{lead.message} {lead.mine && <Link href="/player/profile#profile-settings">Privacy &amp; Sharing</Link>}</p>}
        </section>}
    </div>
    {lead && <>
      <div className={s.outcome} aria-live="polite">
        <Crosshair size={19}/><strong>{trackers[stat]}</strong>
        <span>{rival ? result ? winner ? winner.name + " leads by " + displayScore(stat, result.gap) : "Draw" : "No shared score" : "Choose a stat to feature"}</span>
      </div>
      <div className={s.stats}>
        {metrics.map(key => {
          const high = Math.max(x[key] ?? 0, y[key] ?? 0, 1);
          return <button key={key} aria-pressed={key === stat} onClick={() => { pick(key); copy(""); }}>
            <b>{displayScore(key,x[key])}</b><i><em style={{ width: (x[key] ?? 0) * 100 / high + "%" }}/></i>
            <span>{trackers[key]}</span>
            {rival && <><i><em style={{ width: (y[key] ?? 0) * 100 / high + "%" }}/></i><b>{displayScore(key,y[key])}</b></>}
          </button>;
        })}
      </div>
      {rival && <div className={s.swap}>
        <Link href={link(a)}>Change rival</Link>
        {a && <Link href={link(null, b, stat)}>Use my card</Link>}
        <Link href={path}>My card</Link>
      </div>}
      <p className={s.note}><ShieldCheck size={15}/> Links show public stats only. A dash means hidden or unavailable. This comparison never changes rankings.</p>
      <details className={s.explain}><summary>How the stats work</summary>
        <p>DayZ totals come from linked public servers. K/D is kills divided by deaths, shown after the first death. Longest kill is rounded to the nearest metre. Equal displayed scores tie.</p>
        <p>Games XP comes from verified DZN Games Hub rewards. Each 150 XP adds a level. Games Hub is under maintenance, so your existing XP may be all you see for now.</p>
        <p>Earned items count unique active daily and login rewards. Legendary+ counts Legendary and Mythic items within that set. Purchases and welcome gifts appear only in your private collection total or your chosen loadout.</p>
      </details>
    </>}
    {!lead && a && <Link href={path}>My card</Link>}
  </>;
}

function Search({ first, other, current, stat }: { first: boolean; other: string | null; current?: string | null; stat: Tracker | null }) {
  const router = useRouter();
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = parsePlayer(String(new FormData(event.currentTarget).get("handle") ?? ""));
    if (!id) return setError("Use a public DZN handle or a dayz-network.com/players/ link.");
    if (id === current) return setError("Choose a different handle.");
    router.push(first ? link(other, id, stat ?? undefined) : link(id, other, stat ?? undefined));
  }
  return <form onSubmit={submit}>
    <label htmlFor="rival">Public handle or profile link</label>
    <div><input id="rival" name="handle" required maxLength={512} autoCapitalize="none" spellCheck={false} placeholder="@handle" onChange={() => setError("")}/>
    <button type="submit">{current !== undefined ? "Compare" : "View card"}<ChevronRight size={16}/></button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}
