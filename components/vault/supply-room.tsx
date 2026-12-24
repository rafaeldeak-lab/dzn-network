"use client";

import { CurrencyNote, useLocalPrices } from "../billing/local-price";

import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft, Check, ChevronRight, History, PackageOpen, Scan, ShieldCheck, Timer } from "lucide-react";
import { casePool, supplies, supplyCaseFor, supplyCases, type SupplyCase, type SupplyHistory } from "@/lib/vault-supplies";
import type { VaultCabinetResponse, VaultCatalogItem } from "@/lib/vault";
import { StreakCalendar, claimedToday } from "./login-streak";
import { crateTiers } from "@/lib/crate-editions";
import { TierRoom } from "./tier-room";
import { SupplyArt, supplyStyle } from "./supply-art";

type Props = {
  data: VaultCabinetResponse;
  resetAt: number;
  motion: boolean;
  busy: boolean;
  onOpen: (id: string, day: string) => Promise<SupplyHistory | undefined>;
  onRefresh: (dailyReset?: boolean) => Promise<void>;
  onInspect: (item: VaultCatalogItem) => void;
  onVault: () => void;
  onTest?: () => void;
};

export function CaseModel({ opening, tier = false }: { opening: boolean; tier?: boolean }) {
  const surface = tier ? "tier-case" : "dzn-supply-render";
  return <div className={tier ? "dzn-case-model tier-model" : "dzn-case-model"} aria-hidden="true">
    <div className="dzn-case-scan" />
    <div className="dzn-case-body">
      <span className={surface + " case-base"} />
      <span className="case-light" />
      <span className={surface + " case-lid"} />
    </div>
    {opening && Array.from({ length: 40 }, (_, i) => {
      const angle = i * 2.4, distance = 95 + (i % 9) * 19;
      return <i key={i} style={{ "--dx": Math.cos(angle) * distance + "px",
        "--dy": Math.sin(angle) * distance - 60 + "px", "--lag": (i % 7) * 34 + "ms" } as CSSProperties} />;
    })}
  </div>;
}

