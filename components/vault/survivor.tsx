"use client";

import { useId, useState, useRef, useEffect, type CSSProperties } from "react";
import {
  Check,
  LockKeyhole,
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
} from "lucide-react";
import type { VaultOwnedItem, VaultCatalogItem } from "@/lib/vault";
import {
  gearSlots,
  starter,
  alignSlots,
  gearSlot,
  hasMounts,
  gearFamily,
  projectSurvivor,
  type GearSlot,
  type Survivor,
} from "@/lib/survivor";
import { gearStyle, SupplyArt, Wearable } from "./supply-art";
import { supplyCaseFor, supplies } from "@/lib/vault-supplies";
import { editionArt } from "@/lib/crate-editions";

type Outfit = Survivor<VaultCatalogItem>;
const defaultNames = { ranger: "Coast Ranger", scout: "Forest Scout" };
const labels = {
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

export function FlatKit({ outfit, bench }: { outfit: Outfit; bench: boolean }) {
  const matte = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const body = outfit.character?.artIndex ?? ordinals[outfit.base];
  const { helmet, vest, armband, insignia } = outfit;
  if (bench)
    return (
      <div className="tide-blueprint">
        {outfit.weapon ? <SupplyArt item={outfit.weapon} motion={false} /> : <span>Select a weapon</span>}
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

export function SurvivorPanel({ outfit, onInspect }: { outfit: Outfit; onInspect: (item: VaultCatalogItem) => void }) {
  const equipped = gearSlots.flatMap((slot) => outfit[slot] ?? []);
  return (
    <section className="survivor survivor-public">
      <TideStage outfit={outfit} bench={false} slot="character" />
      <div className="survivor-choice">
        <small>PLAYER VAULT / EQUIPPED</small>
        <h2>Survivor loadout</h2>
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
  items: VaultOwnedItem[];
  demo?: boolean;
  value?: Survivor<string>;
  busy: boolean;
  dirty: boolean;
  published: boolean;
  update: (value?: Survivor<string>) => void;
  save: () => void;
  onCrates: () => void;
};

const kit: GearSlot[] = ["character", "helmet", "vest", "armband", "eyes", "relic", "insignia", "frame", "card"];
const benchSlots: GearSlot[] = ["weapon", "attachment", "light"];
const icons = {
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
function TideStage({ outfit, bench, slot }: { outfit: Outfit; bench: boolean; slot: GearSlot }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof import("./tide-viewer").mount> | null>(null);
  const [status, setStatus] = useState<"ready" | "loading" | "fallback">("loading");
  const [generation, retry] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [turn, setTurn] = useState(0);
  const [reset, setReset] = useState(0);
  const [cameraMode, setCameraMode] = useState(bench);
  // Keep the renderer and loaded models when moving between stations.
  if (cameraMode !== bench) {
    setCameraMode(bench);
    setZoom(1);
    setTurn(0);
  }
  const focus =
    zoom === 1 || bench ? 0.5 : slot === "helmet" || slot === "eyes" ? 0.799 : slot === "relic" ? 0.48 : 0.653;
  const pending = useRef({ outfit, bench, zoom, turn, reset, focus });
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
  const name = bench ? (outfit.weapon?.name ?? "Weapon bench") : bodyName(outfit);
  return (
    <div className="tide-stage" data-status={status} data-bench={bench}>
      <canvas
        key={generation}
        ref={canvas}
        tabIndex={0}
        aria-label={name + ". Drag or use left and right arrows to rotate."}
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
      {!bench && (outfit.frame || outfit.card || outfit.insignia) && (
        <div className="tide-record">
          {outfit.card && (
            <span className="tide-banner">
              <SupplyArt item={outfit.card} motion={false} />
            </span>
          )}
          <div className={outfit.frame ? "dzn-forged" : ""} style={outfit.frame ? gearStyle(outfit.frame) : {}}>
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
          <span className="tide-drag">{bench && !outfit.weapon ? "Select a weapon" : "Drag to rotate"}</span>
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
            <button aria-label="Zoom in" disabled={zoom >= 2.5} onClick={() => setZoom((n) => Math.min(2.5, n + 0.5))}>
              <ZoomIn />
            </button>
            <button aria-label="Reset camera" onClick={centre}>
              <Focus />
            </button>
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
  value,
  busy,
  dirty,
  published,
  update,
  save,
  onCrates,
  demo = false,
}: EditorProps) {
  const [slot, select] = useState<GearSlot>("character");
  const [assembly, setAssembly] = useState<Survivor<string> | null>(null);
  const [undo, setUndo] = useState<{ prior?: Survivor<string> }>();
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<VaultCatalogItem | null>(null);
  const inventory = new Map(items.map((item) => [item.id, item.catalog]));
  const model = alignSlots(value ?? starter(), inventory);
  const bench = !!assembly;
  const actual = assembly ?? model;
  const outfit = projectSurvivor(actual, inventory);
  const shown = preview ? { ...outfit, [slot]: preview } : outfit;
  if (!hasMounts(shown.weapon)) {
    shown.attachment = null;
    shown.light = null;
  }
  const options = items.filter((it) => gearSlot(it.catalog) === slot);
  const owned = new Set(options.map((it) => it.catalog.id));
  const samples = supplies.filter((it) => gearSlot(it) === slot && !owned.has(it.id));
  const missing = gearSlots.filter((k) => actual[k] && !outfit[k]);
  const blocked = slot === "light" || slot === "attachment" ? !hasMounts(outfit.weapon) : false;
  const attached = [outfit.attachment, outfit.light].filter(Boolean).length;
  function choose(key: GearSlot) {
    select(key);
    setQuery("");
    setPreview(null);
  }
  function edit(next: Survivor<string>) {
    setPreview(null);
    if (assembly) setAssembly(next);
    else {
      setUndo({ prior: value });
      update(next);
    }
  }
  function change(id: string | null) {
    const next = { ...actual, [slot]: id };
    if (slot === "weapon" && !hasMounts(inventory.get(id ?? ""))) next.attachment = next.light = null;
    edit(next);
  }
  function exit(apply: boolean) {
    if (apply && assembly) {
      setUndo({ prior: value });
      update({ ...model, weapon: assembly.weapon, attachment: assembly.attachment, light: assembly.light });
    }
    setAssembly(null);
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
  const found = options.filter((it) => search(it.catalog.name));
  const slots = bench ? benchSlots : kit;
  const isNewWeapon =
    actual.weapon !== model.weapon || actual.attachment !== model.attachment || actual.light !== model.light;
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
              if (bench) exit(false);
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
          Crates
          <ArrowUpRight />
        </button>
      </header>
      <div className="tide-layout">
        <TideStage outfit={shown} bench={bench} slot={slot} />
        <div className="tide-loadout">
          <div className="tide-bar">
            <h3>{bench ? "Weapon build" : "Your loadout"}</h3>
            <small>{bench ? attached + " / 2 fitted" : gearSlots.filter((k) => outfit[k]).length + " equipped"}</small>
          </div>
          {!bench && (
            <button className="tide-primary" onClick={openBench}>
              <Tile item={outfit.weapon} slot="weapon" base={actual.base} />
              <span>
                <small>Weapon bench</small>
                <b>{outfit.weapon?.name ?? "Choose a weapon"}</b>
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
          <div className="tide-bar tide-picker">
            <h3>{labels[slot]}</h3>
            {actual[slot] && (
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
          {blocked ? (
            <p>
              {outfit.weapon ? "The hatchet has no mounts." : "Select a weapon first."}{" "}
              <button onClick={() => choose("weapon")}>Choose weapon</button>
            </p>
          ) : (
            <div className="tide-items" key={slot}>
              {slot === "character" &&
                (["ranger", "scout"] as const).map((base) => (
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
                  title={catalog.name + " · " + kindName(catalog)}
                  aria-pressed={!preview && actual[slot] === id}
                  onClick={() => change(id)}
                >
                  <Tile item={catalog} slot={slot} base={actual.base} />
                  <span>
                    <small>{editionArt(catalog.id) ? catalog.kind : kindName(catalog)}</small>
                    {catalog.name}
                  </span>
                </button>
              ))}
              {samples
                .filter((it) => search(it.name))
                .map((it) => (
                  <button
                    className="tide-locked"
                    key={it.id}
                    disabled={busy}
                    aria-label={"Preview locked " + it.name}
                    aria-pressed={preview?.id === it.id}
                    onClick={() => setPreview(preview?.id === it.id ? null : it)}
                  >
                    <Tile item={it} slot={slot} base={actual.base} />
                    <span>
                      <small>
                        <LockKeyhole />
                        Preview
                      </small>
                      {it.name}
                    </span>
                  </button>
                ))}
              {query && !found.length && !samples.some((it) => search(it.name)) && <p>No matches</p>}
            </div>
          )}
          <div className="tide-help" role="status">
            {preview ? (
              <>
                <LockKeyhole />
                Preview only · {supplyCaseFor(preview.id)?.name} crate{" "}
                <button onClick={() => setPreview(null)}>Close</button>
              </>
            ) : missing.length ? (
              <span>Remove or replace unavailable {missing.map((key) => labels[key]).join(", ")}.</span>
            ) : bench && gearFamily(outfit.weapon) === "rescue" ? (
              "The hatchet uses no attachments. Equipping it clears both mounts."
            ) : bench ? (
              "Choose a weapon, then fit an optic and a light."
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
            {bench ? (
              <>
                <button onClick={() => exit(false)}>
                  <ArrowLeft />
                  Cancel
                </button>
                <button
                  className="tide-save"
                  disabled={
                    busy || !!preview || (!actual.weapon && !isNewWeapon) || missing.some((k) => benchSlots.includes(k))
                  }
                  onClick={() => exit(true)}
                >
                  <Check />
                  {actual.weapon ? "Equip on survivor" : "Unlink weapon"}
                </button>
              </>
            ) : (
              <>
                <span>
                  {demo ? <Layers /> : published ? <Globe2 /> : <Shield />}
                  {demo ? "Demo kit" : published ? "Public showcase" : "Private showcase"}
                </span>
                {undo && dirty && (
                  <button
                    aria-label="Undo last change"
                    disabled={busy}
                    onClick={() => {
                      update(undo.prior);
                      setUndo(undefined);
                      setPreview(null);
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
                      setPreview(null);
                      update(undefined);
                    }}
                  >
                    Clear
                  </button>
                )}
                <button
                  className="tide-save"
                  disabled={busy || !!preview || missing.length > 0 || (!dirty && !!value)}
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
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
