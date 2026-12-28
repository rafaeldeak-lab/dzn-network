import { type Brush, dot, light, random, turn } from "./effects";
import { orbit } from "./projection";

const { sin, cos, PI, max, min } = Math;
const size = 256;
const mapWidth = 768;
const overlap = 64;
const period = mapWidth - overlap;

// One shared sphere for the entire page, including lists of server cards.
// Precompute the orthographic ray/sphere intersections, UVs and lighting once.
// Only longitude changes each frame. No per-card GPU contexts or video decoders.
function makeGlobe(image: HTMLImageElement) {
  const tile = document.createElement("canvas");
  tile.width = mapWidth;
  tile.height = mapWidth / 2;
  const c = tile.getContext("2d");
  if (!c) return;
  c.drawImage(image, 0, 0, tile.width, tile.height);
  const map = c.getImageData(0, 0, tile.width, tile.height).data;
  // Blend through a shared longitude so the cloud seam never flashes past.
  for (let y = 0; y < tile.height; y++) {
    for (let x = 0; x < overlap; x++) {
      const start = 4 * (mapWidth * y + x);
      for (let k = start; k < start + 3; k++) {
        map[k] += (map[k + period * 4] - map[k]) * (1 - x / overlap);
      }
    }
  }
  const n = size * size;
  const uv = new Int32Array(n).fill(-1);
  const gain = new Float32Array(n);
  const glow = new Float32Array(n);
  tile.width = tile.height = size;
  const frame = c.createImageData(size, size);
  const pixels = frame.data;
  for (let i = 0; i < n; i++) {
    const x = ((i % size + .5) * 2 / size) - 1;
    const y = ((Math.floor(i / size) + .5) * 2 / size) - 1;
    const d = x * x + y * y;
    if (d >= 1) continue;
    const z = Math.sqrt(1 - d);
    const lat = Math.asin(.966 * y - .258 * z) / PI + .5;
    const lon = Math.atan2(x, .966 * z + .258 * y) / turn + .5;
    uv[i] = Math.floor(lat * mapWidth / 2) * period + Math.floor(lon * period);
    const sun = -.56 * x - .76 * y + .32 * z;
    const shadow = y - .32 * z;
    const band = shadow > .19 && shadow < .3 && x > -.88 ? .59 : 1;
    gain[i] = (.075 + 1.15 * Math.pow(max(0, sun + .09), .66)) * band;
    glow[i] = (1 - z) ** 3 * (32 + 164 * max(0, sun));
    pixels[i * 4 + 3] = min(255, (1 - d) * size * 65);
  }
  let previous = -1;
  return (t: number) => {
    const shift = Math.floor((t * 16 + period * .93) % period);
    if (shift !== previous) {
      previous = shift;
      for (let i = 0; i < n; i++) {
        if (uv[i] < 0) continue;
        const j = 4 * (Math.floor(uv[i] / period) * mapWidth + (uv[i] + shift) % period);
        const g = gain[i], a = glow[i], p = i * 4;
        pixels[p] = map[j] * g * 1.04 + 4 + .78 * a;
        pixels[p + 1] = map[j + 1] * g * .95 + 3 + .92 * a;
        pixels[p + 2] = map[j + 2] * g + 20 + a;
      }
      c.putImageData(frame, 0, 0);
    }
    return tile;
  };
}

let ready: Promise<void> | undefined;
let globe: ReturnType<typeof makeGlobe>;
export function preparePlanet() {
  return ready ??= new Promise<void>(resolve => {
    const img = new Image();
    img.onload = () => {
      try { globe = makeGlobe(img); }
      catch { /* Restricted pixel reads still get the shaded sphere. */ }
      resolve();
    };
    img.onerror = () => resolve(); // The lit, solid sphere remains available offline.
    img.src = "/themes/aster-clouds-v1.webp";
  });
}

function rings(c: Brush, front: boolean) {
  const dust = c.createLinearGradient(-2, 0, 2, 0);
  dust.addColorStop(0, "#ffbd97");
  dust.addColorStop(.19, "#fff3dd");
  dust.addColorStop(.58, "#d6b9ff");
  dust.addColorStop(.78, front ? "#9789eb" : "#39305c");
  dust.addColorStop(1, "#ebe0ff");
  c.strokeStyle = dust;
  for (let i = 0; i < 39; i++) {
    if (i >= 23 && i <= 25 || i === 33) continue;
    const distance = 1.26 + i * .021;
    c.lineWidth = .017;
    c.globalAlpha = (i < 10 ? .24 : i > 34 ? .43 : .92) * (.5 + random(i) * .5);
    c.beginPath();
    c.ellipse(0, 0, distance, distance * .26, 0, front ? 0 : PI, front ? PI : turn);
    c.stroke();
  }
  c.globalAlpha = 1;
}

function sky(c: Brush, t: number, w: number, h: number, r: number) {
  const unit = min(w, h) / 135;
  for (let i = 0; i < 94; i++) {
    const x = w * (.24 + .75 * random(173 + i)) + r * .15 * sin(t * .23 + i);
    const y = h * random(i + 5);
    const intensity = .57 + .3 * cos(2 * i + t * .94);
    c.globalAlpha = intensity;
    if (i % 14 === 0) light(c, x, y, 5 * unit, "#a98cff", .75);
    dot(c, x, y, (.23 + .76 * random(i + 124)) * unit, "#ecdcff");
  }
  c.globalAlpha = 1;
}

export const planetScenes = new Set(["space", "signal", "portal", "nebula"]);

export function drawPlanet(c: Brush, key: string, t: number) {
  const { width, height } = c.canvas;
  const { x, y, r } = orbit(key, width, height, t);
  if (key === "space" || key === "signal") sky(c, t, width, height, r);
  ringedWorld(c, x, y, r, t);
}

export function ringedWorld(c: Brush, x: number, y: number, r: number, t: number) {
  c.save();
  c.translate(x, y);
  c.rotate(-.34 + .035 * sin(.23 * t));
  c.scale(r, r);
  light(c, 0, 0, 2.55, "#7132eb", .56);
  light(c, -.65, -.65, .99, "#ff9c74", .54);
  rings(c, false);
  const phase = .53 * t + .54;
  const mx = 2.13 * cos(phase), my = .62 * sin(phase);
  if (sin(phase) < 0) dot(c, mx, my, .086, "#bca0eb");
  if (globe) {
    c.drawImage(globe(t), -1, -1, 2, 2);
  } else {
    const sun = c.createRadialGradient(-.58, -.57, .04, -.34, -.39, 1.35);
    sun.addColorStop(0, "#ffedd6"); sun.addColorStop(.42, "#ae83dd"); sun.addColorStop(1, "#090823");
    c.fillStyle = sun;
    c.beginPath(); c.arc(0, 0, 1, 0, turn); c.fill();
  }
  rings(c, true);
  if (sin(phase) >= 0) {
    const moon = c.createRadialGradient(mx - .05, my - .056, 0, mx - .02, my - .02, .097);
    moon.addColorStop(0, "#fff2ce"); moon.addColorStop(.5, "#a382a8"); moon.addColorStop(1, "#100b31");
    c.fillStyle = moon;
    c.beginPath(); c.arc(mx, my, .095, 0, turn); c.fill();
  }
  c.restore();
}