function DailyClock({ resetAt, claimed, busy, onReset }: {
  resetAt: number; claimed: boolean; busy: boolean; onReset: () => void;
}) {
  const [seconds, setSeconds] = useState<number | null>(null);
  const refreshed = useRef(false);
  const refresh = useEffectEvent(onReset);
  useEffect(() => {
    let timer = 0;
    function tick() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const ms = resetAt - Date.now();
      const left = Math.max(0, Math.ceil(ms / 1000));
      setSeconds(left);
      if (!left) {
        if (!busy && !refreshed.current) {
          refreshed.current = true;
          refresh();
        }
        return;
      }
      // Use the absolute deadline so delayed frames and suspended tabs can't accumulate drift.
      timer = window.setTimeout(tick, claimed ? (ms % 1000 || 1000) : ms);
    }
    timer = window.setTimeout(tick, 0);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [resetAt, claimed, busy]);
  const units = seconds === null ? ["––","––","––"] :
    [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(value => String(value).padStart(2, "0"));
  return <div className="case-clock" data-ready={!claimed && seconds !== 0}>
    <div className="case-clock-label">
      {claimed ? <Timer size={22} aria-hidden="true"/> : <PackageOpen size={22} aria-hidden="true"/>}
      <div><strong>{claimed ? "Next free crate" : "Daily supply"}</strong><small>Reset · 00:00 UTC</small></div>
    </div>
    {seconds === 0 ? <strong role="status">{busy ? "Checking Vault…" : "Refresh to check availability"}</strong>
      : !claimed ? <strong role="status">Free crate ready</strong>
      : <>
        <div className="case-clock-rail" aria-hidden="true"><i style={{width: (100 - (seconds ?? 86400) / 864) + "%"}}/></div>
        <div className="case-clock-time" role="timer" aria-live="off"
          aria-label={`Next free crate in ${units[0]} hours, ${units[1]} minutes and ${units[2]} seconds`}>
          {units.map((value, i) => <span key={i}>{value}<small>{["HRS","MIN","SEC"][i]}</small></span>)}
        </div>
      </>}
  </div>;
}

export function SupplyRoom({ data, resetAt, motion, busy, onOpen, onRefresh, onInspect, onVault, onTest }: Props) {
  const state = data.supply;
  const prices = useLocalPrices();
  const [tiers, setTiers] = useState(0);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("drop")) {
      const frame = requestAnimationFrame(() => setTiers(1));
      return () => cancelAnimationFrame(frame);
    }
  }, []);
  const [box, setBox] = useState<SupplyCase>(() => supplyCases.find(candidate =>
    casePool(candidate).some(item => !state?.collected.includes(item.id))) ?? supplyCases[0]);
  const [stage, setStage] = useState<"browse" | "pending" | "opening" | "revealed">("browse");
  const [result, setResult] = useState<SupplyHistory>();
  const [error, setError] = useState("");
  const [expiredDay, setExpiredDay] = useState("");
  const scene = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const day = state?.day;
  const stale = day === expiredDay;
  useEffect(() => {
    if (stage !== "opening") return;
    const timer = setTimeout(() => setStage("revealed"), motion ? 2340 : 0);
    return () => clearTimeout(timer);
  }, [stage, motion]);
  if (tiers) return <TierRoom initial={tiers - 1} data={data} motion={motion} onBack={() => setTiers(0)} onInspect={onInspect} onRefresh={onRefresh} />;
  if (!state) return <p role="status">Opening data is unavailable. Refresh your Vault to try again.</p>;
  const today = state.history.find(entry => entry.day === state.day);
  const pool = casePool(box);
  const unlocked = pool.filter(item => data.items.some(owned => owned.catalog.id === item.id)
    && !(stage === "opening" && result?.items.includes(item.id)));
  const remaining = pool.filter(item => !state.collected.includes(item.id)).length;
  const available = remaining >= 3;
  const opening = stage === "opening" || stage === "pending";
  const revealed = stage === "revealed";
  const won = (result?.items ?? []).flatMap(id => data.items.find(item => item.catalog.id === id)?.catalog ?? []);
  function choose(choice: SupplyCase) {
    setStage("browse"); setBox(choice); setError(""); setResult(undefined);
  }
  function present(entry: SupplyHistory, replay = true) {
    const source = supplyCaseFor(entry.items[0] ?? "");
    if (!source) { setStage("browse"); setError("The original rewards are no longer available."); return; }
    setBox(source); setResult(entry); setError("");
    setStage(motion ? "opening" : "revealed");
    if (replay) scene.current?.scrollIntoView({ block: "nearest" });
  }
  async function open() {
    if (busy || pending.current || opening || !available || !day || today || stale) return;
    pending.current = true;
    setStage("pending"); setError("");
    try {
      const drop = await onOpen(box.id, day);
      if (!drop) throw new Error("Refresh your Vault to check the result.");
      claimedToday(); present(drop, false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Refresh to recover your last opening.");
      setStage("browse");
    } finally { pending.current = false; }
  }
  const collected = state.collected.length;
  return <section className="dzn-crates" id="crates" aria-label="Supply crates" style={supplyStyle(box)} data-stage={stage} data-motion={motion}>
    <div className="case-toolbar">
      <div><small>DZN / SUPPLY DIVISION</small><h2>Supply crates</h2></div>
      <button onClick={onVault} disabled={opening}><ArrowLeft size={14} />My collection</button>
    </div>
    <div className="case-picker"><button aria-pressed="true" disabled={opening}>Daily · Free</button>
      {crateTiers.map((tier, index) =>
        <button key={tier.id} disabled={opening} onClick={() => setTiers(index + 1)}>{tier.name} · {prices.compact(tier.price)}</button>)}
      {data.scope === "player" && data.ownerFitting && onTest && <button disabled={opening || busy} onClick={onTest}>Test crates</button>}
    </div>
    <CurrencyNote />
    {data.scope === "player" && collected < supplies.length && <DailyClock key={state.day}
      resetAt={resetAt} claimed={!!today} busy={busy || opening}
      onReset={() => { setExpiredDay(state.day); setError(""); void onRefresh(true); }} />}
    <div className="case-bay">
      <div className="case-shelf">
        <div className="case-line"><strong>Choose a crate</strong></div>
        {supplyCases.map((choice, i) => <button key={choice.id} style={supplyStyle(choice)}
          aria-pressed={box === choice} disabled={opening} onClick={() => choose(choice)}>
          <span className="dzn-supply-render" />
          <span><small>0{i + 1} / {choice.sector}</small><strong>{choice.name}</strong></span>
          {casePool(choice).every(item => state.collected.includes(item.id)) ? <Check size={16} /> : <ChevronRight size={16} />}
        </button>)}
      </div>
      <div className="case-stage" ref={scene} aria-live="polite">
        <div className="case-line"><small>{box.sector} / {box.name}</small><small>{revealed ? result?.day : "Series 01"}</small></div>
        {!revealed ? <>
          <CaseModel opening={stage === "opening"} />
          <h3>{stage === "pending" ? "Checking your Vault…" : opening ? "Breaking the seal" : box.name}</h3>
          <p>{stage === "pending" ? "Waiting for confirmation" : opening ? "Rewards secured in your Vault" : box.story}</p>
          {opening ? <div className="case-opening-space" aria-hidden="true" />
            : stale || error ? <button onClick={async () => { await onRefresh(stale); setError(""); }} disabled={busy}>Refresh Vault</button>
            : data.scope === "server" ? <a className="tier-link" href="/player/cabinet#crates">Open in Player Vault</a>
            : today ? <button className="case-primary" disabled={!today.items.length} onClick={() => present(today)}><History size={16}/>View today’s rewards</button>
            : <button className="case-primary" disabled={busy || !available} onClick={() => void open()}><PackageOpen size={18}/>{available ? "Open free crate" : "Set complete"}</button>}
          {error && <p role="alert">{error}</p>}
        </> : <>
          <h3>{won.length} collectibles unlocked</h3>
          <div className="case-won">
            {won.map((item, index) => <button key={item.id} data-rarity={item.rarity} onClick={() => onInspect(item)} style={{ "--delay": index * .34 + "s" } as CSSProperties}>
              <small>{item.rarity}</small><span className="case-visual"><SupplyArt item={item} motion={motion} /></span>
              <strong>{item.name}</strong><span>{item.kind}</span>
            </button>)}
          </div>
          <p>Saved in {data.displayName}’s {data.scope === "player" ? "Player" : "Server"} Vault. Select a reward to inspect it.</p>
          <div className="case-actions"><button onClick={() => choose(box)}>Back to crates</button>
            <button className="case-primary" onClick={onVault}>View collection <ChevronRight size={15}/></button></div>
        </>}
      </div>
    </div>
    <div className="case-policy"><ShieldCheck size={17} /><span>{collected >= supplies.length ? "Daily collection complete." : today ? "Today’s free crate is in your Vault." : "One free crate per account each UTC day in the Player Vault."}
      {" "}Choose one crate for three different cosmetics. No duplicates, trades or gameplay changes.</span></div>
    {data.login && <StreakCalendar login={data.login}/>}
    <div className="case-line"><h3>Your {box.name} rewards</h3><small>{remaining ? (300 / remaining).toFixed(0) + "% per remaining item" : "Set complete"}</small></div>
    {unlocked.length > 0 ? <div className="case-pool">
      {unlocked.map(item => <button key={item.id} onClick={() => onInspect(item)}>
        <span className="case-visual"><SupplyArt item={item} motion={motion} /></span>
        <span><small>{item.rarity} · {item.kind}</small><strong>{item.name}</strong></span><Scan size={14}/>
      </button>)}
    </div> : <div className="case-empty" role="status"><PackageOpen size={20} aria-hidden="true"/>
      Your unlocked {box.name} rewards will appear here.</div>}
    {state.history.length > 0 && <div className="case-history"><h3>Opening history</h3>
      {state.history.filter(entry => entry.items.length > 0).map(entry =>
        <button key={entry.day} disabled={opening} onClick={() => present(entry)}><History size={13}/>{supplyCaseFor(entry.items[0])?.name} · {entry.day}</button>)}</div>}
  </section>;
}
