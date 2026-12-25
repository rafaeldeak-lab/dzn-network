"use client";

import { Pause, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import styles from "./competition.module.css";

export function StadiumFilm() {
  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const paused = useRef<boolean | null>(null);

  useEffect(() => {
    const video = player.current;
    if (!video) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    let visible = false;
    const sync = () => {
      const stop = paused.current ?? (motion.matches || connection?.saveData);
      if (stop || document.hidden || !visible || video.closest("section")?.querySelector("dialog[open]")) {
        video.pause();
        return;
      }
      void video.play().catch(() => { /* Autoplay blocked. Keep the poster and manual play control. */ });
    };
    const preference = () => { paused.current = null; sync(); };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(video);
    const dialog = video.closest("section")?.querySelector("dialog");
    dialog?.addEventListener("close", sync);
    motion.addEventListener("change", preference);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", preference);
      dialog?.removeEventListener("close", sync);
      document.removeEventListener("visibilitychange", sync);
      video.pause();
    };
  }, []);

  return (
    <div className={styles.art}>
      <video ref={player} src="/media/competition-centre/stadium.mp4" aria-hidden="true" loop muted playsInline preload="none"
        poster="/media/competition-centre/stadium.webp" onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => setFailed(true)} hidden={failed} />
      {!failed && (
        <button type="button" className={styles.motion} aria-label={playing ? "Pause background" : "Play background"}
          onClick={() => {
            const video = player.current;
            if (!video) return;
            paused.current = !video.paused;
            if (video.paused) void video.play().catch(() => setFailed(true));
            else video.pause();
          }}>
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
      )}
    </div>
  );
}

export function BracketFilm({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  function show() {
    const modal = dialog.current;
    if (!modal) return;
    modal.showModal();
    onOpenChange?.(true);
    modal.closest("section")?.querySelector<HTMLVideoElement>("video[aria-hidden]")?.pause();
    if (player.current) {
      player.current.currentTime = 0;
      void player.current.play().catch(() => { /* Native controls remain available. */ });
    }
  }

  return (
    <>
      <button type="button" className={styles.secondary} onClick={show} aria-haspopup="dialog">
        <Play size={16} fill="currentColor" />Bracket preview
      </button>
      <dialog ref={dialog} aria-label="Server Wars bracket preview" className={styles.dialog}
        onClose={() => { player.current?.pause(); onOpenChange?.(false); }} onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <div>
          <header>
            <strong>Server Wars · Example bracket</strong>
            <button type="button" aria-label="Close preview" onClick={() => dialog.current?.close()}><X size={20} /></button>
          </header>
          {failed ? <p>Video unavailable. Each winning server advances to the next round.</p> : (
            <video controls muted playsInline preload="none" ref={player} src="/media/feature-artwork/events-bracket.mp4"
              aria-label="Eight fictional servers progress through quarter-finals, semi-finals and the final" onError={() => setFailed(true)} />
          )}
          <p>Eight fictional servers. Four quarter-finals, two semi-finals and one final decide the winner.</p>
        </div>
      </dialog>
    </>
  );
}
