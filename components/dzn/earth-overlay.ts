import { locations, placeLabel, type MapServer } from "../../lib/server-map";
import { cities, paths, project, surface, wrap, type camera, type Location } from "./earth-geography";

const anchors = locations.map(surface);
type ScreenPoint = { x: number; y: number; z: number };

export function drawRoutes(ctx: CanvasRenderingContext2D, basis: ReturnType<typeof camera>, radius: number, time: number) {
  ctx.save();
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 5]);
  ctx.lineDashOffset = -time * 8;
  for (const [index, path] of paths.entries()) {
    const a = project(path[0], basis), b = project(path[path.length - 1], basis);
    const depth = Math.min(a.z, b.z);
    if (depth < 0.03) continue;
    ctx.globalAlpha = Math.min(1, (depth - .03) * 5);
    ctx.strokeStyle = index % 3 === 0 ? "#c4b4ffad" : "#a4efffb0";
    ctx.beginPath();
    for (const point of path) {
      const { x, y } = project(point, basis);
      ctx.lineTo(x * radius, y * radius);
    }
    ctx.stroke();
    const t = ((time * .22 + index * .381) % 1) * (path.length - 1);
    const start = path[Math.floor(t)], end = path[Math.ceil(t)];
    const u = t % 1;
    const p = project({ x: start.x + (end.x - start.x) * u, y: start.y + (end.y - start.y) * u, z: start.z + (end.z - start.z) * u }, basis);
    ctx.beginPath();
    ctx.fillStyle = "#fff";
    ctx.arc(p.x * radius, p.y * radius, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Keep the same city picker and coordinates if WebGL is unavailable or lost.
export function flatMap(ctx: CanvasRenderingContext2D, image: HTMLImageElement, center: Location, width: number, height: number, zoom: number) {
  const scale = Math.max(width / 360, height / 126) * zoom;
  const top = (center.lat - 90) * scale;
  for (const offset of [-360, 0, 360]) {
    ctx.drawImage(image, (offset - 180 - center.lon) * scale, top, 360 * scale, 180 * scale);
  }
  return locations.map((city) => ({ x: wrap(city.lon - center.lon) * scale, y: (center.lat - city.lat) * scale, z: 1 }));
}

export function globePins(basis: ReturnType<typeof camera>, radius: number) {
  return anchors.map((anchor) => {
    const { x, y, z } = project(anchor, basis);
    return { x: x * radius, y: y * radius, z };
  });
}


type PinGroup = { x: number; y: number; z: number; i: number; indices: number[]; rows: MapServer[] };

// Group markers by their projected distance. Zooming in separates nearby regions
// without displacing a server from its location or drawing through the globe.
export function layoutPins(points: ScreenPoint[], width: number, height: number, selected: number, groups: Map<number, MapServer[]>) {
  const compact = width < 620;
  const visible = points.map(({ x, y, z }, i) => {
    const rows = groups.get(i) ?? [];
    const priority = i === selected ? 0 : rows.some(s => s.state === "Online") ? 1 : rows.length ? 2 : 3;
    return { i, x: x + width / 2, y: y + height / 2, z, rows, priority, distance: Math.hypot(x, y) };
  }).sort((a, b) => a.priority - b.priority || a.distance - b.distance);
  const placed: PinGroup[] = [];
  for (const { x, y, z, i, rows } of visible) {
    if (i >= cities.length && !rows.length) continue;
    const obscured = compact ? y < 66 || y > height - 70 :
      (y < 86 && (x < 246 || x > width - 150)) || (y > height - 78 && (x < 180 || x > width - 170));
    if (z < .14 || x < 23 || x > width - 23 || y < 28 || y > height - 24 || obscured) continue;
    const overlap = placed.find(dot => Math.hypot(x - dot.x, y - dot.y) < 44);
    if (overlap) {
      if (rows.length && overlap.rows.length) {
        overlap.indices.push(i);
        overlap.rows.push(...rows);
      }
      continue;
    }
    placed.push({ x, y, z, i, indices: [i], rows: [...rows] });
  }
  return placed;
}

export type PanelBounds = { left: number; top: number; right: number; bottom: number };
export function placePins(pins: HTMLButtonElement[], points: ScreenPoint[], width: number, height: number,
  selected: number, groups: Map<number, MapServer[]>, order: number[], panel: PanelBounds | null) {
  const compact = width < 620;
  const placed = layoutPins(points, width, height, selected, groups);
  const labels: { x: number; y: number; right: number; bottom: number }[] = [];
  const used = new Set(placed.map(p => p.i));
  pins.forEach((pin, i) => {
    const z = points[i].z;
    const hidden = z < .14 || !used.has(i);
    if (pin.hidden !== hidden) pin.hidden = hidden;
  });
  // Reserve room for server labels, then rotate through visible hosting locations.
  placed.sort((a, b) => Number(b.i === selected) - Number(a.i === selected) ||
    Number(!!b.rows.length) - Number(!!a.rows.length) || order[a.i] - order[b.i]);
  for (const { x, y, z, i, indices, rows } of placed) {
    const pin = pins[i];
    const live = rows.some(r => r.state === "Online");
    const status = live ? "live" : !rows.length ? "host" : rows.every(r => r.state === "Offline") ? "offline" : "unknown";
    const pro = live && rows.some(r => r.state === "Online" && r.pro);
    const members = indices.join(",");
    const countries = new Set(indices.map(index => {
      const p = locations[index];
      return "country" in p ? p.country : p.name;
    }));
    const label = indices.length > 1 ? countries.size === 1 ? [...countries][0] : rows.length + " servers" : placeLabel(i);
    const key = [members, status, pro, rows.length, rows[0]?.name, rows[0]?.state].join("|");
    if (pin.dataset.key !== key) {
      pin.dataset.key = key;
      pin.dataset.members = members;
      pin.dataset.kind = status;
      pin.dataset.pro = pro ? "yes" : "no";
      pin.querySelector("b")!.textContent = rows.length > 1 ? String(rows.length) : "";
      pin.querySelector("span")!.textContent = label;
      pin.setAttribute("aria-label", label + (rows.length > 1 ? ", " + rows.length + " servers" :
        rows.length ? ", " + rows[0].name + ", " + rows[0].state : ", Nitrado hosting location"));
    }
    pin.style.transform = "translate3d(" + (x - 22) + "px," + (y - 22) + "px,0)";
    pin.style.opacity = String(Math.min(1, (z - .14) * 5));
    const half = 12 + label.length * (compact ? 3.55 : 3.95);
    const left = x - half, right = x + half, top = y - 53;
    const underPicker = compact ? top < 60 : (left < 241 || right > width - 160) && top < 75;
    const hitPin = placed.some(p => p.i !== i && p.x > left - 18 && p.x < right + 18 && p.y > top - 18 && p.y < y - 2);
    const behindCard = panel && left < panel.right + 6 && right > panel.left - 6 &&
      top < panel.bottom + 6 && y > panel.top - 6;
    const showLabel = !behindCard && !underPicker && !hitPin && labels.length < (compact ? 2 : 3) && left > 3 && right < width - 3 &&
      top > 3 && (z > .34 || i === selected) &&
      !labels.some(box => left < box.right + 6 && right > box.x - 6 && top < box.bottom && y - 16 > box.y);
    if (showLabel) labels.push({ x: left, right, y: top, bottom: y - 12 });
    const shown = showLabel ? "yes" : "no";
    if (pin.dataset.label !== shown) pin.dataset.label = shown;
  }
}
