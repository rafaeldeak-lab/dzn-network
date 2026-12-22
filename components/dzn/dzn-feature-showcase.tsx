"use client";

import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  Compass,
  Gamepad2,
  LockKeyhole,
  Map,
  MessageCircle,
  Server,
  Trophy,
  UserRound,
  Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import { DznFeatureArtwork, type DznFeatureArtworkVariant } from "./dzn-feature-artwork";

type FeatureStatus = "live" | "preview";
type FeatureFilter = "all" | FeatureStatus;

type FeatureCard = {
  id: string;
  number: string;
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
    number: "01",
    category: "COMPETITION",
    title: "Global leaderboards",
    description: "Compare connected servers and player records using activity verified through DZN.",
    artworkSrc: "/media/feature-artwork/leaderboards.webp",
    artwork: "leaderboards",
    icon: Trophy,
    status: "live",
    href: "/leaderboards",
    actionLabel: "Open leaderboards",
  },
  {
    id: "discovery",
    number: "02",
    category: "FIND YOUR COMMUNITY",
    title: "Server discovery",
    description: "Browse DayZ communities, open server profiles and see the activity each community shares.",
    artworkSrc: "/media/feature-artwork/discovery.webp",
    artwork: "discovery",
    icon: Compass,
    status: "live",
    href: "/servers",
    actionLabel: "Browse servers",
  },
  {
    id: "player-hub",
    number: "03",
    category: "PLAYER HUB",
    title: "Your player profile",
    description: "Follow your DZN profile, records and connected communities in one place.",
    artworkSrc: "/media/feature-artwork/player-hub.webp",
    artwork: "player-hub",
    icon: UserRound,
    status: "live",
    href: "/player",
    actionLabel: "Sign in to open",
    requiresLogin: true,
  },
  {
    id: "events",
    number: "04",
    category: "SERVER VS SERVER",
    title: "Events and Server Wars",
    description: "Follow network events and the server-versus-server competition tools built around them.",
    artworkSrc: "/media/feature-artwork/events.webp",
    artwork: "events",
    icon: CalendarDays,
    status: "live",
    href: "/events",
    actionLabel: "Sign in to explore",
    requiresLogin: true,
  },
  {
    id: "owner-tools",
    number: "05",
    category: "FOR SERVER OWNERS",
    title: "Owner tools",
    description: "Link a DayZ server, manage its public profile and work with the tools available to your plan.",
    artworkSrc: "/media/feature-artwork/owner-tools.webp",
    artwork: "owner-tools",
    icon: Wrench,
    status: "live",
    href: "/dashboard",
    actionLabel: "Sign in to open",
    requiresLogin: true,
  },
  {
    id: "network-stats",
    number: "06",
    category: "LIVE NETWORK INTELLIGENCE",
    title: "Live network stats",
    description: "Open the network overview for connected server activity, verified totals and recent DZN signals.",
    artworkSrc: "/media/feature-artwork/network-stats.webp",
    artwork: "network-stats",
    icon: Activity,
    status: "live",
    href: "/network#stats",
    actionLabel: "View network stats",
  },
  {
    id: "community",
    number: "07",
    category: "DZN COMMS",
    title: "Community and help",
    description: "Open moderated global chat, official updates and practical guidance for players and server owners.",
    artworkSrc: "/media/feature-artwork/community.webp",
    artwork: "community",
    icon: MessageCircle,
    status: "live",
    href: "/community",
    actionLabel: "Open DZN Comms",
  },
  {
    id: "games-hub",
    number: "08",
    category: "IN DEVELOPMENT",
    title: "Games Hub rebuild",
    description: "The arcade is being rebuilt into deeper, more polished releases. Verified player records stay protected, and new games will open when they are ready.",
    artworkSrc: "/media/feature-artwork/games-hub.webp",
    artwork: "games-hub",
    icon: Gamepad2,
    status: "preview",
  },
];

const filters: Array<{ key: FeatureFilter; label: string }> = [
  { key: "all", label: "All features" },
  { key: "live", label: "Live now" },
  { key: "preview", label: "Development previews" },
];

