"use client";

import { ArtMotion } from "@/components/vault/art-motion";
import Image from "next/image";
import { Maximize2, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { fieldDesign, fieldTypes, firstEditionArt, type CardArt, type FieldDesign } from "@/lib/store-field-series";
import { supporterCardArtworkUrl } from "@/lib/vault";

// Draw over the original art at a bounded resolution. Keep the frame and type stationary.
function paint(ctx: CanvasRenderingContext2D, d: CardArt, time: number) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const frost = d.weather === "frost", rain = d.weather === "storm";
  const fire = d.weather === "ember" || d.weather === "gold";
  const frac = (n: number) => n - Math.floor(n);
  const tint = frost ? "#ceecff" : d.colour;
  ctx.clearRect(0, 0, w, h);
  const glow = (x: number, y: number, r: number, alpha: number, colour = tint) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, colour);
    g.addColorStop(1, colour + "00");
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  };
  const pulse = (1 + Math.sin(time * 1.7)) / 2;
  const eyeX = w * d.x / 100, eyeY = h * d.y / 100;
  if (d.weather !== "forest") {
    glow(eyeX, eyeY, .083 * w, .18 + .34 * pulse);
    glow(eyeX, eyeY, .024 * w, .52 * pulse, "#ffffff");
  }
  if (rain) {
    const fork = Math.exp(-6 * (time % 5.8));
    glow(w * .82, h * .31, w * .39, fork * .84, "#ffafec");
  }
  if (d.key.endsWith("emberwolf")) glow(w * .977, h * .565, .19 * w, .25 + .54 * Math.pow(Math.sin(time * 4), 8), "#ffad32");
  if (d.weather === "signal") {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = tint;
    for (let i = 0; i < 3; i++) {
      const f = frac(time * .24 + i / 3);
      ctx.globalAlpha = .36 * (1 - f);
      ctx.beginPath();
      ctx.ellipse(.597 * w, .84 * h, .43 * w * f, .048 * h * f, 0, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  // Breath, cold air and smoke rise in overlapping eddies of different ages.
  for (let i = 0; i < 12; i++) {
    const f = frac(i * .417 + time * (.12 + .008 * (i % 4)));
    const breath = frost && i < 5;
    const x = breath ? eyeX + f * w * .23 : w * (.33 + (i % 2) * .52 + .09 * Math.sin(time * .84 + i));
    const y = breath ? eyeY + h * (.07 - f * .09) : h * (.9 - f * .57);
    glow(x, y, w * (breath ? .04 + .14 * f : .13 + .24 * f), Math.sin(f * Math.PI) * (breath ? .2 * pulse : .1));
  }
  for (let i = 1; i <= (rain || frost ? 82 : 46); i++) {
    const size = frac(i * .618);
    const f = frac(i * .371 + time * (rain ? 1.1 : .1 + size * .17));
    const x = w * (.1 + .96 * frac(i * .757) + (rain ? -.24 * f : .062 * Math.sin(time + i * 5 + f * 6)));
    const y = h * (rain || frost ? f : 1 - f);
    ctx.globalAlpha = Math.sin(f * Math.PI) * (.36 + .54 * size);
    ctx.fillStyle = i % 4 ? tint : "#ffffff";
    ctx.beginPath();
    ctx.ellipse(x, y, .48 + size * (rain ? .4 : 1.45), rain ? 9 : fire ? 1.4 + size * 2.3 : 1 + size, rain ? .34 : Math.sin(time + i), 0, 2 * Math.PI);
    ctx.fill();
  }
}

export function useArtPlayback(ref: React.RefObject<HTMLElement | null>, motion: boolean) {
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || !motion) return;
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    const sync = () => setPlaying(visible && !media.matches && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(node);
    media.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [motion, ref]);
  return motion && playing;
}

export function FieldArt({ design, motion = true, preview = false, onVideo }: {
  design: CardArt; motion?: boolean; preview?: boolean; onVideo?: (video: HTMLVideoElement | null) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useArtPlayback(canvas, motion);
  const [failed, setFailed] = useState<string>();
  const film = preview ? design.previewVideo : design.video;
  const video = active && failed !== film && film;
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !active || video) return;
    let frame = 0, last = -100;
    const tick = (now: number) => {
      if (now - last >= 1000 / 25) { paint(ctx, design, now / 1000); last = now; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height); };
  }, [active, design, video]);
  return <span className="dzn-field-art" style={{ "--ratio": design.aspect, "--tint": design.colour } as CSSProperties}>
    <Image src={design.image} alt={design.name} unoptimized fill className="object-contain" />
    {video ? <video ref={onVideo} key={video} muted playsInline loop autoPlay poster={design.image} src={video} onError={() => setFailed(video)} aria-hidden="true" /> : null}
    <canvas aria-hidden="true" ref={canvas} width={Math.round(design.aspect * 600)} height={600} />
  </span>;
}

