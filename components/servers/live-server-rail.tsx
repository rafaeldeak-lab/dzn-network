"use client";

import { ServerScene } from "@/components/servers/server-scene";

import { matchesPublicServerDirectoryMode, type PublicServerDirectoryFilter } from "@/lib/public-server-directory-modes";
import { serverModeLabel } from "@/lib/server-modes";
import { RAIL_BLOCK, railPage, railPageSize } from "@/lib/server-rail-pages";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Eye, Radio, RadioTower, Star, Users } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { formatLifetimeListingViews, preserveLifetimeListingViews, rememberLifetimeListingViews } from "@/lib/listing-view-display";
import { formatPublicServerName } from "@/lib/public-display-text";

const SERVER_RAIL_REFRESH_MS = 30_000;
const SERVER_RAIL_REQUEST_TIMEOUT_MS = 10_000;
const SERVER_RAIL_INITIAL_RETRY_DELAY_MS = 1_500;

type RailItem = {
  id: string;
  slug: string | null;
  name: string;
  logoUrl: string | null;
  category: string;
  currentPlayers: number | null;
  maxPlayers: number | null;
  playerCountStatus?: string;
  ratingAverage: number | null;
  reviewCount: number;
  viewsAllTime: number | null;
  listingPlanKey: "free" | "starter" | "pro";
  isPro: boolean;
};

type RailResponse = {
  ok: boolean;
  items?: RailItem[];
  total?: number;
  block?: number;
  generated_at?: string;
  stale?: boolean;
};

function isStaleEmptyRailResponse(payload: RailResponse) {
  return payload.stale === true && (payload.items?.length ?? 0) === 0;
}

type RailLoaderOptions = {
  fetchRail: (signal: AbortSignal) => Promise<Response>;
  onPayload: (payload: RailResponse) => void;
  onUnavailable: () => void;
  onSettled: () => void;
  timeoutMs?: number;
};

export function createRailLoader({
  fetchRail,
  onPayload,
  onUnavailable,
  onSettled,
  timeoutMs = SERVER_RAIL_REQUEST_TIMEOUT_MS,
}: RailLoaderOptions) {
  let disposed = false;
  let requestInFlight = false;
  let activeRequestController: AbortController | null = null;

  const load = async () => {
    if (requestInFlight || disposed) return;
    requestInFlight = true;
    const requestController = new AbortController();
    activeRequestController = requestController;
    const requestTimeout = globalThis.setTimeout(() => requestController.abort(), timeoutMs);
    try {
      const response = await fetchRail(requestController.signal);
      const payload = response.ok ? await response.json() as RailResponse : null;
      if (disposed) return;
      if (payload?.ok && Array.isArray(payload.items)) onPayload(payload);
      else onUnavailable();
    } catch {
      if (!disposed) onUnavailable();
    } finally {
      globalThis.clearTimeout(requestTimeout);
      if (activeRequestController === requestController) activeRequestController = null;
      requestInFlight = false;
      if (!disposed) onSettled();
    }
  };

  return {
    load,
    dispose() {
      disposed = true;
      activeRequestController?.abort();
    },
  };
}

type RailProps = { className?: string; filter?: PublicServerDirectoryFilter };

export function LiveServerRail(props: RailProps) {
  return <ServerRotation key={props.filter ?? "All"} {...props} />;
}

