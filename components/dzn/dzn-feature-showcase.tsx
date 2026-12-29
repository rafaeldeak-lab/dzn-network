"use client";

import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  Compass,
  Gamepad2,
  LockKeyhole,
  MessageCircle,
  Trophy,
  UserRound,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import { DznFeatureArtwork, FeatureFilm, type DznFeatureArtworkVariant } from "./dzn-feature-artwork";

type FeatureStatus = "live" | "preview";
type FeatureFilter = "all" | FeatureStatus;

type FeatureCard = {
  id: string;
  label: string;
  category: string;
  title: string;
  description: string;
  artworkSrc: string;
  artwork: DznFeatureArtworkVariant;
  icon: LucideIcon;
  status: FeatureStatus;
  href?: string;
  actionLabel?: string;
  requiresLogin?: boolean;
};

const featureCards: FeatureCard[] = [
  {
    id: "leaderboards",
    label: "Rankings",
    category: "COMPETITION",
    title: "Global leaderboards",
    description: "Compare kills, K/D and longest shots across linked servers.",
    artworkSrc: "/media/feature-artwork/leaderboards.webp",
    artwork: "leaderboards",
    icon: Trophy,
    status: "live",
    href: "/leaderboards",
    actionLabel: "Open leaderboards",
  },
  {
    id: "discovery",
    label: "Find servers",
    category: "FIND YOUR COMMUNITY",
    title: "Find your next server",
    description: "Select a pin for server details. Locations are approximate.",
    artworkSrc: "/media/feature-artwork/discovery.webp",
    artwork: "discovery",
    icon: Compass,
    status: "live",
    href: "/servers",
    actionLabel: "Browse servers",
  },
  {
    id: "player-hub",
    label: "Player Hub",
    category: "PLAYER HUB",
    title: "Your player profile",
    description: "Track your records, dress your survivor and show off your rewards.",
    artworkSrc: "/media/feature-artwork/player-hub.webp",
    artwork: "player-hub",
    icon: UserRound,
    status: "live",
    href: "/player",
    actionLabel: "Open Player Hub",
    requiresLogin: true,
  },
  {
    id: "events",
    label: "Server Wars",
    category: "SERVER VS SERVER",
    title: "Events and Server Wars",
    description: "Follow matchups and see how your server ranks.",
    artworkSrc: "/media/feature-artwork/events.webp",
    artwork: "events",
    icon: CalendarDays,
    status: "live",
    href: "/events",
    actionLabel: "View events",
    requiresLogin: true,
  },
  {
    id: "owner-tools",
    label: "Owner tools",
    category: "FOR SERVER OWNERS",
    title: "Owner tools",
    description: "Link your DayZ server, manage its profile and check sync health.",
    artworkSrc: "/media/feature-artwork/owner-tools.webp",
    artwork: "owner-tools",
    icon: Wrench,
    status: "live",
    href: "/dashboard",
    actionLabel: "Manage server",
    requiresLogin: true,
  },
  {
    id: "network-stats",
    label: "Stats",
    category: "LIVE NETWORK INTELLIGENCE",
    title: "Live network stats",
    description: "See online players, linked servers and recent activity.",
    artworkSrc: "/media/feature-artwork/network-stats.webp",
    artwork: "network-stats",
    icon: Activity,
    status: "live",
    href: "#stats",
    requiresLogin: true,
    actionLabel: "View network stats",
  },
  {
    id: "community",
    label: "Chat & help",
    category: "DZN COMMS",
    title: "Community and help",
    description: "Meet players and server owners, catch updates or get help.",
    artworkSrc: "/media/feature-artwork/community.webp",
    artwork: "community",
    icon: MessageCircle,
    status: "live",
    href: "/community",
    actionLabel: "Open DZN Comms",
  },
  {
    id: "games-hub",
    label: "Games",
    category: "IN DEVELOPMENT",
    title: "Games Hub rebuild",
    description: "Preview the new arcade while we rebuild the Games Hub.",
    artworkSrc: "/media/feature-artwork/games-hub.webp",
    artwork: "games-hub",
    icon: Gamepad2,
    status: "preview",
  },
];

const filters: Array<{ key: FeatureFilter; label: string }> = [
  { key: "all", label: "All features" },
  { key: "live", label: "Live now" },
  { key: "preview", label: "Previews" },
];

