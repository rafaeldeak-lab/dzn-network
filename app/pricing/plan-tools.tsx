"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, Check, ChevronRight, CircleHelp, Columns2, Layers, Pause, Play } from "lucide-react";
import styles from "./plans.module.css";

export function Outpost() {
  const [paused, setPaused] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!frame.current || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const Action = paused ? Play : Pause;
  const label = paused ? "Play outpost animation" : "Pause outpost animation";
  return <>
    <div aria-hidden="true" className={styles.scene} ref={frame} data-paused={paused || !visible}>
      <Image src="/media/pricing/dzn-pricing-command-outpost-v1.webp" alt="" fill sizes="(max-width: 650px) 650px, 85vw" priority />
      <div className={styles.mist} />
      <div className={styles.beam} />
      <div className={styles.beacon} />
      <div className={styles.windows} />
      <div className={styles.flight}>
        <svg viewBox="0 0 104 44" fill="#060a14">
          <path d="M8 20 1 5h6l11 13 26 3 6-7h20l5 3c12 0 18 8 20 12 2 6-18 7-29 6l-18-3-6-6-27-5-6 5H5l3-6Z" />
          <path d="M76 19h5c4 1 8 5 10 9l-12-3Zm-4 0 3 6-8-1v-5Z" fill="#455374" />
          <path stroke="#060a14" strokeWidth="2.5" fill="none" d="M62 15V9M57 33l-3 6m27-5 2 6m-38-1 43 1 5-2" />
          <ellipse className={styles.rotor} cx="62" cy="9" rx="41" ry="1.5" />
          <circle cx="11" cy="19" r="6" fill="none" stroke="#10131f" strokeWidth="2" />
          <circle className={styles.lamp} cx="8" cy="8" r="2.4" fill="#ff6759" />
          <circle cx="91" cy="31" r="1.5" fill="#ffddb1" />
        </svg>
      </div>
    </div>
    <button type="button" className={styles.pause} title={label} aria-label={label} onClick={() => setPaused(!paused)}>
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
