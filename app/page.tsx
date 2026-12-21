import type { Metadata } from "next";

import { DznFeatureShowcase } from "@/components/dzn/dzn-feature-showcase";

export const metadata: Metadata = {
  title: "Explore DZN Network | DayZ Server Competition Platform",
  description:
    "Explore the live DZN Network feature tour for DayZ server leaderboards, community discovery, player profiles, events, and server-owner tools.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Explore DZN Network",
    description:
      "See the live DZN Network tools and clearly marked previews for DayZ server owners and players.",
    url: "/",
    siteName: "DZN Network",
    type: "website",
  },
};

export default function Home() {
  return <DznFeatureShowcase />;
}
