"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { currentServer } from "../../lib/server-map";
import { currentSummary, type MapPage, type MapSummary } from "../../lib/server-map-directory";

type Snapshot<T> = { key: string; value?: T; now: number; measured?: number; failed?: boolean };

function useMapRequest<T extends MapPage | MapSummary>(key: string | null, visible: boolean, refresh = 0) {
  const [data, setData] = useState<Snapshot<T>>();
  useEffect(() => {
    if (!key || !visible) return;
    // Preserve layout and filters off screen. Recheck freshness before reusing
    // the last good result while a foreground request is in flight.
    const resume = window.setTimeout(() => {
      setData(previous => {
        if (!previous?.value || previous.key !== key || previous.measured === undefined) return previous;
        const measured = performance.now();
        const now = previous.now + measured - previous.measured;
        return now - previous.value.now > 74000 ? undefined : { ...previous, measured, now };
      });
    }, 0);
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    let expire = 0;
    const path = key;
    async function load() {
      try {
        const response = await fetch("/api/public/server-map?" + path, { signal: controller.signal, credentials: "omit" });
        if (!response.ok) throw Error();
        const value = await response.json() as T & { ok?: boolean };
        if (!value.ok || !Number.isFinite(value.now)) throw Error();
        if (!active) return;
        // The browser's wall clock may differ from the server. Include CDN age.
        const received = performance.now();
        const start = value.now + Math.max(0, Number(response.headers.get("age")) || 0) * 1000;
        const times = "places" in value ? value.expiries.map(d => d[0]) :
          value.servers.flatMap(s => [s.statusUntil, s.playersUntil]).sort((a,b) => a-b);
        function update() {
          const measured = performance.now();
          const now = start + measured - received;
          setData({ key: path, value, now, measured });
          const next = times.find(t => t > now);
          if (next) expire = window.setTimeout(update, next - now + 1);
        }
        update();
      } catch {
        if (active) setData({ key: path, now: 0, failed: true });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => {
      active = false;
      window.clearTimeout(resume);
      controller.abort();
      window.clearTimeout(timeout);
      window.clearTimeout(expire);
    };
  }, [key, refresh, visible]);
  return data?.key === key ? data : undefined;
}

export function useServerMap(element: RefObject<HTMLElement | null>) {
  const [visible, setVisible] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let inView = false;
    function sync() { setVisible(inView && !document.hidden); }
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); });
    observer.observe(element.current!);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [element]);
  useEffect(() => {
    if (!visible) return;
    const timer = window.setInterval(() => setRefresh(n => n + 1), 60000);
    return () => window.clearInterval(timer);
  }, [visible]);
  const data = useMapRequest<MapSummary>("view=summary", visible, refresh);
  return useMemo(() => ({
    ...currentSummary(data?.value ?? { places: [], expiries: [], now: 0 }, data?.now ?? 0),
    visible, ready: !!data?.value, failed: data?.failed, snapshot: data?.value?.now,
  }), [data, visible]);
}

export function useServerPage(query: string, visible: boolean, snapshot?: number) {
  const data = useMapRequest<MapPage>(snapshot ? "view=list&" + query : null, visible, snapshot);
  const rows = data?.value?.servers.map(row => currentServer(row, data.now)) ?? [];
  return { page: data?.value?.page, rows, total: data?.value?.total, failed: data?.failed };
}