function ServerRotation({ className = "", filter = "All" }: RailProps) {
  const [items, setItems] = useState<RailItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [responseStale, setResponseStale] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const hasConfirmedResponseRef = useRef(false);
  const initialFailureCountRef = useRef(0);
  const initialRetryTimerRef = useRef<number | null>(null);
  const initialRetryUsesFreshRequestRef = useRef(false);
  const loaderRef = useRef<ReturnType<typeof createRailLoader> | null>(null);

  const container = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(4);
  const [total, setTotal] = useState(0);
  const [index, setIndex] = useState(0);
  const [request, setRequest] = useState({ block: 0, target: -1, from: 0 });
  const [changing, setChanging] = useState(false);
  const [manual, setManual] = useState(false);
  const [visible, setVisible] = useState(false);
  const [hover, setHover] = useState(false);
  const [touching, setTouching] = useState(false);
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const ignoreClickUntil = useRef(0);
  const focusSlot = useRef<number | null>(null);
  const impressions = useRef(new Set<string>());

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const resize = new ResizeObserver(([entry]) => setSize(railPageSize(entry.contentRect.width)));
    resize.observe(element);
    let inView = false;
    const visibility = () => setVisible(inView && document.visibilityState === "visible");
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      visibility();
    });
    observer.observe(element);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      resize.disconnect();
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  useEffect(() => {
    let block = request.block;
    let confirmedBlock = request.from;
    let target: number | null = request.target;
    let selectingFirstBlock = false;
    const keepCurrentBlock = () => {
      block = confirmedBlock;
      target = null;
      setChanging(false);
      setResponseStale(true);
    };
    const clearInitialRetry = () => {
      if (initialRetryTimerRef.current !== null) window.clearTimeout(initialRetryTimerRef.current);
      initialRetryTimerRef.current = null;
    };

    const scheduleInitialRetry = () => {
      clearInitialRetry();
      initialRetryUsesFreshRequestRef.current = true;
      setReconnecting(true);
      initialRetryTimerRef.current = window.setTimeout(() => {
        initialRetryTimerRef.current = null;
        void loaderRef.current?.load();
      }, SERVER_RAIL_INITIAL_RETRY_DELAY_MS);
    };

    const loader = createRailLoader({
      fetchRail: (signal) => fetch(`/api/public/server-rail?block=${block}${filter === "All" ? "" : `&mode=${encodeURIComponent(filter)}`}`, {
          cache: initialRetryUsesFreshRequestRef.current ? "no-store" : "default",
          headers: { accept: "application/json" },
          signal,
        }),
      onPayload: (payload) => {
        if (!hasConfirmedResponseRef.current && isStaleEmptyRailResponse(payload)) {
          if (initialFailureCountRef.current === 0) {
            initialFailureCountRef.current += 1;
            scheduleInitialRetry();
            return;
          }
          initialRetryUsesFreshRequestRef.current = false;
          setReconnecting(false);
          setResponseStale(true);
          return;
        }
        if (isStaleEmptyRailResponse(payload)) return keepCurrentBlock();
        const count = payload.total ?? dedupeRailItems(payload.items ?? []).length;
        const payloadBlock = payload.block ?? 0;
        // Pick a page uniformly per visit, including a partial final page.
        // Don't flash or count the first block if a later one was drawn.
        if (target === -1) {
          const width = railPageSize(container.current?.clientWidth ?? 0);
          target = Math.floor(Math.random() * Math.ceil(count / width)) * width;
          const first = Math.floor(target / RAIL_BLOCK);
          if (first !== payloadBlock) {
            selectingFirstBlock = true;
            setRequest({ block: first, target, from: 0 });
            return;
          }
        }
        block = confirmedBlock = payloadBlock;
        const requested = target;
        setIndex((current) => {
          const next = requested ?? current;
          return Math.floor(next / RAIL_BLOCK) === payloadBlock && next < count ? next : payloadBlock * RAIL_BLOCK;
        });
        target = null;
        setTotal(count);
        setChanging(false);
        hasConfirmedResponseRef.current = true;
        initialFailureCountRef.current = 0;
        initialRetryUsesFreshRequestRef.current = false;
        clearInitialRetry();
        setReconnecting(false);
        const confirmedItems = (payload.items ?? []).map((item) => ({ ...item, viewsAllTime: rememberLifetimeListingViews(item.id, item.viewsAllTime) }));
        setItems((currentItems) => mergeRailViewTotals(currentItems, confirmedItems));
        setResponseStale(payload.stale === true);
      },
      onUnavailable: () => {
        if (hasConfirmedResponseRef.current) return keepCurrentBlock();
        if (!hasConfirmedResponseRef.current && initialFailureCountRef.current === 0) {
          initialFailureCountRef.current += 1;
          scheduleInitialRetry();
          return;
        }
        initialRetryUsesFreshRequestRef.current = false;
        setReconnecting(false);
        setResponseStale(true);
      },
      onSettled: () => { if (!selectingFirstBlock) setLoaded(true); },
    });
    loaderRef.current = loader;

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void loader.load();
    };

    void loader.load();
    const refreshTimer = window.setInterval(refreshWhenVisible, SERVER_RAIL_REFRESH_MS);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      clearInitialRetry();
      initialRetryUsesFreshRequestRef.current = false;
      loaderRef.current = null;
      loader.dispose();
      window.clearInterval(refreshTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [request, filter]);

  const railItems = useMemo(
    () => dedupeRailItems(items).filter((item) => matchesPublicServerDirectoryMode(item.category, filter)),
    [items, filter],
  );
  const hasItems = railItems.length > 0;
  const page = railPage(index, total, size);
  const shown = railItems.slice(page.offset, page.offset + size);

  useLayoutEffect(() => {
    const grid = track.current;
    if (!grid || changing || focusSlot.current === null) return;
    const slot = focusSlot.current;
    focusSlot.current = null;
    if (grid.contains(document.activeElement) || document.activeElement === document.body) {
      const links = grid.querySelectorAll("a");
      links[Math.min(slot, links.length - 1)]?.focus({ preventScroll: true });
    }
  }, [page.start, changing]);

  function move(step: number, byHand: boolean) {
    if (changing || page.count < 2) return;
    const grid = track.current;
    if (grid && grid.contains(document.activeElement)) {
      focusSlot.current = Array.from(grid.children).indexOf(document.activeElement!);
    }
    const next = railPage(index, total, size, step);
    setManual(byHand);
    if (next.block === page.block) {
      setIndex(next.start);
    } else {
      setChanging(true);
      setRequest({ block: next.block, target: next.start, from: page.block });
    }
  }

  const status = !loaded ? "Loading listings" : reconnecting ? "Reconnecting listings" : responseStale ? "Latest data unavailable" : hasItems ? "Latest server data" : "No live listings";
  return (
    <section ref={container} className={`dzn-live-server-rail ${className}`} aria-label="Live DZN server rail"
      hidden={filter !== "All" && !hasItems}
      data-hold={!visible || hover || touching || changing}
      onKeyDown={(event) => {
        if (page.count < 2 || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          move(event.key === "ArrowLeft" ? -1 : 1, true);
        }
      }}>
      <div className="dzn-live-server-rail__header">
        <h2><Radio aria-hidden="true" /> Live servers
          <span className="rail-status" data-live={hasItems && !responseStale} title={status}>
            <span className="sr-only">{status}</span>
          </span>
        </h2>
        {page.count > 1 && hasItems && (
          <div className="rail-controls">
            <span aria-label={`Page ${page.page + 1} of ${page.count}`}>{page.page + 1} / {page.count}</span>
            <button type="button" aria-label="Previous servers" aria-disabled={changing} onClick={() => move(-1, true)}><ChevronLeft aria-hidden="true" /></button>
            <button type="button" aria-label="Next servers" aria-disabled={changing} onClick={() => move(1, true)}><ChevronRight aria-hidden="true" /></button>
          </div>
        )}
      </div>
      {hasItems ? (
        <>
          {responseStale && <p className="rail-stale" role="status">Latest data unavailable</p>}
          <div ref={track} className="dzn-live-server-rail__track" aria-busy={changing}
            data-multiple={page.count > 1}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") setHover(true); }}
            onPointerLeave={() => setHover(false)}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.pointerType === "mouse") return;
              swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
              setTouching(true);
            }}
            onPointerCancel={() => { swipe.current = null; setTouching(false); }}
            onPointerUp={(e) => {
              const start = swipe.current;
              if (!start || e.pointerId !== start.id) return;
              swipe.current = null;
              setTouching(false);
              const dx = e.clientX - start.x;
              if (Math.abs(dx) > 45 && Math.abs(dx) > 1.35 * Math.abs(e.clientY - start.y)) {
                ignoreClickUntil.current = performance.now() + 500;
                move(dx < 0 ? 1 : -1, true);
              }
            }}
            onClickCapture={(e) => {
              if (e.detail && performance.now() < ignoreClickUntil.current) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}>
            {shown.map((item) => <RailCard key={railIdentity(item)} item={item} seen={impressions} />)}
          </div>
          {page.count > 1 && !changing && (
            <div className="rail-progress" aria-hidden="true">
              <i key={page.start} style={{ animationDelay: manual ? "18s" : "0s" }}
                onAnimationEnd={() => move(1, false)} />
            </div>
          )}
        </>
      ) : (
        <div className="dzn-live-server-rail__empty" role="status" aria-live="polite">
          <span className="dzn-live-server-rail__empty-icon" aria-hidden="true">
            <RadioTower className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <strong>{!loaded ? "Loading connected server listings" : reconnecting ? "Reconnecting live server listings" : responseStale ? "Server listings are temporarily unavailable" : "No public server listings are available right now"}</strong>
            <p>{!loaded ? "Real server records will appear here when the network response is ready." : reconnecting ? "Rechecking the latest verified server records now." : responseStale ? "The latest server data could not be confirmed. Try again shortly or browse the server directory." : "Only verified public servers appear here. Check the server directory for the latest available listings."}</p>
          </div>
          {loaded ? (
            <Link href="/servers" className="dzn-live-server-rail__empty-link">
              Browse servers
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      )}
    </section>
  );
}

