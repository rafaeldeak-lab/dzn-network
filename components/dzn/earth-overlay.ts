import { anchors, cities, paths, project, wrap, type camera, type Location } from "./earth-geography";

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
  return cities.map((city) => ({ x: wrap(city.lon - center.lon) * scale, y: (center.lat - city.lat) * scale, z: 1 }));
}

export function globePins(basis: ReturnType<typeof camera>, radius: number) {
  return anchors.map((anchor) => {
    const { x, y, z } = project(anchor, basis);
    return { x: x * radius, y: y * radius, z };
  });
}

export function placePins(pins: HTMLButtonElement[], points: ScreenPoint[], width: number, height: number, selected: number) {
  const compact = width < 620;
  const margin = compact ? 58 : 20;
  const visible = points.map(({ x, y, z }, i) => ({
    i, x: x + width / 2, y: y + height / 2, z,
    rank: i === selected ? -1 : Math.hypot(x, y),
  })).sort((a, b) => a.rank - b.rank);
  const labels: { x: number; y: number; right: number; bottom: number }[] = [];
  const dots: { x: number; y: number }[] = [];
  for (const { x, y, z, i } of visible) {
    const pin = pins[i];
    const obscured = compact ? (x < 172 && y < 90) || y > height - 70 :
      (y < 110 && (x < 202 || x > width - 150)) || (y > height - 78 && (x < 180 || x > width - 170));
    pin.hidden = z < .14 || x < 18 || x > width - 18 || y < margin || y > height - margin || obscured ||
      dots.some((dot) => Math.hypot(x - dot.x, y - dot.y) < 38);
    if (pin.hidden) continue;
    dots.push({ x, y });
    pin.style.transform = "translate3d(" + (x - 20) + "px," + (y - 20) + "px,0)";
    pin.style.opacity = String(Math.min(1, (z - .14) * 5));
    const half = 14 + cities[i].name.length * 3.85;
    const left = x - half, right = x + half, top = y - 44;
    const underPicker = left < (compact ? 160 : 190) && top < (compact ? 78 : 92);
    const showLabel = !underPicker && labels.length < (compact ? 2 : 3) && left > 4 && right < width - 4 && top > margin - 10 &&
      (z > .42 || i === selected) && !labels.some((box) => left < box.right + 6 && right > box.x - 6 && top < box.bottom && y + 9 > box.y);
    if (showLabel) labels.push({ x: left, right, y: top, bottom: y + 10 });
    pin.dataset.label = showLabel ? "yes" : "no";
    pin.tabIndex = -1; // The fixed native picker is the keyboard equivalent for moving targets.
  }
}