export function DznFeatureShowcase() {
  const [filter, setFilter] = useState<FeatureFilter>("all");
  const visibleFeatures = featureCards.filter((feature) => filter === "all" || feature.status === filter);

  return (
    <main className="dzn-feature-showcase">
      <section className="dzn-feature-hero" aria-labelledby="dzn-feature-hero-title">
        <div className="dzn-feature-hero-copy">
          <p className="dzn-feature-eyebrow"><span /> DZN NETWORK / FIELD GUIDE</p>
          <h1 id="dzn-feature-hero-title">
            SURVIVE.
            <br />
            COMPETE.
            <span>BE REMEMBERED.</span>
          </h1>
          <p className="dzn-feature-hero-intro">
            See what DZN can do for DayZ players and server owners. Open the live tools, or inspect a clearly locked preview of what is still being built.
          </p>
          <div className="dzn-feature-hero-actions">
            <Link className="dzn-feature-primary-action" href="/network">
              Enter the live network <ArrowUpRight aria-hidden="true" />
            </Link>
            <Link className="dzn-feature-secondary-action" href="/leaderboards">
              Explore leaderboards <Trophy aria-hidden="true" />
            </Link>
          </div>
          <div className="dzn-feature-hero-proof">
            <span><span className="dzn-feature-live-dot" /> Live routes open directly</span>
            <span><LockKeyhole aria-hidden="true" /> Unfinished concepts stay locked</span>
          </div>
        </div>

        <div className="dzn-feature-hero-visual" role="img" aria-label="DZN network map with linked server hubs">
          <DznFeatureArtwork
            variant="network"
            src="/media/feature-artwork/network-hero.webp"
            priority
            sizes="(max-width: 900px) 100vw, 48vw"
          />
          <div className="dzn-feature-hero-shade" aria-hidden="true" />
          <div className="dzn-feature-console">
            <div className="dzn-feature-console-top">
              <span className="dzn-feature-console-mark">DZN</span>
              <span><span className="dzn-feature-live-dot" /> NETWORK ONLINE</span>
            </div>
            <p>ONE NETWORK.</p>
            <strong>EVERY SERVER.</strong>
            <div className="dzn-feature-console-tags">
              <span><Trophy aria-hidden="true" /> Rankings</span>
              <span><Server aria-hidden="true" /> Communities</span>
              <span><Activity aria-hidden="true" /> Live activity</span>
            </div>
          </div>
          <span className="dzn-feature-visual-caption">DZN NETWORK / INTERACTIVE FEATURE TOUR</span>
        </div>
      </section>

      <section className="dzn-feature-library" id="features" aria-labelledby="dzn-feature-library-title">
        <div className="dzn-feature-library-heading">
          <div>
            <p className="dzn-feature-eyebrow"><span /> OPEN THE NETWORK</p>
            <h2 id="dzn-feature-library-title">Choose your next move.</h2>
            <p>Each live card opens its real DZN destination. Development previews show the direction and stay disabled until the feature is ready.</p>
          </div>
          <div className="dzn-feature-filter" role="group" aria-label="Filter DZN features">
            {filters.map((option) => (
              <button
                key={option.key}
                type="button"
                aria-pressed={filter === option.key}
                onClick={() => setFilter(option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <p className="dzn-feature-results" aria-live="polite">
          Showing {visibleFeatures.length} {visibleFeatures.length === 1 ? "feature" : "features"}
        </p>

        <div className="dzn-feature-grid">
          {visibleFeatures.map((feature) => {
            const Icon = feature.icon;
            return (
              <article
                key={feature.id}
                className={feature.status === "preview" ? "dzn-feature-card dzn-feature-card--locked" : "dzn-feature-card"}
                aria-labelledby={"dzn-feature-" + feature.id}
              >
                <div className="dzn-feature-card-visual">
                  <DznFeatureArtwork
                    variant={feature.artwork}
                    src={feature.artworkSrc}
                    sizes="(max-width: 720px) 100vw, (max-width: 1100px) 50vw, 33vw"
                  />
                  <div className="dzn-feature-card-shade" aria-hidden="true" />
                  <span className={feature.status === "live" ? "dzn-feature-status dzn-feature-status--live" : "dzn-feature-status dzn-feature-status--preview"}>
                    {feature.status === "live" ? <><span className="dzn-feature-live-dot" /> LIVE IN DZN</> : <><LockKeyhole aria-hidden="true" /> DEVELOPMENT PREVIEW</>}
                  </span>
                  <span className="dzn-feature-card-number">{feature.number} / {String(featureCards.length).padStart(2, "0")}</span>
                  {feature.status === "preview" ? (
                    <div className="dzn-feature-lock-mark" aria-hidden="true"><LockKeyhole /></div>
                  ) : null}
                </div>
                <div className="dzn-feature-card-copy">
                  <div className="dzn-feature-card-title-row">
                    <span className="dzn-feature-card-icon"><Icon aria-hidden="true" /></span>
                    <div>
                      <p className="dzn-feature-card-category">{feature.category}</p>
                      <h3 id={"dzn-feature-" + feature.id}>{feature.title}</h3>
                    </div>
                  </div>
                  <p className="dzn-feature-card-description">{feature.description}</p>
                  {feature.status === "live" && feature.href ? (
                    <Link className="dzn-feature-card-action" href={feature.href}>
                      {feature.actionLabel} <ArrowUpRight aria-hidden="true" />
                      {feature.requiresLogin ? <span className="dzn-feature-login-hint">Discord login may be required</span> : null}
                    </Link>
                  ) : (
                    <div className="dzn-feature-locked-action">
                      <button type="button" disabled aria-label={feature.title + " is locked while it is being developed"}>
                        <LockKeyhole aria-hidden="true" /> Locked while in development
                      </button>
                      <p>This is a concept preview. It will open when the feature is ready.</p>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="dzn-feature-entry" aria-labelledby="dzn-feature-entry-title">
        <div>
          <p className="dzn-feature-eyebrow"><span /> READY TO DEPLOY</p>
          <h2 id="dzn-feature-entry-title">Your network starts here.</h2>
          <p>Step into the live DZN overview or go straight to the rankings.</p>
        </div>
        <div className="dzn-feature-entry-actions">
          <Link className="dzn-feature-primary-action" href="/network">
            Enter DZN <ArrowUpRight aria-hidden="true" />
          </Link>
          <Link className="dzn-feature-secondary-action" href="/servers">
            Browse servers <Map aria-hidden="true" />
          </Link>
        </div>
      </section>
    </main>
  );
}
