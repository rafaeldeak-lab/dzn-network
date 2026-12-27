"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Box, Check, ChevronDown, Crosshair, Frame, LockKeyhole, Shield, UserRound } from "lucide-react";
import { HUB_BADGES } from "@/lib/games-hub";
import { cardProgress, cardStyle, defaultCard, displayScore, finishes, finishRemaining, foilTarget, scores, trackers,
  type CardProgress, type CardStyle, type Finish, type Gameplay, type Tracker } from "@/lib/player-card";
import { gearSlots, starter, byRarity, benchSlots } from "@/lib/survivor";
import type { PublicVaultShowcase, VaultCabinetResponse, VaultCatalogItem, VaultSlots } from "@/lib/vault";
import { ArtMotion } from "@/components/vault/art-motion";
import { frameTile, gearStyle } from "@/components/vault/supply-art";
import { FlatKit, StationBackdrop, TideStage, sceneArt, weaponTitle } from "@/components/vault/survivor";
import { ownedShowcaseProjection } from "@/components/vault/vault-state";
import { CollectibleArt, VaultInspector } from "@/components/vault/collectible-art";
import s from "./survivor-card.module.css";

export type PlayerCard = {
  name: string; handle: string | null; mine: boolean;
  style: CardStyle; gameplay: Gameplay | null; progress: CardProgress | null;
  showcase: PublicVaultShowcase | null;
};

export const metrics = Object.keys(trackers) as Tracker[];

function environment(showcase: PublicVaultShowcase | null, finish: Finish) {
  const o = showcase?.survivor;
  const backdrop = o?.showcase === "weapon" ? o.benchBackdrop : o?.backdrop;
  if (backdrop?.kind === "card") return "projection";
  return sceneArt.get(backdrop?.id ?? "") ?? finish;
}

export function CardPortrait({ name, caption, showcase, finish }: {
  name: string; caption: string; showcase: PublicVaultShowcase | null; finish: Finish;
}) {
  const outfit = showcase?.survivor ?? starter<VaultCatalogItem>();
  const bench = outfit.showcase === "weapon";
  const backdrop = bench ? outfit.benchBackdrop : outfit.backdrop;
  const survivor = bench ? weaponTitle(outfit) : outfit.character?.name ?? (outfit.base === "scout" ? "Forest Scout" : "Coast Ranger");
  const frame = bench ? outfit.benchFrame : outfit.frame;
  const scene = environment(showcase, finish);
  return <div className={s.portrait} data-scene={scene} data-framed={!!frame} data-weapon={bench}>
    <div key={backdrop?.id ?? scene} className={s.world} aria-hidden="true">
      {backdrop && (backdrop.kind === "card" || (bench && scene === "nebula")) ? <StationBackdrop backdrop={backdrop}/> : <div className={s.land}><ArtMotion scene={scene}/></div>}
    </div>
    <div aria-hidden="true" className={s.figure + " tide-flat"}><FlatKit outfit={outfit} bench={bench}/></div>
    {frame && <div className={s.frame} data-rarity={frame.rarity} style={gearStyle(frame)} role="img" aria-label={frame.name + " frame"}>
      <ArtMotion frame={frameTile(frame)}/>
    </div>}
    <div className={s.serial}><b>DZN</b><span>{backdrop?.name ?? finishes[finish]}</span></div>
    <div className={s.identity}>
      <span>{caption}</span><h2>{name}</h2><p>{survivor}</p>
    </div>
  </div>;
}

function LoadoutViewer({ name, outfit, close }: {
  name: string; outfit: NonNullable<PublicVaultShowcase["survivor"]>; close: () => void;
}) {
  const [inspectWeapon, setBench] = useState(false);
  const bench = outfit.showcase === "weapon" || inspectWeapon;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return createPortal(<dialog className={s.viewer} ref={dialog} aria-label={name + " loadout"}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header>
      {outfit.showcase !== "weapon" && <button aria-pressed={!bench} onClick={() => setBench(false)}>Survivor</button>}
      {(outfit.weapon || outfit.benchBackdrop || outfit.benchFrame) &&
        <button aria-pressed={bench} onClick={() => setBench(true)}>Weapon bench</button>}
      <button onClick={close}>Close</button>
    </header>
    <TideStage outfit={outfit} bench={bench} slot={bench ? "weapon" : "character"}/>
  </dialog>, document.body);
}

