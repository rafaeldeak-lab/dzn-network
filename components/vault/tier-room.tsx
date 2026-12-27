"use client";
import { prepareReveal, RewardReveal } from "./reward-reveal";

import { useLocalPrices } from "../billing/local-price";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft, ChevronRight, PackageOpen, History, Scan, ShoppingBag } from "lucide-react";
import { crateReview, crateTiers, editionFor, fixedContents, tierFor, tierPool, type CrateReceipt, type CrateTier } from "@/lib/crate-editions";
import type { VaultCabinetResponse, VaultCatalogItem } from "@/lib/vault";
import { SupplyArt } from "./supply-art";

type Offer = { product_key: string; publication_id: string; unit_amount_minor: number };
type Props = {
  data: VaultCabinetResponse; initial: number; motion: boolean; onBack: () => void;
  onRefresh: () => Promise<void>; onInspect: (item: VaultCatalogItem) => void;
};

function art(tier: CrateTier) {
  return { "--case": tier.colour, "--chest": `url("/vault/caches/${tier.art}-v1.png")` } as CSSProperties;
}

function EditionList({ items, preview, motion, onInspect, tier }: Pick<Props, "motion" | "onInspect"> & {
  items: string[]; preview?: boolean; tier: CrateTier;
}) {
  return <div className="case-won" data-count={items.length} role="group" aria-label={preview ? "Included editions" : "Delivered editions"}>
    {items.map((id,i) => {
      const item = editionFor(id)!;
      return <button key={id} onClick={() => onInspect(item)} style={{ "--delay": i * (preview ? .08 : .35) + "s", "--rarity": tier.colour } as CSSProperties}>
        <small>{i === 3 ? "Bonus" : preview ? "Included" : item.kind}</small><span className="case-visual"><SupplyArt motion={motion} item={item}/></span>
        <strong>{item.name}</strong>
      </button>;
    })}
  </div>;
}

