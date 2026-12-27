import assert from "node:assert/strict";
import { countryCurrency, displayQuote, rateTable, readRates } from "../functions/_lib/display-currency";
import { onRequest } from "../functions/api/display-currency";
import type { PagesContext } from "../functions/_lib/types";

const now = Date.parse("2026-12-24T11:00:00Z");
const gbp = { currency: "GBP", rate: 1, asOf: null };
const row = (quote: string, rate: number, date = "2026-12-24") => ({ base: "EUR", date, quote, rate });
const rows = [row("GBP", .8), row("USD", 1.04, "2026-12-23"), row("JPY", 160)];
const table = readRates(rows, now);
for (const [country, currency] of Object.entries({
  US: "USD", GB: "GBP", GG: "GBP", IE: "EUR", DE: "EUR", BE: "EUR", BG: "EUR", HU: "HUF",
  BR: "BRL", CA: "CAD", AU: "AUD", IN: "INR", CN: "CNY", JP: "JPY", KW: "KWD", XX: "GBP", T1: "GBP",
})) assert.equal(countryCurrency(country), currency);
for (const region of [undefined, null, "USA", "__proto__", ["US"]]) assert.equal(countryCurrency(region), "GBP");
assert.deepEqual(displayQuote("USD", table, now), { currency: "USD", rate: 1.3, asOf: "2026-12-23" });
assert.equal(displayQuote("EUR", table, now).rate, 1.25);
assert.equal(displayQuote("JPY", table, now).rate, 200);
assert.deepEqual(displayQuote("CAD", table, now), gbp);
assert.deepEqual(displayQuote("USD", table, now + 7 * 86400000), gbp);
for (const bad of [null, {}, [], [rows[1]], [row("GBP", 0)], [row("GBP", NaN)]]) {
  assert.equal(readRates(bad, now), null);
}
for (const bad of [row("USD", -1), row("USD", Infinity), row("USD", 1, "2026-12-25"),
  row("USD", 1, "2026-12-01"), { ...rows[1], base: "GBP" }, { ...rows[1], date: ["2026-12-24"] }]) {
  assert.deepEqual(displayQuote("USD", readRates([rows[0], bad], now), now), gbp);
}

async function run() {
  const originalFetch = globalThis.fetch;
  const clock = Date.now;
  const pending: Promise<unknown>[] = [];
  const waitUntil = (task: Promise<unknown>) => { pending.push(task); };
  function request(country?: string, method = "GET") {
    return Object.assign(new Request("https://dzn.example/api/display-currency?currency=JPY", {
      method, headers: { cookie: "mock=private", "cf-ipcountry": "JP", "accept-language": "ja-JP" },
    }), { cf: { country } });
  }
  const handle = (country?: string, method?: string) => onRequest({
    request: request(country, method), waitUntil, params: {}, env: {} as PagesContext["env"], data: {},
    next: async () => { throw new Error("Unexpected next()"); },
  });
  let calls = 0;
  let key = "";
  let entry: Response | undefined;
  const cache = {
    async put(req: Request, value: Response) { key = req.url; entry = value; },
    async match(req: Request) { if (req.url === key) return entry?.clone(); },
  } as Cache;
  let outgoing: Request | undefined;
  try {
    Date.now = () => now;
    globalThis.fetch = async (url, init) => {
      calls++;
      outgoing = new Request(url, init);
      return Response.json(rows);
    };
    assert.equal((await handle("US", "POST")).status, 405);
    for (const country of ["GB", undefined, "XX"]) {
      assert.deepEqual(await (await handle(country)).json(), gbp);
    }
    assert.equal(calls, 0);
    const us = await handle("US");
    assert.match(us.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(await us.json(), displayQuote("USD", table, now));
    assert.equal(outgoing?.url, "https://api.frankfurter.dev/v2/rates");
    assert.equal(outgoing?.redirect, "manual", "Workers only support manual or follow");
    assert.deepEqual(Array.from(outgoing!.headers.keys()), []);
    const cached = await rateTable(request("US"), cache, waitUntil);
    assert.deepEqual(cached, table);
    await Promise.all(pending);
    assert.deepEqual(await rateTable(request("JP"), cache, waitUntil), table);
    assert.equal(calls, 2, "the edge cache shares the public table across countries");
    assert.ok(!key.includes("JPY"));
    Date.now = () => now + 7 * 3600000;
    globalThis.fetch = async () => Response.redirect("https://other.example/rates");
    assert.deepEqual(await (await handle("US")).json(), gbp);
    globalThis.fetch = async () => { throw new Error("offline"); };
    assert.deepEqual(await rateTable(request("JP"), cache, waitUntil), table);
    assert.deepEqual(await (await handle("US")).json(), gbp);
    await Promise.all(pending);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = clock;
  }
  console.log("Local pricing passed: trusted region, conversion, privacy, cache reuse, stale rates and GBP fallback.");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
