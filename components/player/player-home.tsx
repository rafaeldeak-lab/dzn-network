"use client";

import { serverModeLabel } from "@/lib/server-modes";
import {
  Activity,
  BookmarkCheck,
  Box,
  ChevronDown,
  Compass,
  Crosshair,
  LayoutGrid,
  Skull,
  Target,
  CalendarDays,
  ChevronRight,
  CircleAlert,
  Crown,
  ExternalLink,
  Gamepad2,
  Hammer,
  Loader2,
  LockKeyhole,
  Pencil,
  Radio,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Trophy,
  UserRound,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { DznCommsLauncher } from "@/components/comms/dzn-comms-launcher";
import { PlayerGameIdentityLinks } from "@/components/player/player-game-identity-links";
import field from "./profile-station.module.css";
import { PrivateSupporterCards } from "@/components/player/private-supporter-cards";
import { PlayerProfilePrivacySettings } from "@/components/player/profile-privacy-settings";
import { SiteHeaderAuthState } from "@/components/site-header";
import type { AuthResponse } from "@/components/onboarding/types";
import { Nightfall } from "./nightfall";
import hub from "./player-hub.module.css";
import { publicMapLabel } from "@/lib/showcase-labels";

type PlayerHomeMode = "home" | "profile";
type ProfileSectionId = "profile-summary" | "game-account" | "profile-settings";
type PlayerAuthState =
  | { status: "loading"; user: null; navigation: null; linkedServerCount: 0 }
  | { status: "logged_out"; user: null; navigation: null; linkedServerCount: 0 }
  | {
      status: "logged_in";
      user: NonNullable<AuthResponse["user"]>;
      navigation: AuthResponse["navigation"] | null;
      linkedServerCount: number;
    }
  | { status: "error"; user: null; navigation: null; linkedServerCount: 0 };

type PlayerHubState =
  | { status: "idle"; data: null; message: null }
  | { status: "loading"; data: null; message: null }
  | { status: "ready"; data: PlayerHubPayload; message: null }
  | { status: "unauthorized"; data: null; message: string }
  | { status: "error"; data: null; message: string };

type PlayerHubCommunitySource = "player_discord_community_memberships" | "cached_discord_manageable_guilds" | "unavailable";

type CommunityRefreshState =
  | { status: "idle"; message: null; refreshedAt: null; requiresRelogin: false }
  | { status: "refreshing"; message: string; refreshedAt: null; requiresRelogin: false }
  | { status: "success"; message: string; refreshedAt: string | null; requiresRelogin: false }
  | { status: "error"; message: string; refreshedAt: null; requiresRelogin: boolean };

type PlayerHubRequestResult =
  | { status: "ready"; data: PlayerHubPayload }
  | { status: "unauthorized" | "error"; message: string };

type PlayerHubPayload = {
  ok: true;
  generated_at: string;
  account: {
    display_name: string;
    avatar_url: string | null;
    player_home_href: string;
    private_profile_href: string;
  };
  saved_servers: PlayerHubSavedServer[];
  saved_server_ids: string[];
  matched_communities: PlayerHubCommunity[];
  discord_membership_status: {
    source: PlayerHubCommunitySource;
    last_checked_at: string | null;
    refresh_href: string;
    refresh_method: "POST";
    requires_relogin: boolean;
    private: true;
    presentation_only: true;
    message: string;
  };
  suggested_events: PlayerHubEvent[];
  suggested_event_relevance: {
    private: true;
    presentation_only: true;
    uses_followed_servers: boolean;
    uses_matched_communities: boolean;
    message: string;
  };
  profile_entries: PlayerHubProfileEntry[];
  profile_summary: PlayerHubProfileSummary;
  progression_summary: PlayerHubProgressionSummary;
  command_centre: {
    available: boolean;
  };
  survival_command: {
    available: boolean;
  };
  owner_setup: {
    href: string;
    gated: true;
    requires_entitlement: true;
    label: string;
    description: string;
  };
  sources: {
    saved_servers: "player_saved_servers" | "unavailable";
    matched_communities: PlayerHubCommunitySource;
    suggested_events: "public_competitive_events" | "unavailable";
    profile_progression: "player_profiles" | "unavailable";
  };
  fairness_boundary: string[];
};

type PlayerHubSavedServer = {
  linked_server_id: string;
  public_slug: string;
  server_name: string;
  server_type: string;
  guild_name: string | null;
  guild_icon_url: string | null;
  platform: string | null;
  map_name: string | null;
  public_short_description: string | null;
  current_players: number | null;
  max_players: number | null;
  player_count_status: string;
  saved_at: string;
};

type PlayerHubCommunityServer = {
  linked_server_id: string;
  public_slug: string;
  server_name: string;
  server_type: string;
  platform: string | null;
  map_name: string | null;
  current_players: number | null;
  max_players: number | null;
  player_count_status: string;
};

type PlayerHubCommunity = {
  guild_id: string;
  name: string;
  icon_url: string | null;
  relationship: PlayerHubCommunityRelationship;
  relationship_label: string;
  public_server_count: number;
  matched_servers: PlayerHubCommunityServer[];
};

type PlayerHubCommunityRelationship = "member" | "owner" | "administrator" | "matched";

type PlayerHubEvent = {
  id: string;
  name: string;
  slug: string;
  href: string;
  description: string;
  category: string;
  category_label: string;
  event_type: string;
  event_type_label: string;
  status: string;
  status_label: string;
  starts_at: string | null;
  ends_at: string | null;
  registered_servers: number;
  server_limit: number | null;
  relevance: {
    level: "followed_server" | "matched_community" | "public_network";
    label: string;
    reasons: string[];
    presentation_only: true;
  };
};

type PlayerHubProfileEntry = {
  key: string;
  label: string;
  href: string;
  status: string;
  description: string;
};

type PlayerHubProfileSummary = {
  display_name: string;
  private_profile_href: string;
  public_profile_href: string | null;
  public_profile_status: "published" | "private" | "not_published" | "unavailable";
  public_profile_message: string;
  linked_game_profiles: number | null;
  linked_public_servers: number | null;
  last_seen_at: string | null;
  source: "player_profiles" | "unavailable";
  private: true;
  presentation_only: true;
};

type PlayerHubProgressionSummary = {
  status: "stats_available" | "empty" | "unavailable";
  source: "player_profiles" | "unavailable";
  gameplay_totals: {
    kills: number | null;
    deaths: number | null;
    suicides: number | null;
    longest_kill_distance: number | null;
  };
  featured_server: {
    linked_server_id: string;
    public_slug: string;
    server_name: string;
    server_type: string;
    platform: string | null;
    map_name: string | null;
    kills: number;
    deaths: number;
    longest_kill_distance: number;
    last_seen_at: string | null;
  } | null;
  tracks: Array<{
    key: "xp" | "challenges" | "calling_cards";
    label: string;
    status: "future_earned_runtime";
    description: string;
  }>;
  message: string;
  private: true;
  presentation_only: true;
};

type PlayerActionCard = {
  art?: string;
  href: string;
  title: string;
  description: string;
  icon: ReactNode;
  tone: "cyan" | "violet" | "amber" | "emerald";
};

const playerActionCards: PlayerActionCard[] = [
  {
    href: "/command-centre", title: "Command Centre", description: "Build your private settlement",
    art: "/media/player-hub/command-centre.webp", icon: <Hammer aria-hidden="true" />, tone: "amber",
  },
  {
    href: "/survival-command", title: "Survival Command", description: "Deploy your field team",
    art: "/media/player-hub/survival-command.webp", icon: <Activity aria-hidden="true" />, tone: "cyan",
  },
  {
    href: "/player/compare", title: "Survivor Cards", description: "Compare your stats and collection with a friend",
    icon: <Users aria-hidden="true" />, tone: "violet",
  },
  {
    href: "/player/cabinet#crates", title: "Crates", description: "Go straight to your reward crates",
    icon: <Box aria-hidden="true" />, tone: "amber",
  },
  {
    href: "/servers", title: "Server Network", description: "Discover servers to follow",
    icon: <Radio aria-hidden="true" />, tone: "cyan",
  },
  {
    href: "/leaderboards", title: "Leaderboards", description: "Browse the public rankings",
    icon: <Trophy aria-hidden="true" />, tone: "amber",
  },
  {
    href: "/games", title: "Games Hub", description: "Maintenance status for games and website-only progression",
    icon: <Gamepad2 aria-hidden="true" />, tone: "violet",
  },
  {
    href: "/player/fair-play", title: "Fair Play", description: "Verify your account or check a report",
    icon: <ShieldCheck aria-hidden="true" />, tone: "emerald",
  },
];

const ownerSetupFallbackHref = "/pricing?intent=owner_setup&returnTo=%2Fsetup";

async function requestPlayerHub(): Promise<PlayerHubRequestResult> {
  const response = await fetch("/api/player/hub", { cache: "no-store", credentials: "include" });
  const payload = (await response.json().catch(() => null)) as Partial<PlayerHubPayload> & { message?: string } | null;

  if (response.status === 401) {
    return {
      status: "unauthorized",
      message: payload?.message ?? "Log in with Discord to open your Player Hub.",
    };
  }
  if (!response.ok || !payload?.ok) {
    return {
      status: "error",
      message: payload?.message ?? "Player Hub data is not available right now.",
    };
  }

  return { status: "ready", data: payload as PlayerHubPayload };
}

export function PlayerHome({ mode }: { mode: PlayerHomeMode }) {
  const [profileReturnTo, setProfileReturnTo] = useState("/player/profile");
  const returnTo = mode === "profile" ? profileReturnTo : "/player";
  const [authState, setAuthState] = useState<PlayerAuthState>({
    status: "loading",
    user: null,
    navigation: null,
    linkedServerCount: 0,
  });
  const [hubState, setHubState] = useState<PlayerHubState>({
    status: "idle",
    data: null,
    message: null,
  });
  const [communityRefresh, setCommunityRefresh] = useState<CommunityRefreshState>({
    status: "idle",
    message: null,
    refreshedAt: null,
    requiresRelogin: false,
  });
  const hubUserId = authState.status === "logged_in" ? authState.user.id : null;
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);
  const [activeProfileSection, setActiveProfileSection] = useState<ProfileSectionId>("profile-summary");
  const [visitedProfileSections, setVisitedProfileSections] = useState<Set<ProfileSectionId>>(() => new Set(["profile-summary"]));

  useEffect(() => {
    if (mode !== "profile") return;
    const syncSectionFromHash = () => {
      const section = profileSectionFromHash(window.location.hash);
      const nextSection = section ?? "profile-summary";
      setActiveProfileSection(nextSection);
      setVisitedProfileSections((current) => {
        if (current.has(nextSection)) return current;
        const next = new Set(current);
        next.add(nextSection);
        return next;
      });
      setProfileReturnTo(section ? `/player/profile#${section}` : "/player/profile");
    };
    syncSectionFromHash();
    window.addEventListener("hashchange", syncSectionFromHash);
    return () => window.removeEventListener("hashchange", syncSectionFromHash);
  }, [mode]);

  useEffect(() => {
    if (mode !== "profile" || authState.status !== "logged_in") return;
    const requestedSection = profileSectionFromHash(window.location.hash);
    if (!requestedSection || requestedSection !== activeProfileSection) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(requestedSection);
      if (!target) return;
      const top = target.getBoundingClientRect().top;
      if (top < 150 || top > window.innerHeight * 0.64) {
        target.scrollIntoView({ block: "start", behavior: "auto" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [mode, authState.status, activeProfileSection]);

  useEffect(() => {
    let activeRequest = true;

    fetch("/api/auth/me", { cache: "no-store", credentials: "include" })
      .then(async (response) => {
        if (!activeRequest) return;
        if (!response.ok) {
          setAuthState({ status: "logged_out", user: null, navigation: null, linkedServerCount: 0 });
          return;
        }

        const payload = (await response.json().catch(() => null)) as AuthResponse | null;
        if (!payload?.authenticated || !payload.user) {
          setAuthState({ status: "logged_out", user: null, navigation: null, linkedServerCount: 0 });
          return;
        }

        setAuthState({
          status: "logged_in",
          user: payload.user,
          navigation: payload.navigation ?? null,
          linkedServerCount: Array.isArray(payload.linkedServers) ? payload.linkedServers.length : payload.linkedServer ? 1 : 0,
        });
      })
      .catch(() => {
        if (activeRequest) setAuthState({ status: "error", user: null, navigation: null, linkedServerCount: 0 });
      });

    return () => {
      activeRequest = false;
    };
  }, []);

  useEffect(() => {
    if (!hubUserId) return;
    let activeRequest = true;

    requestPlayerHub()
      .then((result) => {
        if (!activeRequest) return;
        if (result.status === "ready") {
          setHubState({ status: "ready", data: result.data, message: null });
          return;
        }
        setHubState({ status: result.status, data: null, message: result.message });
      })
      .catch(() => {
        if (activeRequest) {
          setHubState({ status: "error", data: null, message: "Player Hub data is not available right now." });
        }
      });

    return () => {
      activeRequest = false;
    };
  }, [hubUserId, profileRefreshKey]);

  function refreshProfileSummary() {
    setHubState({ status: "loading", data: null, message: null });
    setProfileRefreshKey((value) => value + 1);
  }

  function openProfileSection(section: ProfileSectionId) {
    const sectionHash = `#${section}`;
    if (activeProfileSection === section && window.location.hash === sectionHash) return;
    setActiveProfileSection(section);
    setVisitedProfileSections((current) => {
      if (current.has(section)) return current;
      const next = new Set(current);
      next.add(section);
      return next;
    });
    setProfileReturnTo(`/player/profile${sectionHash}`);
    window.history.pushState(null, "", sectionHash);
  }

  async function refreshCommunityMatches() {
    if (communityRefresh.status === "refreshing") return;

    setCommunityRefresh({
      status: "refreshing",
      message: "Checking Discord memberships for private Player Hub matches.",
      refreshedAt: null,
      requiresRelogin: false,
    });

    try {
      const response = await fetch("/api/player/community-memberships/refresh", {
        method: "POST",
        cache: "no-store",
        credentials: "include",
        headers: { accept: "application/json" },
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        refreshed_at?: string | null;
        requires_relogin?: boolean;
      } | null;

      if (!response.ok || !payload?.ok) {
        setCommunityRefresh({
          status: "error",
          message: payload?.message ?? "Discord community matching could not be refreshed right now.",
          refreshedAt: null,
          requiresRelogin: Boolean(payload?.requires_relogin || response.status === 401),
        });
        return;
      }

      const nextHub = await requestPlayerHub();
      if (nextHub.status === "ready") {
        setHubState({ status: "ready", data: nextHub.data, message: null });
      } else {
        setHubState({ status: nextHub.status, data: null, message: nextHub.message });
      }

      setCommunityRefresh({
        status: "success",
        message: payload.message ?? "Discord community matching was refreshed for your private Player Hub.",
        refreshedAt: payload.refreshed_at ?? new Date().toISOString(),
        requiresRelogin: false,
      });
    } catch {
      setCommunityRefresh({
        status: "error",
        message: "Discord community matching could not be refreshed right now.",
        refreshedAt: null,
        requiresRelogin: false,
      });
    }
  }

  const profileHandlePreview = useMemo(() => {
    if (authState.status !== "logged_in") return "Player";
    if (hubState.status === "ready") return hubState.data.account.display_name;
    return authState.user.username || "DZN Player";
  }, [authState, hubState]);

  const headerNavigation = authState.status === "logged_in" ? authState.navigation : null;
  const hubData = hubState.status === "ready" ? hubState.data : null;
  const visiblePlayerActionCards = playerActionCards.filter((card) => {
    if (card.href === "/command-centre") return hubData?.command_centre?.available === true;
    if (card.href === "/survival-command") return hubData?.survival_command?.available === true;
    return true;
  });

  return (
    <main className="relative min-h-screen overflow-x-clip bg-[#02030a] text-white">
      <SiteHeaderAuthState
        authenticated={authState.status === "logged_in"}
        checkingAccount={authState.status === "loading"}
        navigation={headerNavigation}
        returnTo={returnTo}
      />

      {mode === "profile" && <>
      <div
        className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-28"
        style={{ backgroundImage: "linear-gradient(180deg, rgba(2, 3, 10, 0.24), rgba(2, 3, 10, 0.98)), url('/media/dzn-cinematic-survivor.png')" }}
        aria-hidden="true"
      />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_18%_16%,rgba(34,211,238,0.22),transparent_24%),radial-gradient(circle_at_78%_18%,rgba(168,85,247,0.2),transparent_26%),linear-gradient(rgba(125,211,252,0.06)_1px,transparent_1px),linear-gradient(90deg,rgba(168,85,247,0.05)_1px,transparent_1px)] bg-[size:auto,auto,120px_120px,120px_120px]" aria-hidden="true" />

      </>}
      <section className={mode === "home" ? hub.page : "relative mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 pb-28 pt-5 sm:px-6 lg:px-8"}>
        {mode === "home" ? (
          <TacticalPlayerHub
            authState={authState}
            hubState={hubState}
            communityRefresh={communityRefresh}
            onRefreshCommunityMatches={refreshCommunityMatches}
            profileHandlePreview={profileHandlePreview}
            linkedServerCount={authState.linkedServerCount}
            routes={visiblePlayerActionCards}
            onRetry={refreshProfileSummary}
          />
        ) : (
          <>
          {authState.status === "logged_in" ? (
            <ProfilePageIntro displayName={profileHandlePreview} section={activeProfileSection} />
          ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
          <div className="rounded-lg border border-cyan-300/25 bg-slate-950/78 p-5 shadow-[0_0_42px_rgba(34,211,238,0.12)] backdrop-blur">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-md border border-cyan-300/35 bg-cyan-300/10 px-3 py-1 text-xs font-black uppercase text-cyan-100">
                <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                Free Player Access
              </span>
              <span className="inline-flex items-center gap-2 rounded-md border border-violet-300/30 bg-violet-300/10 px-3 py-1 text-xs font-black uppercase text-violet-100">
                <UserRound aria-hidden="true" className="h-4 w-4" />
                Discord Login
              </span>
            </div>

            <div className="mt-6 max-w-3xl">
              <h1 className="text-3xl font-black uppercase leading-tight text-white sm:text-4xl lg:text-5xl">
                Personal Player Profile
              </h1>
              <p className="mt-4 max-w-2xl text-base font-semibold leading-7 text-slate-200">
                Your private profile entry point keeps personal player tools separate from owner setup, billing, and competitive scoring.
              </p>
            </div>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href={`/login?returnTo=${encodeURIComponent(returnTo)}`}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-cyan-200/60 bg-cyan-300 px-4 text-sm font-black uppercase text-slate-950"
              >
                Login With Discord
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
          </div>

          <aside className="rounded-lg border border-violet-300/25 bg-slate-950/78 p-5 backdrop-blur">
            <p className="text-xs font-black uppercase text-cyan-100">Account State</p>
            {authState.status === "loading" ? (
              <div className="mt-4 rounded-md border border-cyan-300/20 bg-cyan-300/8 p-4 text-sm font-semibold text-slate-200">
                Checking your Discord session...
              </div>
            ) : null}
            {authState.status === "logged_out" || authState.status === "error" ? (
              <div className="mt-4 rounded-md border border-amber-300/30 bg-amber-300/10 p-4">
                <p className="font-black text-white">Login required</p>
                <p className="mt-2 text-sm font-semibold leading-6 text-slate-300">
                  Player pages are free, but DZN still needs Discord login before loading account details.
                </p>
              </div>
            ) : null}
          </aside>
        </div>
          )}

        {authState.status === "logged_in" ? (
          <ProfileWorkspaceNavigation activeSection={activeProfileSection} onSelect={openProfileSection} />
        ) : (
          <LoggedOutHubPreview />
        )}

        {mode === "profile" && authState.status === "logged_in" ? (
          <div className={field.panels}>
            {visitedProfileSections.has("profile-summary") ? (
              <div hidden={activeProfileSection !== "profile-summary"}><ProfileProgressionPanel state={hubState} showPrivateSupporterCards /></div>
            ) : null}
            {visitedProfileSections.has("game-account") ? (
              <div id="game-account" hidden={activeProfileSection !== "game-account"} className="scroll-mt-72 md:scroll-mt-44"><PlayerGameIdentityLinks /></div>
            ) : null}
            {visitedProfileSections.has("profile-settings") ? (
              <div hidden={activeProfileSection !== "profile-settings"}><PlayerProfilePrivacySettings onSaved={refreshProfileSummary} /></div>
            ) : null}
          </div>
        ) : null}
        </>
        )}
      </section>
    </main>
  );
}

function TacticalPlayerHub({
  authState,
  hubState,
  communityRefresh,
  onRefreshCommunityMatches,
  profileHandlePreview,
  linkedServerCount,
  routes,
  onRetry,
}: {
  onRetry: () => void;
  authState: PlayerAuthState;
  hubState: PlayerHubState;
  communityRefresh: CommunityRefreshState;
  onRefreshCommunityMatches: () => void;
  profileHandlePreview: string;
  linkedServerCount: number;
  routes: PlayerActionCard[];
}) {
  const hubData = hubState.status === "ready" ? hubState.data : null;
  const isLoggedIn = authState.status === "logged_in";
  const profileAvatarUrl = hubData?.account.avatar_url ?? null;
  const profileName = hubData?.account.display_name ?? profileHandlePreview;
  const profile = hubData?.profile_summary;
  const progression = hubData?.progression_summary;
  const stats = progression?.status === "stats_available" ? progression.gameplay_totals : null;
  const server = progression?.featured_server;
  const [panel, setPanel] = useState<HubPanel>("communities");
  const [showLinks, setShowLinks] = useState(false);

  const sections = [
    { id: "communities", label: "Communities", icon: Users, total: hubData?.matched_communities.length, source: hubData?.sources.matched_communities },
    { id: "saved", label: "Saved", icon: BookmarkCheck, total: hubData?.saved_servers.length, source: hubData?.sources.saved_servers },
    { id: "events", label: "Events", icon: CalendarDays, total: hubData?.suggested_events.length, source: hubData?.sources.suggested_events },
  ] as const;

  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash.slice(1);
      setPanel(hash === "saved" || hash === "events" ? hash : "communities");
      setShowLinks(false);
    };
    const desktop = window.matchMedia("(min-width: 1200px)");
    const closeLinks = () => setShowLinks(false);
    desktop.addEventListener("change", closeLinks);
    sync();
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      desktop.removeEventListener("change", closeLinks);
    };
  }, []);

  function openPanel(next: HubPanel) {
    setShowLinks(false);
    if (next === panel) return;
    setPanel(next);
    window.history.pushState(null, "", "#" + next);
  }

  return (
    <div className={hub.station}>
      <Nightfall />
      <div className={hub.comms}><DznCommsLauncher inSettingsHeader /></div>
      <div className={hub.frame}>
        <section className={hub.hero} aria-label="Player Hub summary" id="profile-summary">
          <div className={hub.intro}>
            <h1 className={hub.eyebrow}><Radio size={16} aria-hidden="true" /> Player Hub</h1>
            {isLoggedIn ? <>
              <div className={hub.identity}>
                <DiscordIdentityAvatar displayName={profileName} avatarUrl={profileAvatarUrl} size="hero" />
                <div>
                  <strong title={profileName} dir="auto">{profileName}</strong>
                  <span><ShieldCheck size={15} aria-hidden="true" /> Discord verified</span>
                </div>
              </div>
              <nav className={hub.actions} aria-label="My profile actions">
                <Link href="/player/cabinet"><Box size={17} aria-hidden="true" />Player Vault</Link>
                <Link href="/player/profile"><UserRound size={16} aria-hidden="true" />My Profile</Link>
                <a href="/player/profile#profile-settings" aria-label="Edit profile" title="Edit profile"><Pencil size={16} aria-hidden="true" /></a>
                {profile?.public_profile_status === "published" && profile.public_profile_href ? (
                  <Link href={profile.public_profile_href} aria-label="View public profile" title="View public profile"><ExternalLink size={16} aria-hidden="true" /></Link>
                ) : null}
              </nav>
            </> : authState.status === "loading" ? (
              <div className={hub.busy} role="status"><Loader2 size={20} className="animate-spin"/> Checking your account.</div>
            ) : <>
              <h2>Your next chapter starts here.</h2>
              <p>Sign in to see your stats, communities and Player Vault.</p>
              <Link className={hub.login} href="/login?returnTo=%2Fplayer">Login With Discord <ChevronRight size={16}/></Link>
            </>}
          </div>
          {isLoggedIn && (
            <div className={hub.stats} aria-label="My Player Stats" role="group">
              <dl aria-label="Player statistics" title="Total deaths include natural deaths. Ranked K/D counts PvP deaths and suicides.">
                <HubStat label="Kills" value={stats?.kills} icon={Crosshair} />
                <HubStat label="Total deaths" value={stats?.deaths} icon={Skull} />
                <HubStat label="Suicides" value={stats?.suicides} icon={Activity} />
                <HubStat label="Longest kill" value={stats?.longest_kill_distance == null ? null : formatDistance(stats.longest_kill_distance)} icon={Target} />
              </dl>
              <div className={hub.source}>
                {server ? <Link href={`/servers/profile?slug=${encodeURIComponent(server.public_slug)}`}>
                  <Radio size={15} aria-hidden="true" /><span>Featured server<b>{server.server_name}</b></span><ChevronRight size={15}/>
                </Link> : progression ? <span>{progression.message}</span> : null}
                <a href="/player/profile#game-account"><Gamepad2 size={16} aria-hidden="true" />Game account</a>
              </div>
            </div>
          )}
        </section>

        {isLoggedIn && <div className={hub.workspace} data-links={showLinks}>
          <div className={hub.switcher} role="group" aria-label="Player Hub sections">
            {sections.map(({ id, label, icon: Icon, total, source }) => (
              <button key={id} type="button" aria-controls="network-panel" aria-pressed={panel === id && !showLinks} onClick={() => openPanel(id)}>
                <Icon size={17} aria-hidden="true"/><span>{label}</span>
                {source !== "unavailable" && total != null && <b>{total}</b>}
              </button>
            ))}
            <button type="button" className={hub.explore} aria-expanded={showLinks} aria-controls="destinations"
              onClick={() => setShowLinks(!showLinks)}><LayoutGrid size={17} aria-hidden="true"/>Explore</button>
          </div>
          <div id="network-panel" className={hub.panel} key={panel} role="region" aria-label={sections.find(item => item.id === panel)?.label}>
            <PlayerHubDataPanels panel={panel} state={hubState} refreshState={communityRefresh}
              onRefreshCommunityMatches={onRefreshCommunityMatches} onRetry={onRetry} />
          </div>
          <aside id="destinations" className={hub.links}>
            <h2><Compass size={18} aria-hidden="true"/>Quick access</h2>
            <nav aria-label="Player Hub destinations">
              {routes.map(route => (
                <Link key={route.href} href={route.href} data-tone={route.tone} title={route.description}
                  className={route.art ? hub.banner : undefined}>
                  {route.art && <span className={hub.art} aria-hidden="true" style={{backgroundImage: `url('${route.art}')`}}/>}
                  {route.icon}<span>{route.title}{route.href === "/games" && <small>Maintenance</small>}</span><ChevronRight size={15} aria-hidden="true"/>
                </Link>
              ))}
            </nav>
            <OwnerSetupBoundary linkedServerCount={linkedServerCount} ownerSetupHref={hubData?.owner_setup.href ?? ownerSetupFallbackHref} />
          </aside>
        </div>}
      </div>
    </div>
  );
}

