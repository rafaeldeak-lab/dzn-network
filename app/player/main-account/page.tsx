import type { Metadata } from "next";
import { MainAccountForm } from "@/components/player/main-account-form";

export const metadata: Metadata = {
  title: "Main DayZ account | DZN Network",
  robots: { index: false, follow: false },
};

export default function MainAccountPage() {
  return <MainAccountForm />;
}
