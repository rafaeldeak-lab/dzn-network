// ISO 3166 territories and their display currencies, checked against CLDR 49.
// Keep this on the edge. A quote is never an input to building a payment.
const currencyByCountry: Readonly<Record<string, string>> = {
  AC: "SHP", AD: "EUR", AE: "AED", AF: "AFN", AG: "XCD", AI: "XCD", AL: "ALL", AM: "AMD",
  AO: "AOA", AR: "ARS", AS: "USD", AT: "EUR", AU: "AUD", AW: "AWG", AX: "EUR", AZ: "AZN",
  BA: "BAM", BB: "BBD", BD: "BDT", BE: "EUR", BF: "XOF", BG: "EUR", BH: "BHD", BI: "BIF",
  BJ: "XOF", BL: "EUR", BM: "BMD", BN: "BND", BO: "BOB", BQ: "USD", BR: "BRL", BS: "BSD",
  BT: "BTN", BV: "NOK", BW: "BWP", BY: "BYN", BZ: "BZD", CA: "CAD", CC: "AUD", CD: "CDF",
  CF: "XAF", CG: "XAF", CH: "CHF", CI: "XOF", CK: "NZD", CL: "CLP", CM: "XAF", CN: "CNY",
  CO: "COP", CR: "CRC", CU: "CUP", CV: "CVE", CW: "XCG", CX: "AUD", CY: "EUR", CZ: "CZK",
  DE: "EUR", DG: "USD", DJ: "DJF", DK: "DKK", DM: "XCD", DO: "DOP", DZ: "DZD", EA: "EUR",
  EC: "USD", EE: "EUR", EG: "EGP", EH: "MAD", ER: "ERN", ES: "EUR", ET: "ETB", FI: "EUR",
  FJ: "FJD", FK: "FKP", FM: "USD", FO: "DKK", FR: "EUR", GA: "XAF", GB: "GBP", GD: "XCD",
  GE: "GEL", GF: "EUR", GG: "GBP", GH: "GHS", GI: "GIP", GL: "DKK", GM: "GMD", GN: "GNF",
  GP: "EUR", GQ: "XAF", GR: "EUR", GS: "GBP", GT: "GTQ", GU: "USD", GW: "XOF", GY: "GYD",
  HK: "HKD", HM: "AUD", HN: "HNL", HR: "EUR", HT: "HTG", HU: "HUF", IC: "EUR", ID: "IDR",
  IE: "EUR", IL: "ILS", IM: "GBP", IN: "INR", IO: "USD", IQ: "IQD", IR: "IRR", IS: "ISK",
  IT: "EUR", JE: "GBP", JM: "JMD", JO: "JOD", JP: "JPY", KE: "KES", KG: "KGS", KH: "KHR",
  KI: "AUD", KM: "KMF", KN: "XCD", KP: "KPW", KR: "KRW", KW: "KWD", KY: "KYD", KZ: "KZT",
  LA: "LAK", LB: "LBP", LC: "XCD", LI: "CHF", LK: "LKR", LR: "LRD", LS: "LSL", LT: "EUR",
  LU: "EUR", LV: "EUR", LY: "LYD", MA: "MAD", MC: "EUR", MD: "MDL", ME: "EUR", MF: "EUR",
  MG: "MGA", MH: "USD", MK: "MKD", ML: "XOF", MM: "MMK", MN: "MNT", MO: "MOP", MP: "USD",
  MQ: "EUR", MR: "MRU", MS: "XCD", MT: "EUR", MU: "MUR", MV: "MVR", MW: "MWK", MX: "MXN",
  MY: "MYR", MZ: "MZN", NA: "NAD", NC: "XPF", NE: "XOF", NF: "AUD", NG: "NGN", NI: "NIO",
  NL: "EUR", NO: "NOK", NP: "NPR", NR: "AUD", NU: "NZD", NZ: "NZD", OM: "OMR", PA: "PAB",
  PE: "PEN", PF: "XPF", PG: "PGK", PH: "PHP", PK: "PKR", PL: "PLN", PM: "EUR", PN: "NZD",
  PR: "USD", PS: "ILS", PT: "EUR", PW: "USD", PY: "PYG", QA: "QAR", RE: "EUR", RO: "RON",
  RS: "RSD", RU: "RUB", RW: "RWF", SA: "SAR", SB: "SBD", SC: "SCR", SD: "SDG", SE: "SEK",
  SG: "SGD", SH: "SHP", SI: "EUR", SJ: "NOK", SK: "EUR", SL: "SLE", SM: "EUR", SN: "XOF",
  SO: "SOS", SR: "SRD", SS: "SSP", ST: "STN", SV: "USD", SX: "XCG", SY: "SYP", SZ: "SZL",
  TA: "GBP", TC: "USD", TD: "XAF", TF: "EUR", TG: "XOF", TH: "THB", TJ: "TJS", TK: "NZD",
  TL: "USD", TM: "TMT", TN: "TND", TO: "TOP", TR: "TRY", TT: "TTD", TV: "AUD", TW: "TWD",
  TZ: "TZS", UA: "UAH", UG: "UGX", UM: "USD", US: "USD", UY: "UYU", UZ: "UZS", VA: "EUR",
  VC: "XCD", VE: "VES", VG: "USD", VI: "USD", VN: "VND", VU: "VUV", WF: "XPF", WS: "WST",
  XK: "EUR", YE: "YER", YT: "EUR", ZA: "ZAR", ZM: "ZMW", ZW: "ZWG",
};