function RailCard({ item, seen }: { item: RailItem; seen: RefObject<Set<string>> }) {
  const displayName = formatPublicServerName(item.name);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const card = cardRef.current;
    if (!card || seen.current.has(item.id) || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting && entry.intersectionRatio > 0)) return;
      observer.disconnect();
      if (seen.current.has(item.id)) return;
      seen.current.add(item.id);
      trackRailImpression(item.id);
    }, { threshold: 0.15 });
    observer.observe(card);

    return () => observer.disconnect();
  }, [item.id, seen]);

  const players = playersLabel(item);
  const views = item.viewsAllTime;
  const rating = item.reviewCount > 0 && item.ratingAverage ? item.ratingAverage.toFixed(1) : "New";
  const viewsTitle = `All-time listing views: ${formatLifetimeListingViews(views)}`;
  const content = (
    <div ref={cardRef} className={`dzn-live-server-card ${item.isPro ? "dzn-live-server-card--pro" : ""}`} data-rail-card-id={railIdentity(item)} title={displayName}>
      <ServerScene slug={item.slug} mode={item.category} surface="compact" />
      <span className="dzn-live-server-card__icon">
        {item.logoUrl ? <Image src={item.logoUrl} alt="" width={36} height={36} draggable={false} unoptimized /> : <RadioTower size={18} aria-hidden="true" />}
      </span>
      <div className="min-w-0">
        <div className="rail-name">
          <h3 className="dzn-live-server-card__title">{displayName}</h3>
          {item.isPro && <span>PRO</span>}
        </div>
        <p className="rail-mode">{serverModeLabel(item.category)}</p>
      </div>
      <div className="rail-metrics">
        <span title={ratingLabel(item)}><Star aria-hidden="true" /><span className="sr-only">{ratingLabel(item)}</span><b aria-hidden="true">{rating}</b></span>
        <span title={players}><Users aria-hidden="true" /><span className="sr-only">{players === "Players syncing" ? players : `Players: ${players}`}</span><b aria-hidden="true">{players === "Players syncing" ? "Syncing" : players}</b></span>
        <span title={viewsTitle}><Eye aria-hidden="true" /><span className="sr-only">{viewsTitle}</span><b aria-hidden="true">{views === null ? "—" : compactViews.format(views).toLowerCase()}</b></span>
      </div>
    </div>
  );

  if (!item.slug) return content;
  return (
    <Link href={`/servers/profile?slug=${encodeURIComponent(item.slug)}`} prefetch={false}>
      {content}
    </Link>
  );
}

