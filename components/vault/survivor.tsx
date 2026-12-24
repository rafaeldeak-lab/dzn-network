"use client";

import { useId, useState, useRef, useEffect, type CSSProperties, type ReactNode } from "react";
import {
  Check,
  Save,
  Shield,
  ArrowUpRight,
  Box,
  UserRound,
  Crosshair,
  Flashlight,
  Focus,
  Glasses,
  Shirt,
  ShieldHalf,
  Badge,
  Radio,
  Scan,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
  Undo2,
  X,
  Target,
  ArrowLeft,
  IdCard,
  Search,
  ChevronRight,
  Globe2,
  HardHat,
  Layers,
  ImageIcon,
  Maximize,
  Minimize,
} from "lucide-react";
import type { VaultOwnedItem, VaultCatalogItem } from "@/lib/vault";
import {
  gearSlots,
  benchSlots,
  byRarity,
  rarityNames,
  starter,
  alignSlots,
  fitsSlot,
  fitsWeapon,
  hasMounts,
  gearFamily,
  projectSurvivor,
  type GearSlot,
  type Survivor,
} from "@/lib/survivor";
import { fitsModel, isModel, modelNames, weaponModels, type WeaponModel } from "@/lib/weapon-models";
import { ArtMotion } from "./art-motion";
import { backdropArt, frameTile, gearStyle, SupplyArt, Wearable } from "./supply-art";
import { supplyCaseFor } from "@/lib/vault-supplies";
import { editionArt } from "@/lib/crate-editions";
import { LiveAtmosphere } from "./live-atmosphere";

export const sceneArt = new Map([
  ["nebula-chamber", "nebula"], ["supporter:dzn-field-sakhal-whiteout", "sakhal"],
  ["supporter:dzn-field-livonia-ghost", "livonia"], ["supporter:dzn-field-cherno-black-ice", "cherno"],
]);

type Outfit = Survivor<VaultCatalogItem>;
const defaultNames = { ranger: "Coast Ranger", scout: "Forest Scout" };
const labels = {
  backdrop: "Backdrop",
  benchFrame: "Frame",
  benchBackdrop: "Backdrop",
  eyes: "Goggles",
  light: "Light",
  card: "Calling card",
  character: "Survivor",
  helmet: "Headgear",
  vest: "Vest",
  armband: "Armband",
  weapon: "Weapon",
  attachment: "Optic",
  frame: "Frame",
  relic: "Relic",
  insignia: "Insignia",
};
const ordinals = { ranger: 0, scout: 1 };

function StationFrame({ frame }: { frame: VaultCatalogItem }) {
  return (
    <div className="tide-rim" aria-hidden="true" style={gearStyle(frame)}>
      {Array.from({ length: 8 }, (_, i) => (
        <i key={i} />
      ))}
      <ArtMotion frame={frameTile(frame)} />
    </div>
  );
}

export function StationBackdrop({ backdrop, stage = false }: { backdrop: VaultCatalogItem; stage?: boolean }) {
  const scene = sceneArt.get(backdrop.id);
  if (scene && scene !== "nebula") return (
    <div className="tide-landscape" data-scene={scene} aria-hidden="true"><ArtMotion scene={scene} /></div>
  );
  return (
    <div
      className="tide-backdrop"
      aria-hidden="true"
      data-chamber={backdrop.id === "nebula-chamber"}
      style={{ ...gearStyle(backdrop), backgroundImage: `url("${backdropArt(backdrop)}")` }}
    >{!stage && <ArtMotion scene={scene === "nebula" ? "portal" : backdrop.effect}/>}</div>
  );
}

export function weaponTitle(outfit: Outfit) {
  if (!outfit.weapon) return "Weapon bench";
  return (outfit.weaponModel ? modelNames[outfit.weaponModel] + " · " : "") + outfit.weapon.name;
}

function WeaponPrint({ item, model, outfit }: { item: VaultCatalogItem; model?: WeaponModel; outfit?: Outfit }) {
  const family = gearFamily(item);
  if (!family) return null;
  const index = model ? Object.keys(weaponModels[family]).indexOf(model) + 1 : 0;
  const row = { whiteout: 0, quarantine: 1, rescue: 2, ashfall: 3 }[family];
  const position = (y: number) => index * 25 + "% " + y + "%";
  return <span className="tide-print" aria-hidden="true">
    <i style={{ ...gearStyle(item), backgroundPosition: position(row * 100 / 3) }} />
    {outfit && [outfit.attachment, outfit.light].map(part => {
      if (!part) return null;
      const offset = gearFamily(part) === "whiteout" ? 0 : gearFamily(part) === "rescue" ? 4 : 8;
      return <i className="tide-mounted" key={part.id} style={{
        ...gearStyle(part), backgroundPosition: position((row + offset) * 100 / 11),
      }} />;
    })}
  </span>;
}

