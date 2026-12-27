"use client";

import { ArtMotion } from "@/components/vault/art-motion";
import { LockKeyhole } from "lucide-react";
import type { KeyboardEvent } from "react";
import { ArtworkPreview } from "./artwork-preview";

const collections = [
  { key: "badges", label: "Badges", title: "Badge vault previews", hint: "Inspect a badge to see its animation up close." },
  { key: "wildcards", label: "Calling cards", title: "Wildcard calling cards", hint: "Animated backdrops for your player card." },
  { key: "frames", label: "Frames", title: "Profile frame collection", hint: "See how each frame fits around a portrait." },
  { key: "identity", label: "Profile & chat", title: "Identity loadout previews", hint: "See the same player in a profile and in chat." },
  { key: "showcase", label: "Server showcase", title: "Server showcase treatments", hint: "Compare three layouts for displaying earned badges on a server profile." },
] as const;

type Collection = typeof collections[number];

export function lockerCategory(hash: string) {
  if (hash === "#locker-preview") return collections[0];
  return collections.find(({ key }) => hash === `#locker-${key}`);
}

const badges = [
  { title: "Apex Reputation", detail: "Prestige", file: "apex-reputation-v1.webp", tone: "#49dfff", effect: "electric" },
  { title: "Warlord Forge", detail: "Combat", file: "warlord-v1.webp", tone: "#ff7d34", effect: "flame" },
  { title: "Season Crown", detail: "Seasonal", file: "season-crown-v1.webp", tone: "#d68aff", effect: "crown" },
  { title: "Signal Relay", detail: "Community", file: "community-signal-v1.webp", tone: "#45ffd5", effect: "signal" },
] as const;

const cards = [
  { title: "Night Watch", label: "Signal black", file: "night-watch-v1.webp", tone: "#ffcb62", rarity: "Legendary", effect: "beacon" },
  { title: "Storm Relay", label: "Violet strike", file: "storm-relay-v1.webp", tone: "#c495ff", rarity: "Epic", effect: "storm" },
  { title: "Outpost Gold", label: "Lantern line", file: "outpost-gold-v1.webp", tone: "#ff9c43", rarity: "Rare", effect: "flame" },
  { title: "Last Signal", label: "Ice light", file: "last-signal-v1.webp", tone: "#a6ddff", rarity: "Epic", effect: "seasonal" },
] as const;

const frames = [
  { key: "diamond", title: "Diamond Pulse", tone: "#67e8f9", effect: "electric", portrait: 0 },
  { key: "legendary", title: "Legendary Core", tone: "#cd8aff", effect: "crown", portrait: 0 },
  { key: "toxic", title: "Toxic Zone", tone: "#acfc50", effect: "signal", portrait: 2 },
  { key: "fire", title: "Fireline", tone: "#ff642a", effect: "flame", portrait: 1 },
  { key: "ice", title: "Winter Signal", tone: "#99d9ff", effect: "seasonal", portrait: 2 },
  { key: "space", title: "Deep Space", tone: "#9a91ff", effect: "legendary", portrait: 1 },
] as const;

const showcases = [
  { title: "Recon Dossier", detail: "Signal frame and prestige badge", card: cards[0], badge: badges[0], frame: frames[0] },
  { title: "Season Champion", detail: "Seasonal banner and featured crown", card: cards[1], badge: badges[2], frame: frames[1] },
  { title: "Community Relay", detail: "Community banner and trust badge", card: cards[3], badge: badges[3], frame: frames[2] },
] as const;

function activate(key: Collection["key"]) {
  window.location.hash = `locker-${key}`;
}

function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const last = collections.length - 1;
  const next = { ArrowLeft: index ? index - 1 : last, ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last };
  const target = next[event.key as keyof typeof next];
  if (typeof target !== "number") return;
  event.preventDefault();
  const key = collections[target].key;
  document.getElementById(`locker-tab-${key}`)?.focus();
  activate(key);
}

