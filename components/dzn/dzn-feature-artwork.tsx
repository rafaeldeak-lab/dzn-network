"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import type { DznOperationalGlobeNode } from "./dzn-operational-globe";
import { ArrowLeft, ArrowUpRight, Pause, Play, UserRound } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
  events: null,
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
  { rank: "02", name: "WILDLANDS", mode: "OFFICIAL SURVIVAL  /  PSN", status: "RISING", strength: "76%" },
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


type PlayerHubTourView = "profile" | "records" | "communities" | "community";

const PLAYER_HUB_TOUR_VIEWS: PlayerHubTourView[] = [
  "profile",
  "records",
  "communities",
  "community",
];

const PLAYER_HUB_REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeToReducedMotion(onChange: () => void) {
  const query = window.matchMedia(PLAYER_HUB_REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotionPreference() {
  return window.matchMedia(PLAYER_HUB_REDUCED_MOTION_QUERY).matches;
}

function ServerWarsPreview({ poster, sizes }: { poster: string; sizes: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, getReducedMotionPreference, () => true);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || failed || reducedMotion || typeof IntersectionObserver === "undefined") return;

    let visible = false;
    function updatePlayback() {
      if (!video) return;
      if (!visible || document.hidden) {
        video.pause();
        return;
      }
      if (!video.hasAttribute("src")) video.src = "/media/feature-artwork/events-bracket.mp4";
      video.play().catch((error) => {
        if (error.name !== "AbortError" && video === videoRef.current) setFailed(true);
      });
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
      updatePlayback();
    }, { threshold: 0.25 });
    observer.observe(video);
    document.addEventListener("visibilitychange", updatePlayback);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", updatePlayback);
      video.pause();
    };
  }, [failed, reducedMotion]);

  if (failed || reducedMotion) {
    return <Image src={poster} alt="" sizes={sizes} fill style={{ objectFit: "contain" }} />;
  }

  return (
    <video
      ref={videoRef}
      muted
      loop
      playsInline
      preload="none"
      poster={poster}
      onError={() => setFailed(true)}
      style={{ width: "100%", height: "100%", display: "block", objectFit: "contain" }}
    />
  );
}