export function StandingModel({ outfit }: { outfit: Outfit }) {
  const bench = outfit.showcase === "weapon";
  const frame = bench ? outfit.benchFrame : outfit.frame;
  const backdrop = bench ? outfit.benchBackdrop : outfit.backdrop;
  return (
    <>
      {backdrop && <StationBackdrop backdrop={backdrop} />}
      <FlatKit outfit={outfit} bench={bench} />
      {frame && <StationFrame frame={frame} />}
    </>
  );
}

export function FlatKit({ outfit, bench }: { outfit: Outfit; bench: boolean }) {
  const matte = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const body = outfit.character?.artIndex ?? ordinals[outfit.base];
  const { helmet, vest, armband, insignia } = outfit;
  if (bench)
    return (
      <div className="tide-blueprint">
        {outfit.weapon ? <WeaponPrint item={outfit.weapon} outfit={outfit} model={outfit.weaponModel} /> : <span>Weapon unavailable</span>}
        <div>
          {(["attachment", "light"] as const).map((key) => {
            const part = outfit[key];
            return (
              part && (
                <span key={key}>
                  <Tile item={part} slot={key} base={outfit.base} />
                  {part.name}
                </span>
              )
            );
          })}
        </div>
      </div>
    );
  return (
    <div className="survivor-scene" data-body={body}>
      <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
        <defs>
          <filter id={matte} colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 5 5 5 0 -.12" />
          </filter>
        </defs>
      </svg>
      <div className="survivor-platform" />
      <div className="survivor-body" aria-hidden="true" style={{ "--body": (body * 100) / 3 + "%" } as CSSProperties}>
        {vest && <Wearable item={vest} />}
        {helmet && <Wearable item={helmet} />}
        {armband && <Wearable item={armband} />}
        {insignia && (
          <span className="survivor-pin">
            <SupplyArt item={insignia} motion />
          </span>
        )}
        {(["weapon", "attachment", "relic", "eyes", "light"] as const).map((slot) => {
          const item = outfit[slot];
          if (!item || (!editionArt(item.id) && !supplyCaseFor(item.id))) return null;
          if (slot === "weapon" && outfit.weaponModel) return (
            <span className="survivor-weapon tide-sling" key={slot}><WeaponPrint item={item} outfit={outfit} model={outfit.weaponModel}/></span>
          );
          const row = slot === "weapon" ? 1 : slot === "relic" ? 3 : 2;
          return (
            <span
              key={slot}
              className={"survivor-tool survivor-" + slot}
              style={
                {
                  ...gearStyle(item),
                  "--cutout": "url(#" + matte + ")",
                  "--row": (row * 100) / 3 + "%",
                } as CSSProperties
              }
            />
          );
        })}
      </div>
    </div>
  );
}

