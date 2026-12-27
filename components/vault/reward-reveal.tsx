"use client";

import { weaponSkin } from "@/lib/armoury";
import { ChevronLeft, ChevronRight, Expand, Move3d, Shirt } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { gearSlot } from "@/lib/survivor";
import type { VaultCatalogItem as Item } from "@/lib/vault";
import { gearStyle, SupplyArt } from "./supply-art";
import styles from "./reward-reveal.module.css";

type Phase = "loading" | "ready" | "fallback";
type Viewer = ReturnType<typeof import("./tide-viewer").mount>;

// Overlap loading the viewer with the seal animation. Model requests only
// start when their corresponding confirmed item is actually presented.
export function prepareReveal() {
  void import("./tide-viewer").catch(() => undefined);
}

export function hasRewardModel(item: Item) {
  const slot = gearSlot(item);
  return !!slot && slot !== "frame" && slot !== "card" && slot !== "backdrop";
}

// Keep one renderer through swaps. Only show its pixels after the new item's
// first draw. Failed loads always leave the edition artwork available.
export function RewardModel({
  item,
  motion,
  onShown,
}: {
  item: Item;
  motion: boolean;
  onShown?: (id: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [shown, setShown] = useState<{ id: string; phase: Phase }>();
  const phase = shown?.id === item.id ? shown.phase : "loading";
  const report = useEffectEvent((status: Phase) => {
    setShown({ id: item.id, phase: status });
    if (status !== "loading") onShown?.(item.id);
  });
  useEffect(
    () => () => {
      viewer.current?.dispose();
      viewer.current = null;
    },
    [],
  );
  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => {
      active = false;
      viewer.current?.dispose();
      viewer.current = null;
      report("fallback");
    }, 10000);
    async function load() {
      try {
        const { mount } = await import("./tide-viewer");
        if (!active || !canvas.current) return;
        viewer.current ??= mount(canvas.current, (status) => report(status));
        await viewer.current.showReward(item);
      } catch {
        if (active) report("fallback");
      } finally {
        clearTimeout(timeout);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [item]);

  return (
    <div className={styles.model} data-model={phase}>
      {phase !== "ready" && <SupplyArt item={item} motion={motion} />}
      <canvas
        ref={canvas}
        tabIndex={phase === "ready" ? 0 : -1}
        aria-hidden={phase !== "ready"}
        aria-label={item.name + " in 3D. Drag or use the left and right arrow keys to rotate."}
      />
      {phase !== "fallback" && (
        <span className={styles.hint} aria-hidden="true">
          <Move3d size={14} /> {phase === "loading" ? "Loading 3D" : "Drag to rotate"}
        </span>
      )}
    </div>
  );
}

type Props = {
  items: Item[];
  motion: boolean;
  test?: boolean;
  onInspect: (item: Item) => void;
};

export function RewardReveal({ items, motion, test, onInspect }: Props) {
  const [index, setIndex] = useState(0);
  const [manual, setManual] = useState(false);
  const [shown, setShown] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const current = Math.min(index, Math.max(0, items.length - 1));
  const item = items[current];
  const model = item && hasRewardModel(item);
  const advance = motion && !manual && index + 1 < items.length && (!model || shown === item.id);

  useEffect(() => {
    stage.current?.closest(".case-stage")?.scrollIntoView({ block: "nearest" });
  }, []);
  useEffect(() => {
    const windowBox = stage.current;
    const bar = progress.current;
    if (!advance || !windowBox || !bar) return;
    // Give each reward a complete revolution in view, even after tab switches.
    let frame = 0,
      elapsed = 0,
      previous = 0;
    const tick = (time: number) => {
      if (previous && !document.hidden) elapsed += Math.min(time - previous, 120);
      previous = time;
      bar.style.transform = "scaleX(" + Math.min(1, elapsed / 5800) + ")";
      if (elapsed >= 5800) setIndex(index + 1);
      else frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        cancelAnimationFrame(frame);
        previous = 0;
        if (entry.intersectionRatio >= 0.45) frame = requestAnimationFrame(tick);
      },
      { threshold: 0.45 },
    );
    observer.observe(windowBox);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [advance, index, item?.id]);

  if (!item) return <p>These rewards are no longer in this Vault.</p>;
  function select(next: number) {
    setManual(true);
    setIndex((next + items.length) % items.length);
  }

  return (
    <section className={styles.reveal} style={gearStyle(item)} aria-label={test ? "Test rewards" : "Unlocked rewards"}>
      <div ref={stage} className={styles.stage} onPointerDown={() => setManual(true)} onKeyDown={() => setManual(true)}>
        {motion && (
          <div className={styles.light} key={item.id} aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        )}
        {model ? (
          <RewardModel item={item} motion={motion} onShown={setShown} />
        ) : (
          <div className={styles.print} key={item.id}>
            <SupplyArt item={item} motion={motion} />
          </div>
        )}
      </div>
      <div className={styles.controls}>
        <button
          type="button"
          aria-label="Previous reward"
          disabled={items.length < 2}
          onClick={() => select(current - 1)}
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <small>
            {current === 3 ? "Bonus" : test ? "Preview" : "Unlocked"} {current + 1} / {items.length} · {item.rarity}{" "}
            {weaponSkin(item)?.motif ?? item.kind}
          </small>
          <h3>{item.name}</h3>
        </div>
        <button type="button" aria-label="Next reward" disabled={items.length < 2} onClick={() => select(current + 1)}>
          <ChevronRight size={20} />
        </button>
      </div>
      <div className={styles.rail}>
        {items.map((reward, i) => (
          <button
            type="button"
            key={reward.id}
            title={reward.name}
            aria-label={(i === 3 ? "Bonus reward, " : "") + reward.name + ", " + reward.rarity + " " + reward.kind}
            aria-pressed={reward.id === item.id}
            style={gearStyle(reward)}
            onClick={() => select(i)}
          >
            <SupplyArt item={reward} motion={false} />
            {i === 3 && <b>Bonus</b>}
            {i === index && advance && <span className={styles.progress} ref={progress} />}
          </button>
        ))}
        <button
          type="button"
          className={styles.inspect}
          onClick={() => {
            setManual(true);
            onInspect(item);
          }}
        >
          {test ? <Shirt size={16} /> : <Expand size={16} />} {test ? "Try on" : "Inspect"}
        </button>
      </div>
    </section>
  );
}
