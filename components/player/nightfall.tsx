"use client";

import { useEffect, useRef } from "react";
import hub from "./player-hub.module.css";

// Keep the same flight in progress when the player switches panels or turns a phone.
export function Nightfall() {
  const movie = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = movie.current;
    if (!video) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
    let visible = false;
    const update = () => {
      if (!visible || document.hidden || motion.matches || connection?.saveData) {
        video.pause();
        return;
      }
      if (!video.hasAttribute("src")) {
        video.src = window.matchMedia("(max-width: 1000px)").matches
          ? "/media/player-hub/nightfall-small.mp4"
          : "/media/player-hub/nightfall.mp4";
      }
      video.muted = true;
      void video.play().catch(() => { /* The poster covers blocked autoplay. */ });
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer.observe(video);
    motion.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    connection?.addEventListener?.("change", update);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
      connection?.removeEventListener?.("change", update);
      video.pause();
    };
  }, []);

  return <div className={hub.scene} aria-hidden="true">
    <video ref={movie} muted playsInline loop disablePictureInPicture preload="none" poster="/media/player-hub/nightfall.webp" tabIndex={-1}/>
  </div>;
}
