import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { room } from "./tide-room";
import { weaponSkin } from "@/lib/armoury";
import { bindReactions } from "./tide-effects";
import type { VaultCatalogItem } from "@/lib/vault";
import { starter } from "@/lib/survivor";
import { badgeModel, looseReward, requiredModels, rewardAsset, rig, type Outfit } from "./tide-rig";

export type View = {
  outfit: Outfit;
  reward?: VaultCatalogItem;
  bench: boolean;
  zoom: number;
  turn: number;
  reset: number;
  focus: number | "optic" | "light" | "armband";
};
type Status = "loading" | "ready" | "fallback";

function free(group: T.Object3D, deep: boolean) {
  group.traverse((node) => {
    if (!(node instanceof T.Mesh || node instanceof T.GridHelper)) return;
    if (!deep && node.userData.shared) return;
    if (deep || !node.userData.cachedGeometry) node.geometry.dispose();
    for (const material of [node.material].flat()) {
      if (material.map && (deep || material.map.isCanvasTexture)) {
        for (const value of Object.values(material)) {
          if (value instanceof T.Texture) {
            value.dispose();
            value.image?.close?.();
          }
        }
      }
      material.dispose();
    }
  });
}

export function mount(canvas: HTMLCanvasElement, status: (s: Status) => void) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)));
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(31, 1, 0.02, 10);
  scene.background = new T.Color("#101d2b");
  scene.fog = new T.FogExp2(0x0f2635, 0.078);
  const light = (color: string, amount: number, x: number, y: number, z: number) => {
    const l = new T.DirectionalLight(color, amount);
    l.position.set(x, y, z);
    scene.add(l);
  };
  light("#fff0e3", 3.05, 2, 3, 3);
  light("#dbeaff", 1.25, -2, 0.6, 2.1);
  light("#84dfff", 4.5, -2, 2, -2.4);
  light("#ff9a62", 2.3, 2, 1, -3);
  scene.add(new T.HemisphereLight(0xe1f4ff, 0xc0d8fb, 1.25));
  const loader = new GLTFLoader();
  const enamel = new Map<string, Promise<T.Texture | undefined>>();
  function getPaint(path:string) {
    if (!enamel.has(path)) enamel.set(path, new T.TextureLoader().loadAsync(path).then(map => {
      if (!alive) { map.dispose(); return; }
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = 8;
      return map;
    }).catch(() => { enamel.delete(path); return undefined; }));
    return enamel.get(path);
  }
  const cache = new Map<string, Promise<T.Group>>();
  const outputs = new Map<string, T.Group>();
  let alive = true,
    revision = 0,
    raf = 0;
  let subject: T.Group | undefined, background: T.Group | undefined;
  let last: View | undefined,
    mode = false,
    scenic = false,
    yaw = 0,
    tilt = 0;
  let start: { x: number; y: number; id: number } | undefined;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let animate: ReturnType<typeof bindReactions>;
  let visible = true,
    contextLost = false,
    dirty = false,
    inspect = false;
  let epoch = 0,
    painted = 0;

  let spin: { size: T.Vector3; id: string; angle: number; time: number; token: number } | undefined;
  let ready = 0;

  function rotate(now: number) {
    if (!spin || !subject) return;
    const delta = reduced.matches ? 0 : T.MathUtils.clamp((now - painted) / 1000, 0, 0.12);
    spin.time += delta;
    if (!start) spin.angle += (delta * 2 * Math.PI) / 5.2;
    // Ease through both broadside views while keeping the thin edge in motion.
    const angle = spin.angle - 0.26 * Math.sin(2 * spin.angle);
    const entry = reduced.matches ? 0 : Math.exp(-6.2 * spin.time);
    const lean = spin.id === "vipercoil" ? 0.41 : 0.12;
    subject.rotation.set(lean + tilt, yaw + angle - 0.24 - entry * 1.25, -0.065 - entry * 0.18, "XYZ");
    // The flame continues above the cutting edge in camera space.
    subject.position.y = 0.018 * Math.sin(spin.time * 2.4) - entry * 0.11 - (spin.id === "firewatch" ? 0.095 : 0);
    subject.scale.setScalar(1 - entry * 0.64);
  }

  // Keep idle scenes on demand. Crate items also turn without a reactive finish.
  function tick(now: number) {
    raf = 0;
    if (!alive || contextLost || !visible || document.hidden || !subject) return;
    const live = (animate || spin) && !reduced.matches;
    if (dirty || (live && now - painted >= 32)) {
      if (dirty) frameCamera();
      if (spin) rotate(now);
      dirty = false;
      animate?.(reduced.matches ? 0 : Math.max(0, (now - epoch) / 1000), inspect || reduced.matches);
      inspect = false;
      painted = now;
      renderer.render(scene, camera);
      if (spin && spin.token === revision && ready !== revision) {
        ready = revision;
        status("ready");
      }
    }
    if (live) raf = requestAnimationFrame(tick);
  }

  function frameCamera() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!alive || !subject || !last || !h || !w) return;
    const aspect = w / h;
    camera.aspect = aspect;
    if (spin) {
      const { x, y, z } = spin.size;
      const width = Math.hypot(x, z);
      const lift = spin.id === "vipercoil" ? 0.46 : 0.23;
      const span = Math.max(
        spin.id === "firewatch" ? 1.03 : 0.68,
        y * 1.19 + width * (lift + Math.abs(tilt)),
        (width * 1.22 + y * 0.09) / aspect,
      );
      camera.fov = 22;
      camera.far = 100;
      camera.position.set(0, 0, span / (2 * Math.tan((camera.fov * Math.PI) / 360)));
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      return;
    }
    subject.position.y = 0;
    // In the armband slot, start on the exposed side of the shoulder so the
    // slung weapon cannot obscure the patch. Keep the user's turn offset intact.
    const inspectBand = !mode && last.focus === "armband";
    const shoulder = inspectBand ? (last.outfit.weapon ? 1.02 : 0.43) : 0;
    subject.rotation.set(tilt, yaw + last.turn - shoulder, mode ? -0.07 : 0, "XYZ");
    const bounds = mode ? new T.Box3().setFromObject(subject) : null;
    // Keep even a vertically turned assembly above the work surface.
    const lift = bounds ? Math.max(0.644, 0.415 - bounds.min.y) : 0;
    subject.position.y = lift;
    const span = bounds
      ? Math.max(0.64, 1.35 / aspect, bounds.getSize(new T.Vector3()).y * 1.5)
      : Math.max(1.31, 0.81 / aspect);
    const distance = span / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const target = new T.Vector3(0, mode ? lift + 0.027 : typeof last.focus === "number" ? last.focus : 0.5, 0);
    if (inspectBand) {
      const band = subject.getObjectByName("armband");
      if (band) target.lerp(band.getWorldPosition(new T.Vector3()), Math.min(1, (last.zoom - 1) * 2));
    }
    if (mode && typeof last.focus === "string") {
      const part =
        last.focus === "optic"
          ? (subject.getObjectByName("glacialglass") ?? subject.getObjectByName("redline"))
          : subject.getObjectByName("wick");
      if (part) target.lerp(part.getWorldPosition(new T.Vector3()), Math.min(1, last.zoom - 1));
    }
    camera.position.copy(target).add(new T.Vector3(0, mode ? 0.18 : 0.11, distance));
    camera.zoom = last.zoom;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  }
  const schedule = () => {
    dirty = true;
    if (!raf && alive && !contextLost && visible && !document.hidden) raf = requestAnimationFrame(tick);
  };
  function resize() {
    renderer.setSize(Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight), false);
    schedule();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) schedule();
  });
  visibility.observe(canvas);
  document.addEventListener("visibilitychange", schedule);
  reduced.addEventListener("change", schedule);
  resize();
  function down(e: PointerEvent) {
    if (!e.isPrimary) return;
    inspect = true;
    schedule();
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (start?.id !== e.pointerId) return;
    yaw += (e.clientX - start.x) * 0.012;
    if (mode || spin) tilt = T.MathUtils.clamp(tilt + (e.clientY - start.y) * 0.009, -1.22, 1.22);
    start.x = e.clientX;
    start.y = e.clientY;
    schedule();
  }
  function end() {
    start = undefined;
  }
  function keydown(e: KeyboardEvent) {
    if (!spin || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    yaw += ((e.key === "ArrowLeft" ? -1 : 1) * Math.PI) / 6;
    inspect = true;
    schedule();
  }
  function lost() {
    contextLost = true;
    status("fallback");
  }
  canvas.addEventListener("keydown", keydown);
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("lostpointercapture", end);
  canvas.addEventListener("webglcontextlost", lost);
  async function update(view: View) {
    if (contextLost) return status("fallback");
    if (last && (last.zoom !== view.zoom || last.turn !== view.turn)) inspect = true;
    if (
      !last ||
      last.reset !== view.reset ||
      last.bench !== view.bench ||
      (view.bench &&
        (last.outfit.weapon?.id !== view.outfit.weapon?.id || last.outfit.weaponModel !== view.outfit.weaponModel))
    ) {
      yaw = view.bench ? -0.19 : -0.12;
      tilt = view.bench ? (view.outfit.weapon?.id.includes("quarantine") ? 0.45 : 0.08) : 0;
    }
    const needsRig =
      !!view.reward ||
      last?.bench !== view.bench ||
      last?.outfit.weaponModel !== view.outfit.weaponModel ||
      Object.keys(view.outfit).some((key) => {
        const slot = key as keyof Outfit;
        if (slot === "frame" || slot === "benchFrame" || slot === "card") return false;
        return last?.outfit[slot] !== view.outfit[slot];
      });
    last = view;
    if (!needsRig) {
      schedule();
      return;
    }
    const token = ++revision;
    if (view.reward && subject) {
      // Stop rendering the previous drop while its replacement loads.
      scene.remove(subject);
      free(subject, false);
      subject = undefined;
      spin = undefined;
    }
    const asset = view.reward && rewardAsset(view.reward);
    const assets = view.reward
      ? asset && asset !== "armband"
        ? [asset]
        : []
      : requiredModels(view.outfit, view.bench);
    if (view.reward || assets.some((key) => !outputs.has(key))) status("loading");
    try {
      const sheet = weaponSkin(view.reward ?? view.outfit.weapon)?.texture;
      const [atlas] = await Promise.all([
        sheet ? getPaint(sheet) : undefined,
        ...assets.map((key) => {
          if (!cache.has(key))
            cache.set(
              key,
              (key.startsWith("badge-") ? badgeModel(key) : loader.loadAsync("/vault/tide/" + key + ".glb"))
                .then((g) => {
                  if (!alive) free(g.scene, true);
                  else outputs.set(key, g.scene);
                  return g.scene;
                })
                .catch((error) => {
                  cache.delete(key);
                  throw error;
                }),
            );
          return cache.get(key);
        }),
      ]);
      if (!alive || contextLost || revision !== token) return;
      const projected = !!(view.bench ? view.outfit.benchBackdrop : view.outfit.backdrop);
      if (view.reward) {
        scene.background = null;
        scene.fog = null;
        start = undefined;
        yaw = tilt = 0;
      } else if (!background || mode !== view.bench || scenic !== projected) {
        if (background) {
          scene.remove(background);
          free(background, false);
        }
        mode = view.bench;
        scenic = projected;
        scene.background = scenic ? null : new T.Color("#101d2b");
        background = room(outputs.get("tidelockers"), mode, scenic);
        scene.add(background);
      }
      if (subject) {
        scene.remove(subject);
        free(subject, false);
      }
      // Release inactive HD maps once swaps have left the working set.
      for (const [key, model] of outputs) {
        if (outputs.size <= (view.reward ? 4 : 11)) break;
        if (assets.includes(key)) continue;
        free(model, true);
        outputs.delete(key);
        cache.delete(key);
      }
      subject = view.reward ? looseReward(outputs, view.reward) : rig(outputs, view.outfit, mode);
      spin = asset
        ? {
            id: asset,
            token,
            angle: 0,
            time: 0,
            size: new T.Box3().setFromObject(subject).getSize(new T.Vector3()),
          }
        : undefined;
      animate = bindReactions(subject, view.outfit.weaponModel, atlas);
      epoch = painted = performance.now();
      scene.add(subject);
      schedule();
      if (!spin) status("ready");
    } catch {
      if (alive && revision === token) status("fallback");
    }
  }
  function dispose() {
    alive = false;
    observer.disconnect();
    visibility.disconnect();
    document.removeEventListener("visibilitychange", schedule);
    reduced.removeEventListener("change", schedule);
    cancelAnimationFrame(raf);
    canvas.removeEventListener("keydown", keydown);
    canvas.removeEventListener("pointerdown", down);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("lostpointercapture", end);
    canvas.removeEventListener("webglcontextlost", lost);
    free(scene, false);
    outputs.forEach((model) => free(model, true));
    enamel.forEach(promise => void promise.then(map => map?.dispose()));
    enamel.clear();
    cache.clear();
    outputs.clear();
    renderer.dispose();
  }
  function showReward(reward: VaultCatalogItem) {
    return update({
      reward,
      outfit: starter<VaultCatalogItem>(),
      bench: false,
      zoom: 1,
      turn: 0,
      reset: 0,
      focus: 0.5,
    });
  }
  return { update, showReward, dispose };
}
