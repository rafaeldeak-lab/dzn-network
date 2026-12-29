"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

const DiscoveryEarth = dynamic(
  () => import("./discovery-earth").then((module) => module.DiscoveryEarth),
  { ssr: false },
);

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

const featureFilms: Partial<Record<DznFeatureArtworkVariant, { desktop: string; mobile: string }>> = {
  "player-hub": { desktop: "/media/feature-artwork/player-hub-tour.webm", mobile: "/media/feature-artwork/player-hub-tour-mobile.webm" },
  "owner-tools": { desktop: "/media/feature-artwork/owner-tools-tour.webm", mobile: "/media/feature-artwork/owner-tools-tour-mobile.webm" },
  "network-stats": { desktop: "/media/feature-artwork/network-stats-tour.webm", mobile: "/media/feature-artwork/network-stats-tour-mobile.webm" },
  community: { desktop: "/media/feature-artwork/community-tour.webm", mobile: "/media/feature-artwork/community-tour-mobile.webm" },
  "games-hub": { desktop: "/media/feature-artwork/games-hub-tour.webm", mobile: "/media/feature-artwork/games-hub-tour-mobile.webm" },
};

const motionArt: Record<DznFeatureArtworkVariant, ReactNode> = {
  network: null,
  leaderboards: (
    <>
      <path className="dzn-art__trace dzn-art__trace--orange" d="M97 418 C225 395 287 342 386 364 S561 275 646 291 800 211 924 198" />
      <circle className="dzn-art__pulse dzn-art__pulse--orange" cx="386" cy="364" r="15" />
      <circle className="dzn-art__pulse" cx="646" cy="291" r="18" />
      <path className="dzn-art__trace dzn-art__trace--fine" d="M120 96 H884" />
    </>
  ),
  discovery: null,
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


const PLAYER_HUB_REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeToReducedMotion(onChange: () => void) {
  const query = window.matchMedia(PLAYER_HUB_REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotionPreference() {
  return window.matchMedia(PLAYER_HUB_REDUCED_MOTION_QUERY).matches;
}

function subscribeToNarrowViewport(onChange: () => void) {
  const query = window.matchMedia("(max-width: 640px)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getNarrowViewport() {
  return window.matchMedia("(max-width: 640px)").matches;
}

export function FeatureFilm({ src: standardSrc, hdSrc, mobileSrc, poster, sizes, fit = "contain", priority = false, posterOnSaveData = false }: {
  src: string;
  hdSrc?: string;
  mobileSrc?: string;
  posterOnSaveData?: boolean;
  poster: string;
  sizes: string;
  fit?: "contain" | "cover";
  priority?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [retryStandard, setRetryStandard] = useState(false);
  const [failed, setFailed] = useState(false);
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, getReducedMotionPreference, () => true);
  const narrow = useSyncExternalStore(subscribeToNarrowViewport, getNarrowViewport, () => false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || failed || reducedMotion || typeof IntersectionObserver === "undefined") return;

    const connection = (navigator as Navigator & {
      connection?: EventTarget & { saveData?: boolean; effectiveType?: string };
    }).connection;
    const limited = connection?.saveData || ["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "");
    const baseSrc = mobileSrc && narrow ? mobileSrc : standardSrc;
    const src = hdSrc && !(mobileSrc && narrow) && !limited && !retryStandard ? hdSrc : baseSrc;
    function playbackError() {
      if (video !== videoRef.current) return;
      if (src !== baseSrc) setRetryStandard(true);
      else setFailed(true);
    }

    let visible = false;
    function updatePlayback() {
      if (!video) return;
      if (!visible || document.hidden || (posterOnSaveData && connection?.saveData)) {
        video.pause();
        if (posterOnSaveData && connection?.saveData && video.hasAttribute("src")) {
          video.removeAttribute("src");
          video.load();
        }
        return;
      }
      if (!video.hasAttribute("src")) video.src = src;
      video.play().catch((error) => {
        if (video !== videoRef.current || error.name === "AbortError") return;
        if (error.name === "NotAllowedError") setFailed(true);
        else playbackError();
      });
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
      updatePlayback();
    }, { threshold: 0.25 });
    video.addEventListener("error", playbackError);
    observer.observe(video);
    if (posterOnSaveData) connection?.addEventListener?.("change", updatePlayback);
    document.addEventListener("visibilitychange", updatePlayback);
    return () => {
      observer.disconnect();
      video.removeEventListener("error", playbackError);
      if (posterOnSaveData) connection?.removeEventListener?.("change", updatePlayback);
      document.removeEventListener("visibilitychange", updatePlayback);
      video.pause();
    };
  }, [failed, hdSrc, mobileSrc, narrow, posterOnSaveData, reducedMotion, retryStandard, standardSrc]);

  if (failed || reducedMotion) {
    return <Image src={poster} alt="" sizes={sizes} fill priority={priority} style={{ objectFit: fit }} />;
  }

  return (
    <video
      key={(retryStandard ? "retry" : "primary") + (mobileSrc && narrow ? "-mobile" : "-desktop")}
      className={mobileSrc ? "dzn-feature-film--responsive" : undefined}
      ref={videoRef}
      aria-hidden="true"
      muted
      loop
      playsInline
      preload="none"
      poster={poster}
      disablePictureInPicture={fit === "cover"}
      style={{ width: "100%", height: "100%", display: "block", objectFit: fit }}
    />
  );
}

export function DznFeatureArtwork({
  variant,
  src,
  sizes,
  priority = false,
}: DznFeatureArtworkProps) {
  const film = featureFilms[variant];
  return (
    <div
      className={"dzn-feature-artwork dzn-feature-artwork--" + variant}
      aria-hidden={variant === "discovery" ? undefined : true}
    >
      {variant === "network" ? (
        <FeatureFilm
          src="/media/feature-artwork/network-hero.mp4"
          hdSrc="/media/feature-artwork/network-hero-hd.mp4"
          poster={src}
          sizes={sizes}
          priority={priority}
          fit="cover"
          posterOnSaveData
        />
      ) : variant === "discovery" ? (
        <DiscoveryEarth />
      ) : variant === "leaderboards" ? (
        <LeaderboardFeaturePreview />
      ) : film ? (
        <FeatureFilm src={film.desktop} mobileSrc={film.mobile} poster={src} sizes={sizes} priority={priority} fit="cover" posterOnSaveData />
      ) : variant === "events" ? (
        <FeatureFilm src="/media/feature-artwork/events-bracket.mp4" poster={src} sizes={sizes} />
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
