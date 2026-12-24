"use client";

import { CurrencyNote, LocalPrice } from "../billing/local-price";

import Link from "next/link";
import { ProductPreview } from "./field-art";
import { fieldTypes } from "@/lib/store-field-series";
import { useRouter } from "next/navigation";
import { Check, LoaderCircle, PackageCheck, RefreshCw, ShoppingBag } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { CollectionNavigation } from "@/components/vault/collection-navigation";
import { LockerPreview, lockerCategory } from "./locker-preview";
import { RewardsCabinet } from "@/components/store/rewards-cabinet";
import { STORE_DELIVERY_CONSENT_TEXT } from "@/lib/store-purchase-consent";

type CatalogProduct = {
  publication_id: string;
  product_key: string;
  name: string;
  description: string;
  product_type: string;
  fulfilment_kind: string;
  currency: string;
  unit_amount_minor: number;
  stock_mode: "unlimited" | "finite";
  stock_limit: number | null;
  reserved_quantity: number;
  sold_quantity: number;
  lifetime_limit_per_account: number;
};

type Purchase = {
  id: string;
  order_number: string;
  status: string;
  currency: string;
  total_amount_minor: number;
  created_at: string;
  product_name: string;
  fulfilment_kind: string;
  receipt_number: string | null;
  receipt_status: string | null;
  issued_at: string | null;
  entitlement_key: string | null;
  entitlement_status: "active" | "reversed" | null;
  entitlement_granted_at: string | null;
};

