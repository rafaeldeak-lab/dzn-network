import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { NavigationProgress } from "@/components/site/navigation-progress";
import { DznCommsLauncher } from "@/components/comms/dzn-comms-launcher";
import { MentionProvider } from "@/components/comms/mention-alerts";
import { BetaStatusBanner } from "@/components/dzn/beta-status-banner";
import { SiteHeaderRoot } from "@/components/site-header";
import "./globals.css";
import "./dzn-navigation.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://dayz-network.com"),
  manifest: "/dzn.webmanifest",
  icons: { apple: "/dzn-192.png" },
  title: "DZN Network | DayZ Server Competition Platform",
  description:
    "DZN Network connects DayZ servers, live ADM stats, server-vs-server leaderboards, factions, and community reputation in one premium competition hub.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-[#02030a] text-zinc-100">
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        <MentionProvider>
          <SiteHeaderRoot />
          <div className="dzn-app-content">
            <BetaStatusBanner />
            {children}
            <DznCommsLauncher />
          </div>
        </MentionProvider>
      </body>
    </html>
  );
}
