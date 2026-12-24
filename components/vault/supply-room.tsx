"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft, Check, ChevronRight, PackageOpen, RotateCcw, Scan, ShieldCheck } from "lucide-react";
import { casePool, supplies, supplyCaseFor, supplyCases, type SupplyCase, type SupplyHistory } from "@/lib/vault-supplies";
import type { VaultCabinetResponse, VaultCatalogItem } from "@/lib/vault";
import { StreakCalendar, claimedToday } from "./login-streak";
import { TierRoom } from "./tier-room";
import { SupplyArt, supplyStyle } from "./supply-art";

type Props = {
  data: VaultCabinetResponse;
  motion: boolean;
  busy: boolean;
  onOpen: (id: string, day: string) => Promise<SupplyHistory | undefined>;
  onRefresh: () => Promise<void>;
  onInspect: (item: VaultCatalogItem) => void;
  onVault: () => void;
};

function CaseModel({ opening }: { opening: boolean }) {
  return <div className="dzn-case-model" aria-hidden="true">
    <div className="dzn-case-orbit" />
    <div className="dzn-case-scan" />
    <div className="dzn-case-body">
      <span className="dzn-supply-render case-base" />
      <span className="case-light" />
      <span className="dzn-supply-render case-lid" />
    </div>
    {opening && Array.from({ length: 40 }, (_, i) => {
      const angle = i * 2.4, distance = 95 + (i % 9) * 19;
      return <i key={i} style={{ "--dx": Math.cos(angle) * distance + "px",
        "--dy": Math.sin(angle) * distance - 60 + "px", "--lag": (i % 7) * 34 + "ms" } as CSSProperties} />;
    })}
  </div>;
}

export function SupplyRoom({ data, motion, busy, onOpen, onRefresh, onInspect, onVault }: Props) {
  const state = data.supply;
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
  const [skip, setSkip] = useState(false);
  const [stale, setStale] = useState(false);
  const scene = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const day = state?.day;
  useEffect(() => {
    if (stage !== "opening") return;
    const timer = setTimeout(() => setStage("revealed"), motion && !skip ? 2340 : 0);
    return () => clearTimeout(timer);
  }, [stage, motion, skip]);
  useEffect(() => {
    if (!day) return;
    const timer = setTimeout(() => setStale(true), Math.max(1000, Date.parse(day + "T00:00:00Z") + 86401000 - Date.now()));
    return () => clearTimeout(timer);
  }, [day]);
  if (tiers) return <TierRoom initial={tiers - 1} data={data} motion={motion} onBack={() => setTiers(0)} onInspect={onInspect} onRefresh={onRefresh} />;
  if (!state) return <p role="status">Opening data is unavailable. Refresh your Vault to try again.</p>;
  const today = state.history.find(entry => entry.day === state.day);
  const pool = casePool(box);
  const remaining = pool.filter(item => !state.collected.includes(item.id)).length;
  const available = remaining >= 3;
  const opening = stage === "opening" || stage === "pending";
  const revealed = stage === "revealed";
  const won = (result?.items ?? []).flatMap(id => data.items.find(item => item.catalog.id === id)?.catalog ?? []);
  function choose(choice: SupplyCase) {
    setStage("browse"); setBox(choice); setError(""); setSkip(false); setResult(undefined);
  }
  function present(entry: SupplyHistory, replay = true) {
    const source = supplyCaseFor(entry.items[0] ?? "");
    if (!source) { setStage("browse"); setError("The original rewards are no longer available."); return; }
    setBox(source); setResult(entry); setError(""); setSkip(false);
    setStage(motion ? "opening" : "revealed");
    if (replay) scene.current?.scrollIntoView({ block: "nearest" });
  }
  async function open() {
    if (busy || pending.current || opening || !available || !day || today) return;
    pending.current = true;
    setStage("pending"); setError(""); setSkip(false);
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
  return <section className="dzn-crates" id="crates" aria-label="Supply crates" style={supplyStyle(box)} data-stage={stage} data-motion={motion && !skip}>
    <div className="case-toolbar">
      <div><small>DZN / SUPPLY DIVISION</small><h2>Supply crates</h2></div>
      <button onClick={onVault} disabled={opening}><ArrowLeft size={14} />My collection</button>
    </div>
    <div className="case-picker"><button aria-pressed="true" disabled={opening}>Daily · Free</button>
      <button disabled={opening} onClick={() => setTiers(1)}>Origin · £1</button>
      <button disabled={opening} onClick={() => setTiers(2)}>Elite · £2</button>
      <button disabled={opening} onClick={() => setTiers(3)}>Mythic · £3</button>
    </div>
    <div className="case-bay">
      <div className="case-shelf">
        <div className="case-line"><strong>Choose a crate</strong><small>{collected} / {supplies.length}</small></div>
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
          {opening ? <button disabled={stage === "pending"} onClick={() => { setSkip(true); setStage("revealed"); }}>
            {stage === "pending" ? "Confirming…" : "Skip animation"}</button>
            : stale || error ? <button onClick={async () => { await onRefresh(); setStale(false); setError(""); }} disabled={busy}>Refresh Vault</button>
            : data.scope === "server" ? <a className="tier-link" href="/player/cabinet#crates">Open in Player Vault</a>
            : today ? <button className="case-primary" disabled={!today.items.length} onClick={() => present(today)}><RotateCcw size={16}/>Replay today’s opening</button>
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
    <div className="case-policy"><ShieldCheck size={17} /><span>{collected >= supplies.length ? "Daily collection complete." : today ? "Opened today. Next free opening at 00:00 UTC." : "One free crate per account each UTC day in the Player Vault."}
      {" "}Choose one crate for three different cosmetics. No duplicates, trades or gameplay changes.</span></div>
    {data.login && <StreakCalendar login={data.login}/>}
    <div className="case-line"><h3>{box.name} collection</h3><small>{remaining ? (300 / remaining).toFixed(0) + "% per remaining item" : "Set complete"}</small></div>
    <div className="case-pool">
      {pool.map(item => <button key={item.id} onClick={() => onInspect(item)}>
        <span className="case-visual"><SupplyArt item={item} motion={false} /></span>
        <span><small>{data.items.some(owned => owned.catalog.id === item.id) ? "Owned" : state.collected.includes(item.id) ? "Unavailable" : item.rarity}</small><strong>{item.name}</strong></span><Scan size={14}/>
      </button>)}
    </div>
    {state.history.length > 0 && <div className="case-history"><h3>Opening history</h3>
      {state.history.filter(entry => entry.items.length > 0).map(entry =>
        <button key={entry.day} disabled={opening} onClick={() => present(entry)}><RotateCcw size={13}/>{supplyCaseFor(entry.items[0])?.name} · {entry.day}</button>)}</div>}
  </section>;
}
