"use client";

import { ServerScene } from "@/components/servers/server-scene";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { Menu, X } from "lucide-react";
import { DznLogo } from "@/components/dzn/dzn-logo";
import styles from "./owner-workspace.module.css";

function compactLayout() {
  return window.matchMedia("(max-width: 1023px)").matches;
}

function watchLayout(update: () => void) {
  const media = window.matchMedia("(max-width: 1023px)");
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}

// Keep a single copy of the links, plan controls and account actions. On small
// screens a native dialog provides keyboard containment, Escape and focus return.
export function OwnerWorkspace({ section, navigation, picker, tools, alerts, children }: {
  section: string;
  navigation: ReactNode;
  picker: ReactNode;
  tools: ReactNode;
  alerts: ReactNode;
  children: ReactNode;
}) {
  const compact = useSyncExternalStore(watchLayout, compactLayout, () => false);
  const drawer = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const lastSection = useRef(section);

  useEffect(() => {
    if (lastSection.current === section) return;
    lastSection.current = section;
    drawer.current?.close();
    content.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [section]);

  return (
    <div className={styles.workspace}>
      {!compact && <aside className={styles.rail}><DznLogo compact />{navigation}</aside>}
      <div className={styles.column}>
        <header className={styles.toolbar}>
          {compact && <>
            <button type="button" className={styles.menu} aria-label="Open dashboard menu" aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}>
              <Menu size={21} />
            </button>
            <dialog ref={drawer} aria-label="Dashboard menu" className={styles.drawer}
              onClick={(event) => {
                if (event.target instanceof Element && event.target.closest("a,button")) drawer.current?.close();
              }}>
              <div className={styles.drawerHead}>
                <DznLogo compact />
                <button type="button" aria-label="Close dashboard menu" onClick={() => drawer.current?.close()}><X /></button>
              </div>
              {navigation}
              {tools}
            </dialog>
          </>}
          {picker}
          {!compact && tools}
          {alerts}
        </header>
        <div className={styles.content} tabIndex={-1} role="region" aria-label={section} ref={content}>
          {children}
        </div>
      </div>
    </div>
  );
}

// Motion is confined to the panorama. The image and all owner controls stay
// readable without JavaScript, with reduced motion or on a background tab.
export function Watchtower({ children, server }: { children: ReactNode; server: { public_slug?: string | null; server_type?: string; server_category?: string | null; server_mode?: string | null } }) {
  const scene = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = scene.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    let visible = false;
    const update = () => node.toggleAttribute("data-running", visible && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return (
    <div className={styles.hero} ref={scene}>
      <div aria-hidden="true" className={styles.sky}>
        {server.public_slug ? <ServerScene surface="dashboard" slug={server.public_slug}
          mode={server.server_category || server.server_mode || server.server_type} /> : <>
          <div className={styles.outpost}><i className={styles.searchlight} /></div>
          <i className={styles.aurora} />
          <i className={styles.fog} />
          <i className={styles.embers} />
        </> }
      </div>
      <div className={styles.heroCopy}>{children}</div>
    </div>
  );
}
