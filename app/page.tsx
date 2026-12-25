import type { Metadata } from "next";

import { DznLandingPage } from "@/components/dzn/dzn-landing-page";
import "./network-home.css";

export const metadata: Metadata = {
  title: "Explore DZN Network | DayZ Server Competition Platform",
  description:
    "Find DayZ servers, follow the live rankings, check recent activity and explore DZN tools for players and server owners.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Explore DZN Network",
    description:
      "Discover DayZ communities, live server rankings, events and tools for players and owners.",
    url: "/",
    siteName: "DZN Network",
    type: "website",
  },
};

export default function Home() {
  return <DznLandingPage />;
}
