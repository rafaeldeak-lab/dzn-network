import { weaponSkin } from "@/lib/armoury";
import { ArtMotion } from "./art-motion";
import { editionArt } from "@/lib/crate-editions";
import { originalFieldSeries } from "@/lib/store-field-series";
import type { CSSProperties } from "react";
import type { VaultCatalogItem } from "@/lib/vault";
import { supplyCaseFor, supplyCases, type SupplyCase } from "@/lib/vault-supplies";
import { gearFamily, type Survivor } from "@/lib/survivor";
import { weaponModels, type WeaponModel } from "@/lib/weapon-models";
import { reactiveFinish } from "./reactive-finish";

export function supplyStyle(box: SupplyCase) {
  return { "--case": box.tone, "--col": supplyCases.indexOf(box) * 100 / 3 + "%" } as CSSProperties;
}

const finishes = [
  ["#72c3ff", "hue-rotate(25deg)"], ["#b0bdcc", "grayscale(.9) contrast(1.25)"], ["#ff9a76", "sepia(.48) saturate(1.7)"],
  ["#ff8258", "hue-rotate(120deg)"], ["#ce91ff", "hue-rotate(265deg)"], ["#49ffda", "hue-rotate(60deg) saturate(1.7)"],
  ["#ffda76", "sepia(.8) saturate(1.9)"], ["#ff90d7", "hue-rotate(210deg) saturate(1.9)"], ["#caafff", "hue-rotate(320deg) contrast(1.22)"],
  // New finishes follow the original indices so existing purchases keep their artwork.
  ["#78ebdc", "hue-rotate(-52deg) saturate(1.45)"], ["#f0c692", "sepia(.84) contrast(1.2)"],
  ["#90e3ff", "grayscale(.5) hue-rotate(16deg) brightness(1.3)"], ["#ff556d", "sepia(.9) hue-rotate(315deg) saturate(4)"],
  ["#68ddbe", "sepia(.82) hue-rotate(108deg) saturate(2)"], ["#d2ebff", "saturate(.34) brightness(1.24) contrast(1.22)"],
  ["#ff74dc", "hue-rotate(160deg) saturate(2.1)"], ["#80ffa2", "sepia(.67) hue-rotate(66deg) saturate(2.5)"],
  ["#668cff", "sepia(.9) hue-rotate(182deg) saturate(2.5) contrast(1.4)"], ["#f83c55", "hue-rotate(205deg) saturate(2.4)"],
  ["#ebff77", "sepia(.66) hue-rotate(24deg) saturate(3.4)"], ["#ff705c", "sepia(.9) hue-rotate(-46deg) saturate(3) brightness(1.12)"],
  ["#ff9959", "hue-rotate(239deg) saturate(2.6) contrast(1.24)"], ["#ccfffc", "hue-rotate(-65deg) saturate(.66) brightness(1.5)"],
  ["#af8af7", "sepia(.72) hue-rotate(211deg) saturate(2.5) contrast(1.45)"], ["#36ffbe", "hue-rotate(302deg) saturate(2.1)"],
  ["#ffd6fa", "sepia(.9) hue-rotate(266deg) saturate(2.8) brightness(1.24)"], ["#ffd16a", "sepia(1) saturate(2.6) contrast(1.24)"],
];

// Match the 4×4 frame atlas, including the original tile under edition finishes.
export function frameTile(item: VaultCatalogItem) {
  const edition = editionArt(item.id);
  const box = edition?.box ?? supplyCaseFor(item.id) ?? supplyCases[item.artIndex ?? 0];
  return (edition?.rail ?? 0) * 4 + supplyCases.indexOf(box);
}

export function gearStyle(item: VaultCatalogItem) {
  const edition = editionArt(item.id);
  const box = edition?.box ?? supplyCaseFor(item.id) ?? supplyCases[item.artIndex ?? 0];
  const row = edition?.rail ?? 0;
  return { ...supplyStyle(box), "--case": edition ? finishes[edition.finish][0] : box.tone,
    "--rail": row * 100 / 3 + "%", "--finish": edition ? finishes[edition.finish][1] :
      item.id.startsWith("login-") && item.kind !== "character" ? "hue-rotate(225deg) contrast(1.2)" : "brightness(1)" } as CSSProperties;
}

// Paired renders of the same cloth, one turned for the shelf and one face-on for the jacket.
// The row depends on the permanent finish index, never the order of the inventory.
export function armbandCell(item: VaultCatalogItem) {
  if (item.id.startsWith("login-")) return 112;
  const edition = editionArt(item.id);
  return ((edition?.finish ?? -1) + 1) * 4 + (item.artIndex ?? 0);
}

export function Wearable({ item }: { item: VaultCatalogItem }) {
  if (item.kind === "armband") {
    const cell = armbandCell(item);
    const style = {
      "--band-cell": `${(cell % 8) * 100 / 7}% ${Math.floor(cell / 8) * 100 / 14}%`,
      "--case": item.id.startsWith("login-") ? "#00c9ea" : (gearStyle(item) as Record<string, string>)["--case"],
    } as CSSProperties;
    return <span className="dzn-kit dzn-kit-armband" style={style}
      data-current={reactiveFinish(item)?.power} aria-hidden="true" />;
  }
  return <span className={`dzn-kit dzn-kit-${item.kind}`} style={gearStyle(item)}
    data-unit={editionArt(item.id)?.box.id} data-current={reactiveFinish(item)?.power} aria-hidden="true"/>;
}