export function SurvivorPanel({ outfit, onInspect, children }: { outfit: Outfit; children?: ReactNode; onInspect: (item: VaultCatalogItem) => void }) {
  const [mode, setMode] = useState<"card" | "model" | "bench">(children ? "card" : "model");
  const weaponOnly = outfit.showcase === "weapon";
  const bench = weaponOnly || mode === "bench";
  const equipped = [
    ...new Map(gearSlots.flatMap((slot) => outfit[slot] ?? []).map((item) => [item.id, item])).values(),
  ];
  return (
    <section className="survivor survivor-public">
      {mode === "card" && children ? children : <TideStage outfit={outfit} bench={bench} slot={bench ? "weapon" : "character"} />}
      <div className="survivor-choice">
        <small>PLAYER VAULT / EQUIPPED</small>
        <h2>{weaponOnly ? weaponTitle(outfit) : bench ? "Weapon bench" : "Survivor loadout"}</h2>
        <div className="survivor-footer">
          {children && <button aria-pressed={mode === "card"} onClick={() => setMode("card")}>Player card</button>}
          {!weaponOnly && <button aria-pressed={mode === "model"} onClick={() => setMode("model")}>3D survivor</button>}
          {(outfit.weapon || outfit.benchFrame || outfit.benchBackdrop) && (
            <button aria-pressed={mode === "bench"} onClick={() => setMode("bench")}>{weaponOnly ? "3D weapon" : "Weapon bench"}</button>
          )}
        </div>
        <p>{equipped.length} collectibles equipped</p>
        <div className="survivor-options">
          {equipped.map((item) => (
            <button key={item.id} onClick={() => onInspect(item)}>
              <span className="case-visual">
                <SupplyArt item={item} motion />
              </span>
              <span>
                {item.name}
                <small>
                  {item.kind} · {item.rarity}
                </small>
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

type EditorProps = {
  items: Pick<VaultOwnedItem, "id" | "catalog">[];
  exitTest?: () => void;
  demo?: boolean;
  value?: Survivor<string>;
  busy: boolean;
  dirty: boolean;
  published: boolean;
  update: (value?: Survivor<string>) => void;
  save: () => void;
  onCrates: () => void;
  onCard?: () => void;
};

const kit: GearSlot[] = [
  "character",
  "helmet",
  "vest",
  "armband",
  "eyes",
  "relic",
  "insignia",
  "frame",
  "card",
  "backdrop",
];

const icons = {
  backdrop: ImageIcon,
  benchFrame: Scan,
  benchBackdrop: ImageIcon,
  character: UserRound,
  helmet: HardHat,
  vest: Shirt,
  armband: ShieldHalf,
  eyes: Glasses,
  weapon: Crosshair,
  attachment: Target,
  light: Flashlight,
  insignia: Badge,
  relic: Radio,
  frame: Scan,
  card: IdCard,
};

const bodyName = (o: Outfit) => o.character?.name ?? defaultNames[o.base];
const kindName = (item: VaultCatalogItem) => {
  const family = gearFamily(item);
  if (!family) return item.rarity;
  if (item.kind === "weapon")
    return { whiteout: "Rifle", rescue: "Hatchet", ashfall: "Double barrel", quarantine: "Crossbow" }[family];
  if (item.kind === "attachment")
    return { whiteout: "Scope", rescue: "Reflex sight", ashfall: "Light", quarantine: "Night vision" }[family];
  return item.rarity;
};
export function TideStage({ outfit, bench, slot }: { outfit: Outfit; bench: boolean; slot: GearSlot }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState<boolean | null>(null);
  useEffect(() => {
    if (!document.fullscreenEnabled) return;
    const sync = () => setFullscreen(document.fullscreenElement === stage.current);
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const viewer = useRef<ReturnType<typeof import("./tide-viewer").mount> | null>(null);
  const [status, setStatus] = useState<"ready" | "loading" | "fallback">("loading");
  const [generation, retry] = useState(0);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const node = canvas.current;
    if (!node || status !== "ready") return;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      if ((zoom <= 1 && event.deltaY > 0) || (zoom >= 3.5 && event.deltaY < 0)) return;
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1);
      const step = Math.max(-0.5, Math.min(0.5, pixels / 300));
      event.preventDefault();
      setZoom(current => Math.min(3.5, Math.max(1, current - step)));
    }
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [status, zoom]);
  const [turn, setTurn] = useState(0);
  const [reset, setReset] = useState(0);
  const [cameraMode, setCameraMode] = useState(bench);
  // Keep the renderer and loaded models when moving between stations.
  if (cameraMode !== bench) {
    setCameraMode(bench);
    setZoom(1);
    setTurn(0);
  }
  const focus: number | "optic" | "light" =
    zoom === 1
      ? 0.5
      : bench
        ? slot === "attachment"
          ? "optic"
          : slot === "light"
            ? "light"
            : 0.5
        : slot === "helmet" || slot === "eyes"
          ? zoom >= 3
            ? 0.897
            : 0.853
          : slot === "relic"
            ? 0.48
            : slot === "character"
              ? Math.min(0.88, 0.64 + (zoom - 1.5) * 0.12)
              : 0.686;
  const pending = useRef<import("./tide-viewer").View>({ outfit, bench, zoom, turn, reset, focus });
  useEffect(() => {
    let live = true;
    import("./tide-viewer")
      .then(({ mount }) => {
        if (!live || !canvas.current) return;
        viewer.current = mount(canvas.current, setStatus);
        void viewer.current.update(pending.current);
      })
      .catch(() => {
        if (live) setStatus("fallback");
      });
    return () => {
      live = false;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, [generation]);
  useEffect(() => {
    pending.current = { outfit, bench, zoom, turn, reset, focus };
    void viewer.current?.update(pending.current);
  }, [outfit, bench, zoom, turn, reset, focus]);
  const centre = () => {
    setZoom(1);
    setTurn(0);
    setReset((n) => n + 1);
  };
  const name = bench ? weaponTitle(outfit) : bodyName(outfit);
  const frame = bench ? outfit.benchFrame : outfit.frame;
  const backdrop = bench ? outfit.benchBackdrop : outfit.backdrop;
  return (
    <div ref={stage} className="tide-stage" data-status={status} data-zoom={zoom.toFixed(2)} data-bench={bench} data-scenic={!!backdrop}>
      {backdrop && <StationBackdrop backdrop={backdrop} stage />}
      {backdrop && (backdrop.kind === "card" || backdrop.id === "nebula-chamber") && <LiveAtmosphere item={backdrop} />}
      <canvas
        key={generation}
        ref={canvas}
        tabIndex={0}
        aria-label={name + ". Drag or use left and right arrows to rotate. Scroll to zoom."}
        onKeyDown={(e) => {
          if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
            e.preventDefault();
            setTurn((v) => v + (e.key === "ArrowLeft" ? -0.34 : 0.34));
          }
        }}
      />
      {status === "fallback" && (
        <div className="tide-flat">
          <FlatKit outfit={outfit} bench={bench} />
          <button
            onClick={() => {
              setStatus("loading");
              retry((n) => n + 1);
            }}
          >
            2D preview · Retry 3D
          </button>
        </div>
      )}
      <div className="tide-caption">
        <small>{bench ? "02  /  WORKBENCH" : "01  /  SURVIVOR"}</small>
        <strong>{name}</strong>
      </div>
      {frame && <StationFrame frame={frame} />}
      {!bench && (outfit.card || outfit.insignia) && (
        <div className="tide-record">
          {outfit.card && (
            <span className="tide-banner">
              <SupplyArt item={outfit.card} motion={false} />
            </span>
          )}
          <div>
            {outfit.insignia ? (
              <SupplyArt item={outfit.insignia} motion={false} />
            ) : (
              <span
                className="survivor-head"
                style={
                  { "--body": ((outfit.character?.artIndex ?? ordinals[outfit.base]) * 100) / 3 + "%" } as CSSProperties
                }
              />
            )}
          </div>
        </div>
      )}
      {status === "loading" && (
        <span className="tide-load" role="status">
          Loading 3D…
        </span>
      )}
      {status === "ready" && (
        <>
          <span className="tide-drag">{bench && !outfit.weapon ? "Select a weapon" : <>Drag to rotate<span> · Scroll to zoom</span></>}</span>
          <div className="tide-tools">
            <button aria-label="Turn left" onClick={() => setTurn((t) => t - 0.5)}>
              <RotateCcw />
            </button>
            <button aria-label="Turn right" onClick={() => setTurn((t) => t + 0.5)}>
              <RotateCw />
            </button>
            <button aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom((n) => Math.max(1, n - 0.5))}>
              <ZoomOut />
            </button>
            <button aria-label="Zoom in" disabled={zoom >= 3.5} onClick={() => setZoom((n) => Math.min(3.5, n + 0.5))}>
              <ZoomIn />
            </button>
            <button aria-label="Reset camera" onClick={centre}>
              <Focus />
            </button>
            {fullscreen !== null && (
              <button
                aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                onClick={() => {
                  const action = fullscreen ? document.exitFullscreen() : stage.current?.requestFullscreen();
                  void action?.catch(() => setFullscreen(null));
                }}
              >
                {fullscreen ? <Minimize /> : <Maximize />}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ item, slot, base }: { item: VaultCatalogItem | null; slot: GearSlot; base: Outfit["base"] }) {
  const Icon = icons[slot];
  return (
    <span className="tide-art">
      {item ? (
        <SupplyArt item={item} motion={false} />
      ) : slot === "character" ? (
        <span className="survivor-head" style={{ "--body": (ordinals[base] * 100) / 3 + "%" } as CSSProperties} />
      ) : (
        <Icon />
      )}
    </span>
  );
}

export function SurvivorEditor({
  items,
  exitTest,
  value,
  busy,
  dirty,
  published,
  update,
  save,
  onCrates,
  onCard,
  demo = false,
}: EditorProps) {
  const [selected, select] = useState<GearSlot>("character");
  const [rarity, setRarity] = useState("");
  const [family, setFamily] = useState("");
  const [assembly, setAssembly] = useState<Survivor<string> | null>(null);
  const [undo, setUndo] = useState<{ prior?: Survivor<string> }>();
  const [query, setQuery] = useState("");
  const inventory = new Map(items.map((item) => [item.id, item.catalog]));
  const model = alignSlots(value ?? starter(), inventory);
  const actual = assembly ?? model;
  const featured = !assembly && model.showcase === "weapon";
  const bench = !!assembly || featured;
  const slot = bench === benchSlots.includes(selected) ? selected : bench ? "weapon" : "character";
  const outfit = projectSurvivor(actual, inventory);
  const socket = slot === "attachment" || slot === "light";
  const compatible = (item: VaultCatalogItem) => fitsSlot(item, slot) && (!socket || fitsWeapon(outfit.weapon, item));
  const options = items.filter((it) => compatible(it.catalog));
  const missing = gearSlots.filter((k) => actual[k] && !outfit[k]);
  const capacity = !hasMounts(outfit.weapon) ? 0 : gearFamily(outfit.weapon) === "quarantine" ? 1 : 2;
  const blocked = socket && (!capacity || (slot === "light" && capacity === 1));
  const attached = [outfit.attachment, outfit.light].filter(Boolean).length;
  function choose(key: GearSlot) {
    select(key);
    setQuery("");
    setRarity("");
    setFamily("");
  }
  function edit(next: Survivor<string>) {
    if (assembly) setAssembly(next);
    else {
      setUndo({ prior: value });
      update(next);
    }
  }
  function change(id: string | null) {
    const next = { ...actual, [slot]: id };
    if (slot === "weapon") {
      if (!id) delete next.showcase;
      if (next.weaponModel && !fitsModel(gearFamily(inventory.get(id ?? "")), next.weaponModel)) delete next.weaponModel;
      for (const key of ["attachment", "light"] as const) {
        const part = inventory.get(next[key] ?? "");
        if (!part || !fitsWeapon(inventory.get(id ?? ""), part)) next[key] = null;
      }
    }
    edit(next);

  }
  function exit(apply: boolean, weaponOnly = false) {
    if (apply && assembly) {
      setUndo({ prior: value });
      const next = { ...assembly };
      if (weaponOnly) next.showcase = "weapon";
      else delete next.showcase;
      update(next);
    }
    setAssembly(null);
    choose(weaponOnly ? "weapon" : "character");
  }
  function showSurvivor() {
    const next = { ...model };
    delete next.showcase;
    edit(next);
    choose("character");
  }
  function openBench() {
    if (!bench) {
      setAssembly(model);
      choose("weapon");
    }
  }
  const mainAction = !value && !dirty ? "Choose this survivor" : dirty ? "Save loadout" : "Saved";
  const search = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());
  const series = gearFamily(outfit.weapon);
  const types = [...new Set(options.map(({ catalog }) => kindName(catalog)))];
  const found = options.filter(({ catalog }) => (!rarity || catalog.rarity === rarity) &&
    (!family || kindName(catalog) === family) && (search(catalog.name) || search(catalog.edition) || search(kindName(catalog))))
    .sort(({ catalog: a }, { catalog: b }) => {
      if (a.rarity === b.rarity) {
        const source = Number(!!editionArt(a.id)) - Number(!!editionArt(b.id));
        if (source) return source;
      }
      return byRarity(a, b);
    });
  const grades = [...rarityNames].reverse().filter(level => options.some(({ catalog }) => catalog.rarity === level));
  const slots = bench ? benchSlots : kit;
  const isNewWeapon = benchSlots.some((key) => actual[key] !== model[key]);
  return (
    <section className="tide" aria-label="Survivor builder">
      <header className="tide-top">
        <div className="tide-title">
          <span aria-hidden="true">{"///"}</span>
          <div>
            <small>DZN / PLAYER VAULT</small>
            <h2>Tide Station</h2>
          </div>
        </div>
        <nav aria-label="Builder mode">
          <button
            aria-pressed={!bench}
            onClick={() => {
              if (featured) showSurvivor();
              else if (assembly) exit(false);
            }}
          >
            <UserRound />
            Survivor
          </button>
          <button aria-pressed={bench} onClick={openBench}>
            <Crosshair />
            Weapon bench
          </button>
        </nav>
        <button className="tide-crates" onClick={onCrates}>
          <Box />
          {exitTest ? "Test crates" : "Crates"}
          <ArrowUpRight />
        </button>
      </header>
      <div className="tide-layout">
        <TideStage outfit={outfit} bench={bench} slot={slot} />
        <div className="tide-loadout">
          <div className="tide-bar">
            <h3>{featured ? "Weapon showcase" : bench ? "Weapon build" : "Your loadout"}</h3>
            <small>
              {bench
                ? capacity
                  ? attached + " / " + capacity + " fitted"
                  : "No mounts"
                : gearSlots.filter((k) => outfit[k]).length + " equipped"}
            </small>
          </div>
          {!bench && (
            <button className="tide-primary" onClick={openBench}>
              <Tile item={outfit.weapon} slot="weapon" base={actual.base} />
              <span>
                <small>Weapon bench</small>
                <b>{outfit.weapon ? weaponTitle(outfit) : "Choose a weapon"}</b>
              </span>
              {outfit.weapon && <span className="tide-count">{attached} fitted</span>}
              <ChevronRight />
            </button>
          )}
          <div className="tide-slots" aria-label="Equipment slots">
            {slots.map((key) => (
              <button
                key={key}
                aria-pressed={slot === key}
                title={outfit[key]?.name ?? labels[key]}
                onClick={() => choose(key)}
              >
                <Tile item={outfit[key]} slot={key} base={actual.base} />
                <span>{labels[key]}</span>
                {(outfit[key] || key === "character") && <i />}
                {missing.includes(key) && <em>!</em>}
              </button>
            ))}
          </div>
          {slot === "weapon" && series && outfit.weapon && (
            <div className="tide-models" role="group" aria-label="Weapon model">
              {["", ...Object.keys(weaponModels[series])].map(key => {
                const variant = isModel(key) ? key : undefined;
                return <button key={key} disabled={busy} aria-pressed={actual.weaponModel === variant} onClick={() => {
                  const next = { ...actual };
                  if (variant) next.weaponModel = variant;
                  else delete next.weaponModel;
                  edit(next);
                }}>
                  <WeaponPrint item={outfit.weapon!} model={variant} />
                  {variant ? modelNames[variant] : "Original"}
                </button>;
              })}
            </div>
          )}
          <div className="tide-bar tide-picker">
            <h3>{labels[slot]}</h3>
            {actual[slot] && !(featured && slot === "weapon") && (
              <button disabled={busy} onClick={() => change(null)}>
                <X />
                Remove
              </button>
            )}
            {options.length > 6 && (
              <label>
                <Search />
                <input
                  placeholder="Search"
                  aria-label="Search items"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            )}
          </div>
          {!blocked && (grades.length > 1 || (slot === "weapon" && types.length > 1)) && (
            <div className="tide-filters">
              {grades.length > 1 && <select aria-label="Filter by rarity" value={rarity} onChange={e => setRarity(e.target.value)}>
                <option value="">All rarities</option>
                {grades.map(level => <option key={level} value={level}>{level[0].toUpperCase() + level.slice(1)}</option>)}
              </select>}
              {slot === "weapon" && types.length > 1 && <select aria-label="Weapon type" value={family} onChange={e => setFamily(e.target.value)}>
                <option value="">All weapons</option>
                {types.map(type => <option key={type}>{type}</option>)}
              </select>}
              <span>{found.length} matched</span>
            </div>
          )}
          {blocked ? (
            <p>
              {capacity === 1
                ? "Viper Coil takes an optic only."
                : outfit.weapon
                  ? "The hatchet has no mounts."
                  : "Select a weapon first."}{" "}
              <button onClick={() => choose("weapon")}>Choose weapon</button>
            </p>
          ) : (
            <div className="tide-items" key={[slot, rarity, family, query].join("/")}>
              {slot === "character" && !rarity &&
                (["ranger", "scout"] as const).filter(base => search(defaultNames[base])).map((base) => (
                  <button
                    key={base}
                    disabled={busy}
                    aria-pressed={actual.base === base && !actual.character}
                    onClick={() => edit({ ...actual, base, character: null })}
                  >
                    <Tile item={null} slot={slot} base={base} />
                    <span>
                      <small>Starter</small>
                      {defaultNames[base]}
                    </span>
                  </button>
                ))}
              {found.map(({ id, catalog }) => (
                <button
                  key={id}
                  disabled={busy}
                  data-rarity={catalog.rarity}
                  title={catalog.name + " · " + catalog.rarity + " · " + catalog.edition}
                  aria-pressed={actual[slot] === id}
                  onClick={() => change(id)}
                >
                  <Tile item={catalog} slot={slot} base={actual.base} />
                  <span>
                    <small>{catalog.rarity}{kindName(catalog) !== catalog.rarity ? " · " + kindName(catalog) : ""}</small>
                    {catalog.name}
                  </span>
                </button>
              ))}
              {(query || rarity || family) && !found.length && !(slot === "character" && !rarity && Object.values(defaultNames).some(search)) && <p>No matches</p>}
              {!query && !rarity && !family && !found.length && slot !== "character" && <p>No compatible items unlocked yet.</p>}
            </div>
          )}
          <div className="tide-help" role="status">
            {missing.length ? (
              <span>Remove or replace unavailable {missing.map((key) => labels[key]).join(", ")}.</span>
            ) : featured ? (
              "Only the weapon build appears on your card. Switch to Survivor to show your outfit again."
            ) : slot === "backdrop" || slot === "benchBackdrop" ? (
              "Use a scene or project calling card art behind this station."
            ) : slot === "frame" || slot === "benchFrame" ? (
              "Frames surround this station in your showcase."
            ) : bench && capacity === 1 ? (
              "Viper Coil takes an optic. The light stays in your Vault."
            ) : bench && gearFamily(outfit.weapon) === "ashfall" ? (
              "Double Fault takes the Redline reflex sight and Wick light."
            ) : bench && gearFamily(outfit.weapon) === "rescue" ? (
              "The hatchet uses no attachments. Equipping it clears both mounts."
            ) : bench ? (
              "Select an unlocked weapon and try its models. Choose Weapon only to hide your survivor."
            ) : slot === "character" && options.length < 2 ? (
              "Sakhal Pathfinder unlocks on day 3, The Warden on day 7."
            ) : !options.length ? (
              "Open a crate to collect gear for this slot."
            ) : slot === "eyes" ? (
              "Night vision fits over the face or helmet."
            ) : (
              "Select a piece to try it on."
            )}
          </div>
          <div className="tide-actions">
            {assembly ? (
              <>
                <button onClick={() => exit(false)}>
                  <ArrowLeft />
                  Cancel
                </button>
                <button className="tide-feature" disabled={busy || !outfit.weapon || missing.some(k => benchSlots.includes(k))}
                  onClick={() => exit(true, true)}>
                  <Crosshair/>Weapon only
                </button>
                <button
                  className="tide-save"
                  disabled={busy || (!actual.weapon && !isNewWeapon) || missing.some((k) => benchSlots.includes(k))}
                  onClick={() => exit(true)}
                >
                  <Check />
                  {actual.weapon ? "Equip on survivor" : model.weapon ? "Unlink weapon" : "Apply bench"}
                </button>
              </>
            ) : (
              <>
                <span>
                  {demo ? <Layers /> : published ? <Globe2 /> : <Shield />}
                  {featured ? "Weapon only" : exitTest ? "Test kit" : demo ? "Demo kit" : published ? "Public showcase" : "Private showcase"}
                </span>
                {onCard && <button disabled={busy} onClick={onCard}><IdCard />Preview card</button>}
                {undo && dirty && (
                  <button
                    aria-label="Undo last change"
                    disabled={busy}
                    onClick={() => {
                      choose(undo.prior?.showcase === "weapon" ? "weapon" : "character");
                      update(undo.prior);
                      setUndo(undefined);
                    }}
                  >
                    <Undo2 />
                  </button>
                )}
                {value && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      setUndo({ prior: value });
                      choose("character");
                      update(undefined);
                    }}
                  >
                    Clear
                  </button>
                )}
                {exitTest ? <button className="tide-save" onClick={exitTest}><ArrowLeft />My gear</button> : <button
                  className="tide-save"
                  disabled={busy || missing.length > 0 || (!dirty && !!value)}
                  onClick={() => {
                    if (!value && !dirty) edit(model);
                    else {
                      save();
                      setUndo(undefined);
                    }
                  }}
                >
                  <Save />
                  {mainAction}
                </button>}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
