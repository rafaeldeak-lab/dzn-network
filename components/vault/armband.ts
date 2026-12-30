import * as T from "three";
import type { VaultCatalogItem } from "@/lib/vault";
import { armbandTextile } from "./armband-textile";

// Cross sections of the four Meshy jackets in thousandths of standing height.
// Samples run from the front towards the outside of the arm every 30 degrees.
// The inside seam continues beneath the armpit where sleeve and torso join.
const sleeves = [
  { origin: [136, 699, -24], slope: [0.235, -0.02],
    lower: [45, 44, 39, 44, 40, 42, 46, 45, 41, 39, 43, 48],
    waist: [41, 41, 36, 37, 38, 39, 45, 49, 44, 40, 46, 47],
    upper: [41, 35, 30, 30, 33, 36, 42, 51, 47, 41, 47, 52] },
  { origin: [119, 694, -43], slope: [0.17, 0.04],
    lower: [38, 42, 35, 34, 35, 35, 35, 33, 31, 31, 35, 41],
    waist: [40, 34, 29, 30, 33, 35, 38, 38, 36, 36, 40, 45],
    upper: [40, 30, 33, 33, 31, 32, 41, 42, 41, 39, 40, 45] },
  { origin: [141, 701, -22], slope: [0.142, 0.018],
    lower: [46, 46, 47, 46, 50, 47, 48, 51, 50, 47, 45, 48],
    waist: [44, 44, 40, 42, 39, 44, 48, 52, 49, 46, 47, 48],
    upper: [43, 44, 37, 37, 37, 45, 48, 52, 50, 47, 48, 47] },
  { origin: [126, 696, -40], slope: [0.29, 0.02],
    lower: [45, 43, 43, 42, 44, 43, 40, 36, 30, 28, 29, 39],
    waist: [45, 41, 39, 41, 42, 43, 43, 42, 39, 37, 40, 44],
    upper: [45, 34, 32, 33, 34, 38, 46, 47, 44, 40, 42, 46] },
];

type Sleeve = (typeof sleeves)[number];
const half = 22;
const turn = 2 * Math.PI;

function radius(profile: Sleeve | undefined, angle: number, height: number) {
  if (!profile) return 45 + 1.3 * Math.cos(2 * angle) + height * 0.035;
  const index = ((angle / turn + 1) % 1) * 12;
  const i = Math.floor(index);
  const t = index - i;
  const sample = (ring: number[]) => {
    const a = ring[(i + 11) % 12], b = ring[i % 12], c = ring[(i + 1) % 12], d = ring[(i + 2) % 12];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  };
  const mid = sample(profile.waist);
  const top = sample(profile.upper);
  const base = sample(profile.lower);
  const h = T.MathUtils.clamp(height / half, -1, 1);
  return mid + h * ((top - base) + h * (top + base - 2 * mid)) / 2;
}

// Compress just the sleeve folds below the webbing. Never change the cached GLB.
export function tuckSleeve(geometry: T.BufferGeometry, body: number) {
  const positions = geometry.getAttribute("position");
  const colors = new T.BufferAttribute(new Float32Array(positions.count * 3).fill(1), 3);
  geometry.setAttribute("color", colors);
  const profile = sleeves[body];
  const [ox, oy, oz] = profile.origin;
  const [sx, sz] = profile.slope;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i) * 1000 - ox;
    const z = positions.getZ(i) * 1000 - oz;
    if (x < -37 || Math.abs(x) > 63 || Math.abs(z) > 64) continue;
    const y = (positions.getY(i) + 0.5) * 1000 - oy - sx * x - sz * z;
    if (Math.abs(y) > half + 13) continue;
    const d = Math.hypot(x, z);
    const target = radius(profile, Math.atan2(x, z), y) - 2;
    if (d < 1) continue;
    const pressure = (1 - T.MathUtils.smoothstep(Math.abs(y), half, half + 13)) *
      T.MathUtils.smoothstep(x, -37, -18) * (1 - T.MathUtils.smoothstep(Math.abs(d - target), 10, 17));
    const shade = 1 - 0.66 * pressure * (1 - T.MathUtils.smoothstep(Math.abs(y), half, half + 6));
    colors.setXYZ(i, shade, shade, shade);
    const scale = 1 + pressure * (target / d - 1);
    positions.setX(i, (ox + x * scale) / 1000);
    positions.setZ(i, (oz + z * scale) / 1000);
  }
}

