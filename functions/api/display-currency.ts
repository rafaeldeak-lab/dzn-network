import { countryCurrency, displayQuote, rateTable } from "../_lib/display-currency";
import { json, methodNotAllowed } from "../_lib/http";
import type { PagesFunction } from "../_lib/types";

export const onRequest: PagesFunction = async ({ request, waitUntil }) => {
  if (request.method !== "GET") return methodNotAllowed();
  const { cf } = request as Request & { cf?: { country?: string } };
  const currency = countryCurrency(cf?.country);
  if (currency === "GBP") return json(displayQuote(currency, null, Date.now()));
  let cache: Cache | undefined;
  try { cache = await globalThis.caches?.open("dzn-public-fx-v1"); } catch { /* Optional edge cache. */ }
  const rates = await rateTable(request, cache, waitUntil);
  return json(displayQuote(currency, rates, Date.now()), { headers: { "cache-control": "private, no-store" } });
};
