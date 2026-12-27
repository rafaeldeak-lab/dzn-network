import { locations, placeLabel } from "../../lib/server-map";
import { combine, emptyCounts, mapNumber, type Counts } from "../../lib/server-map-directory";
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


type PinGroup = ScreenPoint & { i: number; indices: number[]; counts: Counts };

// The renderer only sees location totals. Colliding city centres form one
// multi-location marker until the projection provides enough separation.
export function layoutPins(points: ScreenPoint[], width: number, height: number, selected: number, groups: Map<number, Counts>) {
  const visible = points.map(({ x, y, z }, i) => {
    const counts = groups.get(i) ?? emptyCounts();
    const priority = counts.total ? i === selected ? 0 : counts.online ? 1 : 2 : i === selected ? 3 : 4;
    return { i, x: x + width / 2, y: y + height / 2, z, counts, priority, distance: Math.hypot(x, y) };
  }).sort((a, b) => a.priority - b.priority || a.distance - b.distance);
  const placed: PinGroup[] = [];
  const size = width < 370 ? 59 : 68;
  for (const { x, y, z, i, counts } of visible) {
    if (i >= cities.length && !counts.total) continue;
    const edge = counts.total ? size / 2 + 5 : 20;
    if (z < .14 || x < edge || x > width - edge || y < edge || y > height - edge - 27) continue;
    const overlap = placed.find(dot => Math.hypot(x - dot.x, y - dot.y) <
      (counts.total ? size + 12 : dot.counts.total ? size / 2 + 23 : 44));
    if (overlap) {
      if (counts.total && overlap.counts.total) {
        overlap.indices.push(i);
        overlap.counts = combine(overlap.counts, counts);
      }
      continue;
    }
    placed.push({ x, y, z, i, indices: [i], counts });
  }
  return placed;
}

export function placePins(pins: HTMLButtonElement[], points: ScreenPoint[], width: number, height: number,
  selected: number, groups: Map<number, Counts>, order: number[]) {
  const placed = layoutPins(points, width, height, selected, groups);
  const labels: { left: number; top: number; right: number; bottom: number }[] = [];
  const size = width < 370 ? 59 : 68;
  const used = new Set(placed.map(p => p.i));
  pins.forEach((pin, i) => {
    const z = points[i].z;
    const hidden = z < .14 || !used.has(i);
    if (pin.hidden !== hidden) pin.hidden = hidden;
  });
  placed.sort((a, b) => Number(b.i === selected) - Number(a.i === selected) ||
    Number(!!b.counts.total) - Number(!!a.counts.total) || order[a.i] - order[b.i]);
  for (const { x, y, z, i, indices, counts } of placed) {
    const pin = pins[i];
    const { total, online, offline } = counts;
    const status = online ? "live" : !total ? "host" : offline === total ? "offline" : "unknown";
    const members = indices.join(",");
    const label = indices.length > 1 ? indices.length + " locations" : locations[i].name;
    const key = [members, total, online, offline].join("|");
    if (pin.dataset.key !== key) {
      pin.dataset.key = key;
      pin.dataset.members = members;
      pin.dataset.kind = status;
      pin.dataset.many = total >= 10000 ? "yes" : "no";
      pin.querySelector("b")!.textContent = mapNumber(total);
      pin.querySelector("span")!.textContent = label;
      pin.querySelector("small")!.textContent = mapNumber(online) + " online";
      if (total) {
        pin.style.setProperty("--online", (online / total * 100) + "%");
        pin.style.setProperty("--known", ((online + offline) / total * 100) + "%");
      }
      pin.setAttribute("aria-label", indices.map(placeLabel).join(", ") + (total ?
        ", " + mapNumber(total) + (total === 1 ? " server" : " servers") + ", " + mapNumber(online) +
        " online, " + mapNumber(offline) + " offline, " + mapNumber(total - online - offline) + " unconfirmed"
        : ", Nitrado hosting location"));
    }
    pin.style.transform = "translate3d(" + x + "px," + y + "px,0) translate(-50%,-50%)";
    pin.style.opacity = String(Math.min(1, (z - .14) * 5));
    const reserve = (half: number, top: number, bottom: number) => {
      const left = x - half, right = x + half;
      if (left < 2 || right > width - 2 || top < 4 || bottom > height - 30) return false;
      if (placed.some(p => {
        const edge = p.counts.total ? size / 2 + 6 : 11;
        return p.i !== i && p.x > left - edge && p.x < right + edge && p.y > top - edge && p.y < bottom + edge;
      })) return false;
      if (!labels.some(box => left < box.right + 4 && right > box.left - 4 && top < box.bottom + 3 && bottom > box.top - 3)) {
        labels.push({ left, right, top, bottom });
        return true;
      }
      return false;
    };
    const gap = total ? size / 2 + 10 : 13;
    const shown = (z > .3 || i === selected) && (total || labels.length < 4) &&
      reserve(10 + label.length * (total ? 4.35 : 3.15), y - gap - (total ? 30 : 23), y - gap);
    const caption = total && reserve(58, y + gap, y + gap + 28);
    if (pin.dataset.label !== (shown ? "yes" : "no")) pin.dataset.label = shown ? "yes" : "no";
    if (pin.dataset.caption !== (caption ? "yes" : "no")) pin.dataset.caption = caption ? "yes" : "no";
  }
}