export function armband(item: VaultCatalogItem, dye: string, body?: number) {
  const fit = body === undefined ? undefined : sleeves[body];
  const [sx, sz] = fit?.slope ?? [0, 0];
  const wrap = new T.Group();
  wrap.name = "armband";
  wrap.userData.finishItem = item;
  if (fit) wrap.position.fromArray(fit.origin).multiplyScalar(0.001);

  // The facing, lining and rounded binding all follow the same tapered sleeve.
  // Rows describe height, radial offset and texture V from the lower seam up.
  function strip(name: string, rows: number[][], material: T.MeshStandardMaterial) {
    const vertices: number[] = [], uv: number[] = [], indices: number[] = [];
    const segments = 96;
    rows.forEach(([h, offset, v], row) => {
      for (let j = 0; j <= segments; j++) {
        const u = j / segments;
        const angle = j === segments ? -Math.PI : (u - 0.5) * turn;
        const face = (u * 1536 - 839) / 108;
        const flank = (u * 1536 - 1187) / 157;
        const relief = Math.max(0, Math.min(1, 9 * (1 - Math.min(
          Math.max(Math.abs(face), Math.abs(h) / 17),
          Math.max(Math.abs(flank), Math.abs(h) / 13),
        ))));
        const keeper = T.MathUtils.smoothstep(39 - Math.abs(u * 1536 - 400), 0, 19);
        const r = radius(fit, angle, h) + offset + relief * 1.2 + keeper * 2;
        const x = r * Math.sin(angle), z = r * Math.cos(angle);
        vertices.push(x * 0.001, (h + sx * x + sz * z) * 0.001, z * 0.001);
        uv.push(u, v);
        const k = row * (segments + 1) + j;
        if (row && j) indices.push(k - segments - 2, k - segments - 1, k, k - segments - 2, k, k - 1);
      }
    });
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    // Match the two normals split by the UV seam on the back.
    const normals = geometry.getAttribute("normal");
    for (let first = 0; first < normals.count; first += segments + 1) {
      const last = first + segments;
      const seam = new T.Vector3().fromBufferAttribute(normals, first)
        .add(new T.Vector3().fromBufferAttribute(normals, last)).normalize();
      normals.setXYZ(first, seam.x, seam.y, seam.z);
      normals.setXYZ(last, seam.x, seam.y, seam.z);
    }
    const mesh = new T.Mesh(geometry, material);
    mesh.name = name;
    wrap.add(mesh);
  }

  const cloth = armbandTextile(item, dye);
  const face = new T.MeshStandardMaterial({ color: cloth ? "white" : dye, map: cloth, bumpMap: cloth, bumpScale: 0.86, roughness: 0.81 });
  strip("webbing", Array.from({ length: 25 }, (_, i) => [half * (i / 12 - 1), 0, i / 24]), face);
  const binding = new T.MeshStandardMaterial({ color: "#202732", roughness: 0.82 });
  strip("bound lining", [
    [20, -0.5, 0], [20, 0.6, 0], [21.3, 1.1, 0], [22.7, 0.6, 0], [23.2, -1.1, 0],
    [22.4, -2.3, 0], [20, -2.8, 0], [0, -2.8, 0], [-20, -2.8, 0],
    [-22.4, -2.3, 0], [-23.2, -1.1, 0], [-22.7, 0.6, 0], [-21.3, 1.1, 0], [-20, 0.6, 0], [-20, -0.5, 0],
  ], binding);
  return wrap;
}
