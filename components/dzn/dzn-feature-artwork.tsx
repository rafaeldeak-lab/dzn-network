"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import type { DznOperationalGlobeNode } from "./dzn-operational-globe";
import { UserRound } from "lucide-react";
import type { ReactNode } from "react";

const DznOperationalGlobe = dynamic(
  () => import("./dzn-operational-globe").then((module) => module.DznOperationalGlobe),
  { ssr: false },
);

function discoveryCountry(id: string, country: string, region: string, latitude: number, longitude: number): DznOperationalGlobeNode {
  return {
    id,
    name: country + " community",
    display_name: country,
    slug: null,
    mode: "Discovery preview",
    server_type: "Console",
    status: "active",
    sync_status: "active",
    region,
    country,
    location_label: country,
    x: ((longitude + 180) / 360) * 100,
    y: ((90 - latitude) / 180) * 100,
    active: true,
    approximate: true,
  };
}

const DISCOVERY_COUNTRY_NODES: DznOperationalGlobeNode[] = [
  discoveryCountry("showcase-united-states", "United States", "North America", 39, -98),
  discoveryCountry("showcase-united-kingdom", "United Kingdom", "Europe", 55, -3),
  discoveryCountry("showcase-brazil", "Brazil", "South America", -10, -55),
  discoveryCountry("showcase-japan", "Japan", "Asia", 36, 138),
  discoveryCountry("showcase-australia", "Australia", "Oceania", -25, 133),
  discoveryCountry("showcase-south-africa", "South Africa", "Africa", -29, 24),
];

export type DznFeatureArtworkVariant =
  | "network"
  | "leaderboards"
  | "discovery"
  | "player-hub"
  | "events"
  | "owner-tools"
  | "network-stats"
  | "community"
  | "games-hub";

type DznFeatureArtworkProps = {
  variant: DznFeatureArtworkVariant;
  src: string;
  sizes: string;
  priority?: boolean;
};

const motionArt: Record<DznFeatureArtworkVariant, ReactNode> = {
  network: (
    <>
      <path className="dzn-art__trace" d="M35 424 C160 390 191 273 309 277 S473 119 612 147 823 264 968 175" />
      <path className="dzn-art__trace dzn-art__trace--violet" d="M91 128 C226 195 261 367 434 388 S687 305 907 398" />
      <circle className="dzn-art__pulse" cx="309" cy="277" r="20" />
      <circle className="dzn-art__pulse" cx="612" cy="147" r="24" />
      <circle className="dzn-art__pulse" cx="823" cy="264" r="17" />
    </>
  ),
  leaderboards: (
    <>
      <path className="dzn-art__trace dzn-art__trace--orange" d="M97 418 C225 395 287 342 386 364 S561 275 646 291 800 211 924 198" />
      <circle className="dzn-art__pulse dzn-art__pulse--orange" cx="386" cy="364" r="15" />
      <circle className="dzn-art__pulse" cx="646" cy="291" r="18" />
      <path className="dzn-art__trace dzn-art__trace--fine" d="M120 96 H884" />
    </>
  ),
  discovery: (
    <>
      <path className="dzn-art__trace dzn-art__trace--map" d="M131 390 C218 337 235 259 342 260 S469 180 575 205 748 309 876 162" />
      <circle className="dzn-art__pulse" cx="342" cy="260" r="21" />
      <circle className="dzn-art__pulse dzn-art__pulse--late" cx="575" cy="205" r="17" />
      <circle className="dzn-art__pulse dzn-art__pulse--later" cx="876" cy="162" r="20" />
    </>
  ),
  "player-hub": (
    <>
      <circle className="dzn-art__orbit" cx="245" cy="274" r="115" />
      <circle className="dzn-art__orbit dzn-art__orbit--late" cx="245" cy="274" r="146" />
      <circle className="dzn-art__pulse dzn-art__pulse--orange" cx="572" cy="159" r="25" />
      <path className="dzn-art__trace dzn-art__trace--fine" d="M527 432 H905" />
    </>
  ),
  events: (
    <>
      <path className="dzn-art__trace dzn-art__trace--orange" d="M96 142 H295 V275 H418 M904 142 H705 V275 H582" />
      <path className="dzn-art__trace" d="M96 422 H295 V289 H418 M904 422 H705 V289 H582" />
      <circle className="dzn-art__pulse dzn-art__pulse--orange" cx="500" cy="282" r="46" />
    </>
  ),
  "owner-tools": (
    <>
      <path className="dzn-art__trace dzn-art__trace--fine" d="M321 160 H884 M321 216 H884 M321 272 H884" />
      <circle className="dzn-art__pulse" cx="776" cy="325" r="14" />
      <circle className="dzn-art__pulse dzn-art__pulse--late" cx="838" cy="325" r="14" />
      <circle className="dzn-art__pulse dzn-art__pulse--later dzn-art__pulse--orange" cx="900" cy="325" r="14" />
    </>
  ),
  "network-stats": (
    <>
      <circle className="dzn-art__orbit" cx="520" cy="260" r="127" />
      <circle className="dzn-art__orbit dzn-art__orbit--late" cx="520" cy="260" r="176" />
      <path className="dzn-art__trace" d="M520 260 L650 164 M520 260 L394 333 M520 260 L703 312" />
      <circle className="dzn-art__pulse" cx="650" cy="164" r="16" />
      <circle className="dzn-art__pulse dzn-art__pulse--late" cx="394" cy="333" r="16" />
    </>
  ),
  community: (
    <>
      <path className="dzn-art__trace dzn-art__trace--fine" d="M480 413 C575 366 667 366 762 413 S886 460 962 413" />
      <g className="dzn-art__wave">
        <rect className="dzn-art__wavebar" x="454" y="355" width="11" height="26" rx="5" />
        <rect className="dzn-art__wavebar" x="475" y="342" width="11" height="52" rx="5" />
        <rect className="dzn-art__wavebar" x="496" y="330" width="11" height="76" rx="5" />
        <rect className="dzn-art__wavebar" x="517" y="345" width="11" height="46" rx="5" />
        <rect className="dzn-art__wavebar" x="538" y="322" width="11" height="91" rx="5" />
        <rect className="dzn-art__wavebar" x="559" y="342" width="11" height="52" rx="5" />
        <rect className="dzn-art__wavebar" x="580" y="356" width="11" height="25" rx="5" />
      </g>
    </>
  ),
  "games-hub": (
    <>
      <rect className="dzn-art__game-tile" x="157" y="187" width="46" height="46" rx="8" />
      <rect className="dzn-art__game-tile dzn-art__game-tile--late" x="226" y="256" width="46" height="46" rx="8" />
      <rect className="dzn-art__game-tile dzn-art__game-tile--later" x="296" y="326" width="46" height="46" rx="8" />
      <path className="dzn-art__trace dzn-art__trace--fine" d="M430 180 H847 M430 253 H847 M430 326 H847" />
      <circle className="dzn-art__pulse dzn-art__pulse--orange" cx="854" cy="147" r="18" />
    </>
  ),
};


