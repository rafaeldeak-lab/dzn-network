"use client";

import { geoEquirectangular, geoPath } from "d3-geo";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { GlobeServerList } from "./globe-server-list";
import { useRouter } from "next/navigation";
import type { MutableRefObject } from "react";
import { feature } from "topojson-client";
import type { FeatureCollection, Geometry } from "geojson";
import type { GeometryCollection, Topology } from "topojson-specification";
import land50m from "world-atlas/land-50m.json";

export type DznOperationalGlobeNode = {
  id: string;
  name: string;
  display_name?: string | null;
  slug: string | null;
  mode: string | null;
  platform?: string | null;
  server_type?: string | null;
  status: string;
  sync_status: "active" | "pending" | string;
  region: string | null;
  country: string | null;
  location_label?: string | null;
  x: number;
  y: number;
  active: boolean;
  approximate?: boolean;
};

type GlobePoint = {
  node: DznOperationalGlobeNode;
  members: DznOperationalGlobeNode[];
  lat: number;
  lng: number;
  region: string;
  active: boolean;
};

export type DznGlobeFocusPoint = Pick<GlobePoint, "lat" | "lng" | "active">;

type TooltipState = {
  x: number;
  y: number;
  name: string;
  status: string;
  region: string;
  tone: "active" | "pending";
} | null;

type LandTopology = Topology<{ land: GeometryCollection }>;
type DznShowcaseCountryLabel = {
  sprite: import("three").Sprite;
  normal: import("three").Vector3;
  period: number;
  phase: number;
  visibleWindow: number;
};
type GlobeControls = {
  zoomBy: (amount: number) => void;
  resetZoom: () => void;
};
type PointerState = {
  x: number;
  y: number;
  originX: number;
  originY: number;
  hasDragged: boolean;
  pointerId: number | null;
};

const LAND_TOPOLOGY = land50m as unknown as LandTopology;
const LAND_FEATURE = feature(LAND_TOPOLOGY, LAND_TOPOLOGY.objects.land) as FeatureCollection<Geometry>;
const DZN_SHOWCASE_COUNTRIES = [
  { name: "Canada", lat: 56, lng: -106 },
  { name: "United States", lat: 39, lng: -98 },
  { name: "Mexico", lat: 23, lng: -102 },
  { name: "Cuba", lat: 21, lng: -79 },
  { name: "Colombia", lat: 4, lng: -74 },
  { name: "Venezuela", lat: 7, lng: -66 },
  { name: "Brazil", lat: -10, lng: -55 },
  { name: "Peru", lat: -9, lng: -75 },
  { name: "Argentina", lat: -34, lng: -64 },
  { name: "Chile", lat: -30, lng: -71 },
  { name: "United Kingdom", lat: 54, lng: -2 },
  { name: "Ireland", lat: 53, lng: -8 },
  { name: "France", lat: 46, lng: 2 },
  { name: "Spain", lat: 40, lng: -4 },
  { name: "Portugal", lat: 39, lng: -8 },
  { name: "Germany", lat: 51, lng: 10 },
  { name: "Italy", lat: 42, lng: 12 },
  { name: "Poland", lat: 52, lng: 19 },
  { name: "Ukraine", lat: 49, lng: 32 },
  { name: "Norway", lat: 61, lng: 10 },
  { name: "Sweden", lat: 61, lng: 15 },
  { name: "Morocco", lat: 31, lng: -6 },
  { name: "Nigeria", lat: 9, lng: 8 },
  { name: "Egypt", lat: 26, lng: 30 },
  { name: "Kenya", lat: -1, lng: 38 },
  { name: "South Africa", lat: -30, lng: 24 },
  { name: "Saudi Arabia", lat: 24, lng: 45 },
  { name: "United Arab Emirates", lat: 24, lng: 54 },
  { name: "Turkey", lat: 39, lng: 35 },
  { name: "Pakistan", lat: 30, lng: 69 },
  { name: "India", lat: 22, lng: 78 },
  { name: "China", lat: 35, lng: 103 },
  { name: "Thailand", lat: 15, lng: 101 },
  { name: "Vietnam", lat: 16, lng: 108 },
  { name: "Malaysia", lat: 4, lng: 102 },
  { name: "Singapore", lat: 1, lng: 104 },
  { name: "Indonesia", lat: -2, lng: 118 },
  { name: "Philippines", lat: 12, lng: 122 },
  { name: "Taiwan", lat: 24, lng: 121 },
  { name: "South Korea", lat: 36, lng: 128 },
  { name: "Japan", lat: 36, lng: 138 },
  { name: "Australia", lat: -25, lng: 133 },
  { name: "New Zealand", lat: -41, lng: 174 },
] as const;

const DZN_SHOWCASE_ROUTES: ReadonlyArray<readonly [string, string]> = [
  ["CANADA", "UNITED KINGDOM"],
  ["UNITED STATES", "MEXICO"],
  ["BRAZIL", "SOUTH AFRICA"],
  ["UNITED KINGDOM", "NORWAY"],
  ["SPAIN", "MOROCCO"],
  ["FRANCE", "ITALY"],
  ["GERMANY", "UKRAINE"],
  ["NIGERIA", "KENYA"],
  ["SOUTH AFRICA", "EGYPT"],
  ["EGYPT", "INDIA"],
  ["UNITED ARAB EMIRATES", "INDIA"],
  ["PAKISTAN", "INDIA"],
  ["SINGAPORE", "JAPAN"],
  ["CHINA", "VIETNAM"],
  ["JAPAN", "AUSTRALIA"],
  ["AUSTRALIA", "NEW ZEALAND"],
];
let cachedDznGlobeTextureCanvas: HTMLCanvasElement | null = null;
let cachedDznCloudTextureCanvas: HTMLCanvasElement | null = null;
let cachedCoastlinePositions: Float32Array | null = null;
const DEFAULT_GLOBE_ROTATION_X = -0.1;
const DEFAULT_GLOBE_ROTATION_Y = -0.42;
const DEFAULT_GLOBE_ZOOM = 1;
const MIN_GLOBE_ZOOM = 0.75;
const MAX_GLOBE_ZOOM = 1.85;
const GLOBE_ZOOM_STEP = 0.08;
const BASE_CAMERA_Z = 2.7;
const AUTO_ROTATE_SPEED = 0.00155;
const DRAG_ROTATE_X_SPEED = 0.006;
const DRAG_ROTATE_Y_SPEED = 0.0035;
const MAX_INITIAL_GLOBE_TILT = 0.72;
const BASE_MARKER_SCALE = 1;
const MIN_MARKER_SCALE = 0.56;
const MAX_MARKER_SCALE = 1.04;

type DznOperationalGlobeProps = { nodes: DznOperationalGlobeNode[]; showcase?: boolean; };

