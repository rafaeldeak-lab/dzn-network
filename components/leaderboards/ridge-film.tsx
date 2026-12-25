import { useEffect, useRef } from "react";

export function ArenaFilm() {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const reconcile = () => {
      if (motion.matches || connection?.saveData || document.hidden) {
        video.pause();
        return;
      }
      if (!video.hasAttribute("src")) {
        video.src = window.matchMedia("(max-width: 760px)").matches
          ? "/leaderboards/arena-small.mp4"
          : "/leaderboards/arena.mp4";
      }
      // Autoplay may be blocked on low power devices. The poster stays in place.
      void video.play().catch(() => {});
    };
    reconcile();
    motion.addEventListener("change", reconcile);
    document.addEventListener("visibilitychange", reconcile);
    return () => {
      motion.removeEventListener("change", reconcile);
      document.removeEventListener("visibilitychange", reconcile);
      video.pause();
    };
  }, []);

  return (
    <div className="summit-arena" aria-hidden="true">
      <video
        ref={ref} className="summit-film" muted loop playsInline tabIndex={-1}
        poster="/leaderboards/arena.webp" preload="none" disablePictureInPicture
      />
    </div>
  );
}