const LEADERBOARD_PREVIEW_ROWS = [
  { rank: "01", name: "NORTHSTAR", mode: "PVP  /  EU CONSOLE", status: "TOP RANK", strength: "100%" },
  { rank: "02", name: "WILDLANDS", mode: "SURVIVAL  /  PC", status: "RISING", strength: "76%" },
  { rank: "03", name: "FROSTLINE", mode: "PVE  /  EU CONSOLE", status: "ACTIVE", strength: "58%" },
];

function LeaderboardFeaturePreview() {
  return (
    <div className="dzn-rank-board" aria-hidden="true">
      <div className="dzn-rank-board__grid" />
      <div className="dzn-rank-board__glow" />
      <div className="dzn-rank-board__layout">
        <div className="dzn-rank-board__panel">
          <div className="dzn-rank-board__scan" />
          <header className="dzn-rank-board__header">
            <div className="dzn-rank-board__brand">
              <span className="dzn-rank-board__crest">DZN</span>
              <span className="dzn-rank-board__heading">
                <span>DZN NETWORK / COMPETITION</span>
                <strong>GLOBAL RANKINGS</strong>
              </span>
            </div>
            <span className="dzn-rank-board__sample">UI PREVIEW</span>
          </header>

          <div className="dzn-rank-board__columns">
            <span>SERVER / MODE</span>
            <span>ACTIVITY SIGNAL</span>
          </div>

          <ol className="dzn-rank-board__rows">
            {LEADERBOARD_PREVIEW_ROWS.map((row, index) => (
              <li
                className={index === 0 ? "dzn-rank-board__row dzn-rank-board__row--first" : "dzn-rank-board__row"}
                key={row.rank}
              >
                <span className="dzn-rank-board__rank">{row.rank}</span>
                <span className="dzn-rank-board__server">
                  <span className="dzn-rank-board__server-line">
                    <strong>{row.name}</strong>
                    <span>{row.status}</span>
                  </span>
                  <span className="dzn-rank-board__mode">{row.mode}</span>
                </span>
                <span className="dzn-rank-board__signal">
                  <span className="dzn-rank-board__signal-bars" aria-hidden="true">
                    <i /><i /><i /><i /><i />
                  </span>
                  <span className="dzn-rank-board__meter" aria-hidden="true">
                    <i style={{ width: row.strength }} />
                  </span>
                </span>
              </li>
            ))}
          </ol>

          <footer className="dzn-rank-board__footer">
            <span>RANKED FROM VERIFIED ADM ACTIVITY</span>
            <span>01 — 03</span>
          </footer>
        </div>
      </div>
      <span className="dzn-rank-board__orbit dzn-rank-board__orbit--one" />
      <span className="dzn-rank-board__orbit dzn-rank-board__orbit--two" />
    </div>
  );
}


