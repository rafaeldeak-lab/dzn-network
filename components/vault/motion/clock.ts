import { drawFrame } from "./frames";
import { drawScene } from "./scenes";

// One shared clock. Never create a WebGL context for each portrait in a list.
type Paint = (now: number) => void;
const active = new Set<Paint>();
let request = 0;
function tick(now: number) {
  request = 0;
  for (const paint of active) paint(now);
  if (active.size) request = requestAnimationFrame(tick);
}

export function mount(canvas: HTMLCanvasElement, frame?: string | number, scene?: string) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let visible = false, alive = true, last = -Infinity, fps = 24;
  const pieces = canvas.parentElement?.matches(".tide-rim")
    ? Array.from(canvas.parentElement.querySelectorAll("i")) : [];
  let panels: ReturnType<typeof panelLayout> = [];
  const paint = (now: number) => {
    if (now - last < 1000 / fps - .5) return;
    last = now;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    try {
      if (frame !== undefined && panels.length) drawPanels(ctx, frame, now / 1000, panels);
      else if (frame !== undefined) drawFrame(ctx, frame, now / 1000);
      else if (scene) drawScene(ctx, scene, now / 1000);
    } finally {
      ctx.restore();
    }
  };
  function refresh() {
    if (visible && alive && !document.hidden && !reduce.matches && canvas.width > 1 && canvas.height > 1) {
      active.add(paint);
      if (!request) request = requestAnimationFrame(tick);
    } else {
      active.delete(paint);
      if (request && !active.size) { cancelAnimationFrame(request); request = 0; }
      if (reduce.matches) ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
  const size = new ResizeObserver(([{ contentRect: { width, height } }]) => {
    const scale = Math.min(devicePixelRatio || 1, 2, 760 / Math.max(1, width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    if (pieces.length) panels = panelLayout(canvas, pieces);
    fps = Math.max(width, height) < 145 ? 15 : 30;
    refresh();
  });
  const view = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); });
  size.observe(canvas);
  const panelSize = pieces.length ? new ResizeObserver(() => { panels = panelLayout(canvas, pieces); }) : null;
  for (const piece of pieces) panelSize?.observe(piece);
  view.observe(canvas);
  reduce.addEventListener("change", refresh);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    alive = false;
    view.disconnect();
    size.disconnect();
    panelSize?.disconnect();
    reduce.removeEventListener("change", refresh);
    document.removeEventListener("visibilitychange", refresh);
    refresh();
  };
}

// Tide Station uses eight fixed-size pieces around an arbitrarily tall viewer.
// Project the corresponding parts of the square animation onto those exact
// elements, without stretching the artwork over the 3D survivor or controls.
const cuts = [
  [0,0,137,139], [223,0,137,139], [0,221,137,139], [223,221,137,139],
  [121,0,118,96], [121,259,118,101], [0,107,93,146], [267,107,93,146],
];
function panelLayout(canvas: HTMLCanvasElement, pieces: HTMLElement[]) {
  const bounds = canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return [];
  return pieces.flatMap((piece,i) => {
    const rect = piece.getBoundingClientRect();
    if (!rect.width || !rect.height) return [];
    const [x,y,w,h] = cuts[i];
    const sx = canvas.width / bounds.width, sy = canvas.height / bounds.height;
    return [{
      x,y,w,h,
      left: (rect.left - bounds.left + x*rect.width/360)*sx,
      top: (rect.top - bounds.top + y*rect.height/360)*sy,
      width: w*rect.width/360*sx, height: h*rect.height/360*sy,
      topSocket: i === 4 && !pieces[5].offsetWidth,
    }];
  });
}

let tile: CanvasRenderingContext2D | null = null;
function drawPanels(ctx: CanvasRenderingContext2D, frame: string | number, t: number, panels: ReturnType<typeof panelLayout>) {
  if (!tile) {
    const scratch = document.createElement("canvas");
    scratch.width = scratch.height = 360;
    tile = scratch.getContext("2d");
    if (!tile) return;
  }
  tile.clearRect(0,0,360,360);
  tile.save();
  drawFrame(tile,frame,t);
  tile.restore();
  for (const {x,y,w,h,left,top,width,height,topSocket} of panels) {
    const moveEmblem = topSocket && (frame === 0 || frame === 1 || frame === 2);
    ctx.drawImage(tile.canvas, x, moveEmblem ? 258 : y, w,h,left,top,width,height);
  }
}
