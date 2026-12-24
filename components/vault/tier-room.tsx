"use client";

import { CurrencyNote, useLocalPrices } from "../billing/local-price";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft, ChevronRight, PackageOpen, History, Scan, ShoppingBag, X } from "lucide-react";
import { crateDeclaration, crateMarket, crateReview, crateTiers, editionFor, fixedContents, tierFor, tierPool, type CrateReceipt, type CrateTier } from "@/lib/crate-editions";
import { STORE_DELIVERY_CONSENT_TEXT } from "@/lib/store-purchase-consent";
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
  const [eligibility, setEligibility] = useState("");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [ownedOnly, setOwnedOnly] = useState(false);
  const [opening, setOpening] = useState(false);
  const [shown, setShown] = useState<CrateReceipt>();
  const [consent, setConsent] = useState("");
  const [delivery, setDelivery] = useState("");
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [returnOrder, setReturnOrder] = useState("");
  const [opened, setOpened] = useState<string[]>([]);
  const stage = useRef<HTMLDivElement>(null);
  const checkout = useRef<HTMLDialogElement>(null);
  const sent = useRef(false);
  const receipts = data.paidCrates ?? [];
  const paid = receipts.filter(row => row.key === tier.key);
  const current = receipts.find(entry => entry.id === returnOrder);
  const latest = current?.key === tier.key ? current : paid.at(-1);
  const pool = tierPool(tier);
  const owned = new Set(data.items.map(item => item.catalog.id));
  const drawn = new Set(data.drawnEditions ?? []);
  const ownedCount = pool.filter(item => owned.has(item.id)).length;
  const remaining = pool.filter(item => !owned.has(item.id) && !drawn.has(item.id)).map(item => item.id);
  const available = remaining.length;
  const visible = pool.filter(item => (!filter || item.kind === filter) && (!ownedOnly || owned.has(item.id))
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
  const accepted = !!review && consent === review.consent && delivery === review.consent
    && (mode === "test" || eligibility === review.consent);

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
    const timer = setTimeout(() => setOpening(false), motion ? 2480 : 0);
    return () => clearTimeout(timer);
  }, [opening, motion]);

  function clearReview() {
    setConsent(""); setDelivery(""); setEligibility("");
  }
  function choose(next: CrateTier) {
    setTier(next); setShown(undefined); clearReview(); setQuery(""); setFilter(""); setNotice(""); setOwnedOnly(false);
  }
  function reveal(entry: CrateReceipt) {
    setOpened(list => list.includes(entry.id) ? list : [...list, entry.id]);
    setTier(tierFor(entry.key)!); setShown(entry); setOpening(motion);
    stage.current?.scrollIntoView({ block: "nearest" });
  }
  async function buy() {
    if (!checkout.current?.open || !offer || !accepted || !review || sent.current || data.scope !== "player" || exhausted) return;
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
          requestKey: retry, digitalDeliveryConsent: true, crateConsent: review.consent,
          crateEligibility: live ? crateMarket : undefined }) });
      const result = await response.json();
      if (result.error === "ORDER_EXPIRED" || result.error === "ORDER_CONSENT_RESTART_REQUIRED") sessionStorage.removeItem(key);
      if (["CRATE_REVIEW_REQUIRED", "CRATE_REGION", "ORDER_CONSENT_RESTART_REQUIRED"].includes(result.error)) {
        clearReview();
        await onRefresh();
      }
      if (!response.ok || !result.checkout?.url) throw new Error(result.message ?? "Checkout is currently unavailable.");
      const url = new URL(result.checkout.url);
      if (url.origin !== "https://checkout.stripe.com") throw new Error("Unable to verify checkout.");
      if (result.order?.id) sessionStorage.setItem(key + ":order", result.order.id);
      window.location.assign(url.href);
    } catch (error) {
      checkout.current?.close();
      setNotice(error instanceof Error ? error.message : "Could not confirm checkout. Retry this order.");
      sent.current = false; setChecking(false);
    }
  }

  return <section id="crates" className="dzn-crates" style={art(tier)} data-motion={motion} data-stage={opening ? "opening" : "browse"}>
    <div className="case-toolbar">
      <div><small>{fixed ? "FIXED CONTENTS" : mode === "live" || mode === "test" ? "RANDOM COSMETICS" : "DZN SUPPLY"} / 216 EDITIONS</small><h2>Crate catalogue</h2></div>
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
            mode === "live" || mode === "test" ? "3 + chance of 1" : "3 or 4 rewards"}</small>
            <strong>{option.name} · {money(option)}</strong></span><ChevronRight size={14}/></button>)}
      </div>
      <div className="case-stage tier-stage" ref={stage} aria-live="polite">
        <div className="case-line"><small>{tier.name} / DZN</small><small>{ownedCount} / 72 owned</small></div>
        {selected && !opening ? <>
          <h3>{selected.items.length === 4 ? "Bonus unlocked · 4 Mythics" : "Your " + tier.name + " drop"}</h3>
          <EditionList items={selected.items} motion={motion} onInspect={onInspect} tier={tier}/>
          <p>Delivered to your Player Vault. Select an item to inspect it.</p>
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
            <div><span><b>{available}</b> remaining</span>{contents ? <span><b>{contents.length}</b> included</span> : <span><b>{review.odds}%</b> per edition</span>}
              <span><b>{delivered} / {tier.cap}</b> delivered</span></div>
          </div>}
          {!opening && <>
              <div className="case-actions">
                {latest && <button onClick={() => reveal(latest)}>
                  <PackageOpen size={15}/>{opened.includes(latest.id) ? "View latest rewards" : "Open purchased crate"}</button>}
                {data.scope !== "player" ? <a className="tier-link" href="/player/cabinet#crates">Go to Player Vault for purchases</a>
                  : exhausted ? <p>Purchase limit reached for this series.</p>
                  : returnOrder && !current ? null : offer && review ?
                    <button type="button" className="case-primary" aria-haspopup="dialog" disabled={checking}
                      onClick={() => { clearReview(); setNotice(""); checkout.current?.showModal(); }}>
                      <ShoppingBag size={16} aria-hidden="true" />Review purchase<ChevronRight size={16} aria-hidden="true" />
                    </button> : <small>{mode === "restricted" ? "Paid crates are unavailable for this location. You can still browse the collection." :
                    mode === "loading" ? "Checking availability…" : "Preview · Checkout unavailable"}</small>}
              </div>
              {notice && <p role="alert">{notice}</p>}
            </>}
        </>}
      </div>
    </div>
    {data.scope === "player" && !exhausted && offer && review &&
      <dialog ref={checkout} className="tier-consent" key={[mode, offer.publication_id, review.consent].join(":")}
        aria-label={`Review ${tier.name} crate purchase`} onClose={clearReview}
        onCancel={event => { if (checking) event.preventDefault(); }}>
        <div className="tier-review-head">
          <span className="tier-case" aria-hidden="true" />
          <div><small>Review purchase</small><h3>{tier.name} crate</h3></div>
          <button type="button" aria-label="Close review" disabled={checking} onClick={() => checkout.current?.close()}><X size={18} /></button>
        </div>
        <div className="tier-summary">
          <strong>£{tier.price / 100} GBP · One-time payment</strong>
          {prices.currency !== "GBP" && <span>{money(tier)} {prices.currency}</span>}
          {contents ? <>
            <p>{contents.length} fixed editions</p>
            <ul>{contents.map(id => <li key={id}>{editionFor(id)!.name}</li>)}</ul>
          </> : <>
            <p>3 random editions{tier.id === "mythic" && " · 50% chance of a fourth"}</p>
            <p>{available} left · {review.odds}% per edition{tier.id === "mythic" && " including the bonus"}</p>
            <p>Different finishes count as separate editions.</p>
          </>}
          <CurrencyNote />
        </div>
        <div className="tier-policies">
          <a href="/terms#supply-crates" target="_blank" rel="noopener noreferrer">Terms of sale</a>
          <a href="/refunds#supply-crates" target="_blank" rel="noopener noreferrer">Cancellations and refunds</a>
        </div>
        {live && <label><input type="checkbox" checked={eligibility === review.consent} disabled={checking}
          onChange={e => setEligibility(e.target.checked ? review.consent : "")}/> {crateDeclaration}</label>}
        <label><input type="checkbox" checked={consent === review.consent} disabled={checking}
          onChange={e => setConsent(e.target.checked ? review.consent : "")}/> {fixed ? "I confirm the exact editions and price shown above." : "I understand the random contents, finishes, price and odds shown above."}</label>
        <label><input type="checkbox" checked={delivery === review.consent} disabled={checking}
          onChange={e => setDelivery(e.target.checked ? review.consent : "")}/> {STORE_DELIVERY_CONSENT_TEXT}</label>
        <button type="button" className="case-primary" disabled={checking || !accepted} onClick={() => void buy()}>
          {checking ? "Opening checkout…" : (live ? "Buy with Stripe · " : "Test checkout · ") + money(tier)}
        </button>
      </dialog>}
    {paid.length > 0 && <div className="case-history">{paid.map((row,i) => <button key={row.id} disabled={opening} onClick={() => reveal(row)}><History size={14}/>{tier.name} #{i+1} · {row.date.slice(0,10)}</button>)}</div>}
    <div className="tier-filter"><h3>{visible.length} editions</h3>
      <input aria-label="Search rewards" placeholder="Search rewards" value={query} onChange={e => setQuery(e.target.value)}/>
      <select aria-label="Reward category" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">All categories</option>
        {Array.from(new Set(pool.map(item => item.kind))).map(kind => <option key={kind} value={kind}>{kind === "card" ? "Calling cards" : kind}</option>)}
      </select>
      <label><input type="checkbox" checked={ownedOnly} onChange={e => setOwnedOnly(e.target.checked)}/> Owned</label>
    </div>
    <div className="case-pool">{visible.map(item => <button key={item.id} onClick={() => onInspect(item)}>
      <span className="case-visual"><SupplyArt motion={motion} item={item}/></span>
      <span><small>{owned.has(item.id) ? "Owned" : drawn.has(item.id) ? "Previously drawn" : item.kind}</small><strong>{item.name}</strong></span><Scan size={14}/></button>)}</div>
    {!visible.length && <p className="case-policy">No matching items in this tier.</p>}
  </section>;
}
