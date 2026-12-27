"use client";

import { useEffect, useState } from "react";

// D1 timestamps without an explicit zone are UTC. Never offer an expired
// challenge, even if the request remains open in a background tab.
export function useActiveProof(expiry?: string | null) {
  const [active, setActive] = useState<string>();
  useEffect(() => {
    if (!expiry) return;
    const until = Date.parse(expiry.includes("T") ? expiry : expiry.replace(" ", "T") + "Z");
    if (!Number.isFinite(until)) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const remaining = until - Date.now();
      setActive(remaining > 0 ? expiry : undefined);
      if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 1800000));
    };
    timer = setTimeout(check, 0);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [expiry]);
  return Boolean(expiry && active === expiry);
}