export function WeaponPrint({ item, model, outfit, thumbnail = false }: {
  item: VaultCatalogItem; model?: WeaponModel; outfit?: Survivor<VaultCatalogItem>; thumbnail?: boolean;
}) {
  const family = gearFamily(item);
  if (!family) return null;
  const index = model ? Object.keys(weaponModels[family]).indexOf(model) + 1 : 0;
  const row = { whiteout: 0, quarantine: 1, rescue: 2, ashfall: 3 }[family];
  const variants = Object.keys(weaponModels[family]).length;
  const position = (y: number, columns = 7) => index * 100 / (columns - 1) + "% " + y + "%";
  const fx = reactiveFinish(item);
  const skin = weaponSkin(item);
  const compact = thumbnail && !model && !outfit;
  const coating = skin ? {
    "--case": skin.ink, "--columns": (variants + 1) * 100 + "%",
    "--sheet": compact ? "url(/vault/armoury-index.webp)" : "url(/vault/skin-" + skin.series + "-" + family + ".webp)",
    "--cell": compact ? row * 100 / 3 + "% " + (({ origin: 0, elite: 9, mythic: 18 }[skin.series] + skin.variant) * 100 / 26) + "%"
      : position(skin.variant * 100 / 8, variants + 1),
  } : { ...gearStyle(item), "--cell": position(row * 100 / 3) };
  return <span className="tide-print" aria-hidden="true">
    <i data-current={compact ? undefined : fx?.power} data-skin={skin?.series} data-thumb={compact} style={coating as CSSProperties} />
    {outfit && (["attachment", "light"] as const).map(slot => {
      const part = outfit[slot];
      if (!part) return null;
      const offset = gearFamily(part) === "whiteout" ? 0 : gearFamily(part) === "rescue" ? 4 : 8;
      return <i className="tide-mounted" key={part.id} data-socket={slot} data-current={reactiveFinish(part)?.power} style={{
        ...gearStyle(part), "--cell": position((row + offset) * 100 / 11),
      } as CSSProperties} />;
    })}
    {!compact && fx?.signature && <span className="tide-discharge" data-source={fx.signature}
      style={{ backgroundPosition: "0 " + index * 100 / variants + "%", backgroundSize: "100% " + (variants + 1) * 100 + "%" }}/>}
  </span>;
}

export function backdropArt(item: VaultCatalogItem) {
  const edition = editionArt(item.id);
  const box = edition?.box ?? supplyCaseFor(item.id);
  const signature = edition?.signature;
  const path = item.kind === "scene" ? item.artUrl : !box ? undefined : signature
    ? "/store/cards/field/"+signature.portrait+".webp" : edition
    ? originalFieldSeries[(edition.finish * 4 + supplyCases.indexOf(box)) % originalFieldSeries.length].image
    : "/store/cards/field/" + box.card + ".webp";
  return path;
}

export function SupplyArt({ item, motion }: { item: VaultCatalogItem; motion: boolean }) {
  const edition = editionArt(item.id);
  const box = edition?.box ?? supplyCaseFor(item.id) ?? supplyCases[item.artIndex ?? 0];
  if (item.kind === "weapon" && (edition || (motion && reactiveFinish(item)))) return (
    <span className="dzn-supply-art" data-kind="weapon" data-grade={edition?.tier.id} style={gearStyle(item)} aria-hidden="true">
      <WeaponPrint item={item} thumbnail={!motion}/>
    </span>
  );
  if (item.kind === "scene") return <span aria-hidden="true" className="dzn-supply-art tide-scenery" style={{ backgroundImage: `url("${backdropArt(item)}")` }}><ArtMotion scene="portal"/></span>;
  if (["character","armband","helmet","vest","frame"].includes(item.kind)) return (
    <span className="dzn-supply-art" style={gearStyle(item)} data-grade={edition?.tier.id}
      data-motion={motion} data-kind={item.kind} aria-hidden="true">
      {item.kind === "frame" ? <span className="dzn-forged">DZN<ArtMotion frame={frameTile(item)}/></span> : <Wearable item={item}/>}
    </span>
  );
  const row = item.kind === "weapon" ? 1 : item.kind === "attachment" ? 2 : 3;
  const style = { ...supplyStyle(box), "--row": row * 100 / 3 + "%",
    "--portrait": `url("/store/cards/field/${box.card}.webp")`,
    "--badge": `url("/rewards/cabinet/${box.badge}.webp")` } as CSSProperties;
  if (edition) {
    Object.assign(style, { "--case": finishes[edition.finish][0], "--finish": finishes[edition.finish][1],
      "--portrait": edition.signature ? `url("/store/cards/field/${edition.signature.portrait}.webp")`
        : `url("${originalFieldSeries[(edition.finish * 4 + supplyCases.indexOf(box)) % originalFieldSeries.length].image}")` });
  }
  return <span aria-hidden="true" data-grade={edition?.tier.id} className="dzn-supply-art" style={style} data-kind={item.kind} data-motion={motion}>
    {edition?.signature ? <span className="dzn-signature">
      <i/><b>{edition.signature.code}</b><strong>{item.name}</strong><em>Signature</em>
    </span> : item.kind === "card" ? <span className="dzn-supply-call"><b>{box.sector}</b><strong>{item.name}</strong></span>
      : item.kind === "insignia" ? <span className="dzn-supply-crest" /> : <span className="dzn-supply-render" />}
  </span>;
}

export function VaultInitials({ name, items, className }: {
  name: string; items: (VaultCatalogItem | null | undefined)[]; className: string;
}) {
  const frame = items.find(item => item?.kind === "frame");
  return <div className={className + (frame ? " dzn-forged" : "")}
    style={frame ? gearStyle(frame) : undefined} aria-hidden="true">{name.trim().slice(0,2).toUpperCase()}{frame && <ArtMotion frame={frameTile(frame)}/>}</div>;
}
