"use client";

import { useId, useState, type ReactNode, type CSSProperties } from "react";
import { Check, LockKeyhole, Save, Shield } from "lucide-react";
import type { VaultOwnedItem, VaultCatalogItem } from "@/lib/vault";
import { gearSlots, starter, rarityNames, projectSurvivor, type GearSlot, type Survivor } from "@/lib/survivor";
import { gearStyle, SupplyArt, Wearable } from "./supply-art";
import { supplyCaseFor } from "@/lib/vault-supplies";
import { editionArt } from "@/lib/crate-editions";

type Outfit = Survivor<VaultCatalogItem>;
const defaultNames = { ranger: "Coast Ranger", scout: "Forest Scout" };
const labels = { character: "Survivor", helmet: "Headgear", vest: "Vest", armband: "Armband", weapon: "Weapon", attachment: "Attachment", frame: "Frame", relic: "Relic", insignia: "Insignia" };
const ordinals = { ranger: 0, scout: 1 };

export function StandingModel({ outfit }: { outfit: Outfit }) {
  const matte = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const body = outfit.character?.artIndex ?? ordinals[outfit.base];
  const { helmet, vest, armband, frame, insignia } = outfit;
  const marker = frame ? gearStyle(frame) : {};
  return <div className="survivor-scene" style={marker} data-body={body}>
    <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
      <defs><filter id={matte} colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 5 5 5 0 -.12"/>
      </filter></defs>
    </svg>
    <div className="survivor-platform"/>
    <div className="survivor-body" aria-hidden="true" style={{ "--body": body * 100/3 + "%" } as CSSProperties}>
      {vest && <Wearable item={vest}/>}
      {helmet && <Wearable item={helmet}/>}
      {armband && <Wearable item={armband}/>}
      {insignia && <span className="survivor-pin"><SupplyArt item={insignia} motion /></span>}
      {(["weapon","attachment","relic"] as const).map((slot,row) => {
        const item = outfit[slot];
        if (!item || (!editionArt(item.id) && !supplyCaseFor(item.id))) return null;
        return <span key={slot} className={"survivor-tool survivor-"+slot}
          style={{ ...gearStyle(item), "--cutout": "url(#"+matte+")", "--row": (row+1)*100/3 + "%" } as CSSProperties}/>;
      })}
    </div>
    <div className={"survivor-id" + (frame ? " dzn-forged" : "")}>
      <span style={{ "--body": body * 100/3 + "%" } as CSSProperties}>
        {helmet && <Wearable item={helmet}/>}
      </span>
    </div>
    <div className="survivor-tag"><small>DZN / SURVIVOR 0{body+1}</small><h3>{outfit.character?.name ?? defaultNames[outfit.base]}</h3></div>
  </div>;
}

export function SurvivorPanel({ outfit, onInspect, children }: { children: ReactNode; outfit: Outfit; onInspect: (item: VaultCatalogItem) => void }) {
  const equipped = gearSlots.flatMap(slot => outfit[slot] ?? []);
  return <section className="survivor survivor-public">{children}
    <div className="survivor-choice"><small>PLAYER VAULT / EQUIPPED</small><h2>Survivor loadout</h2>
      <p>{equipped.length} collectibles equipped</p><div className="survivor-options">{equipped.map(item =>
        <button key={item.id} onClick={() => onInspect(item)}><span className="case-visual"><SupplyArt item={item} motion /></span>
          <span>{item.name}<small>{item.kind} · {item.rarity}</small></span></button>)}</div></div></section>;
}

type EditorProps = {
  items: VaultOwnedItem[]; value?: Survivor<string>; busy: boolean; dirty: boolean; published: boolean;
  update: (value?: Survivor<string>) => void; save: () => void; onCard: () => void; onCrates: () => void;
};

export function SurvivorEditor({ items, value, busy, dirty, published, update, save, onCard, onCrates }: EditorProps) {
  const model = value ?? starter();
  const [slot, setSlot] = useState<GearSlot>("character");
  const inventory = new Map(items.map(it => [it.id, it.catalog]));
  const outfit = projectSurvivor(model, inventory);
  const options = items.filter(it => it.catalog.kind === slot && (it.catalog.id.startsWith("supply-") ||
    it.catalog.id.startsWith("dzn-case-") || it.catalog.id.startsWith("login-")));
  const equipped = gearSlots.flatMap(key => outfit[key] ?? []);
  const missing = gearSlots.filter(key => model[key] && !outfit[key]);
  return <section className="survivor" aria-label="Survivor builder">
    <StandingModel outfit={outfit}/>
    <div className="survivor-choice">
      <div className="survivor-heading"><div><small>DZN / FIELD KIT</small><h2>Build your survivor</h2></div>
        <button type="button" onClick={onCrates}>Crates ↗</button></div>
      <p>Mix gear from your Player Vault. Your loadout is cosmetic and follows your showcase privacy.</p>
      <div className="survivor-slots">{gearSlots.map(key=>
        <button key={key} aria-pressed={key===slot} onClick={()=>setSlot(key)}>{outfit[key] && <Check size={12}/>}{labels[key]}</button>)}</div>
      <div className="survivor-heading"><h3>{labels[slot]}</h3>
        {model[slot] && <button disabled={busy} onClick={()=>update({...model,[slot]:null})}>Unequip</button>}</div>
      <div className="survivor-options">
        {slot==="character" && (["ranger","scout"] as const).map(base=>
          <button key={base} aria-pressed={!!value && !model.character && model.base===base} disabled={busy}
            onClick={()=>update({...model,base,character:null})}>
            <span className="survivor-head" style={{ "--body": ordinals[base]*100/3+"%" } as CSSProperties}/>
            <span>{defaultNames[base]}<small>Starter</small></span>
          </button>)}
        {options.map(({catalog,id})=><button key={id} aria-pressed={model[slot]===id} disabled={busy}
          onClick={()=>update({...model,[slot]:id})}>
          <span className="case-visual"><SupplyArt item={catalog} motion /></span>
          <span>{catalog.name}<small>{catalog.rarity}</small></span></button>)}
      </div>
      {slot==="character" && options.length<2 && <p><LockKeyhole size={13}/> Unlock Sakhal Pathfinder on day 3 and The Warden on day 7.</p>}
      {!options.length && slot!=="character" && <p><LockKeyhole size={13}/> Open a daily crate to collect gear for this slot.</p>}
      <div className="survivor-stats"><Shield size={16}/> {equipped.length} equipped {rarityNames.map(r => {
        const n = equipped.filter(it=>it.rarity===r).length;
        return n ? <span key={r} data-rank={r}>{n} {r}</span> : null;
      })}</div>
      {missing.length>0 && <p role="status">Unavailable gear in {missing.map(key=>labels[key]).join(", ")}. Unequip or replace before saving.</p>}
      <div className="survivor-footer">
        <button className="save-kit" disabled={busy || missing.length>0 || (!dirty && !!value)}
          onClick={()=>{ if (!value && !dirty) update(model); else save(); }}><Save size={15}/>{!value && !dirty ? "Choose this survivor" : dirty ? "Save loadout" : "Saved"}</button>
        <button disabled={busy} onClick={onCard}>Preview card</button>
        {value && <button disabled={busy} onClick={()=>update(undefined)}>Clear build</button>}
        <small>{published ? "Public showcase" : "Private showcase"}</small>
      </div>
      <p>{value || dirty ? "Saving updates your player card and showcase together." : "Choose a starter or select gear to begin."}</p>
    </div>
  </section>;
}
