"use client";

import { VaultBackdrop } from "./server-background";
import { sceneMode, sceneNames } from "@/lib/server-scenes";
import { CardPortrait } from "@/components/player/survivor-card";
import cardStyles from "@/components/player/survivor-card.module.css";
import { starter } from "@/lib/survivor";
import { SurvivorPanel } from "./survivor";
import { ArtMotion } from "./art-motion";
import { VaultInitials } from "./supply-art";
import { FieldBanner } from "@/components/store/field-art";
import { fieldFromVault } from "@/lib/store-field-series";
import { Check, Scan, ShieldCheck } from "lucide-react";
import type { PublicVaultShowcase, VaultCatalogItem, VaultScope } from "@/lib/vault";
import { CollectibleArt, CollectibleHero, collectibleStyle } from "./collectible-art";
import styles from "./vault-cabinet.module.css";

export function VaultShowcaseDisplay({ showcase, displayName, scope, motion, onInspect, server }: {
  server?: { slug?: string | null; mode?: string | null };
  showcase: PublicVaultShowcase;
  displayName: string;
  scope: VaultScope;
  motion: boolean;
  onInspect: (item: VaultCatalogItem) => void;
}) {
  const { hero, supporting, scene } = showcase.slots;
  const theme = fieldFromVault(scene?.id);
  const finish = showcase.card?.finish ?? "glacier";
  const callingCard = fieldFromVault(hero?.id);
  return (
    <>
      {scope === "player" && (showcase.survivor || showcase.card) &&
        <SurvivorPanel outfit={showcase.survivor ?? starter<VaultCatalogItem>()} onInspect={onInspect}>
          <div className={cardStyles.card} data-finish={finish}>
            <CardPortrait name={displayName} caption={showcase.survivor?.showcase === "weapon" ? "Weapon showcase" : "Survivor"} showcase={showcase} finish={finish}/>
          </div>
        </SurvivorPanel>}
      {theme && <FieldBanner design={theme} label={displayName} motion={motion} />}
      {server && !hero && (showcase.serverBackdrop || scene) &&
        <section className={styles.stage} aria-label="Server background">
          <VaultBackdrop server={server} showcase={showcase} />
          <div className={styles.inspection}><p className={styles.eyebrow}>Server background</p>
            <h2>{showcase.serverBackdrop ? sceneNames[sceneMode(server.mode)][showcase.serverBackdrop] : scene?.name}</h2></div>
        </section>}
      {hero ? (
        <section className={styles.stage} data-scene={scene?.effect ?? "none"} style={{ ...collectibleStyle(hero), ...(theme ? { background: `linear-gradient(90deg,#07091290,#070912f2), url("${theme.image}") center 22% / cover` } : {}) }} aria-label="Featured collectible">
          {server && <VaultBackdrop server={server} showcase={showcase} />}
          {theme && <ArtMotion scene={theme.weather}/>}
          <CollectibleHero item={hero} motion={motion} />
          <div className={styles.inspection}>
            {callingCard?.type === "calling_card_pack" && <FieldBanner design={callingCard} label={displayName} motion={motion} />}
            <div className={styles.identity}>
              <VaultInitials name={displayName} items={[showcase.survivor?.showcase === "weapon" ? showcase.survivor.benchFrame : showcase.survivor?.frame, hero, ...supporting]} className={styles.avatar} />
              <div><strong>{displayName}</strong><small>{scope === "server" ? "Server showcase" : "Player showcase"}</small></div>
              <span className={styles.ownedTag}><Check aria-hidden="true" />Owned</span>
            </div>
            <p className={styles.eyebrow}>{hero.rarity} / featured {hero.kind}</p>
            <h2>{hero.name}</h2>
            <p className={styles.description}>{hero.description}</p>
            <p className={styles.provenance}><span><ShieldCheck aria-hidden="true" />{hero.edition}</span></p>
            <div className={styles.actions}><button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => onInspect(hero)}><Scan aria-hidden="true" />Inspect collectible</button></div>
          </div>
        </section>
      ) : null}
      {supporting.some(Boolean) ? <div className={styles.publicSupporting}>
        {supporting.map((item, index) => item ? <article className={styles.item} key={`supporting-${index}`} style={collectibleStyle(item)}>
          <button type="button" className={styles.itemVisual} aria-label={`Inspect ${item.name}`} onClick={() => onInspect(item)}>
            <CollectibleArt item={item} motion={motion} />
            <span className={styles.rarity}>{item.rarity}</span><span className={styles.inspectLabel}><Scan aria-hidden="true" />Inspect</span>
          </button>
          {fieldFromVault(item.id)?.type === "calling_card_pack" && <FieldBanner design={fieldFromVault(item.id)!} label={displayName} motion={motion} />}
          <div className={styles.itemInfo}><h3>{item.name}</h3><p>{item.edition}</p></div>
        </article> : null)}
      </div> : null}
      {scene ? <p className={styles.sceneCaption}>Showcase scene · {scene.name}</p> : null}
    </>
  );
}
