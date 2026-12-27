"use client";

import { useEffect, useState } from "react";
import { fieldFromVault, type FieldDesign } from "@/lib/store-field-series";
import type { VaultCabinetResponse } from "@/lib/vault";
import { FieldBanner } from "./field-art";

// This is the buyer's own view. Never apply one account's cosmetics to a shared channel or tournament record.
export function EquippedBanner({ type, label }: {
  type: "chat_cosmetic_pack" | "group_branding_pack" | "event_presentation_theme";
  label: string;
}) {
  const [designs, setDesigns] = useState<FieldDesign[]>([]);
  useEffect(() => {
    let controller: AbortController | undefined;
    function refresh() {
      controller?.abort();
      const next = new AbortController();
      controller = next;
      setDesigns([]);
      if (document.hidden) return;
      void fetch("/api/player/vault", { cache: "no-store", credentials: "include", signal: next.signal })
        .then(async response => {
          if (!response.ok) return;
          const data: VaultCabinetResponse = await response.json();
          if (!data.ok || data.scope !== "player" || next.signal.aborted) return;
          const { hero, supporting } = data.showcase.slots;
          setDesigns([hero, ...supporting].flatMap(id => {
            const owned = data.items.find(item => item.source === "purchase" && item.id === id);
            const design = fieldFromVault(owned?.catalog.id);
            return design ? [design] : [];
          }));
        }).catch(() => undefined);
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => { controller?.abort(); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  const design = designs.find(item => item.type === type);
  return design ? <FieldBanner design={design} label={label} /> : null;
}