// The store thumbnail and its banner share one decoder. Copy just the visible
// strip of the current frame, including the operator's eyes, at banner resolution.
function BannerStrip({ source, focal }: { source: HTMLVideoElement; focal: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const visible = useArtPlayback(ref, true);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!visible || !canvas || !ctx) return;
    const supportsFrames = typeof source.requestVideoFrameCallback === "function";
    let frame = 0;
    function paintStrip() {
      if (!canvas || !ctx) return;
      if (source.readyState >= 2 && source.videoWidth) {
        const h = Math.min(source.videoHeight, source.videoWidth * canvas.height / canvas.width);
        const y = Math.max(0, Math.min(source.videoHeight - h, source.videoHeight * focal / 100 - h / 2));
        ctx.drawImage(source, 0, y, source.videoWidth, h, 0, 0, canvas.width, canvas.height);
        if (!canvas.hasAttribute("data-drawn")) canvas.setAttribute("data-drawn", "");
      }
    }
    function draw() {
      paintStrip();
      frame = supportsFrames ? source.requestVideoFrameCallback(draw) : requestAnimationFrame(draw);
    }
    const resize = new ResizeObserver(() => {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * 2));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * 2));
      paintStrip();
    });
    source.addEventListener("loadeddata", paintStrip);
    resize.observe(canvas);
    draw();
    return () => {
      resize.disconnect();
      source.removeEventListener("loadeddata", paintStrip);
      if (supportsFrames) source.cancelVideoFrameCallback(frame);
      else cancelAnimationFrame(frame);
    };
  }, [source, focal, visible]);
  return <canvas ref={ref} className="dzn-event-strip" aria-hidden="true" />;
}

export function FieldBanner({ design, label, motion = true, source }: {
  design: FieldDesign; label: string; motion?: boolean; source?: HTMLVideoElement | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const film = design.video;
  const active = useArtPlayback(ref, motion && source === undefined);
  const [failed, setFailed] = useState<string>();
  return <div ref={ref} className="dzn-field-banner" data-motion={motion} style={{ "--tint": design.colour, "--portrait": `url("${design.image}")`,
    "--focal": design.y + "%" } as CSSProperties}>
    {motion && failed === film && <ArtMotion scene={design.weather}/>}
    {motion && source && <BannerStrip source={source} focal={design.y} />}
    {active && failed !== film && <video className="dzn-event-strip" key={film}
      muted autoPlay playsInline loop poster={design.image} src={film} onError={() => setFailed(film)} aria-hidden="true" />}
    <div><small>{design.edition}</small><strong>{label}</strong></div>
  </div>;
}

export function ProductPreview({ productKey, name }: { productKey: string; name: string }) {
  const [source, setSource] = useState<HTMLVideoElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const design = fieldDesign(productKey);
  const portrait = productKey === firstEditionArt.key ? firstEditionArt : design;
  const artwork = supporterCardArtworkUrl(productKey);
  if (!artwork) return <div className="grid min-h-36 place-items-center rounded-lg border border-dashed border-white/15 p-4 text-center text-sm text-zinc-400">No artwork linked to this key. Choose a design to preview it.</div>;
  const art = (moving: boolean, preview = false) => portrait ?
    <FieldArt design={portrait} motion={moving} preview={preview} onVideo={preview && design && design.type !== "supporter_pack" ? setSource : undefined} /> :
    <Image src={artwork} width={1024} height={1536} alt={name + " artwork"} unoptimized className="h-full w-full object-contain" />;
  const sample = design && ({
    chat_cosmetic_pack: "# General", group_branding_pack: "Your squad", calling_card_pack: "Your callsign",
    event_presentation_theme: "Competition Centre", profile_theme: "Your showcase", supporter_pack: "",
  })[design.type];
  return <div className="dzn-field-preview" style={{ "--tint": portrait?.colour ?? "#bc8fff" } as CSSProperties}>
    <div className="dzn-field-stage">
      {art(!expanded, true)}
      <div className="dzn-art-tools"><button type="button" aria-label={"Enlarge " + name} onClick={() => { setExpanded(true); dialog.current?.showModal(); }}><Maximize2 /></button></div>
    </div>
    {design && sample ? <FieldBanner design={design} label={sample} motion={!expanded} source={source} /> : null}
    <dialog className="dzn-art-dialog" ref={dialog} onClose={() => setExpanded(false)} aria-label={name}>
      {expanded && <><div className="dzn-field-stage">{art(true)}</div>
        <div className="dzn-art-tools"><button type="button" aria-label="Close preview" onClick={() => dialog.current?.close()}><X /></button></div>
        <p className="mt-3 text-center text-sm font-bold">{name}{design && " · " + fieldTypes[design.type].title}</p></>}
    </dialog>
  </div>;
}
