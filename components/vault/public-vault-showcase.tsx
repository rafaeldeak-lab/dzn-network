"use client";

import { useEffect, useState } from "react";
import type { PublicVaultResponse, PublicVaultShowcase as PublicShowcaseData, VaultCatalogItem, VaultScope } from "@/lib/vault";
import { useCardRefresh } from "@/components/player/card-sync";
import { VaultInspector } from "./collectible-art";
import { VaultShowcaseDisplay } from "./vault-showcase-display";
import { useVaultMotion } from "./use-vault-motion";
import styles from "./vault-cabinet.module.css";

export function PublicVaultShowcase({ scope, subjectId, displayName, serverSlug, serverMode }: { serverSlug?: string; serverMode?: string; scope: VaultScope; subjectId: string; displayName: string }) {
  const [loaded, setLoaded] = useState<{ subject: string; showcase: PublicShowcaseData | null } | null>(null);
  const motion = useVaultMotion();
  const [inspected, setInspected] = useState<{ subject: string; item: VaultCatalogItem } | null>(null);
  const revision = useCardRefresh(scope === "player");
  const subject = `${scope}:${subjectId}`;

  useEffect(() => {
    const controller = new AbortController();
    const endpoint = scope === "player" ? `/api/public/players/${encodeURIComponent(subjectId)}/vault?card=style` : `/api/public/servers/${encodeURIComponent(subjectId)}/vault`;
    void fetch(endpoint, { credentials: "omit", cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? await response.json() as PublicVaultResponse : null)
      .then((payload) => { if (!controller.signal.aborted) setLoaded({ subject, showcase: payload?.ok ? payload.showcase : null }); })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ subject, showcase: null }); });
    return () => controller.abort();
  }, [scope, subjectId, subject, revision]);

  const showcase = loaded?.subject === subject ? loaded.showcase : null;
  if (!showcase || (!showcase.serverBackdrop && !showcase.card && !showcase.survivor && !showcase.slots.hero && !showcase.slots.scene && !showcase.slots.supporting.some(Boolean))) return null;

  return <section className={`${styles.publicShowcase} ${!motion ? styles.motionOff : ""}`} aria-label={`${displayName} collectible showcase`}>
    <div className={styles.publicHeading}>
      <div><p className={styles.eyebrow}>DZN Vault</p><h2>Collection showcase</h2></div>
    </div>
    <VaultShowcaseDisplay server={scope === "server" ? { slug: serverSlug, mode: serverMode } : undefined} showcase={showcase} displayName={displayName} scope={scope} motion={motion} onInspect={(item) => setInspected({ subject, item })} />
    <VaultInspector item={inspected?.subject === subject ? inspected.item : null} motion={motion} onClose={() => setInspected(null)} />
  </section>;
}
