"use client";

import { Check, Layers3 } from "lucide-react";
import { ServerScene } from "@/components/servers/server-scene";
import { sceneMode, sceneNames, type ModeScene, type PublicServerScene } from "@/lib/server-scenes";
import { serverModeLabel } from "@/lib/server-modes";
import type { PublicVaultShowcase, VaultOwnedItem, VaultSlots } from "@/lib/vault";
import { ownedShowcaseProjection } from "./vault-state";
import styles from "./server-background.module.css";

type Server = { slug?: string | null; mode?: string | null };
type Choice = Pick<PublicServerScene, "choice" | "featured">;

function selection(showcase: PublicVaultShowcase): Choice {
  return {
    choice: showcase.slots.scene?.id === "nebula-chamber" ? "nebula" : showcase.serverBackdrop,
    featured: showcase.slots.hero?.id === "citadel-core-foundation" ? "citadel" : undefined,
  };
}

export function VaultBackdrop({ server, showcase }: { server: Server; showcase: PublicVaultShowcase }) {
  return <span className={styles.backdrop}>
    <ServerScene {...server} surface="vault" draft={selection(showcase)} />
  </span>;
}

export function ServerBackgroundPicker({ server, items, slots, change, disabled }: {
  server: Server; items: VaultOwnedItem[]; slots: VaultSlots; disabled: boolean; change: (next: VaultSlots) => void;
}) {
  const selected = selection(ownedShowcaseProjection(items, slots));
  const names = sceneNames[sceneMode(server.mode)];
  const nebula = items.find(item => item.catalog.id === "nebula-chamber" && item.catalog.kind === "scene");
  const options: { choice?: ModeScene | "nebula"; title: string; detail: string }[] = [
    { title: "Automatic", detail: "Banner, theme or mode" },
    { choice: "action", title: names.action, detail: "Action" },
    { choice: "landscape", title: names.landscape, detail: "Landscape" },
  ];
  if (nebula) options.push({ choice: "nebula", title: nebula.catalog.name, detail: "Owned scene" });
  function choose(choice?: Choice["choice"]) {
    const next = { ...slots, scene: choice === "nebula" && nebula ? nebula.id : null };
    delete next.serverBackdrop;
    if (choice === "action" || choice === "landscape") next.serverBackdrop = choice;
    change(next);
  }
  return <fieldset className={styles.picker} disabled={disabled}>
    <legend>Server background</legend>
    <p>{serverModeLabel(server.mode, "Community")} · Action and landscape scenes follow this server’s game mode.</p>
    <div className={styles.grid}>{options.map(option => {
      const pressed = option.choice === selected.choice && (!slots.scene || Boolean(selected.choice));
      return <button key={option.title} type="button" aria-pressed={pressed} onClick={() => choose(option.choice)}>
        {option.choice ? <ServerScene {...server} surface="tile" draft={{ choice: option.choice }} />
          : <span className={styles.auto}><Layers3 size={36} aria-hidden /></span>}
        {pressed && <Check size={18} aria-hidden />}
        <span><small>{option.detail}</small>{option.title}</span>
      </button>;
    })}</div>
    <p>Save with “Make this showcase public” ticked to use this look on server cards, rankings and your profile. Automatic uses your public banner first, then your saved theme, then the mode artwork.</p>
  </fieldset>;
}
