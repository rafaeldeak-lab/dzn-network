"use client";

import Image from "next/image";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, Check, ChevronRight, CircleHelp, Columns2, Layers, Pause, Play } from "lucide-react";
import styles from "./plans.module.css";

import { startScene, type Scene } from "./scene-motion";

const Motion = createContext({ paused: false, toggle: () => {} });

export function ActionScenes({ children }: { children: ReactNode }) {
  const [paused, setPaused] = useState(false);
  return <Motion.Provider value={{ paused, toggle: () => setPaused(p => !p) }}>
    <main className={styles.plans} data-paused={paused}>{children}</main>
  </Motion.Provider>;
}

function SceneArt({ kind, className }: { kind: Scene; className: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { paused } = useContext(Motion);
  useEffect(() => {
    if (canvas.current && !paused) return startScene(canvas.current, kind);
  }, [kind, paused]);
  return <div aria-hidden="true" className={className}>
    <Image src={"/media/pricing/plans-" + kind + ".webp"} alt="" fill sizes={kind === "breakout" || kind === "stormfront" ? "100vw" : "(min-width: 800px) 50vw, 100vw"} priority={kind === "breakout"} />
    <canvas ref={canvas} />
  </div>;
}

export function CityScene() {
  return <SceneArt kind="stormfront" className={styles.city} />;
}

export function PlanWeather({ kind }: { kind: "whiteout" | "airlift" }) {
  return <SceneArt kind={kind} className={styles.weather} />;
}

export function Chase() {
  const { paused, toggle } = useContext(Motion);
  const Action = paused ? Play : Pause;
  const label = paused ? "Play background animations" : "Pause background animations";
  return <>
    <SceneArt kind="breakout" className={styles.scene} />
    <button type="button" className={styles.pause} title={label} aria-label={label} onClick={toggle}>
      <Action aria-hidden="true" />
    </button>
  </>;
}

const links = [
  ["choose-plan", "Plans", Layers], ["compare", "Compare", Columns2],
  ["pro-tools", "Pro tools", BookOpen], ["questions", "FAQs", CircleHelp],
] as const;

export function PlanNavigation() {
  const [current, setCurrent] = useState<string>(links[0][0]);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const sections = links.map(([id]) => document.getElementById(id));
    let frame = 0;
    const update = () => {
      frame = 0;
      const edge = (nav.current?.getBoundingClientRect().bottom ?? 0) + 64;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const id = sections.filter(s => s && s.getBoundingClientRect().top <= edge).pop()?.id;
      setCurrent(atBottom ? "questions" : id ?? "choose-plan");
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, []);
  return <nav ref={nav} aria-label="Owner plans" className={styles.nav}>
    {links.map(([id, label, Icon]) => <a key={id} href={"#" + id} aria-current={current === id ? "location" : undefined}>
      <Icon aria-hidden="true" />{label}
    </a>)}
  </nav>;
}

export function Comparison({ groups, children }: { groups: string[]; children: ReactNode[] }) {
  const [selected, setSelected] = useState(0);
  const [differences, setDifferences] = useState(false);
  return <div className={styles.comparison}>
    <div className={styles.filters}>
      <div role="group" aria-label="Compare by category">
        {groups.map((label, i) => <button key={label} type="button" aria-pressed={selected === i}
          onClick={() => setSelected(i)}>{label}</button>)}
      </div>
      <button type="button" aria-pressed={differences} onClick={() => setDifferences(!differences)}>
        <span><Check aria-hidden="true" /></span>Differences only
      </button>
    </div>
    <div aria-live="polite" data-differences={differences}>
      <div key={selected} className={styles.reveal}>{children[selected]}</div>
    </div>
  </div>;
}

export function FeatureGuide({ labels, children }: { labels: ReactNode[]; children: ReactNode[] }) {
  const [topic, setTopic] = useState(0);
  return <div className={styles.guide}>
    <div role="group" aria-label="Explore Pro features">
      {labels.map((label, i) => <button type="button" key={i} aria-pressed={topic === i}
        onClick={() => setTopic(i)}>{label}<ChevronRight aria-hidden="true" /></button>)}
    </div>
    <div aria-live="polite"><div key={topic} className={styles.reveal}>{children[topic]}</div></div>
  </div>;
}
