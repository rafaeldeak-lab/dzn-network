"use client";

import { Maximize2, X } from "lucide-react";
import { useRef, useState, type CSSProperties, type ReactNode } from "react";

export type ArtStyle = CSSProperties & {
  "--tone": string;
  "--cutout"?: string;
  "--scene"?: string;
};

type ArtworkProps = {
  title: string;
  detail: ReactNode;
  label: string;
  children: ReactNode;
  renderMotion?: (expanded: boolean) => ReactNode;
  onOpenChange?: (open: boolean) => void;
  style: ArtStyle;
  effect: string;
  layout?: "badge" | "frame" | "landscape" | "profile";
};

// Reuse the same layers in the inspector. Only mount the second copy while open.
export function ArtworkPreview({ title, detail, label, children, style, effect, layout = "badge", renderMotion, onOpenChange }: ArtworkProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const stage = (expanded: boolean) => (
    <span className="dzn-art-stage" data-layout={layout} data-effect={effect} aria-hidden="true">
      {!renderMotion && <span className="dzn-art-aura" />}
      {!renderMotion && <span className="dzn-art-orbit" />}
      {children}
      {renderMotion ? renderMotion(expanded) : <span className="dzn-art-particles"><i /><i /><i /><i /><i /><i /></span>}
    </span>
  );

  return (
    <div className="dzn-art" style={style}>
      <button type="button" className="dzn-art-trigger" aria-haspopup="dialog" aria-label={`Inspect ${title}`}
        onClick={() => { dialog.current?.showModal(); setOpen(true); onOpenChange?.(true); }}>
        {stage(false)}
        <Maximize2 className="dzn-art-expand" aria-hidden="true" />
      </button>
      <dialog ref={dialog} className="dzn-art-dialog" aria-label={title} onClose={() => { setOpen(false); onOpenChange?.(false); }}>
        <div className="dzn-art-toolbar">
          <span>{label}</span>
          <button type="button" onClick={() => dialog.current?.close()}><X size={16} aria-hidden="true" />Close</button>
        </div>
        {open ? stage(true) : null}
        <div className="dzn-art-caption"><h3>{title}</h3><p>{detail}</p></div>
      </dialog>
    </div>
  );
}
