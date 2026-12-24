"use client";

import { useEffect, useRef } from "react";

type Props = { frame: number | string; scene?: never } | { scene: string; frame?: never };

export function ArtMotion({ frame, scene }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let live = true;
    let stop: (() => void) | undefined;
    void import("./motion/clock").then(({ mount }) => {
      if (live) stop = mount(canvas, frame, scene);
    }).catch(() => { /* CSS artwork stays intact when the chunk is offline. */ });
    return () => { live = false; stop?.(); };
  }, [frame, scene]);
  return <canvas ref={ref} aria-hidden="true" className="dzn-art-motion"
    data-rim={frame} data-weather={scene} width={1} height={1}/>;
}
