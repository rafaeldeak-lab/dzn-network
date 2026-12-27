"use client";
import { useEffect, useRef } from "react";
import { fieldSeries } from "@/lib/store-field-series";
import type { VaultCatalogItem } from "@/lib/vault";
import { backdropArt } from "./supply-art";
import { useVaultMotion } from "./use-vault-motion";

export function weatherFor(item: VaultCatalogItem) {
  if (item.id === "nebula-chamber") return 0;
  const path = backdropArt(item);
  const design = fieldSeries.find(field => field.image === path);
  if (path?.endsWith("/cherno-black-ice.webp")) return 2;
  switch (design?.weather ?? item.effect) {
    case "frost": return 1;
    case "forest": return 3;
    case "storm": return 4;
    case "ember": case "gold": return 5;
    case "gas": case "toxic": return 6;
    case "mist": return path?.includes("pink-smoke") ? 7 : 8;
    default: return 8;
  }
}

export function LiveAtmosphere({ item }: { item: VaultCatalogItem }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const motion = useVaultMotion();
  const mode = weatherFor(item);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !motion) return;
    let active = true;
    let dispose: (() => void) | undefined;
    void import("./station-weather").then(({ animateWeather }) => {
      if (active) dispose = animateWeather(canvas, mode);
    }).catch(() => { /* Keep the original backdrop if motion is unavailable. */ });
    return () => { active = false; dispose?.(); };
  }, [mode, motion]);
  return motion ? <canvas className="tide-weather" ref={ref} aria-hidden="true"
    style={{ pointerEvents: "none" }} /> : null;
}
