"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, Crosshair, Shield, Sparkles, UserRound } from "lucide-react";
import { HUB_BADGES } from "@/lib/games-hub";
import { cardProgress, cardStyle, defaultCard, displayScore, finishes, foilTarget, scores, trackers,
  type CardPreferences, type CardProgress, type CardStyle, type Finish, type Gameplay, type Tracker } from "@/lib/player-card";
import { gearSlots, starter } from "@/lib/survivor";
import type { PublicVaultShowcase, VaultCabinetResponse, VaultCatalogItem, VaultSlots } from "@/lib/vault";
import { StandingModel } from "@/components/vault/survivor";
import { ownedShowcaseProjection } from "@/components/vault/vault-state";
import { CollectibleArt, VaultInspector } from "@/components/vault/collectible-art";
import s from "./survivor-card.module.css";

export type PlayerCard = {
  name: string; handle: string | null; mine: boolean;
  style: CardStyle; gameplay: Gameplay | null; progress: CardProgress | null;
  showcase: PublicVaultShowcase | null;
};

export const metrics = Object.keys(trackers) as Tracker[];

export function SurvivorCard({ player, stat, leading = false, preview = false }: {
  player: PlayerCard; stat: Tracker; leading?: boolean; preview?: boolean;
}) {
  const [gear, setGear] = useState(false);
  const [inspection, setInspection] = useState<VaultCatalogItem | null>(null);
  const { name, handle, showcase, style, progress, gameplay } = player;
  const outfit = showcase?.survivor ?? starter<VaultCatalogItem>();
  const equipped = [...gearSlots.map(key => outfit[key]), showcase?.slots.hero,
    ...(showcase?.slots.supporting ?? []), showcase?.slots.scene].filter((it): it is VaultCatalogItem => !!it);
  const items = [...new Map(equipped.map(it => [it.id, it])).values()];
  const xp = progress?.xp;
  const badge = xp != null ? HUB_BADGES.findLast(b => b.xp <= xp) : undefined;
  const points = scores(gameplay, progress);
  const survivor = outfit.character?.name ?? (outfit.base === "scout" ? "Forest Scout" : "Coast Ranger");
  return <article className={s.card} data-finish={style.finish} data-lead={leading} aria-label={name + " survivor card"}>
    <div className={s.foil}>
      <div className={s.portrait}>
        <div aria-hidden="true" className={s.figure}><StandingModel outfit={outfit}/></div>
        <div className={s.sparks} aria-hidden="true"/>
        <div className={s.serial}><b>DZN</b><span>{finishes[style.finish]}</span></div>
        <div className={s.accent} aria-hidden="true"/>
        <div className={s.identity}>
          <span>{preview ? "Draft preview" : player.mine ? "Your card" : "@" + handle}</span>
          <h2>{name}</h2>
          <p>{survivor}</p>
        </div>
      </div>
      <div className={s.track} key={stat}>
        <div><span>{trackers[stat]}</span><strong>{displayScore(stat, points[stat])}</strong></div>
        {badge && <i style={{ backgroundPosition: badge.position }} aria-label={badge.name} role="img" title={badge.name}/>}
      </div>
      <div className={s.strip}>
        <span>{badge?.name ?? (xp == null ? "Survivor" : "New recruit")}</span>
        {xp != null && <b>LV {1 + Math.floor(xp / 150)}</b>}
      </div>
    </div>
    {!preview && <div className={s.tools}>
      <button aria-expanded={gear} onClick={() => setGear(!gear)}><ChevronDown size={15}/>Loadout</button>
      {handle && <Link href={"/players/" + handle}><UserRound size={15}/>Profile</Link>}
    </div>}
    {gear && <div className={s.kit}>
      {items.map(item => <button key={item.id} onClick={() => setInspection(item)}>
        <span><CollectibleArt item={item} motion /></span>
        <div>{item.name}<small>{item.rarity} · {item.kind}</small></div>
      </button>)}
      {!items.length && <p>{player.mine ? "Equip gear in My survivor." : "No gear on display."}</p>}
      <VaultInspector item={inspection} motion onClose={() => setInspection(null)}/>
    </div>}
  </article>;
}

export function CardStudio({ data, slots, published, update, onPublish, onSave, disabled, dirty, onOutfit }: {
  data: VaultCabinetResponse; slots: VaultSlots; published: boolean; update: (prefs: CardPreferences) => void;
  onPublish: (value: boolean) => void; onSave: () => void; disabled: boolean; dirty: boolean; onOutfit: () => void;
}) {
  const prefs = slots.card ?? defaultCard;
  const progress = cardProgress(data.items, null);
  const style = cardStyle(prefs, progress.earned);
  const toGo = Math.max(0, foilTarget - progress.earned);
  return <section className={s.studio}>
    <SurvivorCard preview stat="earned" player={{ name: data.displayName, handle: null, mine: true,
      showcase: ownedShowcaseProjection(data.items, slots), gameplay: null, progress, style }}/>
    <div className={s.settings}>
      <small>Player Vault / Card design</small><h2>Make it yours</h2>
      <p>Your survivor, gear and featured items come from this showcase. Preview your finish here, then see your stats on the saved card.</p>
      <fieldset disabled={disabled}>
        <legend>Card finish</legend>
        <div>{(Object.keys(finishes) as Finish[]).map(finish => <button key={finish} data-finish={finish}
          disabled={finish === "aurora" && toGo > 0} aria-pressed={style.finish === finish}
          onClick={() => update({ ...prefs, finish })}><i/>{finishes[finish]}</button>)}</div>
        <p><Sparkles size={15}/> {toGo ? "Earn " + toGo + " more free Vault " + (toGo === 1 ? "item" : "items") + " to unlock Aurora." : "Aurora foil unlocked."}</p>
        <label><Crosshair size={16}/>Featured stat
          <select value={prefs.tracker} onChange={event => update({ ...prefs, tracker: event.target.value as Tracker })}>
            {metrics.map(stat => <option value={stat} key={stat}>{trackers[stat]}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={published} onChange={event => onPublish(event.target.checked)}/>Publish my showcase, equipped gear and card design</label>
        <label><input type="checkbox" checked={prefs.share} onChange={event => update({ ...prefs, share: event.target.checked })}/>Share my Games XP, earned item count and Legendary+ count</label>
        <p><Shield size={15}/> Sharing needs a public profile and published showcase. <Link href="/player/profile#profile-settings">Privacy &amp; Sharing</Link> controls gameplay and can hide XP and earned totals. Purchased items never add points.</p>
        {!data.publicProfileEnabled && <p>Your profile is private. Only you can see this card.</p>}
        <div>
          <button className={s.primary} disabled={!dirty} onClick={onSave}>Save showcase</button>
          <button onClick={onOutfit}>Edit survivor</button>
          <Link href="/player/compare">View saved card</Link>
        </div>
      </fieldset>
    </div>
  </section>;
}
