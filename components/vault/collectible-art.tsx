"use client";

import { hasRewardModel, RewardModel } from "./reward-reveal";
import { ArtMotion } from "./art-motion";
import { SupplyArt } from "./supply-art";
import { FieldArt } from "@/components/store/field-art";
import { fieldFromVault, firstEditionArt } from "@/lib/store-field-series";
import { Crown, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, type CSSProperties } from "react";
import type { VaultCatalogItem, VaultEffect } from "@/lib/vault";
import styles from "./vault-cabinet.module.css";

const EFFECT_COLOURS: Record<VaultEffect, string> = {
  none: "#bc9bda", void: "#b48bff", ember: "#f0a76b", toxic: "#9cdb83",
  frost: "#8cdef0", signal: "#b4a1ff", gold: "#e5c683",
};

export function collectibleStyle(item: VaultCatalogItem): CSSProperties {
  return { "--item-glow": EFFECT_COLOURS[item.effect] } as CSSProperties;
}

export function CollectibleArt({ item, motion = false, preview = true }: { item: VaultCatalogItem; motion?: boolean; preview?: boolean }) {
  if (item.id.startsWith("login-") || item.id.startsWith("supply-") || item.id.startsWith("dzn-case-")) return <SupplyArt item={item} motion={motion} />;
  const design = item.id === `supporter:${firstEditionArt.key}` ? firstEditionArt : fieldFromVault(item.id);
  if (design) return <span className="dzn-field-vault"><FieldArt design={design} motion={motion} preview={preview} /></span>;
  const index = item.artIndex;
  /** Only curated, packaged artwork may become a CSS URL. Catalog metadata never accepts external artwork URLs. */
  const directArtwork = item.artUrl?.match(/^\/(?:vault|store\/cards)\//) ? item.artUrl : null;
  return (
    <>
      {directArtwork ? (
        <div aria-hidden="true" className={`${styles.art} ${item.kind === "scene" ? styles.sceneArt : ""}`} style={{ backgroundImage: `url(${directArtwork})`, backgroundPosition: "center", backgroundSize: item.kind === "scene" ? "cover" : "contain" }}>
          {item.kind === "scene" && motion ? <span className={styles.scenePortalMotion}>
            <span className={styles.sceneGalaxySpin} />
            <ArtMotion scene="portal"/>
          </span> : null}
        </div>
      ) : index !== null && Number.isInteger(index) && index >= 0 && index < 6 ? (
        <div aria-hidden="true" className={styles.art} style={{
          backgroundImage: "url('/vault/dzn-atlas.webp')",
          backgroundPosition: `${(index % 3) * 50}% ${Math.floor(index / 3) * 100}%`,
        }} />
      ) : (
        <div aria-hidden="true" className={styles.artFallback}><Crown /><span>DZN<br />SUPPORTER</span></div>
      )}
      {motion && item.kind !== "scene" && item.effect !== "none" ? <><div aria-hidden="true" className={styles.mist} /><div aria-hidden="true" className={styles.shine} /></> : null}
    </>
  );
}

export function CollectibleHero({ item, motion = false, revealing = false }: { item: VaultCatalogItem; motion?: boolean; revealing?: boolean }) {
  if (revealing && hasRewardModel(item)) {
    return <div className={styles.displayBay} style={collectibleStyle(item)}>
      <div className={styles.spinModel}><RewardModel item={item} motion={motion} /></div>
    </div>;
  }
  return (
    <div className={styles.displayBay} style={collectibleStyle(item)}>
      <div className={`${styles.heroCard} ${revealing && motion ? styles.revealing : ""}`}>
        <CollectibleArt item={item} motion={motion} preview={false} />
        {!fieldFromVault(item.id) && <div className={styles.cardCaption}><span>{item.edition}</span><strong>{item.name}</strong></div>}
      </div>
    </div>
  );
}

export function VaultInspector({ item, motion, onClose }: { item: VaultCatalogItem | null; motion: boolean; onClose: () => void }) {
  return item ? <OpenVaultInspector key={item.id} item={item} motion={motion} onClose={onClose} /> : null;
}

function OpenVaultInspector({ item, motion, onClose }: { item: VaultCatalogItem; motion: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node.showModal();
    closeButton.current?.focus();
    return () => {
      node.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [item]);

  return (
    <dialog ref={dialog} className={`${styles.dialog} ${!motion ? styles.motionOff : ""}`} aria-labelledby="vault-inspector-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className={styles.dialogHeader}>
        <h2 id="vault-inspector-title">Inspect {item.name}</h2>
        <button ref={closeButton} className={styles.button} type="button" onClick={onClose}><X aria-hidden="true" />Close</button>
      </header>
      <div className={styles.stage} style={collectibleStyle(item)}>
        <CollectibleHero item={item} motion={motion} revealing />
        <div className={styles.inspection}>
          <p className={styles.eyebrow}>{item.rarity} / {item.kind}</p>
          <h2>{item.name}</h2>
          <p className={styles.description}>{item.description}</p>
          <p className={styles.provenance}><span><ShieldCheck aria-hidden="true" />{item.edition}</span></p>
          {item.availability === "preview" ? <p className={styles.notice}>Design preview. This edition is not available to buy or claim.</p> : null}
        </div>
      </div>
    </dialog>
  );
}
