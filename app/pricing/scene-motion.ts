export type Scene = "stormfront" | "breakout" | "whiteout" | "airlift";

// Simulate particles in the coordinates of the original artwork. Resizing and
// cropping preserve the positions of the tyres, headlights and rotor hub.
export function startScene(canvas: HTMLCanvasElement, kind: Scene) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const backdrop = kind === "stormfront";
  const width = backdrop ? 1672 : 1536;
  const height = backdrop ? 941 : kind === "whiteout" ? 338 : 340;
  const particles = Array.from({ length: backdrop ? 78 : 144 }, () => ({
    x: Math.random(), y: Math.random(), z: Math.random(), offset: Math.random(),
  }));
  let frame = 0, stamp = 0, time = 0, inView = true;
  function size() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const density = Math.min(devicePixelRatio, backdrop ? 1 : 1.5);
    canvas.width = Math.round(w * density);
    canvas.height = Math.round(h * density);
    const scale = Math.max(canvas.width / width, canvas.height / height);
    const anchor = backdrop ? .5 : kind === "breakout" ? .83 : .76;
    const dx = (canvas.width - scale * width) * anchor;
    const dy = (canvas.height - scale * height) / 2;
    ctx!.setTransform(scale, 0, 0, scale, dx, dy);
  }
  const resize = new ResizeObserver(size);
  resize.observe(canvas);
  size();

  function light(x: number, y: number, radius: number, rgb: string, alpha: number) {
    const gradient = ctx!.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, "rgba(" + rgb + "," + alpha + ")");
    gradient.addColorStop(1, "rgba(" + rgb + ",0)");
    ctx!.fillStyle = gradient;
    ctx!.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  }

  function draw(ms: number) {
    frame = requestAnimationFrame(draw);
    const delta = ms - stamp;
    if (delta < (backdrop ? 60 : 38)) return;
    time += Math.min(delta, 80) / 1000;
    stamp = ms;
    const c = ctx!;
    const t = time;
    c.clearRect(0, 0, width, height);
    c.globalCompositeOperation = "lighter";
    const heat = .55 + .18 * Math.sin(t * 7) + .13 * Math.cos(t * 13);

    if (backdrop) {
      const storm = Math.pow(Math.max(0, Math.cos(.85 * t - 2)), 70);
      light(235, 154, 510, "124,132,255", .05 + storm * .5);
      light(1530, 430, 340, "250,70,9", heat * .43);
      light(70, 492, 228, "255,93,20", heat * .32);
      for (let i = 0; i < 10; i++) {
        const p = (t * .13 + i * .1) % 1;
        light(1525 - p * 132 + Math.sin(9 * p) * 25, 390 - p * 370, 36 + p * 94, "152,108,103", .16 * (1 - p));
      }
    } else if (kind === "breakout") {
      for (let i = 0; i < 13; i++) {
        const p = (t * .8 + i * .17) % 1;
        light(665 + i * 19 + 25 * Math.sin(9 * p + i), 217 - p * 192, 23 + 54 * p,
          "255,91,9", heat * (1 - p) * .9);
      }
      light(1220, 192, 76, "255,181,95", .36 + .12 * Math.sin(8 * t));
      light(1442, 171, 72, "255,196,116", .34 + .14 * Math.sin(8 * t));
      light(770, 277, 98, "235,85,26", heat * .4);
      c.strokeStyle = "rgba(201,228,255,.28)";
      c.lineWidth = 1.2;
      c.beginPath();
      for (const { x, y, z } of particles) {
        const phase = (y + t * (1.7 + z)) % 1;
        const px = x * 1670 - 104 * phase, py = phase * 390 - 30;
        c.moveTo(px, py);
        c.lineTo(px - 3 - z * 6, py + 12 + z * 22);
      }
      c.stroke();
      // Short arcs of spray, with different velocities and a shared gravity.
      for (const { x, y, z, offset } of particles) {
        const age = (t * 1.44 + offset) % 1;
        const side = x < .5 ? -1 : 1;
        const px = (side < 0 ? 1050 : 1450) + side * age * (84 + z * 310);
        const py = 336 - age * (150 + y * 365) + 480 * age * age;
        c.fillStyle = "rgba(160,207,228," + (.65 * (1 - age)) + ")";
        c.fillRect(px, py, 1 + z * 3, 1 + z * 2);
      }
    } else if (kind === "whiteout") {
      light(1000 + Math.sin(t * .9) * 160, 101, 100, "103,203,255", .23);
      for (const { x, y, z } of particles) {
        const px = ((x + t * (.13 + z * .29)) % 1) * 1550;
        const py = ((y + t * (.19 + z * .55)) % 1) * 350 + Math.sin(4 * t + x * 75) * 7;
        c.fillStyle = "rgba(184,227,255," + (.15 + .6 * z) + ")";
        c.beginPath();
        c.ellipse(px, py, 1 + z ** 4 * 10, 1 + z, .39, 0, Math.PI * 2);
        c.fill();
      }
    } else {
      light(737, 94, 183, "255,175,65", .22 + .12 * Math.sin(t * 1.6));
      light(1270, 182, 23, "255,48,8", Math.pow(Math.max(0, Math.sin(t * 4)), 12));
      c.save();
      c.globalCompositeOperation = "source-over";
      c.translate(1198, 33);
      c.rotate(-.08);
      c.scale(1, .108);
      c.rotate(t * 15);
      for (let i = 0; i < 4; i++) {
        c.rotate(Math.PI / 2);
        c.fillStyle = "#170f136b";
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(372, -8);
        c.lineTo(373, 35);
        c.closePath();
        c.fill();
      }
      c.restore();
    }
    if (kind === "whiteout") return;
    for (const { x, y, z, offset } of particles) {
      const age = (offset + t * (backdrop ? .16 : .35) * (1 + z)) % 1;
      const source = backdrop ? (x < .5 ? x * 315 : width - 280 * (1 - x)) : kind === "breakout" ? 642 + x * 260 : x * width;
      const px = source + (backdrop ? -54 : -142) * age + Math.sin(age * 7 + y * 15) * 16;
      const py = (backdrop ? 740 : kind === "breakout" ? 224 : 368) - age * height * (.46 + y * .7);
      c.fillStyle = "rgba(255,133,31," + Math.sin(Math.PI * age) * .87 + ")";
      c.fillRect(px, py, 1 + z * 2, 1 + z * 4);
    }
  }

  function run() {
    cancelAnimationFrame(frame);
    if (reduced.matches) ctx!.clearRect(0, 0, width, height);
    else if (inView && !document.hidden) frame = requestAnimationFrame(draw);
  }
  const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; run(); });
  observer.observe(canvas);
  reduced.addEventListener("change", run);
  document.addEventListener("visibilitychange", run);
  run();
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    observer.disconnect();
    reduced.removeEventListener("change", run);
    document.removeEventListener("visibilitychange", run);
  };
}
