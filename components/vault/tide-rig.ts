import * as T from "three";
import type { VaultCatalogItem as Item } from "@/lib/vault";
import { gearFamily, type Survivor } from "@/lib/survivor";
import { editionArt } from "@/lib/crate-editions";
import { supplyCases } from "@/lib/vault-supplies";
import { gearStyle } from "./supply-art";
import { block } from "./tide-room";

export type Outfit = Survivor<Item>;
type Models = Map<string, T.Group>;
const bodies = ["coastranger", "forestscout", "pathfinder", "warden"];
const weapons = { whiteout: "permafrost", quarantine: "vipercoil", ashfall: "doublefault", rescue: "firewatch" };
const helmets = ["sleetvisor", "rifyfilter", "firstresponder", "ironwolf"];
const vests = ["snowdrift", "containmentrig", "triagerig", "blackfoundry"];
const relics = { whiteout: "lastfrequency", quarantine: "deadair", rescue: "mayday", ashfall: "truebearing" };
const relicOf = (o: Outfit) => {
  const f = gearFamily(o.relic);
  return f && relics[f];
};
const fittings = [
  // Helmet centre, torso width, depth, centre, sleeve centre and height.
  [0.027, 0.249, 0.236, -0.002, 0.136, 0.709, -0.027, 1],
  [0.03, 0.228, 0.202, 0.014, 0.119, 0.697, -0.011, 0.82],
  [0.012, 0.25, 0.231, -0.004, 0.133, 0.717, -0.017, 0.98],
  [0.011, 0.238, 0.223, -0.006, 0.134, 0.709, -0.019, 0.95],
];
function bodyOf(o: Outfit) {
  return o.character?.artIndex ?? (o.base === "ranger" ? 0 : 1);
}
function weaponOf(o: Outfit) {
  const f = gearFamily(o.weapon);
  return f && weapons[f];
}
export function requiredModels(o: Outfit, bench: boolean) {
  return [
    "tidelockers",
    !bench && bodies[bodyOf(o)],
    !bench && o.helmet && helmets[o.helmet.artIndex ?? 0],
    !bench && o.vest && vests[o.vest.artIndex ?? 0],
    !bench && relicOf(o),
    !bench && o.insignia && "badge-" + gearFamily(o.insignia),
    !bench && o.eyes && "nightshift",
    weaponOf(o),
    o.attachment && (gearFamily(o.attachment) === "whiteout" ? "glacialglass" : "redline"),
    o.light && "wick",
  ].filter((n): n is string => !!n);
}

export async function badgeModel(key: string) {
  const box = supplyCases.find(({ id }) => key === "badge-" + id)!;
  const path = "/rewards/cabinet/" + box.badge + ".webp";
  const map = await new T.TextureLoader().loadAsync(path);
  map.colorSpace = T.SRGBColorSpace;
  const group = new T.Group();
  group.add(
    new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshStandardMaterial({ map, transparent: true, alphaTest: 0.07, roughness: 0.88 }),
    ),
  );
  return { scene: group };
}

function dye(item: Item) {
  if (item.id.startsWith("login-")) return ["#00c9ea", "#a987ff", "#ff6549", "#ffc454"][item.artIndex ?? 0];
  return (gearStyle(item) as Record<string, string>)["--case"];
}

function model(
  models: Models,
  id: string,
  parent: T.Group,
  x: number,
  y: number,
  z: number,
  w: number,
  h?: number,
  d?: number,
  finish?: Item | null,
) {
  const root = models.get(id)!.clone(true);
  const size = new T.Box3().setFromObject(root).getSize(new T.Vector3());
  root.position.set(x, y, z);
  root.scale.set(w / size.x, h ? h / size.y : w / size.x, d ? d / size.z : w / size.x);
  root.name = id;
  root.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return;
    const mat: T.MeshStandardMaterial = obj.material.clone();
    obj.material = mat;
    obj.userData.cachedGeometry = true;
    mat.metalness *= 0.45;
    if (finish) {
      const color = new T.Color(dye(finish));
      const edition = editionArt(finish.id);
      if (edition || finish.id.startsWith("login-")) {
        const index = edition?.finish;
        // Shift coloured paint and glass independently of the brushed metal and edge wear.
        const angle = T.MathUtils.degToRad(index === undefined ? 225 : [25, 0, 0, 120, 265, 60, 0, 210, 320][index]);
        const saturation = index === 1 ? 0.1 : index === 5 ? 1.7 : 1;
        const coating = index === 1 ? 0.05 : index === 2 ? 0.57 : index === 6 ? 0.8 : 0.23;
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.finishTone = { value: color };
          shader.uniforms.paint = {
            value: new T.Vector3(Math.cos(angle) * saturation, Math.sin(angle) * saturation, coating),
          };
          shader.fragmentShader =
            "uniform vec3 finishTone; uniform vec3 paint;\n" +
            shader.fragmentShader.replace(
              "#include <map_fragment>",
              `
            #include <map_fragment>
            vec3 basePaint=diffuseColor.rgb;
            float luma=dot(basePaint,vec3(0.213,0.715,0.072));
            vec3 rotated=vec3(luma)+(basePaint-luma)*paint.x+vec3(basePaint.b-luma,dot(basePaint,vec3(0.143,0.14,-0.283)),luma-basePaint.r)*paint.y;
            vec3 coated=finishTone*(luma*1.55+0.017+smoothstep(0.01,0.15,luma)*0.08);
            diffuseColor.rgb=mix(max(rotated,vec3(0.0)),coated,paint.z);
          `,
            );
        };
        mat.customProgramCacheKey = () => "tide-finish";
      }
    }
  });
  parent.add(root);
  return root;
}

