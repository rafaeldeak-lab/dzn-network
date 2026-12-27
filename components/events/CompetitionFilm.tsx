"use client";

import { Trophy } from "lucide-react";
import { useEffect, useRef } from "react";

import styles from "./competition.module.css";

// Keep the poster until the film is on screen and playback is allowed.
export function useVisibleFilm(threshold = 0.15) {
  const player = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = player.current;
    if (!video || !("IntersectionObserver" in window)) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
    let visible = false;
    const sync = () => {
      if (!visible || document.hidden || motion.matches || connection?.saveData) {
        video.pause();
        return;
      }
      void video.play().catch(() => { /* The still frame remains visible if autoplay is blocked. */ });
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= threshold;
      sync();
    }, { threshold });
    observer.observe(video);
    motion.addEventListener("change", sync);
    connection?.addEventListener?.("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", sync);
      connection?.removeEventListener?.("change", sync);
      document.removeEventListener("visibilitychange", sync);
      video.pause();
    };
  }, [threshold]);
  return player;
}

export function StadiumFilm() {
  const player = useVisibleFilm();
  return (
    <div className={styles.art}>
      <video ref={player} src="/media/competition-centre/stadium.mp4" aria-hidden="true" loop muted playsInline
        preload="none" poster="/media/competition-centre/stadium.webp" />
    </div>
  );
}

export function IdeasFilm() {
  const player = useVisibleFilm();
  return (
    <video ref={player} src="/media/competition-centre/outpost.mp4" aria-hidden="true" loop muted playsInline
      preload="none" disablePictureInPicture poster="/media/competition-centre/outpost.webp" />
  );
}

export function BracketFilm() {
  const player = useVisibleFilm(0.55);
  return (
    <figure className={styles.bracketFilm} aria-label="Server Wars example bracket">
      <video ref={player} src="/media/competition-centre/knockout.mp4" poster="/media/competition-centre/knockout.webp"
        loop muted playsInline preload="none" width="800" height="506" aria-hidden="true" />
      <figcaption>
        <div className={styles.kicker}><Trophy size={16} />Server Wars example</div>
        <h2>Road to the final</h2>
        <p>Eight fictional servers face off in a knockout tournament. Each win takes a server to the next round.</p>
        <ol aria-label="Servers in each round">
          <li><strong>8</strong>Quarter-finals</li>
          <li><strong>4</strong>Semi-finals</li>
          <li><strong>2</strong>Final</li>
          <li><strong>1</strong>Champion</li>
        </ol>
      </figcaption>
    </figure>
  );
}
