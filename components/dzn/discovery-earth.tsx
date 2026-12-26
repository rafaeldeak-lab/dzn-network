"use client";

import { ChevronDown, LocateFixed, MapPin, Minus, Plus, Rotate3d } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { camera, cities, radians, wrap, type Location } from "./earth-geography";
import { makeRenderer } from "./earth-renderer";
import { drawRoutes, flatMap, globePins, placePins } from "./earth-overlay";

const home = { lat: 27, lon: 5, zoom: 1 };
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
  const controls = useRef<{ focus: (index: number) => void; zoom: (amount: number) => void } | null>(null);
  const [selected, setSelected] = useState(-1);
  const [mode, setMode] = useState<"loading" | "globe" | "flat" | "failed">("loading");
  const [retry, setRetry] = useState(0);
  const [scale, setScale] = useState(1);
  const city = cities[selected];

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
    let width = 0, height = 0, ratio = 1, unit = 1;
    let drag: { id: number; x: number; y: number; lat: number; lon: number } | undefined;

    function select(index: number) {
      if (activeCity === index) return;
      activeCity = index;
      setSelected(index);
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
      if (moving && !drag && now > hold && !root.querySelector(":focus-visible, .earth-pin:hover")) {
        if (activeCity >= 0) {
          select(-1);
          target.zoom = 1;
          setScale(1);
        }
        target.lon = wrap(target.lon - delta * speed / radians);
        target.lat += (home.lat - target.lat) * delta * .55;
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
        placePins(pins, globePins(basis, radius), width, height, activeCity);
      } else {
        placePins(pins, flatMap(ctx, day, current, width, height, current.zoom), width, height, activeCity);
      }
      if (moving) request();
    }

    function resize() {
      width = root.clientWidth;
      height = root.clientHeight;
      if (!width || !height) return;
      ratio = Math.min(Math.max(1.5, window.devicePixelRatio), 2.5, Math.sqrt(1800000 / (width * height)));
      unit = Math.min(width * .46, height * .452, width < 620 ? height / 2 - 52 : Infinity);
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

    function focus(index: number) {
      select(index);
      const place = cities[index];
      Object.assign(target, place ? { lat: place.lat, lon: place.lon, zoom: 1.5 } : home);
      setScale(target.zoom);
      hold = performance.now() + 14000;
      request();
    }
    function zoom(amount: number) {
      target.zoom = bound(target.zoom + amount, 1, 3);
      setScale(target.zoom);
      hold = performance.now() + 14000;
      request();
    }
    controls.current = { focus, zoom };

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
      select(-1);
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
        select(-1);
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
  return (
    <div ref={stage} className="discovery-earth" data-mode={mode} role="group" aria-label="World preview with reference cities">
      <canvas aria-hidden="true" />
      <canvas className="earth-drag" tabIndex={ready ? 0 : -1} aria-label="Drag or use arrow keys to move the map. Plus and minus zoom. Home resets." />
      {cities.map((place, i) => (
        <button key={place.name} type="button" className="earth-pin" hidden tabIndex={-1}
          aria-label={place.name + ", " + place.country} aria-pressed={selected === i}
          onClick={() => controls.current?.focus(i)}>
          <span>{place.name}</span>
        </button>
      ))}
      {ready ? (
        <>
          <div className="earth-city">
            <label>
              <MapPin aria-hidden="true" />
              <select aria-label="Jump to a city" value={selected} onChange={(event) => controls.current?.focus(Number(event.target.value))}>
                <option value={-1}>Jump to city</option>
                {cities.map((place, i) => <option value={i} key={place.name}>{place.name} · {place.country}</option>)}
              </select>
              <ChevronDown aria-hidden="true" />
            </label>
            <p aria-live="polite">{city ? coordinates(city) : "Reference cities"}</p>
          </div>
          <a className="earth-credit" href="/media/earth/credits.txt" target="_blank" rel="noopener noreferrer">NASA · Natural Earth</a>
          <span className="earth-hint"><Rotate3d aria-hidden="true" />Drag to {mode === "globe" ? "rotate" : "pan"}</span>
          <div className="earth-tools">
            <button type="button" aria-label="Zoom out" disabled={scale <= 1} onClick={() => controls.current?.zoom(-.5)}><Minus /></button>
            <button type="button" aria-label="Zoom in" disabled={scale >= 3} onClick={() => controls.current?.zoom(.5)}><Plus /></button>
            <button type="button" aria-label="Reset map" onClick={() => controls.current?.focus(-1)}><LocateFixed /></button>
          </div>
        </>
      ) : mode === "failed" ? (
        <button className="earth-retry" type="button" onClick={() => { setMode("loading"); setRetry(retry + 1); }}>Retry map</button>
      ) : <span className="earth-loading" role="status">Loading Earth…</span>}
    </div>
  );
}