// Local, unit-width cosmetic assets. The same assembled group is moved to the sling.
export function assemble(models: Models, o: Outfit) {
  const gun = new T.Group();
  gun.name = "assembly";
  const id = weaponOf(o);
  if (!id) return gun;
  model(models, id, gun, 0, 0, 0, 1, undefined, undefined, o.weapon);
  if (id === "firewatch") return gun;
  const bow = id === "vipercoil";
  const top = bow ? 0.057 : id === "permafrost" ? 0.091 : 0.098;
  const sightX = bow ? -0.109 : -0.135;
  if (o.attachment) {
    const scope = gearFamily(o.attachment) === "whiteout";
    block(gun, "#202632", sightX, top - 0.004, 0, 0.153, 0.023, 0.05);
    const w = scope ? 0.284 : 0.115;
    const sight = model(
      models,
      scope ? "glacialglass" : "redline",
      gun,
      sightX,
      top + (scope ? 0.067 : 0.04),
      0,
      scope ? w : 0.068,
      scope ? 0.125 : 0.076,
      scope ? 0.099 : w,
      o.attachment,
    );
    if (!scope) sight.rotation.y = Math.PI / 2;
    block(gun, dye(o.attachment), sightX, top, 0.025, 0.094, 0.006, 0.003, true);
  }
  if (o.light) {
    const x = bow ? 0.019 : 0.174;
    const y = bow ? -0.052 : id === "permafrost" ? 0.012 : -0.016;
    block(gun, "#222a32", x, y + 0.029, 0.028, 0.078, 0.064, 0.046);
    model(models, "wick", gun, x, y, 0.053, 0.143, 0.066, 0.061, o.light);
    block(gun, dye(o.light), x - 0.037, y, 0.084, 0.012, 0.025, 0.003, true);
  }
  return gun;
}

function band(root: T.Group, x: number, y: number, z: number, rx: number, rz: number, h: number, tone: string) {
  const mesh = new T.Mesh(new T.CylinderGeometry(1, 1, h, 32), new T.MeshStandardMaterial({ color: tone }));
  mesh.scale.set(rx, 1, rz);
  mesh.position.set(x, y, z);
  root.add(mesh);
  return mesh;
}

// Each avatar includes its own outerwear. Draw in only the fabric beneath
// equipped pieces and keep the cached body untouched when changing clothes.
function fitLayers(person: T.Group, o: Outfit, head: number, center: number) {
  if (!o.vest && !o.helmet) return;
  person.traverse((node) => {
    if (!(node instanceof T.Mesh)) return;
    const g = (node.geometry = node.geometry.clone());
    node.userData.cachedGeometry = false;
    const coords = g.getAttribute("position");
    const smooth = T.MathUtils.smoothstep;
    for (let i = 0; i < coords.count; i++) {
      const x = coords.getX(i),
        y = coords.getY(i) + 0.5,
        z = coords.getZ(i);
      const side = Math.abs(x);
      if (o.helmet && y > 0.835) {
        const a = smooth(y, 0.835, 0.89);
        coords.setX(i, x * (1 - a * 0.24));
        coords.setZ(i, z + (head - z) * a * 0.37);
      } else if (o.vest && y > 0.49 && y < 0.836) {
        const a = smooth(y, 0.49, 0.556) * (1 - smooth(y, 0.782, 0.836)) * (1 - smooth(side, 0.083, 0.124));
        coords.setZ(i, z + (center - z) * a * (z > center ? 0.47 : 0.23));
        coords.setX(i, x * (1 - a * 0.1));
      }
    }
    coords.needsUpdate = true;
    g.computeBoundingBox();
    g.computeBoundingSphere();
  });
}