export function SurvivorCard({ player, stat, leading = false, preview = false }: {
  player: PlayerCard; stat: Tracker; leading?: boolean; preview?: boolean;
}) {
  const [viewer, setViewer] = useState(false);
  const [gear, setGear] = useState(false);
  const [inspection, setInspection] = useState<VaultCatalogItem | null>(null);
  const { name, handle, showcase, style, progress, gameplay } = player;
  const outfit = showcase?.survivor ?? starter<VaultCatalogItem>();
  const equipped = outfit.showcase === "weapon" ? benchSlots.flatMap(key => outfit[key] ?? []) : [...gearSlots.map(key => outfit[key]), showcase?.slots.hero,
    ...(showcase?.slots.supporting ?? []), showcase?.slots.scene].filter((it): it is VaultCatalogItem => !!it);
  const items = [...new Map(equipped.map(it => [it.id, it])).values()];
  const xp = progress?.xp;
  const badge = xp != null ? HUB_BADGES.findLast(b => b.xp <= xp) : undefined;
  const points = scores(gameplay, progress);
  return <article className={s.card} data-finish={style.finish} data-lead={leading} aria-label={name + " survivor card"}>
    <div className={s.foil}>
      <CardPortrait name={name} finish={style.finish} showcase={showcase}
        caption={preview ? "Card preview" : player.mine ? "Your card" : "@" + handle}/>
      <div className={s.track} key={stat}>
        <div><span>{trackers[stat]}</span><strong>{displayScore(stat, points[stat])}</strong></div>
        {badge && <i style={{ backgroundPosition: badge.position }} aria-label={badge.name} role="img" title={badge.name}/>}
      </div>
      <div className={s.strip}>
        <span>{badge?.name ?? (xp == null ? "Survivor" : "New recruit")}</span>
        {xp != null && <b>LV {1 + Math.floor(xp / 150)}</b>}
      </div>
    </div>
    <button className={s.inspect} aria-label={"Inspect " + name + " in 3D"} onClick={() => setViewer(true)}><Box size={16}/>3D</button>
    {viewer && <LoadoutViewer name={name} outfit={outfit} close={() => setViewer(false)}/>}
    {!!items.length && <div className={s.rail} aria-label="Equipped items">
      {items.map(item => <button key={item.id} title={item.name} aria-label={"Inspect " + item.name}
        onClick={() => setInspection(item)}><CollectibleArt item={item} motion /></button>)}
    </div>}
    <VaultInspector item={inspection} motion onClose={() => setInspection(null)}/>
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
    </div>}
  </article>;
}