function DznOperationalGlobeComponent({ nodes, showcase = false }: DznOperationalGlobeProps) {
  const router = useRouter();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const globeControlsRef = useRef<GlobeControls | null>(null);
  const rotationXRef = useRef(DEFAULT_GLOBE_ROTATION_X);
  const rotationYRef = useRef(DEFAULT_GLOBE_ROTATION_Y);
  const zoomRef = useRef(DEFAULT_GLOBE_ZOOM);
  const initialFocusKeyRef = useRef<string | null>(null);
  const hasUserAdjustedViewRef = useRef(false);
  const isDraggingRef = useRef(false);
  const lastPointerRef = useRef<PointerState>({
    x: 0,
    y: 0,
    originX: 0,
    originY: 0,
    hasDragged: false,
    pointerId: null,
  });
  const [tooltip, setTooltip] = useState<TooltipState>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const globePoints = useMemo(() => buildGlobePoints(nodes, showcase), [nodes, showcase]);
  const selectedGroup = globePoints.find((point) => point.members.length > 1 && point.members.some((member) => member.id === selectedId)) ?? null;
  const featuredNode = useMemo(
    () => selectedGroup ?? globePoints.find((point) => point.active) ?? globePoints[0] ?? null,
    [globePoints, selectedGroup],
  );

  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    console.log("DZN globe markers refined:", {
      mapNodes: nodes.length,
      renderedMarkers: globePoints.length,
      zoomRange: `${MIN_GLOBE_ZOOM}-${MAX_GLOBE_ZOOM}`,
    });
    console.log("DZN globe map nodes");
    console.table(
      globePoints.map((point) => ({
        name: point.node.display_name || point.node.name,
        status: point.active ? "active" : "pending",
        lat: point.lat,
        lng: point.lng,
        location_label: point.region,
        approximate: Boolean(point.node.approximate),
        slug: point.node.slug,
      })),
    );
  }, [globePoints, nodes.length]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    let disposed = false;
    let cleanup: (() => void) | undefined;

    async function loadGlobe() {
      try {
        const focusKey = globeInitialFocusKey(globePoints);
        if (shouldRefreshInitialGlobeFocus(initialFocusKeyRef.current, focusKey, hasUserAdjustedViewRef.current)) {
          const initialRotation = initialGlobeRotationForPoints(globePoints);
          rotationXRef.current = initialRotation.x;
          rotationYRef.current = initialRotation.y;
          initialFocusKeyRef.current = focusKey;
        }
        const THREE = await import("three");
        if (disposed || !stageRef.current) return;
        cleanup = createThreeGlobe({
          THREE,
          stage: stageRef.current,
          points: globePoints,
          showcase,
          controlsRef: globeControlsRef,
          rotationXRef,
          rotationYRef,
          zoomRef,
          isDraggingRef,
          hasUserAdjustedViewRef,
          lastPointerRef,
          onTooltip: setTooltip,
          onGroup: setSelectedId,
          onNavigate: (slug) => router.push(`/servers/profile?slug=${encodeURIComponent(slug)}`),
          onReady: () => {
            setReady(true);
          },
        });
      } catch {
        if (!disposed) {
          setFailed(true);
          setReady(false);
        }
      }
    }

    setReady(false);
    setFailed(false);
    setTooltip(null);
    loadGlobe();

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [globePoints, router, showcase]);

  return (
    <div className="dzn-operational-globe-shell">
      <div
        ref={stageRef}
        className={showcase ? "dzn-operational-globe-stage dzn-operational-globe-stage--showcase" : "dzn-operational-globe-stage"}
        role="img"
        aria-label={showcase ? "Slowly rotating DZN server discovery globe with floating country names and moving connection routes" : "Slow rotating DZN operational globe with linked public server nodes"}
      >
        {!ready && !failed ? (
          <span className="dzn-operational-globe-fallback">Loading globe telemetry</span>
        ) : null}
        {failed ? (
          showcase ? (
            <DznDiscoveryGlobeFallback />
          ) : (
            <span className="dzn-operational-globe-fallback">Globe telemetry unavailable</span>
          )
        ) : null}
        {ready && !showcase && globePoints.length === 0 ? (
          <span className="dzn-operational-globe-empty">Server locations update after ADM sync</span>
        ) : null}
        {tooltip ? (
          <span
            className="dzn-operational-globe-tooltip"
            style={{ left: tooltip.x, top: tooltip.y }}
          >
            <strong>{tooltip.name}</strong>
            <span>{tooltip.region}</span>
            <em className={`dzn-operational-globe-tooltip-status dzn-operational-globe-tooltip-status--${tooltip.tone}`}>
              {tooltip.status}
            </em>
          </span>
        ) : null}
        <div
          className="dzn-operational-globe-controls"
          aria-label="Globe view controls"
          hidden={showcase}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            aria-label="Zoom globe in"
            onClick={() => {
              hasUserAdjustedViewRef.current = true;
              globeControlsRef.current?.zoomBy(GLOBE_ZOOM_STEP);
            }}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Zoom globe out"
            onClick={() => {
              hasUserAdjustedViewRef.current = true;
              globeControlsRef.current?.zoomBy(-GLOBE_ZOOM_STEP);
            }}
          >
            -
          </button>
          <button
            type="button"
            aria-label="Reset globe zoom"
            onClick={() => {
              hasUserAdjustedViewRef.current = true;
              setSelectedId(null);
              globeControlsRef.current?.resetZoom();
            }}
          >
            Reset
          </button>
        </div>
      </div>
      {ready && featuredNode ? (
        <div className="dzn-operational-globe-node-status" aria-live="polite" hidden={showcase}>
          <span>
            <i aria-hidden="true" />
            {featuredNode.members.length > 1 ? "Map group" : featuredNode.active ? "Live node" : "Public node"}
          </span>
          <strong>{pointTitle(featuredNode)}</strong>
          <em>{featuredNode.region}</em>
        </div>
      ) : null}
      {!showcase && nodes.length > 0 ? (
        <GlobeServerList key={selectedGroup?.node.id ?? "all"} nodes={nodes}
          group={selectedGroup} onClear={() => setSelectedId(null)} />
      ) : null}
    </div>
  );
}


function DznDiscoveryGlobeFallback() {
  return (
    <div className="dzn-discovery-globe-fallback" aria-hidden="true">
      <div className="dzn-discovery-globe-fallback__orb">
        <div className="dzn-discovery-globe-fallback__surface">
          <svg viewBox="0 0 240 240" focusable="false">
            <circle className="dzn-discovery-globe-fallback__water" cx="120" cy="120" r="106" />
            <g className="dzn-discovery-globe-fallback__graticule">
              <ellipse cx="120" cy="120" rx="74" ry="106" />
              <ellipse cx="120" cy="120" rx="38" ry="106" />
              <path d="M14 120h212M24 84h192M24 156h192" />
              <path d="M32 57h176M32 183h176" />
            </g>
            <g className="dzn-discovery-globe-fallback__land">
              <path d="M39 68 54 52l21-8 18 7 11 15-8 11 15 11-7 16-17 5-8 18-13-4-8-18-16-5-9-17z" />
              <path d="m98 125 15 2 12 13-3 18-9 12-3 19-9 19-8-15 2-18-8-15 4-17z" />
              <path d="m111 72 14-13 17 2 10 10 18-5 20 7 17-4 15 13-8 13-18-1-12 10-16-5-9 11-17-4-8-13-14-2z" />
              <path d="m145 111 15-8 15 8 6 17-9 15-6 19-11-6-8-19-6-13z" />
              <path d="m182 157 14-6 14 6 2 11-12 8-16-5-5-8z" />
              <path d="m204 107 8-4 5 4-4 7-8 1-3-4z" />
            </g>
            <g className="dzn-discovery-globe-fallback__routes">
              <path d="M63 84 Q105 45 145 82" />
              <path d="M105 91 Q127 119 143 145" />
              <path d="M145 82 Q176 70 195 107" />
              <path d="M143 145 Q166 163 191 165" />
            </g>
            <g className="dzn-discovery-globe-fallback__pins">
              <circle cx="63" cy="84" r="3.2" />
              <circle cx="145" cy="82" r="3.2" />
              <circle cx="125" cy="137" r="3.2" />
              <circle cx="195" cy="107" r="3.2" />
              <circle cx="191" cy="165" r="3.2" />
              <circle cx="158" cy="164" r="3.2" />
            </g>
          </svg>
        </div>
        <div className="dzn-discovery-globe-fallback__clouds" />
        <span className="dzn-discovery-globe-fallback__label dzn-discovery-globe-fallback__label--us">United States</span>
        <span className="dzn-discovery-globe-fallback__label dzn-discovery-globe-fallback__label--uk">United Kingdom</span>
        <span className="dzn-discovery-globe-fallback__label dzn-discovery-globe-fallback__label--br">Brazil</span>
        <span className="dzn-discovery-globe-fallback__label dzn-discovery-globe-fallback__label--jp">Japan</span>
        <span className="dzn-discovery-globe-fallback__label dzn-discovery-globe-fallback__label--au">Australia</span>
        <span className="dzn-discovery-globe-fallback__label dzn-discovery-globe-fallback__label--za">South Africa</span>
      </div>
    </div>
  );
}

