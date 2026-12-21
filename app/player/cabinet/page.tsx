import type { Metadata } from "next";
import { CollectionNavigation } from "@/components/vault/collection-navigation";
import { VaultCabinet } from "@/components/vault/vault-cabinet";
import styles from "@/components/vault/vault-cabinet.module.css";

export const metadata: Metadata = {
  title: "Player Vault | DZN Network",
  description: "Your private DZN collection and the collectibles you choose to showcase.",
  robots: { index: false, follow: false },
};

export default function PlayerCabinetPage() {
  return <main className={styles.page}><div className={styles.frame}><CollectionNavigation current="player" /><VaultCabinet scope="player" /></div></main>;
}
