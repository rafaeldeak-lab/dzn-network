"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { ArrowLeft, PackageOpen } from "lucide-react";
import { crateTiers, type CrateTier } from "@/lib/crate-editions";
import { sampleCrate, tryReward } from "@/lib/fitting-room";
import type { Survivor } from "@/lib/survivor";
import { supplyCases, type SupplyCase } from "@/lib/vault-supplies";
import type { VaultCatalogItem } from "@/lib/vault";
import { SupplyArt, supplyStyle } from "./supply-art";
import { CaseModel } from "./supply-room";
import { useVaultMotion } from "./use-vault-motion";

// Deliberately receives no account, payment or claim callbacks.
export function TestCrates({ onBack, onFit }: { onBack: () => void; onFit: (kit: Survivor<string>) => void }) {
  const motion = useVaultMotion();
  const [box, setBox] = useState<SupplyCase | CrateTier>(supplyCases[0]);
  const [won, setWon] = useState<VaultCatalogItem[]>([]);
  const [opening, setOpening] = useState(false);
  const tier = "key" in box;
  const style = tier ? { "--case": box.colour, "--chest": `url("/vault/caches/${box.art}-v1.png")` } as CSSProperties : supplyStyle(box);
  useEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => setOpening(false), motion ? 2340 : 0);
    return () => clearTimeout(timer);
  }, [opening, motion]);
  const revealed = !opening && won.length > 0;
  return <section aria-label="Owner test crates" className="dzn-crates" style={style}
    data-stage={opening ? "opening" : revealed ? "revealed" : "browse"} data-motion={motion}>
    <div className="case-toolbar">
      <div><small>DZN / OWNER PREVIEW</small><h2>Test crates</h2></div>
      <button onClick={onBack}><ArrowLeft size={14} />Back to test kit</button>
    </div>
    <p className="case-policy">Unlimited practice openings. No charges, daily claims or permanent rewards. Each opening starts with the full pool.</p>
    <div className="case-picker">
      {[...supplyCases, ...crateTiers].map(choice => <button key={choice.id} aria-pressed={choice === box}
        disabled={opening} onClick={() => { setBox(choice); setWon([]); }}>{choice.name}</button>)}
    </div>
    <div className="case-stage" aria-live="polite">
      <div className="case-line"><small>{box.name}</small><small>Test only</small></div>
      {revealed ? <>
        <h3>Try a reward on a matching kit</h3>
        <div className="case-won" data-count={won.length}>
          {won.map((item, index) => <button key={item.id} data-rarity={item.rarity}
            style={{ "--delay": index * .28 + "s" } as CSSProperties} onClick={() => onFit(tryReward(item))}>
            <small>{item.kind}</small>
            <span className="case-visual"><SupplyArt item={item} motion={motion} /></span>
            <strong>{item.name}</strong><span>Try on</span>
          </button>)}
        </div>
      </> : <>
        <CaseModel opening={opening} tier={tier} />
        <h3>{opening ? "Breaking the seal" : box.name}</h3>
        <p>{box.id === "mythic" ? "Three test rewards with a 50% chance of a fourth." : "Three different test rewards."}</p>
      </>}
      <button className="case-primary" disabled={opening} onClick={() => {
        setWon(sampleCrate(box));
        setOpening(motion);
      }}><PackageOpen size={18}/>{opening ? "Opening…" : revealed ? "Open another" : "Open test crate"}</button>
    </div>
  </section>;
}