function createThreeGlobe({
  THREE,
  stage,
  points,
  showcase,
  controlsRef,
  rotationXRef,
  rotationYRef,
  zoomRef,
  isDraggingRef,
  hasUserAdjustedViewRef,
  lastPointerRef,
  onTooltip,
  onNavigate,
  onGroup,
  onReady,
}: {
  THREE: typeof import("three");
  stage: HTMLDivElement;
  points: GlobePoint[];
  showcase: boolean;
  controlsRef: MutableRefObject<GlobeControls | null>;
  rotationXRef: MutableRefObject<number>;
  rotationYRef: MutableRefObject<number>;
  zoomRef: MutableRefObject<number>;
  isDraggingRef: MutableRefObject<boolean>;
  hasUserAdjustedViewRef: MutableRefObject<boolean>;
  lastPointerRef: MutableRefObject<PointerState>;
  onTooltip: (tooltip: TooltipState) => void;
  onNavigate: (slug: string) => void;
  onGroup: (id: string) => void;
  onReady: () => void;
}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(showcase ? 38 : 34, 1, 0.1, 20);
  camera.position.set(0, 0, (showcase ? 3.3 : BASE_CAMERA_Z) / zoomRef.current);

  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.domElement.className = "dzn-operational-globe-canvas";
  stage.appendChild(renderer.domElement);

  const globeGroup = new THREE.Group();
  globeGroup.rotation.set(rotationXRef.current, rotationYRef.current, 0);
  scene.add(globeGroup);

  const ambient = new THREE.AmbientLight(0x8ea2ff, 0.95);
  scene.add(ambient);

  const keyLight = new THREE.DirectionalLight(0xd8b4fe, 2.4);
  keyLight.position.set(-2, 1.8, 3.2);
  scene.add(keyLight);

  const rimLight = new THREE.PointLight(0x67e8f9, 1.35, 8);
  rimLight.position.set(1.8, -0.4, 2.1);
  scene.add(rimLight);

  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const globeTexture = createDznGlobeTexture(THREE);
  globeTexture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);

  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(1, 96, 96),
    new THREE.MeshStandardMaterial({
      map: globeTexture,
      emissiveMap: globeTexture,
      color: 0xcdd9ff,
      emissive: 0x1d0757,
      emissiveIntensity: 0.48,
      roughness: 0.76,
      metalness: 0.08,
      transparent: true,
      opacity: 0.98,
    }),
  );
  globeGroup.add(earth);

  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(1.075, 72, 72),
    new THREE.MeshBasicMaterial({
      color: 0x8b5cf6,
      transparent: true,
      opacity: 0.22,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  globeGroup.add(atmosphere);

  addLandCoastlineOverlay(THREE, globeGroup);
  const cloudGroup = showcase ? addMovingCloudLayer(THREE, globeGroup) : null;
  const countryRoutes = showcase ? addCountryRoutes(THREE, globeGroup) : [];
  const countryLabels = showcase ? addCountryLabels(THREE, globeGroup) : [];

  const { targetMeshes, pulseMeshes, markerGroups, groupBadges } = addServerNodes(THREE, globeGroup, points, showcase);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const clock = new THREE.Clock();
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let animationFrame = 0;
  let visible = true;
  let pageVisible = !document.hidden;

  controlsRef.current = {
    zoomBy: (amount: number) => setZoom(zoomRef.current + amount),
    resetZoom: () => setZoom(DEFAULT_GLOBE_ZOOM),
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(stage);
  resize();

  const intersectionObserver =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          ([entry]) => {
            visible = Boolean(entry?.isIntersecting);
          },
          { threshold: 0.05 },
        )
      : null;
  intersectionObserver?.observe(stage);

  stage.addEventListener("pointerdown", handlePointerDown);
  stage.addEventListener("pointermove", handlePointerMove);
  stage.addEventListener("pointerup", handlePointerUp);
  stage.addEventListener("pointercancel", handlePointerCancel);
  stage.addEventListener("pointerleave", handlePointerLeave);
  stage.addEventListener("wheel", handleWheel, { passive: false });
  document.addEventListener("visibilitychange", handleVisibilityChange);

  onReady();
  animate();

  return () => {
    cancelAnimationFrame(animationFrame);
    resizeObserver.disconnect();
    intersectionObserver?.disconnect();
    stage.removeEventListener("pointerdown", handlePointerDown);
    stage.removeEventListener("pointermove", handlePointerMove);
    stage.removeEventListener("pointerup", handlePointerUp);
    stage.removeEventListener("pointercancel", handlePointerCancel);
    stage.removeEventListener("pointerleave", handlePointerLeave);
    stage.removeEventListener("wheel", handleWheel);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    controlsRef.current = null;
    isDraggingRef.current = false;
    onTooltip(null);
    disposeScene(scene);
    renderer.dispose();
    renderer.domElement.remove();
  };

  function resize() {
    const width = Math.max(stage.clientWidth, 240);
    const height = Math.max(stage.clientHeight, 180);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    applyMarkerScale();
  }

  function animate() {
    animationFrame = requestAnimationFrame(animate);
    if (!visible || !pageVisible) return;

    const delta = Math.min(clock.getDelta(), 0.05);
    const elapsed = clock.elapsedTime;
    if (!prefersReducedMotion && !isDraggingRef.current) {
      rotationYRef.current = wrapRadians(rotationYRef.current + (showcase ? delta * (Math.PI * 2 / 80) : AUTO_ROTATE_SPEED));
      if (cloudGroup) cloudGroup.rotation.y += delta * 0.035;
    }
    updateCountryRoutes(THREE, countryRoutes, elapsed, prefersReducedMotion);
    globeGroup.rotation.set(rotationXRef.current, rotationYRef.current, 0);
    updateCountryLabels(THREE, countryLabels, elapsed, globeGroup.rotation, prefersReducedMotion, camera, stage.clientWidth, stage.clientHeight);

    for (const item of pulseMeshes) {
      const wave = (Math.sin(elapsed * 2.2 + item.delay) + 1) / 2;
      item.mesh.scale.setScalar(0.9 + wave * 0.44);
      item.material.opacity = item.active ? 0.1 + (1 - wave) * 0.12 : 0.035;
    }

    renderer.render(scene, camera);
  }

  function handlePointerDown(event: PointerEvent) {
    if (isGlobeControlEvent(event)) return;
    event.preventDefault();
    isDraggingRef.current = true;
    lastPointerRef.current = {
      x: event.clientX,
      y: event.clientY,
      originX: event.clientX,
      originY: event.clientY,
      hasDragged: false,
      pointerId: event.pointerId,
    };
    stage.classList.add("is-dragging");
    stage.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent) {
    if (isDraggingRef.current) {
      const dx = event.clientX - lastPointerRef.current.x;
      const dy = event.clientY - lastPointerRef.current.y;
      const movementFromOrigin =
        Math.abs(event.clientX - lastPointerRef.current.originX) +
        Math.abs(event.clientY - lastPointerRef.current.originY);
      if (movementFromOrigin > 2) {
        lastPointerRef.current.hasDragged = true;
        hasUserAdjustedViewRef.current = true;
      }
      rotationYRef.current += dx * DRAG_ROTATE_X_SPEED;
      rotationXRef.current = clamp(
        rotationXRef.current + dy * DRAG_ROTATE_Y_SPEED,
        -1.05,
        1.05,
      );
      globeGroup.rotation.set(rotationXRef.current, rotationYRef.current, 0);
      lastPointerRef.current.x = event.clientX;
      lastPointerRef.current.y = event.clientY;
      return;
    }

    pickNode(event);
  }

  function handlePointerUp(event: PointerEvent) {
    if (isGlobeControlEvent(event)) return;
    const wasDragClick = !lastPointerRef.current.hasDragged;
    isDraggingRef.current = false;
    lastPointerRef.current.pointerId = null;
    stage.classList.remove("is-dragging");
    stage.releasePointerCapture?.(event.pointerId);
    const picked = pickNode(event);
    if (!wasDragClick || !picked || showcase) return;
    if (picked.members.length > 1) {
      onTooltip(null);
      onGroup(picked.node.id);
    } else if (picked.node.slug) {
      onNavigate(picked.node.slug);
    }
  }

  function handlePointerCancel(event: PointerEvent) {
    isDraggingRef.current = false;
    lastPointerRef.current.pointerId = null;
    stage.classList.remove("is-dragging");
    stage.releasePointerCapture?.(event.pointerId);
  }

  function handlePointerLeave() {
    if (!isDraggingRef.current) {
      stage.classList.remove("has-node-hover");
    }
    onTooltip(null);
  }

  function handleWheel(event: WheelEvent) {
    if (isGlobeControlEvent(event)) return;
    event.preventDefault();
    hasUserAdjustedViewRef.current = true;
    const direction = event.deltaY < 0 ? 1 : -1;
    setZoom(zoomRef.current + direction * GLOBE_ZOOM_STEP);
  }

  function handleVisibilityChange() {
    pageVisible = !document.hidden;
  }

  function setZoom(nextZoom: number) {
    zoomRef.current = clamp(nextZoom, MIN_GLOBE_ZOOM, MAX_GLOBE_ZOOM);
    camera.position.z = BASE_CAMERA_Z / zoomRef.current;
    camera.updateProjectionMatrix();
    applyMarkerScale();
    renderer.render(scene, camera);
  }

  function applyMarkerScale() {
    const markerScale = markerScaleForZoom(zoomRef.current);
    for (const marker of markerGroups) {
      marker.scale.setScalar(markerScale);
    }
    if (groupBadges.length) {
      const sizes = groupBadgeScales(zoomRef.current, renderer.domElement.height / renderer.getPixelRatio(), camera);
      for (const { badge, target } of groupBadges) {
        badge.scale.setScalar(sizes.badge);
        target.scale.setScalar(sizes.target);
      }
    }
  }

  function pickNode(event: PointerEvent) {
    const rect = stage.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    const hit = raycaster.intersectObjects(targetMeshes, false)[0];
    const earthHit = hit && raycaster.intersectObject(earth, false)[0];
    if (!hit || (earthHit && earthHit.distance < hit.distance)) {
      stage.classList.remove("has-node-hover");
      onTooltip(null);
      return null;
    }

    const point = hit.object.userData.dznPoint as GlobePoint | undefined;
    if (!point) return null;
    stage.classList.add("has-node-hover");
    onTooltip({
      x: Math.min(Math.max(event.clientX - rect.left + 12, 10), rect.width - 170),
      y: Math.min(Math.max(event.clientY - rect.top + 12, 10), rect.height - 82),
      name: pointTitle(point),
      region: point.region,
      status: point.members.length > 1 ? "Show servers" : point.active ? "Active" : "Pending",
      tone: point.active ? "active" : "pending",
    });
    return point;
  }

  function isGlobeControlEvent(event: Event) {
    const target = event.target;
    return target instanceof Element && Boolean(target.closest(".dzn-operational-globe-controls"));
  }
}

function addLandCoastlineOverlay(THREE: typeof import("three"), group: import("three").Group) {
  const positions = cachedCoastlinePositions ?? buildCoastlinePositions(THREE);
  cachedCoastlinePositions = positions;
  if (positions.length === 0) return;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));

  const purpleGlow = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  group.add(purpleGlow);

  const cyanEdge = new THREE.LineSegments(
    geometry.clone(),
    new THREE.LineBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  group.add(cyanEdge);
}

