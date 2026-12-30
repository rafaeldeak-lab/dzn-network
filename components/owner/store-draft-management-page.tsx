"use client";

import { LocalPrice, PriceCopy } from "../billing/local-price";

import {
  AlertTriangle,
  ArrowLeft,
  FilePlus2,
  Home,
  LoaderCircle,
  PackageOpen,
  ClipboardCheck,
  RefreshCw,
  ShieldCheck,
  Store,
  ChevronRight,
} from "lucide-react";
import { ProductPreview } from "@/components/store/field-art";
import { caseProducts, crateMarket, tierFor } from "@/lib/crate-editions";
import { fieldDesign, fieldSeries, fieldTypes, type FieldDesign, type StoreRuntime } from "@/lib/store-field-series";
import { supporterCardArtworkUrl } from "@/lib/vault";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

type ReleaseItem = FieldDesign | (typeof caseProducts)[number];

type ProductType = "supporter_pack" | "profile_theme" | "calling_card_pack" | "chat_cosmetic_pack" | "group_branding_pack" | "event_presentation_theme";
type FulfilmentKind = "supporter_card" | "cosmetic_entitlement" | "profile_frame" | "chat_badge" | "theme_pack" | "event_theme";
type DraftStatus = "draft" | "review";
type Product = {
  id: string;
  product_key: string;
  name: string;
  description: string;
  product_type: ProductType;
  fulfilment_kind: FulfilmentKind;
  status: DraftStatus;
  created_at: string;
  updated_at: string;
};
type Price = {
  id: string;
  product_id: string;
  currency: "gbp";
  unit_amount_minor: number;
  status: DraftStatus;
  created_at: string;
};
type CatalogPayload = {
  ok?: boolean;
  products?: Product[];
  runtime?: StoreRuntime;
  prices?: Price[];
  page?: { hasMore: boolean; nextCursor: string | null };
  error?: string;
  message?: string;
  errors?: Array<{ message?: string }>;
};
type FormState = {
  productKey: string;
  name: string;
  description: string;
  productType: ProductType;
  fulfilmentKind: FulfilmentKind;
  amount: string;
  status: DraftStatus;
};

const TYPE_OPTIONS: Array<{ value: ProductType; label: string }> = [
  { value: "supporter_pack", label: "Supporter pack" },
  { value: "profile_theme", label: "Profile theme" },
  { value: "calling_card_pack", label: "Calling card pack" },
  { value: "chat_cosmetic_pack", label: "Chat cosmetic pack" },
  { value: "group_branding_pack", label: "Group branding pack" },
  { value: "event_presentation_theme", label: "Event presentation theme" },
];

const FULFILMENT_OPTIONS: Record<ProductType, Array<{ value: FulfilmentKind; label: string }>> = {
  supporter_pack: [{ value: "supporter_card", label: "Supporter card" }],
  profile_theme: [
    { value: "theme_pack", label: "Theme pack" },
    { value: "profile_frame", label: "Profile frame" },
    { value: "cosmetic_entitlement", label: "Cosmetic entitlement" },
  ],
  calling_card_pack: [{ value: "cosmetic_entitlement", label: "Cosmetic entitlement" }],
  chat_cosmetic_pack: [
    { value: "chat_badge", label: "Chat badge" },
    { value: "cosmetic_entitlement", label: "Cosmetic entitlement" },
  ],
  group_branding_pack: [{ value: "cosmetic_entitlement", label: "Cosmetic entitlement" }],
  event_presentation_theme: [
    { value: "event_theme", label: "Event theme" },
    { value: "cosmetic_entitlement", label: "Cosmetic entitlement" },
  ],
};

const EMPTY_FORM: FormState = {
  productKey: "",
  name: "",
  description: "",
  productType: "supporter_pack",
  fulfilmentKind: "supporter_card",
  amount: "",
  status: "draft",
};