export function rig(models: Models, o: Outfit, bench: boolean) {
  const root = new T.Group();
  const gun = assemble(models, o);
  if (bench) {
    root.add(gun);
    return root;
  }
  const index = bodyOf(o);
  const [head, width, depth, center, arm, armY, armZ, cuff] = fittings[index];
  const person = model(models, bodies[index], root, 0, 0.5, 0, 1);
  person.scale.setScalar(1);
  fitLayers(person, o, head, center);
  if (o.vest) {
    model(models, vests[o.vest.artIndex ?? 0], root, 0, 0.686, center + 0.018, width, 0.316, depth, o.vest);
  }
  if (o.helmet) {
    const shape = o.helmet.artIndex ?? 0;
    const wolf = shape === 3;
    model(
      models,
      helmets[shape],
      root,
      0,
      wolf ? 0.94 : 0.932,
      head,
      wolf ? 0.154 : 0.149,
      wolf ? 0.194 : 0.177,
      0.192,
      o.helmet,
    );
  }
  if (o.eyes) {
    const z = o.helmet ? head + 0.119 : head + 0.089;
    const eyeY = o.helmet ? 0.937 : [0.933, 0.928, 0.917, 0.922][index];
    band(root, 0, eyeY, head, 0.061, 0.079, 0.019, "#151b23");
    block(root, "#121820", 0, eyeY, z - 0.041, 0.115, 0.021, 0.027);
    model(models, "nightshift", root, 0, eyeY, z, 0.109, 0.045, 0.079, o.eyes);
  }
  if (o.armband) {
    const sleeve = new T.Group();
    sleeve.position.set(arm, armY, armZ);
    sleeve.scale.set(cuff, 1, cuff);
    sleeve.rotation.z = 0.145;
    root.add(sleeve);
    band(sleeve, 0, 0, 0, 0.042, 0.054, 0.043, dye(o.armband));
    for (const s of [-1, 1]) band(sleeve, 0, s * 0.021, 0, 0.043, 0.055, 0.003, "#17212a");
    block(sleeve, "#151e25", 0, 0, 0.054, 0.022, 0.031, 0.002);
    block(sleeve, dye(o.armband), 0, 0, 0.056, 0.013, 0.006, 0.001);
  }
  if (o.insignia) {
    const x = 0.057,
      y = 0.725;
    const ray = new T.Raycaster(new T.Vector3(x, y, 0.3), new T.Vector3(0, 0, -1));
    root.updateMatrixWorld(true);
    const z = ray.intersectObject(root, true)[0]?.point.z ?? 0.075;
    block(root, "#101721", x, y, z + 0.001, 0.047, 0.045, 0.012);
    model(models, "badge-" + gearFamily(o.insignia), root, x, y, z + 0.008, 0.044, undefined, undefined, o.insignia);
  }
  const relic = relicOf(o);
  if (relic) {
    block(root, "#342e28", -0.089, 0.51, 0.069, 0.018, 0.068, 0.043);
    block(root, "#8c8172", -0.089, 0.516, 0.092, 0.019, 0.007, 0.005);
    const part = model(models, relic, root, -0.091, 0.484, 0.101, 0.083, 0.087, 0.042, o.relic);
    if (relic === "mayday") part.scale.y *= 0.74;
    part.rotation.y = -0.16;
    part.rotation.z = -0.08;
  }
  if (o.weapon) {
    // Gravity sling from the shoulder. Keep the hands free in the resting pose.
    const axe = weaponOf(o) === "firewatch";
    const z = o.vest ? 0.15 : 0.117;
    gun.scale.setScalar(axe ? 0.34 : 0.566);
    gun.rotation.z = axe ? 2.24 : -0.86;
    gun.position.set(0.004, 0.556, z);
    root.add(gun);
    const path = [
      [-0.103, 0.801, -0.052],
      [-0.099, 0.828, 0.008],
      [-0.09, 0.78, z * 0.59],
      [-0.08, 0.703, z],
      [0.036, 0.53, z - 0.016],
      [0.098, 0.504, 0.067],
      [0.109, 0.536, -0.045],
      [0.06, 0.58, center - depth * 0.45],
      [-0.063, 0.732, center - depth * 0.46],
      [-0.103, 0.801, -0.052],
    ];
    const curve = new T.CatmullRomCurve3(
      path.map((p) => new T.Vector3(...p)),
      false,
    );
    const strap = new T.Mesh(new T.TubeGeometry(curve, 48, 0.009, 6), new T.MeshStandardMaterial({ color: "#27241d" }));
    root.add(strap);
  }
  return root;
}