export function CardStudio({ data, slots, published, update, onPublish, onSave, disabled, dirty, onOutfit }: {
  data: VaultCabinetResponse; slots: VaultSlots; published: boolean; update: (slots: VaultSlots) => void;
  onPublish: (value: boolean) => void; onSave: () => void; disabled: boolean; dirty: boolean; onOutfit: () => void;
}) {
  const prefs = slots.card ?? defaultCard;
  const progress = cardProgress(data.items, data.cardRead?.progress.xp ?? null);
  const style = cardStyle(prefs, progress.earned, data.items);
  const showcase = ownedShowcaseProjection(data.items, slots);
  const scenes = data.items.filter(({ catalog }) => catalog.kind === "scene" && sceneArt.has(catalog.id));
  const frames = data.items.filter(({ catalog }) => catalog.kind === "frame").sort((a, b) => byRarity(a.catalog, b.catalog));
  const current = environment(showcase, style.finish);
  const model = slots.survivor ?? starter();
  const bench = model.showcase === "weapon";
  const backgroundKey = bench ? "benchBackdrop" : "backdrop";
  const frameKey = bench ? "benchFrame" : "frame";
  const background = showcase.survivor?.[backgroundKey];
  const stale = (model[backgroundKey] && !background) || (model[frameKey] && !showcase.survivor?.[frameKey]);
  return <section className={s.studio}>
    <SurvivorCard preview stat={prefs.tracker} player={{ name: data.displayName, handle: null, mine: true,
      showcase, gameplay: data.cardRead?.gameplay ?? null, progress, style }}/>
    <div className={s.settings}>
      <small>Player Vault / Card design</small><h2>Make it yours</h2>
      <p>{bench ? "Your card shows just your weapon build. Changing its frame or backdrop keeps your survivor outfit intact." : "Your card uses your survivor’s backdrop and frame. Your weapon bench and gallery keep their own backgrounds."}</p>
      <fieldset disabled={disabled}>
        <legend>Background</legend>
        {prefs.finish !== style.finish && !model[backgroundKey] && <p role="status">Your saved finish is locked. Glacier is active until you unlock it again.</p>}
        <div className={s.tiles}>{(Object.keys(finishes) as Finish[]).map(finish => {
          const left = finishRemaining(finish, progress.earned, data.items);
          return <button key={finish} data-scene={finish} disabled={left > 0} aria-pressed={current === finish}
            onClick={() => update({ ...slots, survivor: { ...model, [backgroundKey]: null }, card: { ...prefs, finish } })}>
            <i><ArtMotion scene={finish}/></i>{finishes[finish]}{current === finish && <Check size={16}/>}
            {!!left && <span><LockKeyhole size={11}/>Earn {left} more</span>}
          </button>;
        })}
        {scenes.map(({ id, catalog }) => <button key={id} data-scene={sceneArt.get(catalog.id)}
          aria-pressed={model[backgroundKey] === id} onClick={() => update({ ...slots, survivor: { ...model, [backgroundKey]: id } })}>
          <i><ArtMotion scene={sceneArt.get(catalog.id) ?? "nebula"}/></i>{catalog.name}{model[backgroundKey] === id && <Check size={16}/>}
        </button>)}</div>
        {background?.kind === "card" && <p>Projecting {background.name} from {bench ? "Weapon bench" : "My survivor"}.</p>}
        {progress.earned < foilTarget && <p>Only unique daily and login rewards count. {progress.earned < 6 && !scenes.some(it => it.catalog.id === "nebula-chamber") && "The welcome cache also unlocks Phantom."}</p>}
        <label className={s.picker}><Frame size={16}/>{bench ? "Weapon frame" : "Survivor frame"}
          <select disabled={!frames.length && !model[frameKey]} value={model[frameKey] ?? ""}
            onChange={event => update({ ...slots, survivor: { ...model, [frameKey]: event.target.value || null } })}>
            <option value="">No frame</option>
            {model[frameKey] && !showcase.survivor?.[frameKey] && <option value={model[frameKey]} disabled>Unavailable</option>}
            {frames.map(({id, catalog}) => <option key={id} value={id}>{catalog.name} · {catalog.rarity}</option>)}
          </select>
        </label>
        {!frames.length && <p>Earn a frame from crates or on day five of your login streak.</p>}
        {stale && <p role="status">A selected background or frame is unavailable. Replace it before saving.</p>}
        <label className={s.picker}><Crosshair size={16}/>Featured stat
          <select value={prefs.tracker} onChange={event => update({ ...slots, card: { ...prefs, tracker: event.target.value as Tracker } })}>
            {metrics.map(stat => <option value={stat} key={stat}>{trackers[stat]}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={published} onChange={event => onPublish(event.target.checked)}/>Publish my showcase, equipped gear and card design</label>
        <label><input type="checkbox" checked={prefs.share} onChange={event => update({ ...slots, card: { ...prefs, share: event.target.checked } })}/>Share my Games XP, earned item count and Legendary+ count</label>
        <p><Shield size={15}/> Sharing needs a public profile and published showcase. <Link href="/player/profile#profile-settings">Privacy &amp; Sharing</Link> controls gameplay and can hide XP and earned totals. Purchased items never add points.</p>
        {!data.publicProfileEnabled && <p>Your profile is private. Only you can see this card.</p>}
        <div>
          <button className={s.primary} disabled={!dirty} onClick={onSave}>Save showcase</button>
          <button onClick={onOutfit}>{bench ? "Edit weapon" : "Edit survivor"}</button>
          <Link href="/player/compare">View saved card</Link>
        </div>
      </fieldset>
    </div>
  </section>;
}
