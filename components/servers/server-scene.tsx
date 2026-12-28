"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArtMotion } from "@/components/vault/art-motion";
import { isModeScene, sceneBanner, sceneBatchSize, sceneImage, sceneMode, type PublicServerScene } from "@/lib/server-scenes";

type Entry = { value?: PublicServerScene; listeners: Set<() => void>; request: number };
const visible = new Map<string, Entry>();
const pending = new Set<string>();
let timer: number | undefined;
let refresh: number | undefined;
let channel: BroadcastChannel | undefined;

function enqueue(slug: string) {
  pending.add(slug);
  if (timer === undefined) timer = window.setTimeout(flush, 48);
}

function flush() {
  timer = undefined;
  const slugs = [...pending].filter(slug => visible.has(slug));
  pending.clear();
  for (let i = 0; i < slugs.length; i += sceneBatchSize) void load(slugs.slice(i, i + sceneBatchSize));
}

async function load(slugs: string[]) {
  const params = new URLSearchParams();
  const batch = slugs.map(slug => {
    params.append("slug", slug);
    const entry = visible.get(slug)!;
    return { slug, entry, request: ++entry.request };
  });
  let rows: PublicServerScene[] = [];
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch("/api/public/server-scenes?" + params, {
      credentials: "omit", cache: "no-store", signal: controller.signal,
    });
    const result = response.ok ? await response.json() : null;
    if (result?.ok && Array.isArray(result.scenes)) rows = result.scenes;
  } catch { /* Use category art when we cannot verify publication. */ }
  finally { window.clearTimeout(timeout); }
  for (const { slug, entry, request } of batch) {
    if (entry !== visible.get(slug) || request !== entry.request) continue;
    entry.value = rows.find(row => row?.slug === slug);
    entry.listeners.forEach(notify => notify());
  }
}

function reloadVisible() {
  if (!document.hidden) visible.forEach((_, slug) => enqueue(slug));
}

function invalidate() {
  visible.forEach(entry => {
    entry.request++;
    entry.value = undefined;
    entry.listeners.forEach(notify => notify());
  });
  reloadVisible();
}

export function announceSceneChange() {
  invalidate();
  try {
    const bus = new BroadcastChannel("dzn-server-scenes");
    bus.postMessage("refresh");
    bus.close();
  } catch { /* Visible cards also recheck on focus and every minute. */ }
}

function subscribe(slug: string, notify: () => void) {
  if (!slug) return () => {};
  if (!visible.size) {
    refresh = window.setInterval(reloadVisible, 60000);
    document.addEventListener("visibilitychange", reloadVisible);
    try {
      channel = new BroadcastChannel("dzn-server-scenes");
      channel.onmessage = invalidate;
    } catch { /* Cross-tab updates are optional. */ }
  }
  let entry = visible.get(slug);
  if (!entry) {
    entry = { listeners: new Set(), request: 0 };
    visible.set(slug, entry);
    enqueue(slug);
  }
  entry.listeners.add(notify);
  return () => {
    entry.listeners.delete(notify);
    if (!entry.listeners.size) visible.delete(slug);
    if (!visible.size) {
      window.clearInterval(refresh);
      document.removeEventListener("visibilitychange", reloadVisible);
      channel?.close();
      channel = undefined;
    }
  };
}

type SceneProps = {
  slug?: string | null;
  mode?: string | null;
  draft?: Pick<PublicServerScene, "choice" | "featured">;
  surface?: "card" | "profile" | "compact" | "vault" | "tile" | "dashboard";
  className?: string;
};

export function ServerScene({ slug, mode, draft, surface = "card", className = "" }: SceneProps) {
  const root = useRef<HTMLSpanElement>(null);
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    let inView = typeof IntersectionObserver === "undefined";
    const update = () => setActive(inView && !document.hidden);
    const observer = inView ? null : new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer?.observe(node);
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const key = active && slug ? slug : "";
  const observe = useCallback((fn: () => void) => subscribe(key, fn), [key]);
  const result = useSyncExternalStore(observe, () => visible.get(key)?.value, () => undefined);
  const category = sceneMode(result?.mode ?? mode);
  const selection = draft ?? result;
  const choice = selection?.choice;
  const banner = !choice && sceneBanner(result?.banner);
  const custom = banner && banner !== failed ? banner : undefined;
  const theme = !choice && !custom && result?.theme && /^\/themes\/[a-z0-9-]+\.svg$/.test(result.theme) ? result.theme : undefined;
  const variant = choice === "nebula" || isModeScene(choice) ? choice : "action";
  const image = custom || theme || sceneImage(category, variant);
  const weather = custom ? null : theme ? theme.slice(8, -4).replaceAll("-", "_")
    : variant === "nebula" ? "portal" : "server-" + category;
  return <><span ref={root} className={"dzn-server-scene " + className} aria-hidden="true"
    data-surface={surface} data-mode={category} data-art={custom ? "banner" : theme ? "theme" : variant}
    data-playing={active || undefined}>
    <span className="dzn-server-picture">
      {/* Advert banners are public Pro images. No referrer or owner-supplied CSS. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false}
        onError={() => { if (custom) setFailed(custom); }} />
    </span>
    {active && weather && surface !== "compact" && surface !== "tile" && <ArtMotion scene={weather} />}
  </span>
    {selection?.featured === "citadel" && (surface === "card" || surface === "profile" || surface === "dashboard") &&
      <span aria-hidden="true" className="dzn-server-citadel" />}
  </>;
}