export function TierRoom({ data, initial, motion, onBack, onRefresh, onInspect }: Props) {
  const prices = useLocalPrices();
  const money = (tier: CrateTier) => prices.compact(tier.price);
  const [tier, setTier] = useState<CrateTier>(crateTiers[initial]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [mode, setMode] = useState<"loading" | "live" | "fixed" | "test" | "restricted" | "paused">("loading");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [opening, setOpening] = useState(false);
  const [shown, setShown] = useState<CrateReceipt>();
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [returnOrder, setReturnOrder] = useState("");
  const [opened, setOpened] = useState<string[]>([]);
  const stage = useRef<HTMLDivElement>(null);
  const sent = useRef(false);
  const receipts = data.paidCrates ?? [];
  const paid = receipts.filter(row => row.key === tier.key);
  const current = receipts.find(entry => entry.id === returnOrder);
  const latest = current?.key === tier.key ? current : paid.at(-1);
  const pool = tierPool(tier);
  const owned = new Set(data.items.map(item => item.catalog.id));
  const drawn = new Set(data.drawnEditions ?? []);
  const remaining = pool.filter(item => !owned.has(item.id) && !drawn.has(item.id)).map(item => item.id);
  const available = remaining.length;
  // The draw pool includes unowned editions. Build the gallery only from active grants.
  const sealed = current && (!opened.includes(current.id) || opening) ? current.items : [];
  const unlocked = data.items.filter(({ catalog }) => catalog.id.startsWith(tier.key + "-") && !sealed.includes(catalog.id))
    .sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt)).map(item => item.catalog);
  const visible = unlocked.filter(item => (!filter || item.kind === filter)
    && (item.name + " " + item.edition).toLowerCase().includes(query.trim().toLowerCase()));
  const live = mode === "live" || mode === "fixed";
  const fixed = mode === "fixed";
  const offer = (live || mode === "test") && data.purchaseSource === "ready" && data.drawnEditions && data.deliveredCrates
    && (!fixed || data.fixedMythics !== undefined)
    && offers.find(item => item.product_key === tier.key && item.unit_amount_minor === tier.price);
  const selected = shown && paid.find(entry => entry.id === shown.id);
  const delivered = data.deliveredCrates?.[tier.key] ?? paid.length;
  const contents = fixed ? fixedContents(tier, remaining, data.fixedMythics ?? 0) : undefined;
  const review = crateReview(tier, available, contents);
  const exhausted = delivered >= tier.cap || !review;

  useEffect(() => {
    const controller = new AbortController();
    const returned = new URLSearchParams(window.location.search).get("drop");
    const frame = requestAnimationFrame(() => {
      if (!returned) return;
      setReturnOrder(returned);
      const entry = data.paidCrates?.find(row => row.id === returned);
      if (entry) setTier(tierFor(entry.key)!);
    });
    void fetch("/api/store/catalog", { signal: controller.signal, cache: "no-store" })
      .then(response => response.ok ? response.json() : null)
      .then(payload => {
        if (controller.signal.aborted) return;
        setMode(payload?.checkoutEnabled && ["live", "fixed", "test", "restricted"].includes(payload.crateMode) ? payload.crateMode : "paused");
        setOffers(payload?.crateOffers ?? []);
      })
      .catch(() => { if (!controller.signal.aborted) setMode("paused"); });
    return () => { cancelAnimationFrame(frame); controller.abort(); };
  }, [data.paidCrates]);

  useEffect(() => {
    if (!opening) return;
    prepareReveal();
    const timer = setTimeout(() => setOpening(false), motion ? 2480 : 0);
    return () => clearTimeout(timer);
  }, [opening, motion]);

  function choose(next: CrateTier) {
    setTier(next); setShown(undefined); setQuery(""); setFilter(""); setNotice("");
  }
  function reveal(entry: CrateReceipt) {
    setOpened(list => list.includes(entry.id) ? list : [...list, entry.id]);
    setTier(tierFor(entry.key)!); setShown(entry); setOpening(motion);
    stage.current?.scrollIntoView({ block: "nearest" });
  }
  async function buy() {
    if (!offer || !review || sent.current || data.scope !== "player" || exhausted) return;
    sent.current = true; setChecking(true); setNotice("");
    const key = "dzn-case-retry:" + offer.publication_id;
    try {
      const priorOrder = sessionStorage.getItem(key + ":order");
      if (priorOrder && paid.some(entry => entry.id === priorOrder)) {
        sessionStorage.removeItem(key);
        sessionStorage.removeItem(key + ":order");
      }
      const retry = sessionStorage.getItem(key) ?? crypto.randomUUID();
      sessionStorage.setItem(key, retry);
      const response = await fetch("/api/store/orders", { method: "POST", credentials: "include", cache: "no-store",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ publicationId: offer.publication_id,
          requestKey: retry, crateOffer: review.consent }) });
      const result = await response.json();
      if (result.error === "ORDER_EXPIRED" || result.error === "ORDER_CONSENT_RESTART_REQUIRED") sessionStorage.removeItem(key);
      if (["CRATE_REVIEW_REQUIRED", "CRATE_REGION", "ORDER_CONSENT_RESTART_REQUIRED"].includes(result.error)) {
        await onRefresh();
      }
      if (!response.ok || !result.checkout?.url) throw new Error(result.message ?? "Checkout is currently unavailable.");
      const url = new URL(result.checkout.url);
      if (url.origin !== "https://checkout.stripe.com") throw new Error("Unable to verify checkout.");
      if (result.order?.id) sessionStorage.setItem(key + ":order", result.order.id);
      window.location.assign(url.href);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not confirm checkout. Retry this order.");
      sent.current = false; setChecking(false);
    }
  }

  return <section id="crates" className="dzn-crates" style={art(tier)} data-motion={motion} data-stage={opening ? "opening" : selected ? "revealed" : "browse"}>
    <div className="case-toolbar">
      <div><small>{fixed ? "FIXED CONTENTS" : mode === "live" || mode === "test" ? "RANDOM COSMETICS" : "DZN SUPPLY"}</small><h2>Supply crates</h2></div>
      <button disabled={opening} onClick={onBack}><ArrowLeft size={15}/>Daily crates</button>
    </div>
    {returnOrder && !current && <div className="case-policy">Waiting for a verified receipt. You can check again without paying twice.
      <button onClick={() => void onRefresh()}>Check order</button></div>}
    <div className="case-bay">
      <div className="case-shelf tier-shelf">
        <div className="case-line"><strong>Choose a tier</strong><small>{prices.currency}</small></div>
        {crateTiers.map(option => <button key={option.id} aria-pressed={tier.id === option.id} style={art(option)}
          disabled={opening || checking} onClick={() => choose(option)}>
          <span className="tier-case" /><span><small>{option.id !== "mythic" ? "3 rewards" : fixed ? "3 or 4 · fixed" :
            mode === "live" || mode === "test" ? "3 + 50% chance of 1" : "3 or 4 rewards"}</small>
            <strong>{option.name} · {money(option)}</strong></span><ChevronRight size={14}/></button>)}
      </div>
      <div className="case-stage tier-stage" ref={stage} aria-live="polite">
        <div className="case-line"><small>{offer && review && !contents && !selected && !opening
          ? tier.id === "mythic" ? "3 random · 50% chance of +1" : "3 random editions"
          : contents ? "Fixed contents" : "DZN / Supply"}</small><small>{tier.name}</small></div>
        {selected && !opening ? <>
          <RewardReveal key={selected.id} motion={motion} onInspect={onInspect}
            items={selected.items.flatMap(id => data.items.find(({ catalog }) => catalog.id === id)?.catalog ?? [])} />
          <div className="case-actions">
            <button className="case-primary" onClick={() => choose(tier)}>Back to crates</button></div>
        </> : <>
          <div className="dzn-case-model tier-model" aria-hidden="true">
            <div className="dzn-case-scan"/>
            <div className="dzn-case-body"><span className="tier-case case-base"/><span className="case-light"/><span className="tier-case case-lid"/></div>
            {opening && Array.from({length:48}, (_,i) => <i key={i} style={{ "--dx": Math.cos(i*2.4)*(80+i*4)+"px","--dy": Math.sin(i*2.4)*(80+i*4)-40+"px","--lag": i*6+"ms" } as CSSProperties}/>)}
          </div>
          <h3>{opening ? "Opening " + tier.name : tier.name + " crate · " + money(tier)}</h3>
          {!opening && !exhausted && review && offer && contents &&
            <EditionList items={contents} preview motion={motion} onInspect={onInspect} tier={tier}/>}
          {!opening && !exhausted && review && offer && <div className="tier-odds">
            <div>{contents ? <span><b>{contents.length}</b> included</span> : <span><b>{review.odds}%</b> per edition</span>}
              <span><b>{delivered} / {tier.cap}</b> crates delivered</span></div>
          </div>}
          {!opening && <>
              <div className="case-actions">
                {latest && <button onClick={() => reveal(latest)}>
                  <PackageOpen size={15}/>{opened.includes(latest.id) ? "View latest rewards" : "Open purchased crate"}</button>}
                {data.scope !== "player" ? <a className="tier-link" href="/player/cabinet#crates">Go to Player Vault for purchases</a>
                  : exhausted ? <p>Purchase limit reached for this series.</p>
                  : returnOrder && !current ? null : offer && review ?
                    <button type="button" className="case-primary" disabled={checking} onClick={() => void buy()}>
                      <ShoppingBag size={16} aria-hidden="true" />
                      {checking ? "Opening checkout…" : (live ? "Buy with Stripe · " : "Test checkout · ") + "£" + tier.price / 100}
                      <ChevronRight size={16} aria-hidden="true" />
                    </button> : <small>{mode === "restricted" ? "Paid crates are unavailable for this location." :
                    mode === "loading" ? "Checking availability…" : "Preview · Checkout unavailable"}</small>}
              </div>
              {notice && <p role="alert">{notice}</p>}
            </>}
        </>}
      </div>
    </div>
    {paid.length > 0 && <div className="case-history">{paid.map((row,i) => <button key={row.id} disabled={opening} onClick={() => reveal(row)}><History size={14}/>{tier.name} #{i+1} · {row.date.slice(0,10)}</button>)}</div>}
    <div className="tier-filter"><h3>Your {tier.name} rewards</h3>
      {unlocked.length > 0 && <>
        <input type="search" aria-label="Search unlocked rewards" placeholder="Search unlocked rewards" value={query} onChange={e => setQuery(e.target.value)}/>
        <select aria-label="Reward category" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All categories</option>
          {Array.from(new Set(unlocked.map(item => item.kind))).sort().map(kind =>
            <option key={kind} value={kind}>{kind === "card" ? "Calling cards" : kind}</option>)}
        </select>
      </>}
    </div>
    {visible.length > 0 ? <div className="case-pool">{visible.map(item => <button key={item.id} onClick={() => onInspect(item)}>
      <span className="case-visual"><SupplyArt motion={motion} item={item}/></span>
      <span><small>{item.edition.includes("Signature") ? "Signature card" : item.kind}</small><strong>{item.name}</strong></span><Scan size={14}/></button>)}</div>
      : <div className="case-empty" role="status"><PackageOpen size={20} aria-hidden="true"/>
        {unlocked.length ? "No unlocked rewards match these filters." : "Your unlocked " + tier.name + " rewards will appear here."}</div>}
  </section>;
}