function buildCoastlinePositions(THREE: typeof import("three")) {
  const positions: number[] = [];
  for (const item of LAND_FEATURE.features) {
    collectGeometryRings(item.geometry, (ring) => {
      for (let index = 1; index < ring.length; index += 1) {
        const previous = ring[index - 1];
        const current = ring[index];
        if (!validLonLat(previous) || !validLonLat(current)) continue;
        if (Math.abs(previous[0] - current[0]) > 35) continue;
        const start = latLngToVector(THREE, previous[1], previous[0], 1.026);
        const end = latLngToVector(THREE, current[1], current[0], 1.026);
        positions.push(start.x, start.y, start.z, end.x, end.y, end.z);
      }
    });
  }
  return new Float32Array(positions);
}

function collectGeometryRings(geometry: Geometry, visit: (ring: number[][]) => void) {
  if (geometry.type === "Polygon") {
    geometry.coordinates.forEach((ring) => visit(ring as number[][]));
    return;
  }
  if (geometry.type === "MultiPolygon") {
    geometry.coordinates.forEach((polygon) => polygon.forEach((ring) => visit(ring as number[][])));
    return;
  }
  if (geometry.type === "GeometryCollection") {
    geometry.geometries.forEach((child) => collectGeometryRings(child as Geometry, visit));
  }
}

function validLonLat(value: unknown): value is [number, number] {
  return Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]);
}

// A perspective camera gets closer as the map zooms. Size the combined ring
// and numeral in CSS pixels so camera distance cannot enlarge them again.
export function groupBadgeScales(zoom: number, height: number, camera: import("three").PerspectiveCamera) {
  const progress = clamp((zoom - DEFAULT_GLOBE_ZOOM) / (MAX_GLOBE_ZOOM - DEFAULT_GLOBE_ZOOM), 0, 1);
  const unitsPerPixel = 2 / (Math.max(1, height) * camera.projectionMatrix.elements[5]);
  return { badge: (28 - 10 * progress) * unitsPerPixel, target: 40 * unitsPerPixel };
}

