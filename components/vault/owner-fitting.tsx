"use client";

import { useState } from "react";
import { fittingKit, fittingSamples } from "@/lib/fitting-room";
import { supplyCases, type SupplyCase } from "@/lib/vault-supplies";
import type { Survivor } from "@/lib/survivor";
import { SurvivorEditor } from "./survivor";
import { TestCrates } from "./test-crates";
import styles from "./vault-cabinet.module.css";

// Keep the testing draft local to this tab. It has no reference to the real
// showcase draft, account inventory or save handler.
export function OwnerFitting({ onExit, onCrates, crates }: { onExit: () => void; onCrates: (open: boolean) => void; crates: boolean }) {
  const [samples] = useState(fittingSamples);
  const [kit, setKit] = useState<Survivor<string> | undefined>(() => fittingKit("whiteout"));
  const [revision, setRevision] = useState(0);
  function load(id: SupplyCase["id"]) {
    setKit(fittingKit(id));
    // Discard an open bench assembly and undo history when replacing the kit.
    setRevision(value => value + 1);
  }
  if (crates) return <TestCrates onBack={() => onCrates(false)}
    onFit={outfit => { setKit(outfit); onCrates(false); }} />;
  return <>
    <div className={styles.sectionHeading}>
      <div>
        <h2>Owner preview · {samples.length.toLocaleString("en-GB")} items</h2>
        <p>Load a kit or pick any piece. Test changes stay private and reset when you leave.</p>
      </div>
      <div className={styles.actions} role="group" aria-label="Load a test kit">
        {supplyCases.map(box => <button type="button" key={box.id} className={styles.button}
          style={{ color: box.tone }} onClick={() => load(box.id)}>{box.name}</button>)}
      </div>
    </div>
    <SurvivorEditor key={revision} items={samples} value={kit} published={false} dirty busy={false}
      update={setKit} exitTest={onExit} save={onExit} onCrates={() => onCrates(true)} />
  </>;
}
