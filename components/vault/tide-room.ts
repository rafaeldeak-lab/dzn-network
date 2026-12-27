import * as T from "three";

// All dimensions in the room are relative to the standing figure (height 1).
export function block(
  parent: T.Object3D,
  color: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  lit = false,
) {
  const material = lit
    ? new T.MeshBasicMaterial({ color })
    : new T.MeshStandardMaterial({ color, roughness: 0.69, metalness: 0.28 });
  const part = new T.Mesh(new T.BoxGeometry(w, h, d), material);
  part.position.set(x, y, z);
  parent.add(part);
  return part;
}

function glow(
  parent: T.Object3D,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  color: string,
  opacity: number,
  floor = false,
) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "white");
  g.addColorStop(0.42, "#ffffff70");
  g.addColorStop(1, "#ffffff00");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const m = new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({
      map: new T.CanvasTexture(canvas),
      color,
      opacity,
      transparent: true,
      depthWrite: false,
      blending: floor ? T.NormalBlending : T.AdditiveBlending,
    }),
  );
  if (floor) m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  parent.add(m);
}

export function room(locker: T.Object3D | undefined, bench: boolean, scenic = false) {
  const root = new T.Group();
  const steel = "#18232d",
    black = "#0a1119",
    trim = "#323f4b",
    ice = "#a1eeff",
    orange = "#ffa45b";
  const accent = bench ? orange : ice;
  if (!scenic && locker) {
    block(root, steel, 0, 0.56, -0.94, 4, 2, 0.04);
    block(root, black, 0, -0.068, 0, 5, 0.06, 4);
    for (let i = -5; i <= 5; i++) {
      block(root, i % 2 ? steel : trim, i * 0.29, 0.58, -0.907, 0.28, 1.52, 0.016);
      block(root, steel, i * 0.26, -0.039, 0, 0.254, 0.01, 3.5);
    }
    for (const sign of [-1, 1]) {
      const rack = locker.clone(true);
      rack.traverse((node) => {
        node.userData.shared = true;
      });
      rack.scale.setScalar(1.22);
      rack.rotation.y = -sign * 0.38;
      rack.position.set(sign * 1.08, 0.56, -0.68);
      root.add(rack);
      const x = 0.535 * sign;
      block(root, black, x, 0.57, -0.304, 0.098, 1.4, 0.16);
      block(root, trim, x, 0.57, -0.221, 0.071, 1.4, 0.015);
      for (const y of [0.25, 0.86]) {
        block(root, black, x, y, -0.208, 0.05, 0.5, 0.021);
        block(root, ice, x, y, -0.196, 0.014, 0.429, 0.006, true);
        glow(root, x, y, -0.187, 0.2, 0.94, "#54dfff", 0.39);
      }
      block(root, orange, x, 0.555, -0.185, 0.029, 0.026, 0.009, true);
      for (const y of [0.17, 0.61, 1.075]) {
        block(root, black, 0.93 * sign, y, -0.126, 0.64, 0.039, 0.032);
        block(root, orange, 0.93 * sign, y, -0.105, 0.51, 0.004, 0.007, true);
        glow(root, 0.87 * sign, y, -0.098, 0.69, 0.16, "#ff6312", 0.39);
      }
      for (let i = 0; i < 7; i++) block(root, trim, sign * 0.447, 0.18 + i * 0.114, -0.764, 0.041, 0.078, 0.13);
      block(root, steel, sign * 0.393, 0.63, -0.817, 0.024, 1.33, 0.1);
      block(root, accent, sign * 0.377, 0.63, -0.763, 0.005, 1.26, 0.02, true);
      for (let i = 0; i < 4; i++) block(root, black, 0.25 * sign, 0.23 + i * 0.017, -0.83, 0.158, 0.012, 0.018);
    }
    const halo = new T.Mesh(
      new T.RingGeometry(0.337, 0.342, 100),
      new T.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.48 }),
    );
    halo.position.set(0, 0.726, -0.845);
    root.add(halo);
    glow(root, 0, 0.72, -0.7, 1.9, 1.65, bench ? "#ff873b" : "#67bfe2", 0.37);
    const stencil = document.createElement("canvas");
    stencil.width = 512;
    stencil.height = 128;
    const ink = stencil.getContext("2d")!;
    ink.font = "italic 900 82px Arial";
    ink.fillStyle = "#e3f6ff";
    ink.textAlign = "center";
    ink.fillText(bench ? "DZN   //   02" : "DZN   //   01", 256, 96, 470);
    const sign = new T.Mesh(
      new T.PlaneGeometry(0.209, 0.052),
      new T.MeshBasicMaterial({
        map: new T.CanvasTexture(stencil),
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      }),
    );
    sign.position.set(0.233, 1.072, -0.835);
    root.add(sign);
    block(root, black, 0, 1.225, -0.44, 1.24, 0.09, 0.62);
    block(root, ice, 0, 1.175, -0.29, 0.64, 0.019, 0.15, true);
    glow(root, 0, 1.16, -0.2, 1.3, 0.52, ice, 0.49);
  }
  if (bench && scenic) return root;
  if (bench) {
    block(root, black, 0, 0.292, 0, 2.7, 0.14, 1.62);
    block(root, steel, 0, 0.372, 0, 2.65, 0.02, 1.61);
    const grid = new T.GridHelper(2.6, 42, 0x996343, 0x394e58);
    grid.position.y = 0.383;
    root.add(grid);
    for (const s of [-1, 1]) block(root, orange, s * 0.6, 0.386, 0, 0.008, 0.004, 1.45, true);
    glow(root, 0, 0.387, 0, 1.37, 0.6, "#000000", 0.93, true);
  } else {
    for (const [r, y, c] of [
      [0.443, -0.025, black],
      [0.415, -0.018, trim],
      [0.374, -0.012, steel],
    ] as const) {
      const base = new T.Mesh(
        new T.CylinderGeometry(r, r, 0.024, 96),
        new T.MeshStandardMaterial({ color: c, metalness: 0.48, roughness: 0.56 }),
      );
      base.position.y = y;
      root.add(base);
    }
    for (const radius of [0.323, 0.399]) {
      const ring = new T.Mesh(
        new T.RingGeometry(radius, radius + 0.004, 120),
        new T.MeshBasicMaterial({ color: radius > 0.35 ? ice : "#517789" }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = radius > 0.35 ? -0.005 : 0.001;
      root.add(ring);
    }
    for (let i = 0; i < 48; i++) {
      const a = (i * Math.PI) / 24;
      block(
        root,
        i % 6 ? "#406174" : ice,
        0.35 * Math.sin(a),
        0.001,
        0.35 * Math.cos(a),
        0.006,
        0.002,
        i % 6 ? 0.014 : 0.032,
        true,
      ).rotation.y = a;
    }
    glow(root, 0, 0.003, 0, 0.76, 0.55, "#000000", 0.93, true);
    glow(root, 0, 0.005, 0, 0.46, 0.29, "#000000", 0.98, true);
  }
  return root;
}