export function LockerPreview({ selected }: { selected: Collection }) {
  return (
    <section id="locker-preview" aria-labelledby="locker-preview-title" className="dzn-locker">
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-8 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="locker-preview-title" className="text-3xl font-black uppercase sm:text-4xl">The DZN Locker</h2>
          <span className="inline-flex items-center gap-2 text-xs font-bold uppercase text-cyan-200">
            <LockKeyhole size={15} aria-hidden="true" />Preview only · no payment
          </span>
        </div>
        <p className="mt-2 text-sm text-zinc-300">Explore cosmetic concepts. You can’t buy, unlock or equip these previews.</p>
        <div className="dzn-catalogue-tabs" role="tablist" aria-label="Locker categories">
          {collections.map(({ key, label }, index) => (
            <button key={key} id={`locker-tab-${key}`} type="button" role="tab" aria-selected={key === selected.key}
              aria-controls="locker-preview-panel" tabIndex={key === selected.key ? 0 : -1}
              onClick={() => activate(key)} onKeyDown={(event) => navigateTabs(event, index)}>{label}</button>
          ))}
        </div>
        <div id="locker-preview-panel" role="tabpanel" aria-labelledby={`locker-tab-${selected.key}`}>
          <h3 className="sr-only">{selected.title}</h3>
          <p className="mb-4 text-sm font-medium text-zinc-300">{selected.hint}</p>
          {selected.key === "badges" && <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {badges.map((badge) => {
              const src = `/store/catalogue/badges/${badge.file}`;
              return <article className="dzn-locker-tile" key={badge.file}>
                <ArtworkPreview title={badge.title} label="Badge artwork · preview only" detail={`${badge.detail} badge concept`}
                  effect={badge.effect} style={{ "--tone": badge.tone, "--cutout": `url(${src})` }}>
                  <span className="dzn-reward-card__art">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} width={384} height={384} alt="" loading="lazy" decoding="async" />
                  </span>
                </ArtworkPreview>
                <Caption title={badge.title} detail={badge.detail} />
              </article>;
            })}
          </div>}
          {selected.key === "wildcards" && <div className="grid gap-4 md:grid-cols-2">
            {cards.map((card) => <article className="dzn-locker-tile" key={card.file}>
              <ArtworkPreview layout="landscape" title={card.title} label="First edition" effect={card.effect}
                detail={<span>{card.rarity} · account cosmetic · concept preview</span>}
                style={{ "--tone": card.tone, "--scene": scene(card.file) }}>
                <span className="dzn-card-mark">DZN</span>
              </ArtworkPreview>
              <Caption title={card.title} detail={`${card.rarity} · ${card.label}`} />
            </article>)}
          </div>}
          {selected.key === "frames" && <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            {frames.map((frame) => <article className="dzn-locker-tile" key={frame.key}>
              <ArtworkPreview layout="frame" title={frame.title} label="Frame preview" detail="Sample portrait with animated profile frame."
                effect={frame.effect} style={{ "--tone": frame.tone }}>
                <Portrait frame={frame} />
              </ArtworkPreview>
              <Caption title={frame.title} detail="Profile frame" />
            </article>)}
          </div>}
          {selected.key === "identity" && <div className="grid gap-4 md:grid-cols-2">
            {["Player profile", "Chat message"].map((title, index) => <article key={title} className="dzn-locker-tile">
              <ArtworkPreview layout="profile" title={title} label="Identity preview" detail="Wasteland Ranger · Signal Black"
                effect={index ? "glow" : "beacon"} style={{ "--tone": frames[0].tone, "--scene": index ? "none" : scene(cards[0].file) }}>
                <span className={index ? "dzn-sample-chat" : "dzn-sample-profile"}>
                  <Portrait frame={frames[0]} />
                  <span><strong>Wasteland Ranger</strong><small>{index ? "Meet at the north tower?" : "Night Watch"}</small></span>
                </span>
              </ArtworkPreview>
              <Caption title={title} detail="Wasteland Ranger" />
            </article>)}
          </div>}
          {selected.key === "showcase" && <div className="grid gap-4 md:grid-cols-3">
            {showcases.map(({ title, detail, card, badge, frame }) => <article key={title} className="dzn-locker-tile">
              <ArtworkPreview layout="profile" title={title} label="Server preview" detail={detail}
                effect={card.effect} style={{ "--tone": badge.tone, "--scene": scene(card.file) }}>
                <span className="dzn-sample-server">
                  <Portrait frame={frame} />
                  <strong>DZN Outpost</strong>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/store/catalogue/badges/${badge.file}`} alt="" width={80} height={80} />
                </span>
              </ArtworkPreview>
              <Caption title={title} detail={detail} />
            </article>)}
          </div>}
        </div>
      </div>
    </section>
  );
}

function scene(file: string) {
  return `url(/store/catalogue/wildcards/${file})`;
}

function Portrait({ frame }: { frame: typeof frames[number] }) {
  return <span className="dzn-portrait" data-frame={frame.key}>
    <span style={{ backgroundPosition: `${5 + frame.portrait * 45}% 4%` }} />
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/frames/${frame.key}.svg`} width={256} height={256} alt="" />
    <ArtMotion frame={frame.key}/>
  </span>;
}

function Caption({ title, detail }: { title: string; detail: string }) {
  return <div className="dzn-art-caption"><h4>{title}</h4><p>{detail}</p></div>;
}
