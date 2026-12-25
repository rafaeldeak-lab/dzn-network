import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { room } from "./tide-room";
import { bindReactions } from "./tide-effects";
import { badgeModel, requiredModels, rig, type Outfit } from "./tide-rig";

export type View = {
  outfit: Outfit;
  bench: boolean;
  zoom: number;
  turn: number;
  reset: number;
  focus: number | "optic" | "light";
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
  let visible = true, contextLost = false, dirty = false, inspect = false;
  let epoch = 0, painted = 0;

  // Keep idle scenes on demand. Only the shader uniforms change on ambient frames.
  function tick(now: number) {
    raf = 0;
    if (!alive || contextLost || !visible || document.hidden || !subject) return;
    const live = animate && !reduced.matches;
    if (dirty || (live && now - painted >= 32)) {
      if (dirty) frameCamera();
      dirty = false;
      animate?.(reduced.matches ? 0 : Math.max(0, (now - epoch) / 1000), inspect || reduced.matches);
      inspect = false;
      painted = now;
      renderer.render(scene, camera);
    }
    if (live) raf = requestAnimationFrame(tick);
  }

  function frameCamera() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!alive || !subject || !last || !h || !w) return;
    const aspect = w / h;
    camera.aspect = aspect;
    subject.position.y = 0;
    subject.rotation.set(tilt, yaw + last.turn, mode ? -0.07 : 0, "XYZ");
    const bounds = mode ? new T.Box3().setFromObject(subject) : null;
    // Keep even a vertically turned assembly above the work surface.
    const lift = bounds ? Math.max(0.644, 0.415 - bounds.min.y) : 0;
    subject.position.y = lift;
    const span = bounds
      ? Math.max(0.64, 1.35 / aspect, bounds.getSize(new T.Vector3()).y * 1.5)
      : Math.max(1.31, 0.81 / aspect);
    const distance = span / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const target = new T.Vector3(0, mode ? lift + 0.027 : typeof last.focus === "number" ? last.focus : 0.5, 0);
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
    if (mode) tilt = T.MathUtils.clamp(tilt + (e.clientY - start.y) * 0.009, -1.22, 1.22);
    start.x = e.clientX;
    start.y = e.clientY;
    schedule();
  }
  function end() {
    start = undefined;
  }
  function lost() {
    contextLost = true;
    status("fallback");
  }
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("lostpointercapture", end);
  canvas.addEventListener("webglcontextlost", lost);
  async function update(view: View) {
    if (last && (last.zoom !== view.zoom || last.turn !== view.turn)) inspect = true;
    if (
      !last ||
      last.reset !== view.reset ||
      last.bench !== view.bench ||
      (view.bench && (last.outfit.weapon?.id !== view.outfit.weapon?.id || last.outfit.weaponModel !== view.outfit.weaponModel))
    ) {
      yaw = view.bench ? -0.19 : -0.12;
      tilt = view.bench ? (view.outfit.weapon?.id.includes("quarantine") ? 0.45 : 0.08) : 0;
    }
    const needsRig =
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
    const assets = requiredModels(view.outfit, view.bench);
    if (assets.some((key) => !outputs.has(key))) status("loading");
    try {
      await Promise.all(
        assets.map((key) => {
          if (!cache.has(key))
            cache.set(
              key,
              (key.startsWith("badge-") ? badgeModel(key) : loader.loadAsync("/vault/tide/" + key + ".glb")).then(
                (g) => {
                  if (!alive) free(g.scene, true);
                  else outputs.set(key, g.scene);
                  return g.scene;
                },
              ),
            );
          return cache.get(key);
        }),
      );
      if (!alive || contextLost || revision !== token) return;
      const projected = !!(view.bench ? view.outfit.benchBackdrop : view.outfit.backdrop);
      if (!background || mode !== view.bench || scenic !== projected) {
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
        if (outputs.size <= 11) break;
        if (assets.includes(key)) continue;
        free(model, true);
        outputs.delete(key);
        cache.delete(key);
      }
      subject = rig(outputs, view.outfit, mode);
      animate = bindReactions(subject, view.outfit.weaponModel);
      epoch = performance.now();
      scene.add(subject);
      schedule();
      status("ready");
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
    canvas.removeEventListener("pointerdown", down);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("lostpointercapture", end);
    canvas.removeEventListener("webglcontextlost", lost);
    free(scene, false);
    outputs.forEach((model) => free(model, true));
    cache.clear();
    outputs.clear();
    renderer.dispose();
  }
  return { update, dispose };
}
