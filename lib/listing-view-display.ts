const wholeNumber = new Intl.NumberFormat("en-GB");

function isViewTotal(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function preserveLifetimeListingViews(previous: unknown, incoming: unknown) {
  if (isViewTotal(previous)) return isViewTotal(incoming) ? Math.max(previous, incoming) : previous;
  return isViewTotal(incoming) ? incoming : null;
}

export function formatLifetimeListingViews(value: unknown) {
  return isViewTotal(value) ? wholeNumber.format(value) : "Unavailable";
}

/** Keep older cached responses from rolling the displayed count back across page visits. */
export function rememberLifetimeListingViews(serverId: string, incoming: unknown) {
  const current = preserveLifetimeListingViews(null, incoming);
  if (!serverId || typeof window === "undefined") return current;
  try {
    const key = `dzn.listing-views.v1.${serverId}`;
    const stored = window.sessionStorage.getItem(key);
    const highest = preserveLifetimeListingViews(stored === null ? null : Number(stored), current);
    if (highest !== null && String(highest) !== stored) window.sessionStorage.setItem(key, String(highest));
    return highest;
  } catch {
    // Storage can be disabled. The server ledger and mounted component still protect the displayed total.
    return current;
  }
}