function PlayerHubFeaturePreview() {
  return (
    <div className="dzn-player-preview">
      <div className="dzn-player-preview__panel">
        <header className="dzn-player-preview__header">
          <div className="dzn-player-preview__brand">
            <span className="dzn-player-preview__crest">DZN</span>
            <span className="dzn-player-preview__brand-copy">
              <span>PLAYER HUB / IDENTITY</span>
              <strong>PROFILE LINK</strong>
            </span>
          </div>
          <span className="dzn-player-preview__sample">SAMPLE PROFILE</span>
        </header>

        <div className="dzn-player-preview__main">
          <div className="dzn-player-preview__identity">
            <div className="dzn-player-preview__avatar">
              <span className="dzn-player-preview__avatar-ring" />
              <UserRound aria-hidden="true" />
            </div>
            <div className="dzn-player-preview__identity-copy">
              <span className="dzn-player-preview__eyebrow">PLAYER ID</span>
              <strong>RAVEN_07</strong>
              <span className="dzn-player-preview__connected"><i /> CONNECTED</span>
            </div>
          </div>

          <div className="dzn-player-preview__records">
            <div className="dzn-player-preview__records-heading">
              <span>PLAYER RECORDS</span>
              <span>TRACKED</span>
            </div>
            <div className="dzn-player-preview__record">
              <span>COMBAT</span>
              <span className="dzn-player-preview__meter"><i className="dzn-player-preview__fill--one" /></span>
            </div>
            <div className="dzn-player-preview__record">
              <span>SURVIVAL</span>
              <span className="dzn-player-preview__meter"><i className="dzn-player-preview__fill--two" /></span>
            </div>
            <div className="dzn-player-preview__record">
              <span>BUILD</span>
              <span className="dzn-player-preview__meter"><i className="dzn-player-preview__fill--three" /></span>
            </div>
          </div>
        </div>

        <div className="dzn-player-preview__communities">
          <div className="dzn-player-preview__communities-heading">
            <span>CONNECTED COMMUNITIES</span>
            <span>PROFILE NETWORK</span>
          </div>
          <div className="dzn-player-preview__community-map">
            <svg viewBox="0 0 1000 48" preserveAspectRatio="none" aria-hidden="true">
              <path className="dzn-player-preview__route-base" d="M500 12 V22 H166 V31 M500 22 V31 M500 22 H833 V31" />
              <path className="dzn-player-preview__route-flow" d="M500 12 V22 H166 V31 M500 22 V31 M500 22 H833 V31" />
            </svg>
            <span className="dzn-player-preview__hub"><UserRound aria-hidden="true" /></span>
            <div className="dzn-player-preview__community-nodes">
              <span className="dzn-player-preview__community-node dzn-player-preview__community-node--one">
                <i>01</i><small>COMMUNITY</small>
              </span>
              <span className="dzn-player-preview__community-node dzn-player-preview__community-node--two">
                <i>02</i><small>COMMUNITY</small>
              </span>
              <span className="dzn-player-preview__community-node dzn-player-preview__community-node--three">
                <i>03</i><small>COMMUNITY</small>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}


export function DznFeatureArtwork({
  variant,
  src,
  sizes,
  priority = false,
}: DznFeatureArtworkProps) {
  return (
    <div className={"dzn-feature-artwork dzn-feature-artwork--" + variant} aria-hidden="true">
      {variant === "discovery" ? (
        <DznOperationalGlobe nodes={DISCOVERY_COUNTRY_NODES} showcase />
      ) : variant === "leaderboards" ? (
        <LeaderboardFeaturePreview />
      ) : variant === "player-hub" ? (
        <PlayerHubFeaturePreview />
      ) : (
        <>
          <Image
            src={src}
            alt=""
            fill
            priority={priority}
            sizes={sizes}
            className="dzn-feature-artwork__image"
          />
          <svg
            className="dzn-feature-artwork__motion"
            viewBox="0 0 1000 560"
            preserveAspectRatio="none"
            focusable="false"
          >
            {motionArt[variant]}
          </svg>
        </>
      )}
    </div>
  );
}
