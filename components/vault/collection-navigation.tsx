"use client";

import { useSyncExternalStore } from "react";
import { Award, PackageOpen, PanelsTopLeft, Server, ShoppingBag, UserRound } from "lucide-react";
import Link from "next/link";

const destinations = [
  { id: "store", label: "Store", hint: "Shop & receipts", href: "/store#store-products", icon: ShoppingBag },
  { id: "rewards", label: "Awards", hint: "Earn server badges", href: "/store#rewards", icon: Award },
  { id: "locker", label: "Locker", hint: "Preview cosmetics", href: "/store#locker-preview", icon: PanelsTopLeft },
  { id: "crates", label: "Crates", hint: "Open & replay", href: "/player/cabinet#crates", icon: PackageOpen },
  { id: "player", label: "Player Vault", hint: "Your items & showcase", href: "/player/cabinet", icon: UserRound },
  { id: "server", label: "Server Vault", hint: "Manage server items", href: "/dashboard/vault", icon: Server },
] as const;

export type Destination = typeof destinations[number]["id"];

function subscribe(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener("popstate", callback);
  return () => { window.removeEventListener("hashchange", callback); window.removeEventListener("popstate", callback); };
}

export function useCrateView() {
  return useSyncExternalStore(subscribe, () => window.location.hash === "#crates", () => false);
}

export function CollectionNavigation({ current }: { current: Destination }) {
  const inStore = current !== "player" && current !== "server";
  const crates = useCrateView() && !inStore;
  return (
    <nav className="dzn-collection-nav" aria-label="Store and collections">
      {destinations.map(({ id, label, hint, href, icon: Icon }) => {
        const content = <><Icon aria-hidden="true" /><span>{label}<small>{hint}</small></span></>;
        if ((crates ? "crates" : current) === id) return <span key={id} aria-current="page">{content}</span>;
        if (!inStore && id === "crates") return <a key={id} href="#crates">{content}</a>;
        if (crates && id === current) return <a key={id} href="#vault">{content}</a>;
        if (inStore && href.startsWith("/store#")) return <a key={id} href={href.slice("/store".length)}>{content}</a>;
        return <Link key={id} href={href} prefetch={false}>{content}</Link>;
      })}
    </nav>
  );
}
