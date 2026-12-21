import type { Metadata } from "next";

import { DznLandingPage } from "@/components/dzn/dzn-landing-page";

export const metadata: Metadata = {
  title: "DZN Network Live Overview | DayZ Server Competition Platform",
  description:
    "View connected DayZ server activity, live network stats, public leaderboards, server profiles, and verified ADM data on DZN Network.",
  alternates: { canonical: "/network" },
  openGraph: {
    title: "DZN Network Live Overview",
    description:
      "Explore connected DayZ servers, verified activity, network stats, and public competition on DZN Network.",
    url: "/network",
    siteName: "DZN Network",
    type: "website",
  },
};

export default function NetworkHome() {
  return <DznLandingPage />;
}
