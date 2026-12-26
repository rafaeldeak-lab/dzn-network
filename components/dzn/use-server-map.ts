"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { currentServer, locations, type MapServer } from "../../lib/server-map";

type Snapshot = { servers: MapServer[]; now: number; failed?: boolean };

export function useServerMap(element: RefObject<HTMLElement | null>) {
  const [data, setData] = useState<Snapshot>();
  useEffect(() => {
    let visible = false, disposed = false;
    let controller: AbortController | undefined;
    let refresh = 0, expire = 0;
    function suspend() {
      controller?.abort();
      controller = undefined;
      window.clearTimeout(refresh);
      window.clearTimeout(expire);
    }
    function unavailable() {
      setData({ servers: [], now: 0, failed: true });
    }
    async function load() {
      if (disposed || !visible || document.hidden || controller) return;
      const active = controller = new AbortController();
      const timeout = window.setTimeout(() => active.abort(), 12000);
      try {
        const response = await fetch("/api/public/server-map", { signal: active.signal, credentials: "omit" });
        if (!response.ok) throw Error();
        const payload = await response.json() as Snapshot & { ok?: boolean };
        if (!payload.ok || !Array.isArray(payload.servers) || !Number.isFinite(payload.now)) throw Error();
        if (active !== controller || disposed) return;
        // Use the server clock for freshness, even on devices with an incorrect date.
        const received = Date.now();
        const elapsed = Math.max(0, Number(response.headers.get("age")) || 0) * 1000;
        const timestamps = payload.servers.flatMap(s => [s.statusUntil, s.playersUntil]);
        window.clearTimeout(expire);
        function update() {
          const now = payload.now + elapsed + (Date.now() - received);
          setData({ servers: payload.servers.map(row => currentServer(row, now)), now });
          const next = timestamps.reduce((min, t) => t > now ? Math.min(min, t) : min, Infinity);
          if (Number.isFinite(next)) expire = window.setTimeout(update, next - now + 1);
        }
        update();
      } catch {
        if (active === controller && !disposed) {
          window.clearTimeout(expire);
          unavailable();
        }
      } finally {
        window.clearTimeout(timeout);
        if (controller === active && !disposed) {
          controller = undefined;
          refresh = window.setTimeout(load, 60000);
        }
      }
    }
    function sync() {
      if (visible && !document.hidden) {
        window.clearTimeout(refresh);
        void load();
      } else {
        suspend();
        setData(undefined);
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(element.current!);
    document.addEventListener("visibilitychange", sync);
    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      suspend();
    };
  }, [element]);

  return useMemo(() => {
    const servers = data?.servers ?? [];
    const groups = new Map<number, MapServer[]>();
    for (const server of servers) {
      const i = locations.findIndex(p => p.name === server.location);
      if (!groups.has(i)) groups.set(i, []);
      groups.get(i)!.push(server);
    }
    const online = servers.filter(s => s.state === "Online");
    const players = online.reduce((count, s) => count + (s.players ?? 0), 0);
    return { servers, groups, online, players, partial: online.some(s => s.players == null),
      ready: !!data && !data.failed, failed: data?.failed };
  }, [data]);
}