function addGroupCount(THREE: typeof import("three"), group: import("three").Group, point: GlobePoint) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.beginPath();
  ctx.arc(48, 48, 43, 0, Math.PI * 2);
  ctx.fillStyle = "#08172e";
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = point.active ? "#67e8f9" : "#fbbf24";
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 50px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(point.members.length), 48, 50, 72);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const badge = new THREE.Sprite(new THREE.SpriteMaterial({ map, sizeAttenuation: false, depthWrite: false }));
  badge.position.z = 0.09;
  badge.renderOrder = 10;
  // Keep a consistent tap area even when the visible count is small.
  const target = new THREE.Sprite(new THREE.SpriteMaterial({ sizeAttenuation: false, colorWrite: false, depthWrite: false }));
  target.position.copy(badge.position);
  target.userData.dznPoint = point;
  group.add(badge, target);
  return { badge, target };
}

function addServerNodes(THREE: typeof import("three"), group: import("three").Group, points: GlobePoint[], showcase = false) {
  const targetMeshes: import("three").Object3D[] = [];
  const markerGroups: import("three").Group[] = [];
  const groupBadges: NonNullable<ReturnType<typeof addGroupCount>>[] = [];
  const pulseMeshes: Array<{
    mesh: import("three").Mesh;
    material: import("three").MeshBasicMaterial;
    delay: number;
    active: boolean;
  }> = [];

  points.forEach((point, index) => {
    const position = latLngToVector(THREE, point.lat, point.lng, 1.116);
    const normal = position.clone().normalize();
    const markerGroup = new THREE.Group();
    markerGroup.position.copy(position);
    markerGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);

    if (point.members.length > 1) {
      const count = addGroupCount(THREE, markerGroup, point);
      if (count) {
        groupBadges.push(count);
        targetMeshes.push(count.target);
        group.add(markerGroup);
        return;
      }
    }

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: showcase ? 0xa3e635 : point.active ? 0x22d3ee : 0xf59e0b,
      transparent: true,
      opacity: point.active ? 0.58 : 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(
      new THREE.TorusGeometry(point.active ? 0.046 : 0.03, point.active ? 0.0024 : 0.0017, 10, 48),
      ringMaterial,
    );
    ringMesh.position.set(0, 0, 0.004);
    markerGroup.add(ringMesh);

    const beamMaterial = new THREE.LineBasicMaterial({
      color: showcase ? 0xc084fc : point.active ? 0xc084fc : 0xf59e0b,
      transparent: true,
      opacity: point.active ? 0.42 : 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beamGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0.006),
      new THREE.Vector3(0, 0, point.active ? 0.18 : 0.11),
    ]);
    markerGroup.add(new THREE.Line(beamGeometry, beamMaterial));

    const outerGlowMaterial = new THREE.MeshBasicMaterial({
      color: showcase ? 0xa3e635 : point.active ? 0x67e8f9 : 0xf59e0b,
      transparent: true,
      opacity: point.active ? 0.18 : 0.08,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outerGlow = new THREE.Mesh(
      new THREE.SphereGeometry(point.active ? 0.04 : 0.026, 18, 18),
      outerGlowMaterial,
    );
    outerGlow.position.set(0, 0, 0.04);
    markerGroup.add(outerGlow);

    const nodeMaterial = new THREE.MeshBasicMaterial({
      color: showcase ? 0xd9f99d : point.active ? 0xc084fc : 0x8b5cf6,
      transparent: true,
      opacity: point.active ? 0.92 : 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const nodeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(point.active ? 0.021 : 0.013, 18, 18),
      nodeMaterial,
    );
    nodeMesh.position.set(0, 0, 0.052);
    nodeMesh.userData.dznPoint = point;
    markerGroup.add(nodeMesh);

    const pulseMaterial = new THREE.MeshBasicMaterial({
      color: showcase ? 0xa3e635 : point.active ? 0xa855f7 : 0xf59e0b,
      transparent: true,
      opacity: point.active ? 0.22 : 0.05,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pulseMesh = new THREE.Mesh(
      new THREE.TorusGeometry(point.active ? 0.06 : 0.038, point.active ? 0.0018 : 0.0013, 10, 48),
      pulseMaterial,
    );
    pulseMesh.position.set(0, 0, 0.008);
    markerGroup.add(pulseMesh);
    pulseMeshes.push({ mesh: pulseMesh, material: pulseMaterial, delay: index * 0.55, active: point.active });

    const hitMesh = new THREE.Mesh(
      new THREE.SphereGeometry(point.members.length > 1 ? 0.1 : point.active ? 0.065 : 0.052, 12, 12),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    hitMesh.position.set(0, 0, 0.052);
    hitMesh.userData.dznPoint = point;
    markerGroup.add(hitMesh);
    targetMeshes.push(hitMesh);

    markerGroups.push(markerGroup);
    group.add(markerGroup);
  });

  return { targetMeshes, pulseMeshes, markerGroups, groupBadges };
}


function addMovingCloudLayer(THREE: typeof import("three"), group: import("three").Group) {
  const cloudGroup = new THREE.Group();
  const cloudCanvas = cachedDznCloudTextureCanvas ?? createDznCloudTextureCanvas();
  cachedDznCloudTextureCanvas = cloudCanvas;
  const texture = new THREE.CanvasTexture(cloudCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  const clouds = new THREE.Mesh(
    new THREE.SphereGeometry(1.012, 72, 64),
    new THREE.MeshBasicMaterial({
      map: texture,
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  cloudGroup.add(clouds);
  group.add(cloudGroup);
  return cloudGroup;
}

function createDznCloudTextureCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const random = seededRandom(278451);
  for (let index = 0; index < 150; index += 1) {
    const x = random() * canvas.width;
    const y = (0.1 + random() * 0.8) * canvas.height;
    const width = 18 + random() * 68;
    const height = 7 + random() * 22;
    const alpha = 0.08 + random() * 0.13;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((random() - 0.5) * 0.5);
    ctx.filter = "blur(" + (3 + random() * 6).toFixed(1) + "px)";
    ctx.fillStyle = "rgba(219, 234, 254, " + alpha.toFixed(3) + ")";
    ctx.beginPath();
    ctx.ellipse(0, 0, width, height, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  return canvas;
}

function addCountryRoutes(
  THREE: typeof import("three"),
  group: import("three").Group,
): Array<{
  lineDistance: import("three").BufferAttribute;
  baseDistances: number[];
  material: import("three").LineDashedMaterial;
  phase: number;
  period: number;
  visibleWindow: number;
}> {
  const countryByName = new Map(
    DZN_SHOWCASE_COUNTRIES.map((country) => [country.name.toUpperCase(), country] as const),
  );
  const routes: Array<{
    lineDistance: import("three").BufferAttribute;
    baseDistances: number[];
    material: import("three").LineDashedMaterial;
    phase: number;
    period: number;
    visibleWindow: number;
  }> = [];
  const routePeriod = 56;

  for (const [from, to] of DZN_SHOWCASE_ROUTES) {
    const startCountry = countryByName.get(from);
    const endCountry = countryByName.get(to);
    if (!startCountry || !endCountry) continue;

    const start = latLngToVector(THREE, startCountry.lat, startCountry.lng, 1).normalize();
    const end = latLngToVector(THREE, endCountry.lat, endCountry.lng, 1).normalize();
    const angle = start.angleTo(end);
    const axis = start.clone().cross(end).normalize();
    const curvePoints: import("three").Vector3[] = [];
    const arcHeight = 0.035 + Math.min(angle * 0.02, 0.065);

    for (let step = 0; step <= 72; step += 1) {
      const progress = step / 72;
      const point = start.clone().applyAxisAngle(axis, angle * progress);
      point.multiplyScalar(1.008 + Math.sin(progress * Math.PI) * arcHeight);
      curvePoints.push(point);
    }

    const geometry = new THREE.BufferGeometry().setFromPoints(curvePoints);
    const material = new THREE.LineDashedMaterial({
      color: 0xb7f56a,
      transparent: true,
      opacity: 0,
      dashSize: 0.04,
      gapSize: 0.075,
      scale: 1,
      depthTest: true,
      depthWrite: false,
    });
    const route = new THREE.Line(geometry, material);
    route.computeLineDistances();
    group.add(route);
    const lineDistance = geometry.getAttribute("lineDistance") as import("three").BufferAttribute;
    routes.push({
      lineDistance,
      baseDistances: Array.from(lineDistance.array as ArrayLike<number>),
      material,
      phase: routes.length * routePeriod / DZN_SHOWCASE_ROUTES.length,
      period: routePeriod,
      visibleWindow: 6.2,
    });
  }

  return routes;
}

function updateCountryRoutes(
  THREE: typeof import("three"),
  routes: Array<{
    lineDistance: import("three").BufferAttribute;
    baseDistances: number[];
    material: import("three").LineDashedMaterial;
    phase: number;
    period: number;
    visibleWindow: number;
  }>,
  elapsed: number,
  prefersReducedMotion: boolean,
) {
  for (const route of routes) {
    const cyclePosition = (elapsed + route.phase) % route.period;
    let visibility = 0;

    if (prefersReducedMotion) {
      visibility = route.phase < route.period * 0.12 ? 0.7 : 0;
    } else if (cyclePosition < 0.85) {
      visibility = THREE.MathUtils.smoothstep(cyclePosition, 0, 0.85);
    } else if (cyclePosition < route.visibleWindow - 1.05) {
      visibility = 1;
    } else if (cyclePosition < route.visibleWindow) {
      visibility = THREE.MathUtils.smoothstep(route.visibleWindow - cyclePosition, 0, 1.05);
    }

    route.material.opacity = 0.4 * visibility;
    if (prefersReducedMotion) continue;

    const dashOffset = elapsed * 0.2;
    for (let index = 0; index < route.baseDistances.length; index += 1) {
      route.lineDistance.setX(index, route.baseDistances[index] + dashOffset);
    }
    route.lineDistance.needsUpdate = true;
  }
}

function addCountryLabels(
  THREE: typeof import("three"),
  group: import("three").Group,
): DznShowcaseCountryLabel[] {
  const labels: DznShowcaseCountryLabel[] = [];

  for (const country of DZN_SHOWCASE_COUNTRIES) {
    const seed = countryLabelSeed(country.name.toUpperCase());
    const texture = createCountryLabelTexture(THREE, country.name);
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 0,
      depthTest: true,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const sprite = new THREE.Sprite(material);
    const anchor = latLngToVector(THREE, country.lat, country.lng, 1.035);
    const normal = anchor.clone().normalize();
    const tangentUp = new THREE.Vector3(0, 1, 0)
      .sub(normal.clone().multiplyScalar(normal.y))
      .normalize();
    const tangentRight = new THREE.Vector3(1, 0, 0)
      .sub(normal.clone().multiplyScalar(normal.x))
      .normalize();
    const offsetAngle = (seed % 6283) / 1000;
    const offset = tangentUp
      .multiplyScalar(Math.sin(offsetAngle) * 0.045)
      .add(tangentRight.multiplyScalar(Math.cos(offsetAngle) * 0.045));
    const textureImage = texture.image as { width?: number; height?: number };
    const aspect = (textureImage.width ?? 1) / (textureImage.height ?? 1);

    sprite.position.copy(anchor).add(offset);
    sprite.scale.set(clamp(aspect * 0.2, 0.25, 0.82), 0.2, 1);
    sprite.visible = false;
    group.add(sprite);
    const period = 20 + Math.random() * 10;
    labels.push({
      sprite,
      normal,
      period,
      phase: Math.random() * period,
      visibleWindow: 8.5 + Math.random() * 2.5,
    });
  }

  return labels;
}

function updateCountryLabels(
  THREE: typeof import("three"),
  labels: DznShowcaseCountryLabel[],
  elapsed: number,
  rotation: import("three").Euler,
  prefersReducedMotion: boolean,
  camera: import("three").PerspectiveCamera,
  stageWidth: number,
  stageHeight: number,
) {
  const focalLengthPixels = stageHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  const cameraDistance = Math.abs(camera.position.z);
  const globeRadiusPixels =
    focalLengthPixels / Math.sqrt(Math.max(cameraDistance * cameraDistance - 1, 0.01));
  const safeGlobeRadius = Math.max(globeRadiusPixels - 14, 0);
  const stageCenterX = stageWidth * 0.5;
  const stageCenterY = stageHeight * 0.5;

  const candidates = labels.map((label) => {
    const facingNormal = label.normal.clone().applyEuler(rotation);
    const frontOpacity = THREE.MathUtils.smoothstep(facingNormal.z, -0.08, 0.5);
    const cyclePosition = (elapsed + label.phase) % label.period;
    const fadeIn = 1.05;
    const fadeOut = 1.25;
    let cycleOpacity = 1;

    if (!prefersReducedMotion) {
      if (cyclePosition < fadeIn) {
        cycleOpacity = THREE.MathUtils.smoothstep(cyclePosition, 0, fadeIn);
      } else if (cyclePosition < label.visibleWindow - fadeOut) {
        cycleOpacity = 1;
      } else if (cyclePosition < label.visibleWindow) {
        cycleOpacity = THREE.MathUtils.smoothstep(label.visibleWindow - cyclePosition, 0, fadeOut);
      } else {
        cycleOpacity = 0;
      }
    }

    const worldPosition = label.sprite.position.clone().applyEuler(rotation);
    const projected = worldPosition.clone().project(camera);
    const depth = camera.position.z - worldPosition.z;
    const pixelsPerWorldUnit =
      depth > 0.01
        ? stageHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * depth)
        : 0;
    const width = label.sprite.scale.x * pixelsPerWorldUnit;
    const height = label.sprite.scale.y * pixelsPerWorldUnit;
    const centerX = (projected.x + 1) * stageWidth * 0.5;
    const centerY = (1 - projected.y) * stageHeight * 0.5;
    const bounds = {
      left: centerX - width * 0.5,
      right: centerX + width * 0.5,
      top: centerY - height * 0.5,
      bottom: centerY + height * 0.5,
    };
    const fitsStage =
      depth > 0.01 &&
      bounds.left >= 8 &&
      bounds.right <= stageWidth - 8 &&
      bounds.top >= 8 &&
      bounds.bottom <= stageHeight - 8;
    const fitsGlobe = [
      { x: bounds.left, y: bounds.top },
      { x: bounds.right, y: bounds.top },
      { x: bounds.left, y: bounds.bottom },
      { x: bounds.right, y: bounds.bottom },
    ].every((corner) => (
      Math.hypot(corner.x - stageCenterX, corner.y - stageCenterY) <= safeGlobeRadius
    ));

    return { label, opacity: cycleOpacity * frontOpacity, bounds, fitsStage, fitsGlobe };
  });

  const visible: typeof candidates = [];
  const orderedCandidates = candidates.sort((left, right) => right.opacity - left.opacity);
  for (const candidate of orderedCandidates) {
    if (!candidate.fitsStage || !candidate.fitsGlobe || candidate.opacity <= 0.015 || visible.length >= 2) continue;
    const staysClear = visible.every((other) => (
      candidate.bounds.right + 10 < other.bounds.left ||
      other.bounds.right + 10 < candidate.bounds.left ||
      candidate.bounds.bottom + 8 < other.bounds.top ||
      other.bounds.bottom + 8 < candidate.bounds.top
    ));
    if (staysClear) visible.push(candidate);
  }

  const visibleLabels = new Set(visible.map((candidate) => candidate.label));
  for (const { label, opacity } of candidates) {
    const isVisible = visibleLabels.has(label);
    label.sprite.visible = isVisible;
    label.sprite.material.opacity = isVisible ? opacity : 0;
  }
}

function countryLabelSeed(country: string) {
  let seed = 2166136261;
  for (let index = 0; index < country.length; index += 1) {
    seed ^= country.charCodeAt(index);
    seed = Math.imul(seed, 16777619);
  }
  return seed >>> 0;
}

function createCountryLabelTexture(THREE: typeof import("three"), country: string) {
  const text = country.trim();
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 100;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.font = "700 34px Arial, Helvetica, sans-serif";
  const textWidth = Math.ceil(ctx.measureText(text).width);
  canvas.width = Math.max(120, textWidth + 28);
  const labelContext = canvas.getContext("2d");
  if (!labelContext) return new THREE.CanvasTexture(canvas);

  labelContext.clearRect(0, 0, canvas.width, canvas.height);
  labelContext.font = "700 32px Arial, Helvetica, sans-serif";
  labelContext.textAlign = "center";
  labelContext.textBaseline = "middle";
  labelContext.lineJoin = "round";
  labelContext.lineWidth = 4;
  labelContext.strokeStyle = "rgba(2, 6, 18, 0.94)";
  labelContext.strokeText(text, canvas.width / 2, canvas.height / 2);
  labelContext.fillStyle = "#f2ffd1";
  labelContext.shadowColor = "rgba(190, 242, 100, 0.55)";
  labelContext.shadowBlur = 5;
  labelContext.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createDznGlobeTexture(THREE: typeof import("three")) {
  const canvas = cachedDznGlobeTextureCanvas ?? createDznGlobeTextureCanvas();
  cachedDznGlobeTextureCanvas = canvas;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export const DznOperationalGlobe = memo(DznOperationalGlobeComponent, (previous, next) => (
  previous.showcase === next.showcase &&
  globeNodeIdentityKey(previous.nodes) === globeNodeIdentityKey(next.nodes)
));

function createDznGlobeTextureCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const { width, height } = canvas;
  const ocean = ctx.createLinearGradient(0, 0, 0, height);
  ocean.addColorStop(0, "#12305c");
  ocean.addColorStop(0.36, "#0b2043");
  ocean.addColorStop(0.72, "#08162e");
  ocean.addColorStop(1, "#0e2750");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, width, height);

  const oceanGlow = ctx.createRadialGradient(width * 0.54, height * 0.45, height * 0.08, width * 0.54, height * 0.45, width * 0.58);
  oceanGlow.addColorStop(0, "rgba(59, 130, 246, 0.18)");
  oceanGlow.addColorStop(0.52, "rgba(124, 58, 237, 0.08)");
  oceanGlow.addColorStop(1, "rgba(2, 6, 23, 0)");
  ctx.fillStyle = oceanGlow;
  ctx.fillRect(0, 0, width, height);

  const projection = geoEquirectangular()
    .translate([width / 2, height / 2])
    .scale(width / (2 * Math.PI))
    .precision(0.16);
  const path = geoPath(projection, ctx);
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = width;
  maskCanvas.height = height;
  const maskCtx = maskCanvas.getContext("2d");
  const maskPath = maskCtx ? geoPath(projection, maskCtx) : null;

  if (maskCtx && maskPath) drawLandMask(maskCtx, maskPath, width, height);
  drawTextureLand(ctx, path);
  if (maskCtx) {
    drawTextureTerrain(ctx, maskCtx, width, height);
    drawTextureLandDots(ctx, maskCtx, width, height);
  }

  const vignette = ctx.createRadialGradient(width * 0.5, height * 0.48, height * 0.12, width * 0.5, height * 0.48, width * 0.62);
  vignette.addColorStop(0, "rgba(147, 197, 253, 0.05)");
  vignette.addColorStop(0.6, "rgba(2, 7, 19, 0)");
  vignette.addColorStop(1, "rgba(2, 7, 19, 0.22)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);

  return canvas;
}

function drawLandMask(ctx: CanvasRenderingContext2D, path: ReturnType<typeof geoPath>, width: number, height: number) {
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.beginPath();
  path(LAND_FEATURE);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.restore();
}

function drawTextureLand(ctx: CanvasRenderingContext2D, path: ReturnType<typeof geoPath>) {
  ctx.save();
  ctx.beginPath();
  path(LAND_FEATURE);
  ctx.shadowColor = "rgba(103, 232, 249, 0.48)";
  ctx.shadowBlur = 34;
  const land = ctx.createLinearGradient(0, 0, 0, 1024);
  land.addColorStop(0, "rgba(45, 69, 92, 0.98)");
  land.addColorStop(0.44, "rgba(22, 55, 73, 0.98)");
  land.addColorStop(1, "rgba(11, 35, 52, 0.99)");
  ctx.fillStyle = land;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  path(LAND_FEATURE);
  ctx.fillStyle = "rgba(88, 28, 135, 0.14)";
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  path(LAND_FEATURE);
  ctx.shadowColor = "rgba(163, 230, 53, 0.34)";
  ctx.shadowBlur = 12;
  ctx.strokeStyle = "rgba(163, 230, 53, 0.34)";
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  path(LAND_FEATURE);
  ctx.shadowColor = "rgba(217, 249, 157, 0.36)";
  ctx.shadowBlur = 4;
  ctx.strokeStyle = "rgba(217, 249, 157, 0.52)";
  ctx.lineWidth = 1.15;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  path(LAND_FEATURE);
  ctx.strokeStyle = "rgba(103, 232, 249, 0.26)";
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.restore();
}

function drawTextureTerrain(
  ctx: CanvasRenderingContext2D,
  maskCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
) {
  const mask = maskCtx.getImageData(0, 0, width, height).data;
  const random = seededRandom(445091);
  ctx.save();
  ctx.lineCap = "round";
  for (let index = 0; index < 1300; index += 1) {
    const x = Math.floor(random() * width);
    const y = Math.floor((0.06 + random() * 0.84) * height);
    if (!isMaskLand(mask, width, x, y)) continue;
    const length = 2 + random() * 13;
    const rise = (random() - 0.5) * 5;
    ctx.strokeStyle = random() > 0.45 ? "rgba(145, 214, 205, 0.07)" : "rgba(112, 68, 168, 0.09)";
    ctx.lineWidth = 0.35 + random() * 0.7;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + length * 0.48, y + rise * 1.6, x + length, y + rise);
    ctx.stroke();
  }
  ctx.restore();
}

function drawTextureLandDots(
  ctx: CanvasRenderingContext2D,
  maskCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
) {
  const mask = maskCtx.getImageData(0, 0, width, height).data;
  const random = seededRandom(872341);
  let accepted = 0;
  let attempts = 0;

  ctx.save();
  while (accepted < 1800 && attempts < 32000) {
    attempts += 1;
    const x = Math.floor(random() * width);
    const y = Math.floor((0.05 + random() * 0.82) * height);
    if (!isMaskLand(mask, width, x, y)) continue;
    const cyan = random() > 0.72;
    const radius = 0.22 + random() * 0.32;
    ctx.fillStyle = cyan ? "rgba(103, 232, 249, 0.1)" : "rgba(168, 85, 247, 0.12)";
    ctx.shadowColor = cyan ? "rgba(103, 232, 249, 0.12)" : "rgba(168, 85, 247, 0.14)";
    ctx.shadowBlur = 0.7;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    accepted += 1;
  }
  ctx.restore();
}

function latLngToVector(THREE: typeof import("three"), lat: number, lng: number, radius: number) {
  const vector = globeVectorComponents(lat, lng, radius);
  return new THREE.Vector3(vector.x, vector.y, vector.z);
}

function globeVectorComponents(lat: number, lng: number, radius: number) {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  return {
    x: -radius * Math.sin(phi) * Math.cos(theta),
    y: radius * Math.cos(phi),
    z: radius * Math.sin(phi) * Math.sin(theta),
  };
}

function markerScaleForZoom(zoom: number) {
  return clamp(BASE_MARKER_SCALE / Math.pow(zoom, 0.85), MIN_MARKER_SCALE, MAX_MARKER_SCALE);
}

export function initialGlobeRotationForPoints(points: readonly DznGlobeFocusPoint[]) {
  const focusPoint = points.find((point) => point.active) ?? points[0];
  if (!focusPoint) return { x: DEFAULT_GLOBE_ROTATION_X, y: DEFAULT_GLOBE_ROTATION_Y };

  const latitude = clamp(focusPoint.lat, -82, 82);
  const longitude = clamp(focusPoint.lng, -180, 180);
  const vector = globeVectorComponents(latitude, longitude, 1);
  const horizontalDistance = Math.hypot(vector.x, vector.z);

  // Match globeGroup's XYZ Euler order so the selected public node opens on the camera-facing hemisphere.
  return {
    x: clamp(Math.atan2(vector.y, horizontalDistance), -MAX_INITIAL_GLOBE_TILT, MAX_INITIAL_GLOBE_TILT),
    y: wrapRadians(Math.atan2(-vector.x, vector.z)),
  };
}

export function shouldRefreshInitialGlobeFocus(
  previousFocusKey: string | null,
  nextFocusKey: string | null,
  hasUserAdjustedView: boolean,
) {
  return !hasUserAdjustedView && nextFocusKey !== null && nextFocusKey !== previousFocusKey;
}

function globeInitialFocusKey(points: readonly GlobePoint[]) {
  const focusPoint = points.find((point) => point.active) ?? points[0];
  if (!focusPoint) return null;
  return [
    focusPoint.node.id,
    focusPoint.node.slug ?? "",
    focusPoint.active ? "active" : "pending",
    focusPoint.lat.toFixed(4),
    focusPoint.lng.toFixed(4),
  ].join(":");
}

export function buildGlobePoints(nodes: DznOperationalGlobeNode[], showcase = false) {
  const points: GlobePoint[] = [];
  for (const node of nodes) {
    const location = nodeLocation(node);
    if (!location) continue;
    const region = node.location_label || node.region || node.country || "Location awaiting metadata";
    const active = Boolean(node.active) || node.sync_status === "active" || node.status === "active";
    // Home stats slightly offsets repeated country centres. Combine pins whose
    // touch targets overlap without moving servers to a different region.
    const nearby = !showcase && points.find((point) =>
      point.region === region && Math.hypot(
        point.lat - location.lat,
        (point.lng - location.lng) * Math.cos(location.lat * Math.PI / 180),
      ) < 6,
    );
    if (nearby) {
      nearby.members.push(node);
      nearby.active ||= active;
      continue;
    }
    points.push({
      node, members: [node], region, active,
      lat: clamp(location.lat, -76, 76),
      lng: clamp(location.lng, -178, 178),
    });
  }
  return points;
}

function pointTitle(point: GlobePoint) {
  return point.members.length > 1
    ? `${point.members.length} servers`
    : point.node.display_name || point.node.name;
}

function globeNodeIdentityKey(nodes: DznOperationalGlobeNode[]) {
  return nodes
    .map((node) => [
      node.id,
      node.slug,
      node.display_name ?? node.name,
      node.platform ?? "",
      node.sync_status,
      node.status,
      node.active ? "1" : "0",
      node.x,
      node.y,
      node.location_label ?? node.region ?? "",
    ].join(":"))
    .join("|");
}

function nodeLocation(node: DznOperationalGlobeNode) {
  const region = (node.location_label ?? node.region ?? node.country ?? "").trim().toLowerCase();
  const hasUsableRegion =
    region.length > 0 &&
    !region.includes("awaiting") &&
    !region.includes("unknown") &&
    !region.includes("metadata");
  const x = finiteNumber(node.x);
  const y = finiteNumber(node.y);
  if (hasUsableRegion && x !== null && y !== null) {
    return {
      lat: clamp(90 - (clamp(y, 0, 100) / 100) * 180, -82, 82),
      lng: clamp((clamp(x, 0, 100) / 100) * 360 - 180, -180, 180),
    };
  }

  return null;
}

function wrapRadians(value: number) {
  const circle = Math.PI * 2;
  return ((value + Math.PI) % circle + circle) % circle - Math.PI;
}

function isMaskLand(mask: Uint8ClampedArray, width: number, x: number, y: number) {
  if (x < 0 || y < 0 || x >= width) return false;
  const index = (y * width + x) * 4 + 3;
  if (index < 0 || index >= mask.length) return false;
  return mask[index] > 0;
}

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function disposeScene(scene: import("three").Scene) {
  scene.traverse((object) => {
    const renderable = object as {
      geometry?: { dispose?: () => void };
      material?: DisposableMaterial | DisposableMaterial[];
    };
    if (renderable.geometry) {
      renderable.geometry.dispose?.();
    }
    if (renderable.material) {
      const material = renderable.material;
      if (Array.isArray(material)) {
        material.forEach(disposeMaterial);
      } else if (typeof material === "object") {
        disposeMaterial(material);
      }
    }
  });
}

type DisposableMaterial = {
  dispose?: () => void;
  map?: { dispose?: () => void } | null;
  emissiveMap?: { dispose?: () => void } | null;
  alphaMap?: { dispose?: () => void } | null;
  bumpMap?: { dispose?: () => void } | null;
  normalMap?: { dispose?: () => void } | null;
  roughnessMap?: { dispose?: () => void } | null;
  metalnessMap?: { dispose?: () => void } | null;
};

function disposeMaterial(material: DisposableMaterial) {
  material.map?.dispose?.();
  material.emissiveMap?.dispose?.();
  material.alphaMap?.dispose?.();
  material.bumpMap?.dispose?.();
  material.normalMap?.dispose?.();
  material.roughnessMap?.dispose?.();
  material.metalnessMap?.dispose?.();
  material.dispose?.();
}

function finiteNumber(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