export function DznFeatureShowcase({ signedIn, checking, connected }: { signedIn: boolean; checking: boolean; connected: boolean }) {
  const [filter, setFilter] = useState<FeatureFilter>("all");
  const [selected, setSelected] = useState("leaderboards");
  const visibleFeatures = featureCards.filter((feature) => filter === "all" || feature.status === filter);
  const feature = visibleFeatures.find((item) => item.id === selected) ?? visibleFeatures[0];
  return (
    <section className="dzn-guide" aria-label="Feature explorer">
      <div className="dzn-guide-picker">
        <div className="dzn-guide-filter" role="group" aria-label="Filter DZN features">
          {filters.map((option) => (
            <button key={option.key} type="button" aria-pressed={filter === option.key}
              onClick={() => setFilter(option.key)}>
              {option.label}
            </button>
          ))}
        </div>
        <div className="dzn-guide-list" role="group" aria-label="Choose a feature">
          {visibleFeatures.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} type="button" aria-pressed={feature.id === item.id}
                aria-controls="guide-preview" onClick={() => setSelected(item.id)}>
                <Icon aria-hidden="true" />
                {item.label}
                {item.status === "preview" && <LockKeyhole aria-label="In development" />}
              </button>
            );
          })}
        </div>
      </div>
      <FeatureStage feature={feature} signedIn={signedIn} checking={checking} connected={connected} />
    </section>
  );
}

export function NetworkPreview({ id }: { id: "events" | "discovery" }) {
  const feature = featureCards.find((item) => item.id === id);
  if (!feature) return null;
  return (
    <div className="dzn-guide-preview">
      <FeatureStage feature={feature} signedIn={false} connected={false} preview />
    </div>
  );
}

function FeatureStage({ feature, signedIn, checking = false, connected, preview = false }: {
  feature: FeatureCard;
  signedIn: boolean;
  connected: boolean;
  preview?: boolean;
  checking?: boolean;
}) {
  const guestRankings = feature.id === "leaderboards" && !checking && !signedIn;
  const sizes = "(max-width: 800px) 100vw, 55vw";
  const setup = feature.id === "owner-tools" && !connected;
  const signIn = feature.requiresLogin && !signedIn;
  const destination = setup ? "/setup" : feature.id === "network-stats" && signIn ? "/#stats" : feature.href;
  const action = setup ? "Set up a server" : feature.actionLabel;
  const exampleTour = ["player-hub", "owner-tools", "network-stats", "community", "games-hub"].includes(feature.id);

  return (
    <article id="guide-preview" className="dzn-guide-stage">
      <div className={guestRankings ? "dzn-guide-scene dzn-guide-film" : "dzn-guide-scene"} key={feature.id}>
        {guestRankings ? (
          <FeatureFilm
            src="/media/feature-artwork/rankings-guest.mp4"
            hdSrc="/media/feature-artwork/rankings-guest-hd.mp4"
            poster="/media/feature-artwork/rankings-guest.webp"
            sizes={sizes}
          />
        ) : (
          <DznFeatureArtwork variant={feature.artwork} src={feature.artworkSrc} sizes={sizes} />
        )}
        {exampleTour && <span className="dzn-guide-demo-label">Screen tour · example data</span>}
      </div>
      <div className="dzn-guide-details">
        <div aria-live="polite" aria-atomic="true">
          <p className="dzn-hub-kicker">{feature.status === "preview" ? "DEVELOPMENT PREVIEW" : preview && feature.id !== "discovery" ? "PREVIEW" : feature.category}</p>
          <h2>{feature.title}</h2>
          <p>{preview && feature.id !== "discovery" ? "Sign in to see current standings and build rankings." : feature.description}</p>
        </div>
        {feature.status === "live" && destination ? (
          <a className="dzn-hub-action" href={signIn ? "/login?returnTo=" + encodeURIComponent(destination) : destination}>
            {signIn ? "Sign in to explore" : action}
            <ArrowUpRight aria-hidden="true" />
          </a>
        ) : (
          <div className="dzn-feature-locked-action">
            <button type="button" disabled aria-label="Games Hub is in development">
              <LockKeyhole aria-hidden="true" /> Coming soon
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