export function countryCurrency(country: unknown) {
  return typeof country === "string" && /^[A-Z]{2}$/.test(country) ? currencyByCountry[country] ?? "GBP" : "GBP";
}

type Rate = { rate: number; asOf: string };
type Rates = Record<string, Rate>;
const DAY = 86_400_000;
const MAX_AGE = 7 * DAY;
const feed = "https://api.frankfurter.dev/v2/rates";

function recent(date: string, now: number) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const stamp = Date.parse(date);
  return stamp <= now && now - stamp <= MAX_AGE && new Date(stamp).toISOString().startsWith(date);
}

// Frankfurter publishes each reference rate against EUR. Use a single
// snapshot for both legs and label the quote with the older rate date.
export function readRates(rows: unknown, now: number): Rates | null {
  if (!Array.isArray(rows)) return null;
  const rates: Rates = {};
  for (const row of rows) {
    if (row?.base !== "EUR" || typeof row.quote !== "string" || !/^[A-Z]{3}$/.test(row.quote) ||
        !Number.isFinite(row.rate) || row.rate <= 0 || !recent(row.date, now)) continue;
    rates[row.quote] = { rate: row.rate, asOf: row.date };
  }
  if (!rates.GBP || rates.GBP.rate < .1 || rates.GBP.rate > 10) return null;
  rates.EUR = { rate: 1, asOf: rates.GBP.asOf };
  return rates;
}

export function displayQuote(currency: string, rates: Rates | null, now: number) {
  const base = rates?.GBP;
  const quote = rates?.[currency];
  if (currency !== "GBP" && base && quote && recent(base.asOf, now) && recent(quote.asOf, now)) {
    const rate = quote.rate / base.rate;
    if (Number.isFinite(rate) && rate > 0 && rate < 1e9) {
      return { currency, rate, asOf: base.asOf < quote.asOf ? base.asOf : quote.asOf };
    }
  }
  return { currency: "GBP", rate: 1, asOf: null };
}

type RateCache = { refreshAfter: number; rates: Rates | null };

// Only the public rate table is shared between requests. Do not forward
// cookies, country, referrer, user IP headers or order data to the source.
export async function rateTable(request: Request, cache: Cache | undefined, waitUntil: (task: Promise<unknown>) => void) {
  const key = new Request(new URL("/api/display-currency?cache=eur-reference-v1", request.url));
  const now = Date.now();
  let cached: RateCache | undefined;
  try {
    const hit = await cache?.match(key);
    if (hit) cached = await hit.json() as RateCache;
  } catch { /* Cache access can be unavailable in local development. */ }
  if (cached && cached.refreshAfter > now) return cached.rates;

  let fresh: Rates | null = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    // Cloudflare Workers support manual redirects. A 3xx fails the ok check.
    const response = await fetch(feed, { signal: controller.signal, redirect: "manual" });
    if (response.ok) fresh = readRates(await response.json(), now);
  } catch { /* Retain recent quotes on timeouts and service failures. */ }
  finally { clearTimeout(timer); }

  const rates = fresh ?? cached?.rates ?? null;
  if (cache) {
    const entry: RateCache = { rates, refreshAfter: now + (fresh ? 6 * 3600_000 : 300_000) };
    const stored = new Response(JSON.stringify(entry), {
      headers: { "content-type": "application/json", "cache-control": "public, max-age=604800" },
    });
    waitUntil(cache.put(key, stored).catch(() => undefined));
  }
  return rates;
}