function PlayerHubFeaturePreview() {
  const [view, setView] = useState<PlayerHubTourView>("profile");
  const [tourPlaying, setTourPlaying] = useState(true);
  const prefersReducedMotion = useSyncExternalStore(
    subscribeToReducedMotion,
    getReducedMotionPreference,
    () => false,
  );
  const isTourPlaying = tourPlaying && !prefersReducedMotion;
  const activeTab = view === "community" ? "communities" : view;

  useEffect(() => {
    if (!isTourPlaying) return;

    const timer = window.setInterval(() => {
      setView((current) => {
        const index = PLAYER_HUB_TOUR_VIEWS.indexOf(current);
        return PLAYER_HUB_TOUR_VIEWS[(index + 1) % PLAYER_HUB_TOUR_VIEWS.length];
      });
    }, 3100);

    return () => window.clearInterval(timer);
  }, [isTourPlaying]);

  const selectView = (nextView: PlayerHubTourView) => {
    setView(nextView);
    setTourPlaying(false);
  };

  return (
    <div className="dzn-hub-tour" role="group" aria-label="Interactive DZN Player Hub preview" data-tour-playing={isTourPlaying}>
      <div className="dzn-hub-tour__window">
        <aside className="dzn-hub-tour__rail" aria-hidden="true">
          <span className="dzn-hub-tour__rail-mark">D</span>
          <i className="dzn-hub-tour__rail-icon dzn-hub-tour__rail-icon--active" />
          <i className="dzn-hub-tour__rail-icon" />
          <i className="dzn-hub-tour__rail-icon" />
          <span className="dzn-hub-tour__rail-spacer" />
          <i className="dzn-hub-tour__rail-icon dzn-hub-tour__rail-icon--small" />
        </aside>

        <div className="dzn-hub-tour__app">
          <header className="dzn-hub-tour__topbar">
            <div className="dzn-hub-tour__brand">
              <span>DZN / PLAYER HUB</span>
              <strong>PLAYER SPACE</strong>
            </div>
            <div className="dzn-hub-tour__top-actions">
              <span className="dzn-hub-tour__sync"><i /> SYNCED</span>
              <button
                className="dzn-hub-tour__tour-button"
                type="button"
                aria-label={prefersReducedMotion ? "Automatic tour disabled by reduced motion preference" : isTourPlaying ? "Pause guided Player Hub tour" : "Restart guided Player Hub tour"}
                title={prefersReducedMotion ? "Use the tabs to explore" : isTourPlaying ? "Pause guided tour" : "Restart guided tour"}
                disabled={prefersReducedMotion}
                onClick={() => {
                  if (prefersReducedMotion) return;
                  if (isTourPlaying) {
                    setTourPlaying(false);
                  } else {
                    setView("profile");
                    setTourPlaying(true);
                  }
                }}
              >
                {prefersReducedMotion ? null : isTourPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                <span>{prefersReducedMotion ? "MANUAL" : isTourPlaying ? "PAUSE" : "TOUR"}</span>
              </button>
            </div>
          </header>

          <div className="dzn-hub-tour__nav" role="group" aria-label="Player Hub demo sections">
            <button type="button" aria-pressed={activeTab === "profile"} onClick={() => selectView("profile")}>
              Profile
            </button>
            <button type="button" aria-pressed={activeTab === "records"} onClick={() => selectView("records")}>
              Records
            </button>
            <button type="button" aria-pressed={activeTab === "communities"} onClick={() => selectView("communities")}>
              Communities
            </button>
          </div>

          <section
            className="dzn-hub-tour__view dzn-hub-tour__profile"
            aria-label="Sample player profile"
            aria-hidden={activeTab !== "profile"}
            hidden={activeTab !== "profile"}
          >
            <div className="dzn-hub-tour__profile-main">
              <span className="dzn-hub-tour__avatar"><UserRound aria-hidden="true" /></span>
              <div className="dzn-hub-tour__identity">
                <span>DAYZ / EU CONSOLE</span>
                <strong>RAVEN_07</strong>
                <small><i /> DZN PROFILE LINKED</small>
              </div>
              <span className="dzn-hub-tour__rank"><b>III</b><small>SEASON<br />RANK</small></span>
            </div>
            <div className="dzn-hub-tour__profile-stats">
              <span><b>128</b><small>COMBAT</small></span>
              <span><b>94h</b><small>SURVIVAL</small></span>
              <span><b>36</b><small>BUILDS</small></span>
            </div>
          </section>

          <section
            className="dzn-hub-tour__view dzn-hub-tour__records"
            aria-label="Sample player records"
            aria-hidden={activeTab !== "records"}
            hidden={activeTab !== "records"}
          >
            <div className="dzn-hub-tour__view-heading"><strong>SEASON RECORDS</strong><span>VERIFIED ACTIVITY</span></div>
            <div className="dzn-hub-tour__record"><span>Combat <b>128 KILLS</b></span><i><em className="dzn-hub-tour__record-fill--one" /></i></div>
            <div className="dzn-hub-tour__record"><span>Survival <b>94 HOURS</b></span><i><em className="dzn-hub-tour__record-fill--two" /></i></div>
            <div className="dzn-hub-tour__record"><span>Building <b>36 BUILDS</b></span><i><em className="dzn-hub-tour__record-fill--three" /></i></div>
          </section>

          <section
            className="dzn-hub-tour__view dzn-hub-tour__communities"
            aria-label="Connected DayZ communities"
            aria-hidden={activeTab !== "communities"}
            hidden={activeTab !== "communities"}
          >
            {view === "community" ? (
              <>
                <button className="dzn-hub-tour__back" type="button" onClick={() => selectView("communities")}>
                  <ArrowLeft aria-hidden="true" /> BACK TO COMMUNITIES
                </button>
                <div className="dzn-hub-tour__server-detail">
                  <span className="dzn-hub-tour__server-crest">F</span>
                  <div><strong>FROSTLINE / EU</strong><small>PVP · CONSOLE · SURVIVAL</small></div>
                  <span className="dzn-hub-tour__online"><i /> LIVE</span>
                </div>
                <div className="dzn-hub-tour__server-metrics">
                  <span><b>42 / 60</b><small>PLAYERS ONLINE</small></span>
                  <span><b>CONNECTED</b><small>PLAYER PROFILE</small></span>
                </div>
              </>
            ) : (
              <>
                <div className="dzn-hub-tour__view-heading"><strong>YOUR COMMUNITIES</strong><span>2 CONNECTED</span></div>
                <button
                  className="dzn-hub-tour__community-row"
                  type="button"
                  aria-label="Open Frostline EU community preview"
                  onClick={() => selectView("community")}
                >
                  <span className="dzn-hub-tour__server-crest">F</span>
                  <span className="dzn-hub-tour__community-name"><strong>FROSTLINE / EU</strong><small>PVP · CONSOLE</small></span>
                  <span className="dzn-hub-tour__community-players"><i />42 ONLINE</span>
                  <ArrowUpRight aria-hidden="true" />
                </button>
                <div className="dzn-hub-tour__community-row dzn-hub-tour__community-row--secondary">
                  <span className="dzn-hub-tour__server-crest">N</span>
                  <span className="dzn-hub-tour__community-name"><strong>NORTHSTAR</strong><small>PVE · EU CONSOLE</small></span>
                  <span className="dzn-hub-tour__community-players"><i />18 ONLINE</span>
                </div>
              </>
            )}
          </section>

          {isTourPlaying ? (
            <span className="dzn-hub-tour__cursor" aria-hidden="true">
              <svg viewBox="0 0 19 25" focusable="false"><path d="M1.5 1.5 2.2 21l5-4.8 3.1 6.5 3.1-1.5-3-6.6 6.6-.4L1.5 1.5Z" /></svg>
              <i />
            </span>
          ) : null}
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
    <div
      className={"dzn-feature-artwork dzn-feature-artwork--" + variant}
      aria-hidden={variant === "player-hub" ? undefined : true}
    >
      {variant === "discovery" ? (
        <DznOperationalGlobe nodes={DISCOVERY_COUNTRY_NODES} showcase />
      ) : variant === "leaderboards" ? (
        <LeaderboardFeaturePreview />
      ) : variant === "player-hub" ? (
        <PlayerHubFeaturePreview />
      ) : variant === "events" ? (
        <ServerWarsPreview poster={src} sizes={sizes} />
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
