"use client";

import "./earth-network.css";
import { Radio, ChevronDown, LocateFixed, MapPin, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { camera, cities, radians, wrap, type Location } from "./earth-geography";
import { locations, placeLabel } from "../../lib/server-map";
import { useServerMap } from "./use-server-map";
import { combine, emptyCounts, mapNumber } from "../../lib/server-map-directory";
import { ServerPanel, StatusFilters, initialFilters, type Filters } from "./earth-servers";
import { makeRenderer } from "./earth-renderer";
import { drawRoutes, flatMap, globePins, placePins } from "./earth-overlay";

const home = { lat: 42, lon: -9, zoom: 1 };
const bound = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const speed = Math.PI * 2 / 80;
const degrees = (value: number, positive: string, negative: string) => Math.abs(value).toFixed(2) + "°" + (value >= 0 ? positive : negative);
const coordinates = (city: Location) => degrees(city.lat, "N", "S") + "  " + degrees(city.lon, "E", "W");

function texture(layer: string) {
  const image = new Image();
  image.src = "/media/earth/" + layer + ".webp";
  return image.decode().then(() => image);
}

export function DiscoveryEarth() {
  const stage = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const map = useServerMap(container);
  const [filters, setFilters] = useState(initialFilters);
  const grouping = useRef(map.groups);
  const [selection, setSelection] = useState<{ places: number[]; auto?: boolean }>({ places: [], auto: true });
  const [directory, setDirectory] = useState(false);
  const controls = useRef<{ focus: (index: number, members?: number[]) => void; zoom: (amount: number) => void; redraw: () => void } | null>(null);
  const [selected, setSelected] = useState(-1);
  const [mode, setMode] = useState<"loading" | "globe" | "flat" | "failed">("loading");
  const [retry, setRetry] = useState(0);
  const [scale, setScale] = useState(1);
  const city = locations[selected];
  const primary = [...map.groups].filter(([i]) => i >= 0).sort((a,b) =>
    b[1].online - a[1].online || b[1].total - a[1].total)[0]?.[0];
  const places = selection.auto && !selection.places.length && primary !== undefined ? [primary] : selection.places;
  const scope = places.join(",");
  const counts = places.length ? places.reduce((sum, i) => combine(sum, map.groups.get(i) ?? emptyCounts()), emptyCounts()) : map.totals;
  const open = directory || (!!places.length && (!!counts.total || !selection.auto && !map.ready));
  const groupTitle = !places.length ? "All servers" : places.length > 1 ? "Nearby servers" : placeLabel(places[0]);
  const changeFilters = (next: Filters) => {
    if (!open) { setSelected(-1); setDirectory(true); }
    setFilters(next);
    setSelection({ places: open ? places : [] });
  };

  useEffect(() => {
    grouping.current = map.groups;
    controls.current?.redraw();
  }, [map.groups]);

  useEffect(() => {
    const root = stage.current!;
    const canvas = root.querySelector("canvas")!;
    const overlay = root.querySelectorAll("canvas")[1];
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    const pins = Array.from(root.querySelectorAll<HTMLButtonElement>(".earth-pin"));
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const current = { ...home }, target = { ...home };
    let disposed = false, visible = false, started = false;
    let renderer: ReturnType<typeof makeRenderer> = null;
    let day: HTMLImageElement | undefined;
    let frame = 0, last = 0, time = 0, hold = 0, activeCity = -1;
    let manual = false, nextTour = 12, nextShuffle = 0;
    const order = locations.map((_, i) => i);
    const featured = new Set<number>();
    let width = 0, height = 0, ratio = 1, unit = 1;
    let drag: { id: number; x: number; y: number; lat: number; lon: number } | undefined;

    function select(index: number, places = [index], auto = false) {
      activeCity = index;
      manual = !auto && index >= 0;
      setSelected(index);
      setDirectory(false);
      setFilters(initialFilters);
      setSelection({ places: index >= 0 ? places : [], auto });
    }

    function request() {
      if (frame || !visible || !day || document.hidden || disposed) return;
      frame = requestAnimationFrame(draw);
    }

    function draw(now: number) {
      frame = 0;
      if (!day || !ctx || !visible || document.hidden || !width || !height) return;
      const moving = !motion.matches && !!renderer;
      const delta = Math.min(.08, (now - last) / 1000);
      if (moving && delta < .03) { request(); return; }
      last = now;
      if (moving) time += delta;
      if (time >= nextShuffle) {
        order.forEach((_, i) => { order[i] = Math.random(); });
        nextShuffle = time + 5;
      }
      const tour = container.current?.dataset.auto === "true";
      const idle = !drag && !manual && (tour || !container.current?.querySelector(".earth-results")) &&
        !container.current?.querySelector(":focus-visible, .earth-pin:hover, .earth-results:hover, .earth-results:focus-within, .earth-city:hover");
      if (moving && idle && time >= 10 && now > hold) {
        if (tour && time >= nextTour) {
          const live = [...grouping.current.entries()].filter(([i, counts]) => i >= 0 && counts.online);
          if (live.every(([i]) => featured.has(i))) featured.clear();
          const near = live.find(([i]) => !featured.has(i) && Math.abs(wrap(target.lon - locations[i].lon)) < 22);
          if (near) {
            const spotlight = near[0];
            featured.add(spotlight);
            nextTour = time + 20;
            select(spotlight, [spotlight], true);
            Object.assign(target, { lat: locations[spotlight].lat, lon: locations[spotlight].lon });
            hold = now + 6000;
          }
        }
        if (now > hold) {
          target.lon = wrap(target.lon - delta * speed / radians);
          target.lat += (home.lat - target.lat) * delta * .55;
        }
      }
      const fraction = !moving || drag ? 1 : 1 - Math.exp(-delta * 7);
      current.lon = wrap(current.lon + wrap(target.lon - current.lon) * fraction);
      current.lat += (target.lat - current.lat) * fraction;
      current.zoom += (target.zoom - current.zoom) * fraction;
      const radius = unit * current.zoom;
      const basis = camera(current);
      ctx.setTransform(ratio, 0, 0, ratio, width * ratio / 2, height * ratio / 2);
      ctx.clearRect(-width / 2, -height / 2, width, height);
      if (renderer) {
        renderer.draw(basis, radius * ratio, time * .0025);
        drawRoutes(ctx, basis, radius, time);
        placePins(pins, globePins(basis, radius), width, height, activeCity, grouping.current, order);
      } else {
        placePins(pins, flatMap(ctx, day, current, width, height, current.zoom), width, height, activeCity, grouping.current, order);
      }
      if (moving) request();
    }

    function resize() {
      width = root.clientWidth;
      height = root.clientHeight;
      if (!width || !height) return;
      ratio = Math.min(Math.max(1.5, window.devicePixelRatio), 2.5, Math.sqrt(1800000 / (width * height)));
      unit = Math.min(width * .475, height * .437);
      for (const layer of [canvas, overlay]) {
        layer.width = Math.round(width * ratio);
        layer.height = Math.round(height * ratio);
      }
      request();
    }

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(root);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) return;
      if (!started) {
        started = true;
        Promise.all([texture("day"), texture("clouds").catch(() => null), texture("lights").catch(() => null)])
          .then(([land, clouds, lights]) => {
            if (disposed) return;
            day = land;
            if (clouds && lights) renderer = makeRenderer(canvas, [land, clouds, lights]);
            setMode(renderer ? "globe" : "flat");
            resize();
          })
          .catch(() => { if (!disposed) setMode("failed"); });
      }
      request();
    });
    observer.observe(root);

    function focus(index: number, members?: number[]) {
      select(index, members);
      const place = locations[index];
      Object.assign(target, place ? { lat: place.lat, lon: place.lon, zoom: members && members.length > 1 ? 2 : 1 } : home);
      setScale(target.zoom);
      hold = performance.now() + 14000;
      nextTour = time + 18;
      request();
    }
    function zoom(amount: number) {
      target.zoom = bound(target.zoom + amount, 1, 3);
      setScale(target.zoom);
      hold = performance.now() + 14000;
      nextTour = time + 18;
      request();
    }
    controls.current = { focus, zoom, redraw: request };

    function down(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return;
      overlay.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, lon: current.lon, lat: current.lat };
      Object.assign(target, current);
      root.dataset.drag = "yes";
    }
    function move(event: PointerEvent) {
      if (drag?.id !== event.pointerId) return;
      const scale = renderer ? unit * current.zoom * radians : Math.max(width / 360, height / 126) * current.zoom;
      manual = true;
      target.lon = wrap(drag.lon - (event.clientX - drag.x) / scale);
      target.lat = bound(drag.lat + (event.clientY - drag.y) / scale, -89, 89);
      request();
    }
    function up(event: PointerEvent) {
      if (drag?.id !== event.pointerId) return;
      drag = undefined;
      hold = performance.now() + 5500;
      root.dataset.drag = "no";
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Home") focus(-1);
      else if (event.key === "+" || event.key === "=") zoom(.5);
      else if (event.key === "-") zoom(-.5);
      else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        manual = true;
        hold = performance.now() + 10000;
        const step = 12 / target.zoom;
        target.lon = wrap(target.lon + (event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0));
        target.lat = bound(target.lat + (event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0), -89, 89);
        request();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    }
    function lost() {
      renderer?.dispose();
      renderer = null;
      setMode("flat");
      request();
    }
    const events = new AbortController();
    const options = { signal: events.signal };
    container.current?.addEventListener("keydown", event => {
      if (event.key === "Escape") focus(-1);
    }, options);
    canvas.addEventListener("webglcontextlost", lost, options);
    overlay.addEventListener("pointerdown", down, options);
    overlay.addEventListener("pointermove", move, options);
    overlay.addEventListener("lostpointercapture", up, options);
    overlay.addEventListener("keydown", key, options);
    motion.addEventListener("change", request, options);
    document.addEventListener("visibilitychange", request, options);
    return () => {
      disposed = true;
      controls.current = null;
      cancelAnimationFrame(frame);
      events.abort();
      resizeObserver.disconnect();
      observer.disconnect();
      renderer?.dispose();
    };
  }, [retry]);

  const ready = mode === "globe" || mode === "flat";
  const reset = () => {
    setDirectory(false);
    controls.current?.focus(-1);
  };
  const openList = () => {
    reset();
    setDirectory(!directory);
  };
  const selectionValue = directory ? "all" : places.length === 1 ? String(places[0]) : "";
  const choose = (value: string) => {
    if (value === "all") openList();
    else if (value) controls.current?.focus(Number(value));
    else reset();
  };
  const { total, online, players, unknownPlayers } = map.totals;

  return (
    <div className="earth-network" ref={container} data-auto={!!selection.auto}>
      <header className="earth-summary">
        <h2><Radio aria-hidden size={19} />Server map</h2>
        {ready && <div className="earth-controls">
          <div className="earth-city">
            <label>
              <MapPin aria-hidden="true" />
              <select aria-label="Find a server or location" value={selectionValue} onChange={event => choose(event.target.value)}>
                <option value="">Find a server or location</option>
                <option value="all">Search all servers</option>
                <optgroup label="DZN servers">
                  {[...map.groups].filter(([i]) => i >= 0).map(([i, c]) => (
                    <option key={i} value={String(i)}>{placeLabel(i)} ({mapNumber(c.total)})</option>
                  ))}
                </optgroup>
                <optgroup label="Nitrado hosting locations">
                  {cities.map((place, i) => !map.groups.has(i) && <option value={String(i)} key={place.name}>{placeLabel(i)}</option>)}
                </optgroup>
              </select>
              <ChevronDown aria-hidden="true" />
            </label>
          </div>
          <div className="earth-tools">
            <button type="button" aria-label="Zoom out" disabled={scale <= 1} onClick={() => controls.current?.zoom(-.5)}><Minus /></button>
            <button type="button" aria-label="Zoom in" disabled={scale >= 3} onClick={() => controls.current?.zoom(.5)}><Plus /></button>
            <button type="button" aria-label="Reset map" onClick={reset}><LocateFixed /></button>
          </div>
        </div>}
        {map.ready ? (
          <div className="earth-counts">
            <button type="button" onClick={openList} aria-expanded={directory} disabled={!total} aria-label={total + " servers · Show server list"}>
              <strong>{mapNumber(total)}</strong> {total === 1 ? "server" : "servers"} <ChevronDown size={14} />
            </button>
            <span><strong>{mapNumber(online)}</strong> online</span>
            <span><strong>{unknownPlayers && !players ? "—" : mapNumber(players) + (unknownPlayers ? "+" : "")}</strong> players</span>
          </div>
        ) : <span className="earth-loading-summary" role="status">{map.failed ? "Live data unavailable" : "Checking servers…"}</span>}
      </header>
      <div className="earth-body">
        <div ref={stage} className="discovery-earth" data-mode={mode} role="group" aria-label="DZN servers and Nitrado hosting locations">
          <canvas aria-hidden="true" />
          <canvas className="earth-drag" tabIndex={ready ? 0 : -1} aria-label="Drag or use arrow keys to move the map. Plus and minus zoom. Home resets." />
          {locations.map((place, i) => (
            <button key={i} type="button" className="earth-pin" hidden tabIndex={-1}
              aria-pressed={selected === i} aria-label={place.name}
              onClick={e => controls.current?.focus(i, (e.currentTarget.dataset.members ?? String(i)).split(",").map(Number))}>
              <b aria-hidden="true" /><span aria-hidden="true" /><small aria-hidden="true" />
            </button>
          ))}
          {ready ? (
            <>
              {city && selected < cities.length && !selection.auto && !open && <p className="earth-coords">{coordinates(city)}</p>}
              <a className="earth-credit" href="/media/earth/credits.txt" target="_blank" rel="noopener noreferrer">NASA · Natural Earth</a>
              <span className="earth-hint"><i />Nitrado location</span>
            </>
          ) : mode === "failed" ? (
            <button className="earth-retry" type="button" onClick={() => { setMode("loading"); setRetry(retry + 1); }}>Retry map</button>
          ) : <span className="earth-loading" role="status">Loading Earth…</span>}
        </div>
        {open && <ServerPanel key={scope} title={groupTitle} places={scope} counts={counts}
          close={reset} filters={filters} clear={() => changeFilters(initialFilters)} snapshot={map.snapshot} visible={map.visible} unavailable={!!map.failed}
          lock={() => { if (selection.auto) setSelection({ places }); }} />}
        <StatusFilters title={open ? groupTitle : "all servers"} counts={open ? counts : map.totals}
          filters={filters} change={changeFilters} />
      </div>
    </div>
  );
}
