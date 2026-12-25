"use client";

import { useEffect, useRef } from "react";

import styles from "./server-settings.module.css";

// Rendered from DZN's command outpost. The first frame doubles as the still for
// reduced motion, data saver and browsers that decline background playback.
export function SettingsOutpost() {
  const movie = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = movie.current;
    if (!video) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    function syncPlayback() {
      if (!video) return;
      if (motion.matches || connection?.saveData || document.hidden) {
        video.pause();
        return;
      }
      // Pick once per visit so turning a phone or resizing never restarts the patrol.
      if (!video.hasAttribute("src")) {
        video.src = window.matchMedia("(max-width: 900px)").matches
          ? "/media/settings/patrol-small.mp4"
          : "/media/settings/patrol.mp4";
      }
      video.muted = true;
      void video.play().catch(() => { /* The poster remains visible if autoplay is blocked. */ });
    }
    syncPlayback();
    motion.addEventListener("change", syncPlayback);
    document.addEventListener("visibilitychange", syncPlayback);
    return () => {
      motion.removeEventListener("change", syncPlayback);
      document.removeEventListener("visibilitychange", syncPlayback);
      video.pause();
    };
  }, []);

  return (
    <div className={styles.outpost} aria-hidden="true">
      <div className={styles.valley} />
      <div className={styles.sky}>
        <video ref={movie} muted loop playsInline disablePictureInPicture preload="none"
          poster="/media/settings/patrol.webp" tabIndex={-1} />
      </div>
      <div className={styles.drift}>
        {Array.from({ length: 22 }, (_, i) => (
          <i key={i} style={{
            left: `${((i * 37) % 101)}%`,
            animationDelay: `-${(i * 3.57) % 10}s`,
            animationDuration: `${7 + (i * 5) % 6}s`,
          }} />
        ))}
      </div>
    </div>
  );
}

// A small topographic signature on the listing panels. Purely decorative.
export function Terrain({ variant }: { variant: "ridge" | "valley" }) {
  return (
    <svg className={styles.terrain} data-map={variant} aria-hidden="true" viewBox="0 0 300 120" fill="none">
      <g>
        {Array.from({ length: 20 }, (_, i) => (
          <path key={i} stroke="currentColor" strokeWidth={i % 5 === 0 ? 1 : 0.55}
            d={`M ${-40 + i * 12} -6 c 70 60 -20 53 33 89 s 51 -4 104 57`}
            transform={`rotate(${i * 1.65 - 12} 170 40) translate(${7 * Math.sin(i * 0.48)} 0)`} />
        ))}
      </g>
      <path stroke="currentColor" strokeDasharray="3 5" d="M30 122 102 53 206 37 251 77 310 12" />
      <circle cx="206" cy="37" r="3" fill="currentColor" />
      <circle className={styles.ping} cx="206" cy="37" r="9" stroke="currentColor" />
    </svg>
  );
}