const compactViews = new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 });

function playersLabel(item: RailItem) {
  if (item.playerCountStatus && item.playerCountStatus !== "fresh") return "Players syncing";
  if (typeof item.currentPlayers === "number" && typeof item.maxPlayers === "number" && item.maxPlayers > 0) return `${item.currentPlayers}/${item.maxPlayers}`;
  if (typeof item.currentPlayers === "number") return `${item.currentPlayers} online`;
  return "Players syncing";
}

function mergeRailViewTotals(current: RailItem[], incoming: RailItem[]) {
  const confirmed = new Map(current.map((item) => [item.id, item.viewsAllTime]));
  return incoming.map((item) => ({
    ...item,
    viewsAllTime: preserveLifetimeListingViews(confirmed.get(item.id), item.viewsAllTime),
  }));
}

function trackRailImpression(serverId: string) {
  if (typeof window === "undefined" || !serverId) return;

  const payload = JSON.stringify({ serverId, eventType: "impression", source: "live_server_rail", promotionId: null });
  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/public/promotions/track", new Blob([payload], { type: "application/json" }));
      return;
    }
    void fetch("/api/public/promotions/track", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // View telemetry must never block discovery or navigation.
  }
}

function dedupeRailItems(items: RailItem[]) {
  const unique = new Map<string, RailItem>();
  for (const item of items) {
    const identity = railIdentity(item);
    if (!unique.has(identity)) unique.set(identity, item);
  }
  return [...unique.values()];
}

function railIdentity(item: RailItem) {
  return (item.slug?.trim().toLowerCase() || item.id.trim().toLowerCase());
}

function ratingLabel(item: RailItem) {
  if (item.reviewCount > 0 && item.ratingAverage) return `Rated ${item.ratingAverage.toFixed(1)} out of 5 from ${item.reviewCount} reviews.`;
  return "No reviews yet.";
}
