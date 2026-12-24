"use client";

import { useEffect, useState } from "react";

// Invalidate cached views only. Each tab re-reads with its own permissions.
const channel = "dzn-showcase-saved";

export function notifyCardSaved() {
  try {
    const bus = new BroadcastChannel(channel);
    bus.postMessage("saved");
    bus.close();
  } catch { /* Restricted browsers refresh on return instead. */ }
}

export function useCardRefresh(enabled = true) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setRevision(n => n + 1);
    const onReturn = () => { if (document.visibilityState === "visible") refresh(); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
    let bus: BroadcastChannel | undefined;
    try {
      bus = new BroadcastChannel(channel);
      bus.onmessage = refresh;
    } catch { /* Page lifecycle events remain available. */ }
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      bus?.close();
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [enabled]);
  return revision;
}