type HubPanel = "communities" | "saved" | "events";

function HubStat({ label, value, icon: Icon }: { label: string; value?: string | number | null; icon: typeof Crosshair }) {
  return <div><dt><Icon size={19} aria-hidden="true" />{label}</dt><dd key={value}>{value ?? "--"}</dd></div>;
}

function DiscordIdentityAvatar({ displayName, avatarUrl, size }: { displayName: string; avatarUrl: string | null; size: "hero" | "profile" | "summary" }) {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const safeAvatarUrl = safeAuthenticatedDiscordAvatarUrl(avatarUrl);
  const initial = initialsFromName(displayName).slice(0, 1);
  const dimensionClass = size === "hero"
    ? "h-16 w-16 text-2xl"
    : size === "profile"
      ? "h-20 w-20 text-3xl"
      : "h-14 w-14 text-xl";

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden border-2 border-cyan-200/60 bg-cyan-300/10 font-black text-cyan-100 ${dimensionClass}`} role="img" aria-label={`${displayName} Discord profile`}>
      <span aria-hidden="true">{initial}</span>
      {safeAvatarUrl && safeAvatarUrl !== failedAvatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- private session identity has an authenticated Discord CDN URL.
        <img src={safeAvatarUrl} alt="" className="absolute inset-0 h-full w-full object-cover" onError={() => setFailedAvatarUrl(safeAvatarUrl)} />
      ) : null}
      <span className="absolute bottom-1 right-1 h-3 w-3 border-2 border-[#050914] bg-emerald-400" aria-label="Discord connected" />
    </span>
  );
}

function ProfileWorkspaceNavigation({
  activeSection,
  onSelect,
}: {
  activeSection: ProfileSectionId;
  onSelect: (section: ProfileSectionId) => void;
}) {
  const sections: Array<{ id: ProfileSectionId; label: string; icon: ReactNode }> = [
    { id: "profile-summary", label: "Overview", icon: <UserRound aria-hidden="true" /> },
    { id: "game-account", label: "Game Stats", icon: <Gamepad2 aria-hidden="true" /> },
    { id: "profile-settings", label: "Privacy & Sharing", icon: <Share2 aria-hidden="true" /> },
  ];
  return (
    <nav aria-label="Profile sections" className={field.tabs}>
      {sections.map(({ id, label, icon }) => (
        <button key={id} type="button" onClick={() => onSelect(id)} aria-current={activeSection === id ? "page" : undefined}>
          {icon}<span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

function ProfilePageIntro({ displayName, section }: { displayName: string; section: ProfileSectionId }) {
  const [paused, setPaused] = useState(false);
  return (
    <header className={field.banner} data-paused={paused}>
      <div className={field.scene} key={section} data-view={section} aria-hidden="true">
        <div className={field.haze} />
        {section === "profile-summary" ? <div className={field.flock}>
          {[0,1,2,3,4].map(i => <span key={i}><i/><i/></span>)}
        </div> : <div className={field.sweep} />}
        <div className={field.signal} />
      </div>
      <div className={field.topline}>
        <Link href="/player"><ChevronRight aria-hidden="true" /> Player Hub</Link>
        <div>
          <Link href="/servers">Servers <ExternalLink aria-hidden="true"/></Link>
          <Link href="/player/fair-play"><ShieldCheck aria-hidden="true"/> Fair Play</Link>
          <button type="button" aria-label={paused ? "Resume motion" : "Pause motion"} aria-pressed={paused}
            onClick={() => setPaused(!paused)}>
            <svg viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
              <path d={paused ? "M5 2 L16 9 L5 16Z" : "M4 3h3v12H4zM11 3h3v12h-3z"}/>
            </svg>
          </button>
        </div>
      </div>
      <div className={field.nameplate}>
        <span><i/> DZN &nbsp; / &nbsp; Private Player Profile</span>
        <h1>{displayName}</h1>
        <p><ShieldCheck aria-hidden="true" /> Discord verified</p>
      </div>
      <span className={field.caption}>Manage My Player Profile</span>
    </header>
  );
}

function OwnerSetupBoundary({ ownerSetupHref, linkedServerCount }: { ownerSetupHref: string; linkedServerCount: number }) {
  return (
    <details className={hub.owners}>
      <summary><Crown size={15} aria-hidden="true"/>Server owners {linkedServerCount > 0 && <b>{linkedServerCount} linked</b>}<ChevronRight size={14}/></summary>
      <div>
        <h3>Owner Setup Stays Gated</h3>
        <p><strong>Player flow</strong> · Your Hub and saved servers are free.</p>
        <p><strong>Owner flow</strong> · Server management requires a plan and setup checks.</p>
        <Link href={ownerSetupHref}>Owner Pricing <ChevronRight size={14}/></Link>
      </div>
    </details>
  );
}

function profileSectionFromHash(hash: string): ProfileSectionId | null {
  const id = hash.replace(/^#/, "");
  return id === "profile-summary" || id === "game-account" || id === "profile-settings" ? id : null;
}

function PlayerHubDataPanels({ panel, state, refreshState, onRefreshCommunityMatches, onRetry }: {
  panel: HubPanel;
  state: PlayerHubState;
  refreshState: CommunityRefreshState;
  onRefreshCommunityMatches: () => void;
  onRetry: () => void;
}) {
  if (state.status === "loading" || state.status === "idle") {
    return <div className={hub.busy} role="status"><Loader2 size={20} className="animate-spin"/> Loading your {panel === "saved" ? "saved servers" : panel}.</div>;
  }
  if (state.status === "unauthorized" || state.status === "error") {
    return <div className={hub.empty} role="alert">
      <CircleAlert size={20} />
      <h2>Player Hub Data Unavailable</h2>
      <p>{state.message}</p>
      {state.status === "unauthorized" ? <Link href="/login?returnTo=%2Fplayer">Reconnect Discord</Link>
        : <button type="button" onClick={onRetry}>Try again</button>}
    </div>;
  }
  const data = state.data;
  if (panel === "saved") return <FollowedServersPanel servers={data.saved_servers} source={data.sources.saved_servers} />;
  if (panel === "events") return <SuggestedEventsPanel events={data.suggested_events} source={data.sources.suggested_events} />;
  return <MatchedCommunitiesPanel communities={data.matched_communities} source={data.sources.matched_communities}
    membershipStatus={data.discord_membership_status} refreshState={refreshState} onRefreshCommunityMatches={onRefreshCommunityMatches} />;
}

// Keep every entry reachable, including saved servers beyond the old four-row limit.
function HubList({ children }: { children: ReactNode[] }) {
  const [limit, setLimit] = useState(4);
  return <>
    <ul className={hub.rows}>{children.slice(0, limit)}</ul>
    {children.length > limit && <button className={hub.more} type="button" onClick={() => setLimit(limit + 4)}>
      Show more ({children.length - limit} left) <ChevronDown size={15} />
    </button>}
  </>;
}

function FollowedServersPanel({ servers, source }: { servers: PlayerHubSavedServer[]; source: PlayerHubPayload["sources"]["saved_servers"] }) {
  return (
    <section aria-label="Followed Servers">
      {source === "unavailable" ? <InlineNotice text="Saved-server storage is not available in this environment yet." /> : null}
      {servers.length ? <>
        <div className={hub.toolbar}><h2>Followed Servers</h2><Link href="/servers">Browse servers <ChevronRight size={15}/></Link></div>
        <HubList>
          {servers.map(server => (
            <li key={server.linked_server_id}>
              <Link className={hub.row} href={`/servers/profile?slug=${encodeURIComponent(server.public_slug)}`}>
                <span className={hub.badge}><Radio size={19}/></span>
                <span className={hub.rowText}>
                  <strong>{server.server_name}</strong>
                  <small>{[server.platform, publicMapLabel(server.map_name), serverModeLabel(server.server_type, "")].filter(Boolean).join(" · ")}</small>
                  {server.public_short_description && <span className={hub.description}>{server.public_short_description}</span>}
                </span>
                <span className={hub.players}>{formatPlayers(server.current_players, server.max_players, server.player_count_status)}</span>
                <ChevronRight size={16} aria-hidden="true"/>
              </Link>
            </li>
          ))}
        </HubList>
      </> : source !== "unavailable" ? <EmptyList title="No followed servers yet"
        body="Save a server to keep its player count and map here." href="/servers" action="Browse Servers"/> : null}
    </section>
  );
}

function MatchedCommunitiesPanel({ communities, source, membershipStatus, refreshState, onRefreshCommunityMatches }: {
  communities: PlayerHubCommunity[];
  source: PlayerHubPayload["sources"]["matched_communities"];
  membershipStatus: PlayerHubPayload["discord_membership_status"];
  refreshState: CommunityRefreshState;
  onRefreshCommunityMatches: () => void;
}) {
  const summary = summarizeCommunityMatches(communities);
  return (
    <section aria-label="Matched Communities">
      <CommunityRefreshControl membershipStatus={membershipStatus} refreshState={refreshState} onRefreshCommunityMatches={onRefreshCommunityMatches} />
      {communities.length ? <>
        <HubList>
          {communities.map(community => {
            const iconUrl = safeDiscordIconUrl(community.icon_url);
            const [first, ...others] = community.matched_servers;
            return <li key={community.guild_id}>
              <div className={hub.community}>
                <span className={hub.badge} aria-hidden="true" style={iconUrl ? {backgroundImage: `url("${iconUrl}")`} : undefined}>
                  {!iconUrl && initialsFromName(community.name)}
                </span>
                <div className={hub.rowText}>
                  <strong title={community.name}>{community.name}</strong>
                  <small data-role={community.relationship} title={communityRelationshipCopy(community.relationship)}>
                    {communityRelationshipIcon(community.relationship)}{community.relationship_label}
                  </small>
                </div>
                {first ? <CommunityServerLink server={first} /> : <small>No public server</small>}
              </div>
              {others.length > 0 && <details className={hub.servers}>
                <summary>{others.length} more {others.length === 1 ? "server" : "servers"} <ChevronDown size={14}/></summary>
                {others.map(server => <CommunityServerLink server={server} key={server.linked_server_id}/>)}
              </details>}
            </li>;
          })}
        </HubList>
        <details className={hub.about}>
          <summary><LockKeyhole size={13} aria-hidden="true"/>Private To You · How matches work <ChevronDown size={14}/></summary>
          <p>Private Discord membership matches connected to public DZN server profiles. Presentation only.</p>
          <strong>Presentation Only · Not Owner Access</strong>
          <div className={hub.metrics}>
            <CommunityMetricTile label="Matched" value={String(summary.totalCommunities)} />
            <CommunityMetricTile label="Public Servers" value={String(summary.publicServers)} />
            <CommunityMetricTile label="Owner/Admin" value={String(summary.owners + summary.administrators)} />
          </div>
        </details>
      </> : <CommunityMatchEmptyState source={source} />}
    </section>
  );
}

function CommunityServerLink({ server }: { server: PlayerHubCommunityServer }) {
  return <Link className={hub.server} href={`/servers/profile?slug=${encodeURIComponent(server.public_slug)}`}>
    <span title={server.server_name}>{server.server_name}</span>{server.platform && <small>{server.platform}</small>}<ChevronRight size={15} aria-hidden="true"/>
  </Link>;
}

function SuggestedEventsPanel({ events, source }: { events: PlayerHubEvent[]; source: PlayerHubPayload["sources"]["suggested_events"] }) {
  return (
    <section className={hub.events} aria-label="Suggested Events" style={{ backgroundImage: "url(/media/player-hub/network-events.webp)" }}>
      {source === "unavailable" ? <InlineNotice text="Event storage is not available in this environment yet." /> : null}
      {events.length ? <>
        <div className={hub.toolbar}><h2>Suggested Events</h2><Link href="/events">All events <ChevronRight size={15}/></Link></div>
        <HubList>
          {events.map(event => (
            <li key={event.id}>
              <Link href={event.href} className={hub.row}>
                <span className={hub.badge}><CalendarDays size={19}/></span>
                <span className={hub.rowText}>
                  <strong>{event.name}</strong>
                  <small>{formatEventTime(event.starts_at)} · {event.status_label}</small>
                  <small>{event.event_type_label} · {event.category_label} · {event.registered_servers}{event.server_limit ? `/${event.server_limit}` : ""} servers</small>
                </span>
                <span className={`${hub.reason} ${eventRelevanceClasses(event.relevance.level)}`}>{event.relevance.label}</span>
                <ChevronRight size={16} aria-hidden="true"/>
              </Link>
              {event.relevance.reasons.length > 0 && <details className={hub.servers}>
                <summary>Why this event? <ChevronDown size={14}/></summary>
                {event.relevance.reasons.map(reason => <p key={reason}>{reason}</p>)}
              </details>}
            </li>
          ))}
        </HubList>
        <details className={hub.about}>
          <summary>How suggestions work <ChevronDown size={14}/></summary>
          <p>Private suggestions prioritise followed servers and matched communities without changing scores or eligibility.</p>
          <p>These suggestions are private to your Player Hub and stay presentation-only.</p>
        </details>
      </> : source !== "unavailable" ? <EmptyList title="No suggested events yet"
        body="Upcoming tournaments and community events will appear here." href="/events" action="Open Events"/> : null}
    </section>
  );
}

function ProfileProgressionPanel({ state, showPrivateSupporterCards = false }: { state: PlayerHubState; showPrivateSupporterCards?: boolean }) {
  const data = state.status === "ready" ? state.data : null;
  const profile = data?.profile_summary ?? null;
  const progression = data?.progression_summary ?? null;
  const profileAvatarUrl = data?.account.avatar_url ?? null;
  const hasStats = progression?.status === "stats_available";
  const publicStatus = profile?.public_profile_status === "published" ? "Public"
    : profile?.public_profile_status === "private" ? "Private"
      : profile?.public_profile_status === "unavailable" ? "Status unavailable" : "Not published";

  return (
    <section id="profile-summary" aria-labelledby="profile-summary-title" className={showPrivateSupporterCards ? field.summary : "min-w-0 rounded-lg border border-emerald-300/25 bg-slate-950/78 p-4"}>
      {profile && progression ? (
        <div className="space-y-4">
          <div className={field.overview}>
            <div className={field.identity}>
              <div className={field.flex}>
                <h2 id="profile-summary-title"><UserRound aria-hidden="true"/>My Profile</h2>
                <span className={field.status} data-public={publicStatus === "Public"}>{publicStatus}</span>
              </div>
              <div className={field.person}>
                <DiscordIdentityAvatar displayName={profile.display_name} avatarUrl={profileAvatarUrl} size="summary" />
                <div><strong>{profile.display_name}</strong><p>{profile.public_profile_message}</p></div>
              </div>
              <div className={field.counts}>
                <MetricTile label={profile.linked_game_profiles === 1 ? "Game profile" : "Game profiles"} value={profile.linked_game_profiles === null ? "--" : String(profile.linked_game_profiles)} />
                <MetricTile label={profile.linked_public_servers === 1 ? "Public server" : "Public servers"} value={profile.linked_public_servers === null ? "--" : String(profile.linked_public_servers)} />
              </div>
              <nav aria-label="My profile actions" className={field.actions}>
                <a href="/player/profile#profile-settings"><Pencil aria-hidden="true" /> Edit profile</a>
                <a href="/player/profile#game-account"><Gamepad2 aria-hidden="true" /> Game account</a>
                <Link href="/player/cabinet"><Sparkles aria-hidden="true" /> Player Vault</Link>
                {profile.public_profile_status === "published" && profile.public_profile_href ? (
                  <Link href={profile.public_profile_href}><ExternalLink aria-hidden="true" /> View public profile</Link>
                ) : null}
              </nav>
            </div>
            <div className={field.stats}>
              <h3><Activity aria-hidden="true"/>My Player Stats</h3>
              {!hasStats && <p>{progression.message}</p>}
              <dl aria-label="Player statistics" className={field.metrics}>
                <CompactStat label="Kills" value={hasStats && progression.gameplay_totals.kills !== null ? String(progression.gameplay_totals.kills) : "--"} />
                <CompactStat label="Total deaths" value={hasStats && progression.gameplay_totals.deaths !== null ? String(progression.gameplay_totals.deaths) : "--"} />
                <CompactStat label="Suicides" value={hasStats && progression.gameplay_totals.suicides !== null ? String(progression.gameplay_totals.suicides) : "--"} />
                <CompactStat label="Longest" value={hasStats && progression.gameplay_totals.longest_kill_distance !== null ? formatDistance(progression.gameplay_totals.longest_kill_distance) : "--"} />
              </dl>
              {progression.featured_server ? (
                <Link
                  href={`/servers/profile?slug=${encodeURIComponent(progression.featured_server.public_slug)}`}
                  className={field.featured}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-black uppercase text-white transition group-hover:text-cyan-100">
                      {progression.featured_server.server_name}
                    </span>
                    <span className="mt-0.5 block truncate text-[0.6rem] font-bold uppercase text-slate-400">
                      {[serverModeLabel(progression.featured_server.server_type, ""), progression.featured_server.platform, publicMapLabel(progression.featured_server.map_name)].filter(Boolean).join(" · ")}
                    </span>
                    <span className="mt-0.5 block text-[0.7rem] font-semibold text-slate-300">
                      {progression.featured_server.kills} kills / {progression.featured_server.deaths} total deaths / {formatDistance(progression.featured_server.longest_kill_distance)} longest
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500 transition group-hover:text-cyan-100" />
                </Link>
              ) : null}

              <details className={field.fold}>
                <summary>Player progression &amp; K/D</summary>
                <p>Total deaths include every recorded death. Ranked K/D counts PvP deaths and suicides. Natural deaths do not affect K/D.</p>
                <ul>{progression.tracks.map((track) => (
                  <li key={track.key}>{track.label}<span>Not available yet</span></li>
                ))}</ul>
              </details>
            </div>
          </div>
          {showPrivateSupporterCards ? <PrivateSupporterCards /> : null}
        </div>
      ) : (
        <div className={field.identity}>
          <h2 id="profile-summary-title">My Profile</h2>
          <p role="status" className={field.hint}>
            {state.status === "loading" ? "Loading your profile…" : "Your profile is unavailable right now. Refresh to try again."}
          </p>
        </div>
      )}
    </section>
  );
}

function LoggedOutHubPreview() {
  return (
    <section className="rounded-lg border border-cyan-300/24 bg-slate-950/78 p-5 backdrop-blur">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-cyan-300/35 bg-cyan-300/10 text-cyan-100">
          <ShieldCheck aria-hidden="true" className="h-5 w-5" />
        </span>
        <div>
          <h2 className="text-lg font-black uppercase text-white">Free Player Hub</h2>
          <p className="mt-2 text-sm font-semibold leading-6 text-slate-300">
            Log in with Discord to load followed servers, matched communities, suggested events, tournaments, and profile entry points. No owner plan is required.
          </p>
        </div>
      </div>
    </section>
  );
}

function InlineNotice({ text }: { text: string }) {
  return (
    <p className="mt-4 rounded-md border border-amber-300/25 bg-amber-300/10 p-3 text-sm font-semibold leading-6 text-amber-50">
      {text}
    </p>
  );
}

function CommunityRefreshControl({
  membershipStatus,
  refreshState,
  onRefreshCommunityMatches,
}: {
  membershipStatus: PlayerHubPayload["discord_membership_status"];
  refreshState: CommunityRefreshState;
  onRefreshCommunityMatches: () => void;
}) {
  const isRefreshing = refreshState.status === "refreshing";
  const checkedAt = refreshState.refreshedAt ?? membershipStatus.last_checked_at;
  const reconnect = refreshState.status === "error" ? refreshState.requiresRelogin
    : refreshState.status === "idle" && membershipStatus.requires_relogin;

  return (
    <>
      <div className={hub.toolbar}>
        <div>
          <h2>Matched Communities</h2>
          <span aria-label="Discord Membership Status">{formatCommunityCheckedAt(checkedAt)}</span>
        </div>
        <button type="button" onClick={onRefreshCommunityMatches} disabled={isRefreshing} aria-label="Refresh private Discord community matches">
          <RefreshCw size={15} aria-hidden="true" className={isRefreshing ? "animate-spin" : ""} />
          {isRefreshing ? "Checking" : "Refresh Matches"}
        </button>
      </div>
      <div role="status" className={hub.status}>
        {reconnect ? <>Refresh your permissions. <Link href="/login?returnTo=%2Fplayer">Reconnect Discord</Link></>
          : refreshState.status !== "idle" ? refreshState.message
          : membershipStatus.source === "cached_discord_manageable_guilds" ? membershipStatus.message : null}
      </div>
    </>
  );
}

function EmptyList({ title, body, href, action }: { title: string; body: string; href: string; action: string }) {
  return (
    <div className={hub.empty}>
      <Compass size={22} aria-hidden="true" />
      <h3>{title}</h3>
      <p>{body}</p>
      <Link href={href}>{action} <ChevronRight size={15} aria-hidden="true"/></Link>
    </div>
  );
}

function CommunityMatchEmptyState({ source }: { source: PlayerHubPayload["sources"]["matched_communities"] }) {
  if (source === "unavailable") {
    return (
      <EmptyList
        title="Community matching offline"
        body="Try refreshing your Discord matches or browse public servers."
        href="/servers"
        action="View Server Network"
      />
    );
  }

  if (source === "cached_discord_manageable_guilds") {
    return (
      <EmptyList
        title="No public DZN matches yet"
        body="DZN checked the older manageable-guild cache and only shows communities when they connect to public server profiles. Your raw Discord guild list is not exposed."
        href="/servers"
        action="View Server Network"
      />
    );
  }

  return (
    <EmptyList
      title="No public DZN matches yet"
      body="Join a listed server’s Discord, then refresh. Hidden, unmatched, and other-user communities stay private."
      href="/servers"
      action="View Server Network"
    />
  );
}

function CommunityMetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-violet-300/18 bg-violet-300/8 px-3 py-2">
      <p className="text-lg font-black text-white">{value}</p>
      <p className="mt-0.5 text-[10px] font-black uppercase text-violet-100">{label}</p>
    </div>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-white/10 bg-white/6 px-2.5 py-2">
      <p className="text-lg font-black leading-none text-white">{value}</p>
      <p className="mt-1 text-[0.65rem] font-bold uppercase text-slate-400">{label}</p>
    </div>
  );
}

function CompactStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 bg-slate-950/72 px-2 py-1.5">
      <dt className="truncate text-[0.65rem] font-black uppercase text-slate-400">{label}</dt>
      <dd className="mt-0.5 truncate text-base font-black leading-none text-white">{value}</dd>
    </div>
  );
}

function summarizeCommunityMatches(communities: PlayerHubCommunity[]) {
  return communities.reduce(
    (summary, community) => {
      summary.totalCommunities += 1;
      summary.publicServers += community.public_server_count;
      if (community.relationship === "owner") summary.owners += 1;
      if (community.relationship === "administrator") summary.administrators += 1;
      if (community.relationship === "member") summary.members += 1;
      return summary;
    },
    { totalCommunities: 0, publicServers: 0, members: 0, administrators: 0, owners: 0 },
  );
}

function communityRelationshipIcon(relationship: PlayerHubCommunityRelationship) {
  if (relationship === "owner") return <Crown aria-hidden="true" className="h-3.5 w-3.5 text-amber-100" />;
  if (relationship === "administrator") return <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-cyan-100" />;
  if (relationship === "member") return <UserRound aria-hidden="true" className="h-3.5 w-3.5 text-violet-100" />;
  return <Users aria-hidden="true" className="h-3.5 w-3.5 text-slate-200" />;
}

function communityRelationshipCopy(relationship: PlayerHubCommunityRelationship) {
  if (relationship === "owner") return "Your Discord account owns this community, but setup still stays behind pricing and entitlement checks.";
  if (relationship === "administrator") return "Your Discord account can manage this community, but this match does not unlock owner tools.";
  if (relationship === "member") return "You are a normal member of this Discord community, matched privately to public DZN servers.";
  return "Matched from safe cached Discord context and shown only inside your private Player Hub.";
}

function eventRelevanceClasses(level: PlayerHubEvent["relevance"]["level"]) {
  if (level === "followed_server") return "border-cyan-300/35 bg-cyan-300/12 text-cyan-100";
  if (level === "matched_community") return "border-violet-300/35 bg-violet-300/12 text-violet-100";
  return "border-white/15 bg-white/8 text-slate-200";
}

function initialsFromName(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "D";
}

function safeAuthenticatedDiscordAvatarUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "cdn.discordapp.com" ? url.toString() : null;
  } catch {
    return null;
  }
}

function safeDiscordIconUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "cdn.discordapp.com" ? url.toString() : null;
  } catch {
    return null;
  }
}

function formatPlayers(current: number | null, max: number | null, status?: string) {
  if (status === "unavailable") return "Players unavailable";
  if (status && status !== "fresh") return "Players syncing";
  if (current === null && max === null) return "Players TBA";
  if (current !== null && max !== null) return `${current}/${max} players`;
  if (current !== null) return `${current} online`;
  return `${max} slots`;
}

function formatCommunityCheckedAt(value: string | null) {
  if (!value) return "No private Discord membership check recorded yet.";
  const normalizedValue = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalizedValue);
  if (Number.isNaN(date.getTime())) return "Last checked recently.";
  return `Last checked ${new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)}`;
}

function formatEventTime(value: string | null) {
  if (!value) return "Schedule TBA";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Schedule TBA";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDistance(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0m";
  return `${Math.round(value)}m`;
}
