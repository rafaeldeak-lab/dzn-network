import type { Metadata } from "next";
import { Suspense } from "react";
import { PlayerMatchup } from "@/components/player/player-matchup";

export const metadata: Metadata = {
  title: "Survivor cards | DZN Network",
  description: "Compare two DZN player cards by DayZ stats, Games XP or earned collectibles.",
  robots: { index: false, follow: false },
};

export default function ComparePage() {
  return <Suspense fallback={<p role="status">Loading survivor cards…</p>}><PlayerMatchup /></Suspense>;
}