export function StoreDraftManagementPage() {
  const [runtime, setRuntime] = useState<StoreRuntime>();
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [review, setReview] = useState<ReleaseItem[]>([]);
  const preview = useRef<HTMLDivElement>(null);
  const catalogue = useRef<HTMLElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [products, setProducts] = useState<Product[]>([]);
  const [prices, setPrices] = useState<Price[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "disabled" | "blocked" | "error">("loading");
  const [busy, setBusy] = useState<"create" | "more" | "release" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const requestSequence = useRef(0);

  const load = useCallback(async (cursor?: string, options?: { keepNotice?: boolean }) => {
    const sequence = ++requestSequence.current;
    if (cursor) setBusy("more");
    else { setState("loading"); setRuntime(undefined); }
    if (!options?.keepNotice) setNotice(null);
    try {
      const params = new URLSearchParams({ limit: "30" });
      if (cursor) params.set("cursor", cursor);
      const response = await fetch(`/api/owner/store/catalog?${params}`, { cache: "no-store", credentials: "include" });
      const payload = await response.json().catch(() => null) as CatalogPayload | null;
      if (sequence !== requestSequence.current) return;
      if (response.status === 401 || response.status === 403) { setState("blocked"); return; }
      if (response.status === 404 && payload?.error === "STORE_DRAFT_ADMIN_DISABLED") { setState("disabled"); return; }
      if (!response.ok || !payload?.ok) throw new Error(payload?.message ?? "Store drafts could not be loaded.");
      const next = payload.runtime;
      setRuntime(current => cursor && next && current?.mode === next.mode && current
        ? { ...next, publications: current.publications && next.publications ? [...current.publications, ...next.publications] : null }
        : next);
      setProducts((current) => cursor ? mergeById(current, payload.products ?? []) : payload.products ?? []);
      setPrices((current) => cursor ? mergeById(current, payload.prices ?? []) : payload.prices ?? []);
      setNextCursor(payload.page?.nextCursor ?? null);
      setState("ready");
    } catch (error) {
      if (sequence !== requestSequence.current) return;
      setNotice(error instanceof Error ? error.message : "Store drafts could not be loaded.");
      setState("error");
    } finally {
      if (sequence === requestSequence.current) setBusy(null);
    }
  }, []);

  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);

  const pricesByProduct = useMemo(() => {
    const grouped = new Map<string, Price[]>();
    for (const price of prices) grouped.set(price.product_id, [...(grouped.get(price.product_id) ?? []), price]);
    return grouped;
  }, [prices]);

  function setProductType(productType: ProductType) {
    setForm((current) => ({ ...current, productType, fulfilmentKind: FULFILMENT_OPTIONS[productType][0].value }));
  }

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.productKey.startsWith("dzn-field-")) { setNotice("Field series keys are reserved. Select a design from the catalogue to publish it."); return; }
    const unitAmountMinor = parseGbp(form.amount);
    if (unitAmountMinor === null) { setNotice("Enter a valid GBP price between £0.01 and £10,000.00."); return; }
    setBusy("create");
    setNotice(null);
    try {
      const response = await fetch("/api/owner/store/catalog", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product: {
            productKey: form.productKey,
            name: form.name,
            description: form.description,
            productType: form.productType,
            fulfilmentKind: form.fulfilmentKind,
            status: form.status,
          },
          price: { currency: "gbp", unitAmountMinor, status: form.status },
        }),
      });
      const payload = await response.json().catch(() => null) as CatalogPayload | null;
      if (!response.ok || !payload?.ok) {
        const validationMessage = payload?.errors?.map((error) => error.message).filter(Boolean).join(" ");
        throw new Error(validationMessage || payload?.message || "The Store draft was not saved.");
      }
      setCreating(false);
      setFilter("");
      setSelected(form.productKey);
      setForm(EMPTY_FORM);
      setNotice("Draft saved. It remains private, inactive, and disconnected from payments.");
      await load(undefined, { keepNotice: true });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The Store draft was not saved.");
    } finally {
      setBusy(null);
    }
  }


  const rows = [
    ...products.map(product => {
      const publications = runtime?.publications?.filter(pub => pub.product_id === product.id);
      const live = publications?.find(pub => pub.available === 1) ?? publications?.find(pub => pub.status === "published") ?? publications?.[0];
      const options = pricesByProduct.get(product.id);
      const price = options?.find(item => item.id === live?.price_id) ?? options?.[0];
      const design = fieldDesign(product.product_key) ?? tierFor(product.product_key);
      const status = !publications ? "Unchecked"
        : live?.status === "published"
          ? !live.available ? "Unavailable" : !runtime?.publicCatalogEnabled || (design && !runtime.vaultReady) ? "Hidden"
            : !runtime.checkoutEnabled ? "Checkout paused" : runtime.mode === "live" ? "Live" : "Test"
          : labelFor(live?.status ?? product.status);
      return { key: product.product_key, name: product.name, type: product.product_type, kind: product.fulfilment_kind,
        description: caseProducts.find(item => item.key === product.product_key)?.description ?? product.description, price: price?.unit_amount_minor, status, saved: true, published: !!live };
    }),
    ...[...fieldSeries, ...caseProducts].filter(item => !products.some(p => p.product_key === item.key))
      .map(item => ({ ...item, status: "New", saved: false, published: false })),
  ];
  const shown = rows.filter(row => !filter || (tierFor(row.key) ? "crate" : row.type) === filter);
  const choice = shown.find(row => row.key === selected) ?? shown[0] ?? rows[0];
  const design = fieldDesign(choice.key) ?? caseProducts.find(item => item.key === choice.key);
  const crate = !creating && tierFor(choice.key);
  const pendingCrates = caseProducts.filter(item => !rows.find(row => row.key === item.key)?.published);
  const pending = fieldSeries.filter(item => !rows.find(row => row.key === item.key)?.published);
  const canRelease = !!(runtime?.checkoutEnabled && runtime.fulfilmentEnabled && runtime.vaultReady && runtime.publications && !nextCursor && !busy);
  const sample = fieldSeries.find(item => item.type === form.productType)!;
  const isSample = creating && !supporterCardArtworkUrl(form.productKey);
  const key = creating ? isSample ? sample.key : form.productKey : choice.key;
  const name = creating ? form.name || "Untitled draft" : choice.name;
  const amount = creating ? parseGbp(form.amount) : choice.price;

  function openReview(items: ReleaseItem[]) {
    setReview(items);
    confirmation.current?.showModal();
  }

  async function release() {
    if (!canRelease || !review.length || !runtime?.mode) return;
    setBusy("release");
    confirmation.current?.close();
    let completed = 0;
    try {
      for (const item of review) {
        setNotice(`Publishing ${item.name} · ${completed + 1} of ${review.length}`);
        const response = await fetch("/api/owner/store/publish", { method: "POST", credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ fieldKey: item.key, expectedMode: runtime.mode, expectedAmount: item.price, publish: true,
            crateMarket: tierFor(item.key) ? crateMarket : undefined }) });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok) throw new Error(data?.message ?? "Refresh to confirm its status.");
        completed++;
      }
      setNotice(`${completed} ${completed === 1 ? "item" : "items"} published in ${runtime.mode} mode.`);
    } catch (error) {
      setNotice(`${completed} confirmed. Stopped at ${review[completed].name}. ${error instanceof Error ? error.message : "Check the catalogue before retrying."}`);
    } finally {
      setReview([]);
      await load(undefined, { keepNotice: true });
    }
  }

  function focusPreview() {
    if (window.matchMedia("(max-width: 767px)").matches) {
      requestAnimationFrame(() => preview.current?.scrollIntoView({ block: "start", behavior: "instant" }));
    }
  }

  return (
    <main className="min-h-screen bg-[#02050b] px-3 py-4 text-zinc-100 sm:px-5 lg:px-8">
      <div className="mx-auto max-w-[1480px]">
        <header className="border-b border-cyan-300/20 pb-5">
          <nav className="flex flex-wrap gap-2">
            <Link href="/owner" className={secondary}><ArrowLeft size={14} />Command Centre</Link>
            <Link href="/" className={secondary}><Home size={14} />Home</Link>
            <Link href="/owner/store/reconciliation" className={secondary}><ClipboardCheck size={14} />Review queue</Link>
            <Link href="/store" className={secondary}><Store size={14} />Public store</Link>
            <button type="button" disabled={!!busy || state === "loading"} onClick={() => void load()} className={secondary + " ml-auto"}><RefreshCw size={14} />Refresh</button>
          </nav>
          <div className="mt-5 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div>
              <p className="text-[11px] font-black uppercase tracking-[0.22em] text-cyan-200">DZN Network / Owner</p>
              <h1 className="mt-1 text-3xl font-black sm:text-4xl">Store manager</h1>
              <p className="mt-2 text-sm text-zinc-400">Preview each item and check what customers can buy.</p>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold text-zinc-400">{runtime?.mode === "live" ? "Live configuration" : runtime?.mode === "test" ? "Test mode · no live sales" : "Store configuration"}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Boundary label="Public Store" enabled={runtime?.publicCatalogEnabled} />
                <Boundary label="Checkout" enabled={runtime?.checkoutEnabled} />
                <Boundary label="Payments" enabled={runtime?.paymentsEnabled} />
                <Boundary label="Fulfilment" enabled={runtime?.fulfilmentEnabled} />
              </div>
            </div>
          </div>
        </header>
        {notice && <p role="status" className="mt-3 rounded-lg border border-cyan-300/20 bg-cyan-300/10 p-3 text-sm">{notice}</p>}
        {state !== "ready" ? <StatePanel state={state} /> : (
          <div className="mt-5 grid items-start gap-4 md:grid-cols-2 xl:grid-cols-[1fr_1.15fr_1fr]">
            <section ref={catalogue} className={panel + " scroll-mt-12"}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-black">Catalogue <span className="text-sm text-zinc-400">({shown.length})</span></h2>
                <button className={secondary} onClick={() => { setCreating(true); focusPreview(); }}><FilePlus2 size={15} />New draft</button>
              </div>
              <select aria-label="Filter catalogue by product type" className={inputClass + " my-3"} value={filter} onChange={e => { setFilter(e.target.value); setCreating(false); }}>
                <option value="">All product types</option>
                <option value="crate">Supply crates</option>
                {TYPE_OPTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <div className="grid max-h-[44vh] gap-2 overflow-y-auto pr-1 md:max-h-[60vh]">
                {shown.map(item => {
                  const tier = tierFor(item.key);
                  const art = tier ? `/vault/caches/${tier.art}-v1.png` : supporterCardArtworkUrl(item.key);
                  return <button type="button" key={item.key} aria-pressed={!creating && choice.key === item.key}
                    onClick={() => { setSelected(item.key); setCreating(false); focusPreview(); }}
                    className="flex min-w-0 items-center gap-3 rounded-lg border border-white/10 bg-white/[.02] p-2 text-left hover:border-white/40 aria-pressed:border-cyan-300/70 aria-pressed:bg-cyan-300/[.07]">
                    <span className="grid h-16 w-12 shrink-0 place-items-center rounded bg-black bg-contain bg-center bg-no-repeat" style={art ? {backgroundImage: `url("${art}")`} : {}}>{!art && <PackageOpen size={18} />}</span>
                    <span className="min-w-0 grow"><strong className="block text-sm [overflow-wrap:anywhere]">{item.name}</strong>
                      <span className="mt-1 block text-[11px] text-zinc-400">{tier ? "Supply crate · 18+" : fieldTypes[item.type].title}</span></span>
                    <span className="text-right text-sm font-black">{item.price ? formatPrice(item.price) : "—"}
                      <span className={item.status === "Live" ? "block text-xs text-emerald-300" : "block text-xs text-zinc-400"}>{item.status}</span></span>
                  </button>;
                })}
                {nextCursor && <button disabled={!!busy} onClick={() => void load(nextCursor)} className={secondary}>Load more</button>}
              </div>
            </section>
            <section ref={preview} className={panel + " dzn-owner-preview scroll-mt-12 md:sticky md:top-4"}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-lg font-black">{creating ? "Draft preview" : "Customer preview"}</h2>
                <span className="text-xs font-black uppercase tracking-wider text-cyan-200">{creating ? isSample ? "Example" : "Draft" : choice.status}</span>
              </div>
              {crate ? <div className="dzn-crates" data-motion="true" style={{ "--case": crate.colour, "--chest": `url("/vault/caches/${crate.art}-v1.png")` } as CSSProperties}>
                <div className="dzn-case-model tier-model"><div className="dzn-case-body"><span className="tier-case"/></div></div>
                <p className="text-center text-sm">International · 18+ · {crate.cap} crates per account</p>
              </div> : <ProductPreview key={key} productKey={key} name={name} />}
              <div className="mt-4 flex items-start justify-between gap-3 text-xl font-black">
                <h3 className="min-w-0 [overflow-wrap:anywhere]">{name}</h3>
                <span className="text-cyan-100">{amount ? <LocalPrice pence={amount}>{formatPrice(amount)}</LocalPrice> : "—"}</span>
              </div>
              <p className="mt-2 text-sm leading-6 text-zinc-300 [overflow-wrap:anywhere]">{creating ? form.description : choice.description}</p>
              {crate && <p className="mt-2 text-sm text-cyan-200">In Belgium, Brazil and mainland China the buyer sees the exact contents before paying. Every second fixed Mythic includes a fourth edition.</p>}
              {isSample && <p className="mt-3 text-xs text-amber-200">{sample.name} is an example for this product type. This draft has no linked artwork.</p>}
              <button type="button" className={secondary + " mt-3 md:hidden"} onClick={() => catalogue.current?.scrollIntoView({ block: "start", behavior: "instant" })}><ArrowLeft size={14} />Back to catalogue</button>
            </section>
            <section className={panel + " md:col-span-2 xl:col-span-1"}>
            {creating ? <>
              <div className="flex items-center justify-between"><h2 className="font-black">Create a private draft</h2><button className={secondary} onClick={() => setCreating(false)}>Back</button></div>
              <form onSubmit={createDraft} className="mt-4 grid gap-3">
                <Field label="Product name"><input required maxLength={120} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="Founding Supporter Pack" className={inputClass} /></Field>
                <Field label="Product key"><input required minLength={3} maxLength={81} pattern="[a-z0-9][a-z0-9\-]{2,80}" value={form.productKey} onChange={(event) => setForm((current) => ({ ...current, productKey: slug(event.target.value) }))} placeholder="dzn-founding-supporter-pack" className={inputClass} /></Field>
                <Field label="Description"><textarea required minLength={10} maxLength={1000} rows={4} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="Describe the permanent account-bound cosmetic contents." className={`${inputClass} min-h-28 resize-y py-3`} /></Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Product type"><select value={form.productType} onChange={(event) => setProductType(event.target.value as ProductType)} className={inputClass}>{TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></Field>
                  <Field label="Account entitlement"><select value={form.fulfilmentKind} onChange={(event) => setForm((current) => ({ ...current, fulfilmentKind: event.target.value as FulfilmentKind }))} className={inputClass}>{FULFILMENT_OPTIONS[form.productType].map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Draft price (GBP)"><div className="relative"><span className="absolute left-3 top-2.5 text-zinc-500">£</span><input required inputMode="decimal" value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} placeholder="10.00" className={`${inputClass} pl-7`} /></div></Field>
                  <Field label="Workflow stage"><select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value as DraftStatus }))} className={inputClass}><option value="draft">Draft</option><option value="review">Ready for review</option></select></Field>
                </div>
                <div className="rounded-md border border-emerald-300/15 bg-emerald-300/[0.05] p-3 text-xs leading-5 text-emerald-100"><ShieldCheck className="mr-2 inline" size={15} />Drafts stay private until published. Cosmetics never change gameplay or scores.</div>
                <button type="submit" disabled={busy !== null} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-cyan-300/30 bg-cyan-300/10 px-4 text-sm font-black text-cyan-100 disabled:opacity-50">{busy === "create" ? <LoaderCircle className="animate-spin" size={17} /> : <FilePlus2 size={17} />}{busy === "create" ? "Saving draft..." : "Save private draft"}</button>
              </form>
            </> : <>
              <p className="text-[10px] font-black uppercase tracking-[.2em] text-cyan-200">{crate ? "DZN / Supply division" : design ? "DZN / Field series" : "Product details"}</p>
              <h2 className="mt-2 text-xl font-black">{crate ? "Random cosmetic crate" : fieldTypes[choice.type].title}</h2>
              {design && "edition" in design && <p className="mt-1 text-sm text-zinc-400">{design.edition}</p>}
              <dl className="my-4 divide-y divide-white/10 text-sm">
                {Object.entries({ "Product key": choice.key, "Account entitlement": labelFor(choice.kind), "Availability": choice.status, "Purchase": "One-time · GBP" }).map(([label, value]) =>
                  <div className="grid grid-cols-[.8fr_1fr] gap-2 py-3" key={label}><dt className="text-zinc-400">{label}</dt><dd className="text-right font-bold [overflow-wrap:anywhere]">{value}</dd></div>)}
              </dl>
              {design && !choice.published && <button className={primary} disabled={!canRelease} onClick={() => openReview([design])}>Review {design.name} <ChevronRight size={15} /></button>}
              {!design && choice.status === "Live" && <p className="rounded-lg border border-emerald-300/20 bg-emerald-300/5 p-3 text-sm text-emerald-100">This item is published and available to buy.</p>}
              <div className="mt-5 border-t border-white/10 pt-5">
                <h3 className="font-black">Supply crates · International · 18+</h3>
                <p className="mt-2 text-sm leading-6 text-zinc-400"><PriceCopy>Origin £1 · Elite £2 · Mythic £3.</PriceCopy> Random crates deliver three editions with a 50% chance of a fourth for Mythic. Some locations receive fixed contents or preview access only.</p>
                {pendingCrates.length > 0 && <button className={secondary + " mt-3 w-full"} disabled={!canRelease} onClick={() => openReview(pendingCrates)}>Review unpublished crates ({pendingCrates.length})</button>}
              </div>
              <div className="mt-5 border-t border-white/10 pt-5">
                <h3 className="font-black">Field series</h3>
                <p className="mt-2 text-sm leading-6 text-zinc-400">{fieldSeries.length} designs across six product types. <PriceCopy>Supporter cards cost £3 each. All others cost £2 each.</PriceCopy></p>
                {pending.length > 0 && <button className={secondary + " mt-3 w-full"} disabled={!canRelease} onClick={() => openReview(pending)}>Review all unpublished designs ({pending.length})</button>}
                {!canRelease && !busy && <p className="mt-3 text-xs text-amber-200">{nextCursor ? "Load all catalogue pages before publishing." : "Publishing requires verified checkout, publication status and Player Vault delivery in the same mode."}</p>}
                <p className="mt-4 text-xs leading-5 text-zinc-400"><ShieldCheck className="mr-1 inline text-emerald-300" size={15} />Account-bound cosmetics. No effect on XP, rank, or eligibility.</p>
              </div>
            </>}
            </section>
          </div>
        )}
        <dialog ref={confirmation} aria-labelledby="release-title" className="m-auto max-h-[88dvh] w-[94vw] max-w-lg rounded-2xl border border-white/20 bg-[#090f1b] p-5 text-white backdrop:bg-black/80">
          <h2 id="release-title" className="text-xl font-black">Review {runtime?.mode} publication</h2>
          <p className="my-3 text-sm leading-6 text-zinc-300">Create or reuse one-time Stripe prices and publish these items to the {runtime?.mode} store. {review.some(item => tierFor(item.key))
            ? "International sales to eligible adults. Three account-bound cosmetics per crate. A fourth is included in 50% of random Mythics on average and every second fixed Mythic. Regional restrictions apply. No trading or cash-out. Limits apply per account and tier."
            : "Each account can buy each design once. Stock is unlimited."}</p>
          <ul className="max-h-[42vh] divide-y divide-white/10 overflow-y-auto">
            {review.map(item => <li key={item.key} className="flex justify-between gap-3 py-2 pr-2 text-sm"><span>{item.name} · {tierFor(item.key) ? `Limit ${tierFor(item.key)?.cap}` : fieldTypes[item.type].title}</span><strong>{formatPrice(item.price)}</strong></li>)}
          </ul>
          <div className="mt-4 flex gap-3"><button className={secondary} onClick={() => confirmation.current?.close()}>Cancel</button><button className={primary} disabled={!canRelease} onClick={() => void release()}>Publish {review.length} to {runtime?.mode} store</button></div>
        </dialog>
      </div>
    </main>
  );
}