function subscribeToSection(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

export function Storefront() {
  const hash = useSyncExternalStore(subscribeToSection, () => window.location.hash, () => "");
  const category = lockerCategory(hash);
  const section = category ? "locker" : hash === "#rewards" ? "rewards" : "store";
  const router = useRouter();
  const [state, setState] = useState<"loading" | "ready" | "closed" | "error">("loading");
  const [filter, setFilter] = useState("");
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [ownedKeys, setOwnedKeys] = useState<Set<string> | null>(null);
  const isOwned = (product: CatalogProduct) => product.lifetime_limit_per_account === 1 && ownedKeys?.has(product.product_key);
  const [checkoutEnabled, setCheckoutEnabled] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(null);
  const [deliveryConsent, setDeliveryConsent] = useState(false);
  const purchaseDialog = useRef<HTMLDialogElement>(null);
  const retryKeys = useRef(new Map<string, string>());
  const storeSectionStatus = state === "ready" && products.length > 0
    ? "Available now"
    : state === "closed"
      ? "Preview catalogue"
      : "Catalogue status";
  const storeSectionTitle = state === "closed" ? "Store opening soon" : "Store items";

  const load = useCallback(async () => {
    setState("loading");
    setMessage("");
    try {
      const [response, purchasesResponse] = await Promise.all([
        fetch("/api/store/catalog", { cache: "no-store" }),
        fetch("/api/store/purchases", { cache: "no-store", credentials: "include" }),
      ]);
      const history = purchasesResponse.ok
        ? await purchasesResponse.json().catch(() => null) as { purchases?: Purchase[]; ownedProductKeys?: string[] } | null
        : null;
      setPurchases(Array.isArray(history?.purchases) ? history.purchases : []);
      setOwnedKeys(Array.isArray(history?.ownedProductKeys) ? new Set(history.ownedProductKeys)
        : purchasesResponse.status === 401 ? new Set() : null);
      const payload = await response.json().catch(() => null) as { products?: CatalogProduct[]; checkoutEnabled?: boolean } | null;
      if (response.status === 404) { setState("closed"); return; }
      if (!response.ok || !payload) throw new Error("Store unavailable");
      setFilter("");
      setProducts(Array.isArray(payload.products) ? payload.products : []);
      setCheckoutEnabled(payload.checkoutEnabled === true);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const dialog = purchaseDialog.current;
    if (selectedProduct && dialog && !dialog.open) dialog.showModal();
  }, [selectedProduct]);

  useEffect(() => {
    const dialog = purchaseDialog.current;
    if (section !== "store" && !busyId && dialog?.open) dialog.close();
  }, [section, busyId]);

  async function buy(product: CatalogProduct) {
    if (busyId || !checkoutEnabled || !ownedKeys || isOwned(product) || !deliveryConsent || selectedProduct?.publication_id !== product.publication_id) return;
    setBusyId(product.publication_id);
    setMessage("");
    const storageKey = `dzn-store-retry:${product.publication_id}`;
    const requestKey = retryKeys.current.get(product.publication_id) ?? storedRetryKey(storageKey) ?? crypto.randomUUID();
    retryKeys.current.set(product.publication_id, requestKey);
    persistRetryKey(storageKey, requestKey);
    try {
      const response = await fetch("/api/store/orders", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ publicationId: product.publication_id, requestKey, digitalDeliveryConsent: true }),
      });
      const payload = await response.json().catch(() => null) as { checkout?: { url?: string }; message?: string; error?: string } | null;
      if (response.status === 401) {
        router.push(`/login?returnTo=${encodeURIComponent("/store")}`);
        return;
      }
      if (!response.ok && (payload?.error === "ORDER_EXPIRED" || payload?.error === "ORDER_CONSENT_RESTART_REQUIRED")) {
        retryKeys.current.delete(product.publication_id);
        clearRetryKey(storageKey);
      }
      if (!response.ok || !payload?.checkout?.url) throw new Error(payload?.message ?? "Checkout is unavailable. No payment was started.");
      window.location.assign(payload.checkout.url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Checkout is unavailable. No payment was started.");
      setBusyId(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#03050d] text-white">
      <div className="dzn-collection-heading">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <h1>Store &amp; collections</h1>
          <CollectionNavigation current={section} />
        </div>
      </div>

      {section === "rewards" ? <RewardsCabinet /> : null}
      {category ? <LockerPreview selected={category} /> : null}

      <section aria-labelledby="store-products" hidden={section !== "store"} className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
          <div><p className="text-xs font-black uppercase text-violet-200">{storeSectionStatus}</p><h2 id="store-products" className="mt-1 text-2xl font-black uppercase">{storeSectionTitle}</h2><p className="mt-2 max-w-2xl text-sm text-zinc-300">Store items belong to your account. Purchases never affect XP, spins, rank, scores or event access.</p></div>
          <button type="button" onClick={() => void load()} disabled={state === "loading"} className="inline-flex min-h-11 items-center gap-2 border border-white/15 px-4 text-sm font-bold text-zinc-200 hover:border-cyan-300/40 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${state === "loading" ? "animate-spin" : ""}`} aria-hidden="true" />Refresh
          </button>
        </div>

        {state === "loading" ? <StoreStatus icon={LoaderCircle} title="Loading Store" detail="Checking the current catalog and checkout status." spinning /> : null}
        {state === "closed" ? <StoreStatus icon={ShoppingBag} title="Store is in preparation" detail="This DZN Beta catalogue is being completed and independently checked before it opens. No items are published and no payment can be started from this page yet." /> : null}
        {state === "error" ? <StoreStatus icon={RefreshCw} title="Store temporarily unavailable" detail="The catalog could not be checked. No payment has been started." /> : null}
        {state === "ready" && products.length === 0 ? <StoreStatus icon={PackageCheck} title="No items published" detail="There are no Store items available right now." /> : null}

        {state === "ready" && products.length ? (
          <div>
          <CurrencyNote />
          {products.length > 1 && <div className="mt-5 flex flex-wrap gap-2">
            {["", ...new Set(products.map(p => p.product_type))].map(type => <button key={type} type="button"
              className="rounded-lg border border-white/15 px-3 py-2 text-xs font-bold aria-pressed:border-cyan-200 aria-pressed:bg-cyan-300/15"
              aria-pressed={filter === type} onClick={() => setFilter(type)}>{type ? label(type) : "All items"}</button>)}
          </div>}
          <div className="mt-7 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {products.filter(product => !filter || product.product_type === filter).map((product) => {
              const remaining = product.stock_mode === "finite" ? Math.max(0, Number(product.stock_limit) - product.reserved_quantity - product.sold_quantity) : null;
              return <article key={product.publication_id} className="flex min-h-80 flex-col border border-cyan-300/20 bg-[#080d1a] p-5 shadow-[0_18px_50px_rgba(0,0,0,0.28)]">
                <div className="mb-5"><ProductPreview productKey={product.product_key} name={product.name} /></div>
                <div className="flex items-start justify-between gap-4"><span className="grid h-11 w-11 place-items-center border border-violet-300/30 bg-violet-300/10 text-violet-100"><ShoppingBag className="h-5 w-5" aria-hidden="true" /></span><span className="text-xs font-black uppercase text-zinc-500">{label(product.product_type)}</span></div>
                <h3 className="mt-5 text-xl font-black uppercase">{product.name}</h3>
                <p className="mt-3 flex-1 text-sm font-semibold leading-6 text-zinc-400">{product.description}</p>
                <div className="mt-5 border-y border-white/10 py-4">
                  <p className="text-3xl font-black text-cyan-100"><LocalPrice pence={product.unit_amount_minor} source={product.currency}>{money(product.unit_amount_minor, product.currency)}</LocalPrice></p>
                  {remaining !== null ? <p className="mt-2 text-xs font-black uppercase text-amber-200">{remaining} remaining</p> : null}
                </div>
                {isOwned(product) ? (
                  <Link href="/player/cabinet#vault" className="mt-5 inline-flex min-h-12 items-center justify-center gap-2 border border-emerald-300/40 bg-emerald-300/10 px-4 text-sm font-black uppercase text-emerald-200 hover:bg-emerald-300/20">
                    <PackageCheck className="h-4 w-4" aria-hidden="true" />Owned · View in Vault
                  </Link>
                ) : (
                  <button type="button" disabled={!checkoutEnabled || !ownedKeys || busyId !== null || remaining === 0} onClick={() => { setMessage(""); setDeliveryConsent(false); setSelectedProduct(product); }} className="mt-5 inline-flex min-h-12 items-center justify-center gap-2 bg-cyan-300 px-4 text-sm font-black uppercase text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400">
                    <Check className="h-4 w-4" aria-hidden="true" />{!ownedKeys ? "Refresh to check ownership" : checkoutEnabled ? "Buy with Stripe" : "Checkout paused"}
                  </button>
                )}
              </article>;
            })}
          </div>
          </div>
        ) : null}
        {message && !selectedProduct ? <p role="alert" className="mt-5 border border-red-300/30 bg-red-300/10 p-4 text-sm font-semibold text-red-100">{message}</p> : null}
      </section>

      <dialog ref={purchaseDialog} aria-labelledby="store-purchase-title" onCancel={(event) => { if (busyId) event.preventDefault(); }} onClose={() => { setSelectedProduct(null); setDeliveryConsent(false); setMessage(""); }} className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-violet-300/25 bg-[#101020] p-6 text-white shadow-2xl backdrop:bg-black/80 sm:p-8">
        {selectedProduct ? <>
          <p className="text-xs font-black uppercase tracking-widest text-violet-300">DZN Store</p>
          <h2 id="store-purchase-title" className="mt-2 text-2xl font-black">Review your purchase</h2>
          <CurrencyNote />
          <div className="mt-5 flex flex-wrap items-start justify-between gap-4 border-y border-white/10 py-4">
            <div><p className="font-bold">{selectedProduct.name}</p><p className="mt-1 text-sm text-zinc-400">One-time purchase, linked to your DZN account.</p></div>
            <p className="min-w-0 font-black text-cyan-100"><LocalPrice pence={selectedProduct.unit_amount_minor} source={selectedProduct.currency}>{money(selectedProduct.unit_amount_minor, selectedProduct.currency)}</LocalPrice></p>
          </div>
          <label className="mt-5 flex items-start gap-3 text-sm leading-6 text-zinc-300">
            <input type="checkbox" checked={deliveryConsent} onChange={(event) => setDeliveryConsent(event.target.checked)} disabled={busyId !== null} className="mt-1 h-4 w-4 shrink-0 accent-violet-400" />
            <span>{STORE_DELIVERY_CONSENT_TEXT} <Link href="/refunds" className="font-bold text-cyan-200 underline underline-offset-4">Cancellations and refunds</Link></span>
          </label>
          {message ? <p role="alert" className="mt-4 border border-red-300/30 bg-red-300/10 p-3 text-sm text-red-100">{message}</p> : null}
          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" disabled={busyId !== null} onClick={() => purchaseDialog.current?.close()} className="min-h-11 rounded-lg border border-white/20 px-5 text-sm font-bold text-zinc-200 hover:border-white/50 disabled:opacity-50">Cancel</button>
            <button type="button" disabled={!deliveryConsent || busyId !== null} onClick={() => void buy(selectedProduct)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-violet-500 px-5 text-sm font-bold text-white hover:bg-violet-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400">
              {busyId ? <><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />Opening secure checkout</> : "Continue to Stripe"}
            </button>
          </div>
        </> : null}
      </dialog>

      {section === "store" && purchases.length ? <section aria-labelledby="purchase-history" className="border-t border-white/10 bg-[#070a13] py-10">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <h2 id="purchase-history" className="text-2xl font-black uppercase">Your purchases</h2>
          <div className="mt-5 divide-y divide-white/10 border-y border-white/10">
            {purchases.map((purchase) => <div key={purchase.id} className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center">
              <div><p className="font-black text-white">{purchase.product_name}</p><p className="mt-1 text-xs font-bold text-zinc-500">{purchase.order_number}</p></div>
              <p className="text-sm font-black text-cyan-100">{money(purchase.total_amount_minor, purchase.currency)}</p>
              <div className="sm:text-right"><p className="text-xs font-black uppercase text-emerald-200">{purchase.entitlement_status === "active" ? "Entitlement active" : label(purchase.status)}</p><p className="mt-1 text-xs text-zinc-500">{purchase.receipt_number ?? "Receipt pending"}</p><SupporterCardCabinetLink fulfilmentKind={purchase.fulfilment_kind} entitlementStatus={purchase.entitlement_status} /></div>
            </div>)}
          </div>
        </div>
      </section> : null}

      <footer className="border-t border-white/10 py-8"><div className="mx-auto w-full max-w-7xl px-4 text-sm font-bold text-cyan-200 sm:px-6 lg:px-8"><Link href="/legal">Legal &amp; policies</Link></div></footer>
    </main>
  );
}

export function SupporterCardCabinetLink({ fulfilmentKind, entitlementStatus }: { fulfilmentKind: string; entitlementStatus: Purchase["entitlement_status"] }) {
  if (!Object.values(fieldTypes).some(spec => spec.kind === fulfilmentKind) || entitlementStatus !== "active") return null;
  return <Link href="/player/cabinet" className="mt-2 inline-flex min-h-11 items-center text-sm font-bold text-cyan-200 underline underline-offset-4 hover:text-white">View in Player Vault</Link>;
}

function StoreStatus({ icon: Icon, title, detail, spinning = false }: { icon: typeof ShoppingBag; title: string; detail: string; spinning?: boolean }) {
  return <div className="mt-7 flex min-h-36 items-center gap-4 border border-white/10 bg-white/[0.02] p-5"><span className="grid h-11 w-11 shrink-0 place-items-center border border-cyan-300/25 text-cyan-100"><Icon className={`h-5 w-5 ${spinning ? "animate-spin" : ""}`} aria-hidden="true" /></span><div><h3 className="font-black uppercase">{title}</h3><p className="mt-1 text-sm font-semibold leading-6 text-zinc-400">{detail}</p></div></div>;
}
function money(amount: number, currency: string) { return new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100); }
function label(value: string) { return value.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase()); }
function storedRetryKey(key: string) { try { return window.sessionStorage.getItem(key); } catch { return null; } }
function persistRetryKey(key: string, value: string) { try { window.sessionStorage.setItem(key, value); } catch { /* in-memory retry still applies */ } }
function clearRetryKey(key: string) { try { window.sessionStorage.removeItem(key); } catch { /* in-memory key was already cleared */ } }
