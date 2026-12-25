import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const poster = "/leaderboards/ridgeline.webp";

export function RidgeFilm() {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState<boolean | null>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    let inView = false;
    let current = true;
    const reconcile = () => {
      const shouldPlay = choice ?? (!motion.matches && !connection?.saveData);
      if (!shouldPlay || !inView || document.hidden) {
        video.pause();
        return;
      }
      if (!video.hasAttribute("src")) {
        video.src = window.matchMedia("(max-width: 760px)").matches
          ? "/leaderboards/ridgeline-small.mp4"
          : "/leaderboards/ridgeline.mp4";
      }
      video.play().catch(() => {
        if (current && video.paused) setPlaying(false);
      });
    };
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      reconcile();
    });
    observer.observe(video);
    motion.addEventListener("change", reconcile);
    document.addEventListener("visibilitychange", reconcile);
    return () => {
      current = false;
      observer.disconnect();
      motion.removeEventListener("change", reconcile);
      document.removeEventListener("visibilitychange", reconcile);
      video.pause();
    };
  }, [choice]);

  return (
    <>
      <video
        ref={ref} aria-hidden="true" className="summit-film" muted loop playsInline
        poster={poster} preload="none" disablePictureInPicture
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => setFailed(true)}
      />
      {!failed && (
        <button type="button" className="summit-motion" aria-label={playing ? "Pause background video" : "Play background video"} onClick={() => setChoice(!playing)}>
          {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </button>
      )}
    </>
  );
}
