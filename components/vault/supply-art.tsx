import { editionArt } from "@/lib/crate-editions";
import { fieldSeries } from "@/lib/store-field-series";
import type { CSSProperties } from "react";
import type { VaultCatalogItem } from "@/lib/vault";
import { supplyCaseFor, supplyCases, type SupplyCase } from "@/lib/vault-supplies";

export function supplyStyle(box: SupplyCase) {
  return { "--case": box.tone, "--col": supplyCases.indexOf(box) * 100 / 3 + "%" } as CSSProperties;
}

const finishes = [
  ["#72c3ff", "hue-rotate(25deg)"], ["#b0bdcc", "grayscale(.9) contrast(1.25)"], ["#ff9a76", "sepia(.48) saturate(1.7)"],
  ["#ff8258", "hue-rotate(120deg)"], ["#ce91ff", "hue-rotate(265deg)"], ["#49ffda", "hue-rotate(60deg) saturate(1.7)"],
  ["#ffda76", "sepia(.8) saturate(1.9)"], ["#ff90d7", "hue-rotate(210deg) saturate(1.9)"], ["#caafff", "hue-rotate(320deg) contrast(1.22)"],
];

export function gearStyle(item: VaultCatalogItem) {
  const edition = editionArt(item.id);
  const box = edition?.box ?? supplyCaseFor(item.id) ?? supplyCases[item.artIndex ?? 0];
  const row = edition ? 1 + Math.floor(edition.finish / 3) : 0;
  return { ...supplyStyle(box), "--case": edition ? finishes[edition.finish][0] : box.tone,
    "--rail": row * 100 / 3 + "%", "--finish": edition ? finishes[edition.finish][1] :
      item.id.startsWith("login-") && item.kind !== "character" ? "hue-rotate(225deg) contrast(1.2)" : "brightness(1)" } as CSSProperties;
}

export function Wearable({ item }: { item: VaultCatalogItem }) {
  return <span className={`dzn-kit dzn-kit-${item.kind}`} style={gearStyle(item)} aria-hidden="true"/>;
}

export function backdropArt(item: VaultCatalogItem) {
  const edition = editionArt(item.id);
  const box = edition?.box ?? supplyCaseFor(item.id);
  const signature = (edition as {signature?:{portrait:string}} | undefined)?.signature;
  const path = item.kind === "scene" ? item.artUrl : !box ? undefined : signature
    ? "/store/cards/field/"+signature.portrait+".webp" : edition
    ? fieldSeries[(edition.finish * 4 + supplyCases.indexOf(box)) % fieldSeries.length].image
    : "/store/cards/field/" + box.card + ".webp";
  return path;
}

export function SupplyArt({ item, motion }: { item: VaultCatalogItem; motion: boolean }) {
  const edition = editionArt(item.id);
  const box = edition?.box ?? supplyCaseFor(item.id) ?? supplyCases[item.artIndex ?? 0];
  if (item.kind === "scene") return <span aria-hidden="true" className="dzn-supply-art tide-scenery" style={{ backgroundImage: `url("${backdropArt(item)}")` }} />;
  if (["character","armband","helmet","vest","frame"].includes(item.kind)) return (
    <span className="dzn-supply-art" style={gearStyle(item)} data-grade={edition?.tier.id}
      data-motion={motion} data-kind={item.kind} aria-hidden="true">
      {item.kind === "frame" ? <span className="dzn-forged">DZN</span> : <Wearable item={item}/>}
    </span>
  );
  const row = item.kind === "weapon" ? 1 : item.kind === "attachment" ? 2 : 3;
  const style = { ...supplyStyle(box), "--row": row * 100 / 3 + "%",
    "--portrait": `url("/store/cards/field/${box.card}.webp")`,
    "--badge": `url("/rewards/cabinet/${box.badge}.webp")` } as CSSProperties;
  if (edition) {
    Object.assign(style, { "--case": finishes[edition.finish][0], "--finish": finishes[edition.finish][1],
      "--portrait": `url("${fieldSeries[(edition.finish * 4 + supplyCases.indexOf(box)) % fieldSeries.length].image}")` });
  }
  return <span aria-hidden="true" data-grade={edition?.tier.id} className="dzn-supply-art" style={style} data-kind={item.kind} data-motion={motion}>
    {item.kind === "card" ? <span className="dzn-supply-call"><b>{box.sector}</b><strong>{item.name}</strong></span>
      : item.kind === "insignia" ? <span className="dzn-supply-crest" /> : <span className="dzn-supply-render" />}
  </span>;
}

export function VaultInitials({ name, items, className }: {
  name: string; items: (VaultCatalogItem | null | undefined)[]; className: string;
}) {
  const frame = items.find(item => item?.kind === "frame");
  return <div className={className + (frame ? " dzn-forged" : "")}
    style={frame ? gearStyle(frame) : undefined} aria-hidden="true">{name.trim().slice(0,2).toUpperCase()}</div>;
}
