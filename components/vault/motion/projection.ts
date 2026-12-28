import type { Brush } from "./effects";

// Match CSS background-size. Crop the scenery, or fit a whole frame, with
// one scale for both axes. Foreground objects have their own safe area.
export function project(c: Brush, width: number, height: number, fit: "cover" | "contain") {
  const { width: w, height: h } = c.canvas;
  const scale = (fit === "cover" ? Math.max : Math.min)(w / width, h / height);
  c.translate((w - width * scale) / 2, (h - height * scale) / 2);
  c.scale(scale, scale);
}

export function rasterSize(width: number, height: number, density: number) {
  // Preserve the original pixel budget without reducing a wide strip to a few rows.
  const scale = Math.min(density || 1, 2, 2048 / Math.max(1, width, height),
    Math.sqrt(760 ** 2 / Math.max(1, width * height)));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

export function orbit(key: string, w: number, h: number, t: number) {
  const { sin, cos, min, max } = Math;
  if (key === "portal") {
    const unit = min(w / 720, h / 480);
    return { x: w / 2 + 95 * unit * cos(.63 * t), y: h * 220 / 480 + 42 * unit * sin(.63 * t), r: 28 * unit };
  }
  if (key === "nebula") {
    // Keep the original position in the sky until an extreme crop would cut it off.
    const unit = max(w / 720, h / 480);
    const r = min(39 * unit, w * .14, h * .22);
    return { x: min(w - 2.22 * r, w / 2 + (169 + 13 * sin(t * .32)) * unit),
      y: max(1.32 * r, h / 2 + (-103 + 17 * cos(t * .32)) * unit), r };
  }
  const wide = min(1, max(0, (w / h - 2) / 2.4));
  const r = min(h * .345, w * (.079 + wide * .018));
  return { x: w * (.802 - .052 * wide) + .13 * r * sin(.32 * t),
    y: h * (.325 + .175 * wide) + .067 * r * cos(.47 * t), r };
}