const panel = "min-w-0 rounded-xl border border-white/10 bg-[#080c14] p-4";
const secondary = "inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 text-xs font-bold hover:border-cyan-200/50 disabled:opacity-50";
const primary = "flex w-full min-h-11 items-center justify-center gap-1 rounded-lg bg-cyan-200 px-4 py-2 text-sm font-black text-slate-950 disabled:opacity-50";

function Boundary({ label, enabled }: { label: string; enabled?: boolean }) {
  return <div className={`min-w-24 rounded-lg border px-3 py-2 ${enabled == null ? "border-white/10 text-zinc-400" : enabled ? "border-emerald-300/25 bg-emerald-300/[.06] text-emerald-200" : "border-amber-300/25 bg-amber-300/[.06] text-amber-200"}`}>
    <p className="text-[10px] font-bold uppercase text-zinc-400">{label}</p><p className="text-sm font-black">{enabled == null ? "Unknown" : enabled ? "On" : "Off"}</p>
  </div>;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="grid gap-1.5 text-xs font-black text-zinc-300"><span>{label}</span>{children}</label>; }
function StatePanel({ state }: { state: "loading" | "disabled" | "blocked" | "error" }) { const content = state === "loading" ? { icon: LoaderCircle, title: "Loading private drafts", body: "Checking the protected Store draft workspace." } : state === "disabled" ? { icon: ShieldCheck, title: "Store draft workspace is off", body: "The owner draft controls are disabled in this environment." } : state === "blocked" ? { icon: AlertTriangle, title: "Platform-owner access required", body: "Sign in with the authorized platform-owner Discord account to open this workspace." } : { icon: AlertTriangle, title: "Store drafts are unavailable", body: "The private draft workspace could not be loaded in this environment." }; const Icon = content.icon; return <section className="mt-5 rounded-lg border border-amber-300/20 bg-amber-300/[0.05] p-8 text-center"><Icon className={`mx-auto text-amber-300 ${state === "loading" ? "animate-spin" : ""}`} /><p className="mt-3 font-black">{content.title}</p><p className="mx-auto mt-1 max-w-xl text-sm leading-6 text-zinc-400">{content.body}</p></section>; }

const inputClass = "h-11 w-full rounded-md border border-white/10 bg-[#070b13] px-3 text-sm font-normal text-white outline-none focus:border-cyan-300/50";
function mergeById<T extends { id: string }>(current: T[], next: T[]) { const values = new Map(current.map((item) => [item.id, item])); for (const item of next) values.set(item.id, item); return [...values.values()]; }
function parseGbp(value: string) { const normalized = value.trim(); if (!/^(?:0|[1-9]\d{0,4})(?:\.\d{1,2})?$/.test(normalized)) return null; const [pounds, pence = ""] = normalized.split("."); const minor = Number(pounds) * 100 + Number(pence.padEnd(2, "0")); return minor >= 1 && minor <= 1_000_000 ? minor : null; }
function slug(value: string) { return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+/, "").slice(0, 81); }
function labelFor(value: string) { return value.split("_").map((part) => part[0]?.toUpperCase() + part.slice(1)).join(" "); }
function formatPrice(minor: number) { return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(minor / 100); }
