"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { explorationPreviewCells, formatPublicVisibilitySummary, publicListingPlanLabel, publicMapLabel, publicMapPresentation, publicVisibilityTierLabel, showcasePlanLabel } from "@/lib/showcase-labels";
import { publicServerPlatform } from "@/lib/public-server-platform";
import pf from "./server-profile.module.css";
import {
  Activity,
  ArrowDownWideNarrow,
  ChevronDown,
  Trees,
  X,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock3,
  Compass,
  Crosshair,
  Crown,
  ExternalLink,
  Copy,
  Gauge,
  Gamepad2,
  Globe2,
  Hammer,
  Lock,
  Map,
  MapPin,
  MessageSquare,
  RadioTower,
  Route,
  Search,
  ShieldCheck,
  Skull,
  Sparkles,
  Star,
  Swords,
  Target,
  Trophy,
  UserRound,
  Users,
  Zap,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { publicServerStatusEvidence, publicServerStatusPresentation } from "@/lib/public-server-status";
import { formatAliveTime, listingMode, serverModeLabel } from "@/lib/server-modes";
import { PUBLIC_SERVER_DIRECTORY_MODES, countPublicServerDirectoryModes, matchesPublicServerDirectoryMode, type PublicServerDirectoryFilter } from "@/lib/public-server-directory-modes";
import { PublicVaultShowcase } from "@/components/vault/public-vault-showcase";

import { BadgeShowcase, ServerCardBadges, ServerProfileFrame, ServerThemeBanner } from "@/components/badges/server-visuals";
import { useVisibleFilm } from "@/components/events/CompetitionFilm";
import dir from "./server-directory.module.css";
import { fetchJsonWithRetry } from "@/lib/client-fetch";
import type { PlanVisualTreatment, ProfileFrameVisual, ServerThemeBannerVisual, VisualBadge } from "@/lib/badges/visuals";
import type { PublicLockedBadge } from "@/lib/badges/rules";

type PublicServer = {
  linked_server_id: string;
  public_slug: string;
  server_name: string;
  server_type: string;
  tags_json: string;
  status: string;
  lifecycle?: {
    status: string;
    label: string;
    message: string;
    owner_action?: string | null;
    historical?: boolean;
  };
  nitrado_service_name: string | null;
  guild_name: string | null;
  guild_icon_url: string | null;
  adm_status: "Connected" | "Discovered" | "Needs Review" | "Historical";
  stats_sync: "Active" | "Pending" | "Not Started" | "Historical";
  player_slots: number | null;
  max_players: number | null;
  current_players: number | null;
  platform: string | null;
  map_name: string | null;
  mission: string | null;
  server_status: string | null;
  server_status_confirmed_at?: string | null;
  is_online: boolean;
  last_sync_at: string | null;
  metadata_last_checked_at: string | null;
  player_count_last_checked_at: string | null;
  player_count_source: string | null;
  player_count_status: string | null;
  public_short_description: string | null;
  public_description: string | null;
  public_discord_invite: string | null;
  public_website_url: string | null;
  public_rules: string | null;
  public_language: string | null;
  public_region_label: string | null;
  public_listing_updated_at: string | null;
  advert_banner_url?: string | null;
  advert_banner_alt?: string | null;
  owner_announcement?: string | null;
  fresh_wipe_promo?: string | null;
  gallery_images?: Array<{
    id: string;
    url: string;
    width: number | null;
    height: number | null;
    size_bytes: number | null;
    sort_order: number;
  }>;
  created_at: string | null;
  total_kills: number;
  total_deaths: number;
  total_joins: number;
  total_disconnects: number;
  unique_players: number;
  longest_kill: number;
  kd: number | null;
  kd_label: string;
  rank: number | null;
  score: number;
  score_label: string;
  score_breakdown: ScoreBreakdown | null;
  stats_sync_active: boolean;
  average_rating: number | null;
  review_count: number;
  rating_breakdown: Record<1 | 2 | 3 | 4 | 5, number>;
  advertising?: {
    is_featured: boolean;
    featured_until: string | null;
    is_boosted: boolean;
    last_bumped_at: string | null;
    boosted_until?: string | null;
    boosted_time_left_label?: string | null;
    badge_label: "FEATURED" | "BOOSTED" | "SPONSORED" | null;
  };
  plan_key?: string;
  server_access?: { source: "billing" | "complimentary_showcase" };
  premium_status?: "standard" | "premium";
  visibility_weight?: number;
  visibilityWeight?: number;
  discoveryScore?: number;
  visibilityTier?: "standard" | "enhanced" | "premium";
  isFeaturedEligible?: boolean;
  isSpotlightEligible?: boolean;
  visibilityExplanation?: {
    summary: string;
    factors: string[];
    fairness: string;
  };
  activePromotions?: Array<{
    id: string;
    promotionType: string;
    status: string;
    endsAt: string;
  }>;
  reputation?: ReputationSummary;
  achievement_showcase?: AchievementShowcase;
  badges?: VisualBadge[];
  earnedBadges?: VisualBadge[];
  lockedBadges?: PublicLockedBadge[];
  showcaseBadges?: VisualBadge[];
  crowns?: VisualBadge[];
  reputationVisual?: VisualBadge;
  profileFrame?: ProfileFrameVisual;
  themeBanner?: ServerThemeBannerVisual;
  planVisualTreatment?: PlanVisualTreatment;
  visualLoadout?: {
    source: "saved" | "fallback";
    animationEnabled: boolean;
    cardStyle: "standard" | "pro" | "premium";
    accentColour: string;
    showcaseBadgeCodes: string[];
    profileFrameKey: string;
    themeBannerKey: string;
  };
  cardStyle?: "standard" | "pro" | "premium";
  accentColour?: string;
  recent_events: PublicRecentEvent[];
  top_players?: PublicLeaderboardPlayer[];
  pvp_leaderboard?: PublicLeaderboardPlayer[];
  survival_leaderboard?: PublicLeaderboardPlayer[];
  network_status?: {
    adm_status: "Connected" | "Discovered" | "Needs Review" | "Historical";
    stats_sync: "Active" | "Pending" | "Not Started" | "Historical";
    public_listing: "Active" | "Setup pending" | "Historical";
    last_sync_at: string | null;
  };
  access_level?: "full" | "preview";
  is_locked?: boolean;
  locked_reason?: string | null;
};

type AdvancedBoardRow = {
  rank: number;
  serverName?: string | null;
  playerName?: string | null;
  serverMode?: string | null;
  mapName?: string | null;
  value: number | string | null;
  displayValue: string;
  topPlayer?: string | null;
  supportingStats?: Record<string, number | string | null | boolean>;
  dataFreshness?: string | null;
  estimated?: boolean;
};

type AdvancedBoard = {
  metricKey: string;
  title: string;
  description: string;
  category: string;
  packageRequired: "free" | "starter" | "pro" | "premium";
  rows: AdvancedBoardRow[];
  locked?: boolean;
  lockedReason?: string | null;
  estimated?: boolean;
};

type ServerAdvancedPayload = {
  ok?: boolean;
  generated_at?: string;
  access?: {
    effectivePlan?: string;
    dashboardAnalytics?: boolean;
    publicServerTop15?: boolean;
    publicBuildShowcase?: boolean;
    publicTravelShowcase?: boolean;
    publicExplorationSummary?: boolean;
    publicMapOverlay?: boolean;
    lockedModules?: Array<{ key: string; requiredPlan: string; reason: string }>;
  };
  summary?: {
    kills: number;
    deaths: number;
    eventsTracked: number | null;
    buildScore: number;
    structuresBuilt: number;
    raidScore: number;
    totalDistanceM: number;
    onFootDistanceM: number;
    fastTravelEstimatedDistanceM: number;
    explorationPercent: number;
    estimated: boolean;
    lastUpdatedAt: string | null;
  };
  boards?: AdvancedBoard[];
  exploration?: {
    supported: boolean;
    mapDisplayName: string | null;
    boundsConfidence: "verified" | "estimated" | null;
    gridSize: number | null;
    exploredCellsCount: number;
    totalExplorableCells: number;
    explorationPercent: number;
    activeExplorersCount: number;
    topExplorerName: string | null;
    overlayCells: Array<{ cellX: number; cellY: number; visits: number }>;
    estimated: boolean;
  };
  notes?: string[];
};

type ServerWarRecordPayload = {
  ok?: boolean;
  activeEvents?: Array<{
    id: string;
    slug: string;
    title: string;
    status: string;
    scoringRulesetTitle: string;
    awaitingSnapshot?: boolean;
  }>;
  completedEvents?: Array<{
    id: string;
    slug: string;
    title: string;
    status: string;
    scoringRulesetTitle: string;
  }>;
  trophies?: Array<{
    trophyKey: string;
    title: string;
    category: string | null;
    awardedAt: string;
  }>;
  currentChampionTitles?: Array<{
    title?: string;
    category?: string | null;
    awarded_at?: string;
    awardedAt?: string;
  }>;
  message?: string;
};

type ReputationSummary = {
  tier: "Bronze" | "Silver" | "Gold" | "Platinum" | "Diamond" | "Legendary";
  score: number;
  nextTier: string | null;
  nextTierScore: number | null;
  progressToNextTier: number;
  visibilityWeight: number;
  premiumStatus: "standard" | "premium";
};

type AchievementDefinition = {
  key: string;
  name: string;
  category: string;
  description: string;
  points: number;
  permanent: boolean;
  limitedAvailability?: boolean;
};

type AchievementShowcase = {
  topEarnedBadges: AchievementDefinition[];
  crownBadges: AchievementDefinition[];
  seasonalTrophies: AchievementDefinition[];
  founderBadges: AchievementDefinition[];
  premiumBadges: AchievementDefinition[];
};

type ScoreBreakdown = {
  kills_points: number;
  unique_players_points: number;
  joins_points: number;
  longest_kill_points: number;
  sync_bonus: number;
  death_penalty: number;
  final_score: number;
};

type PublicRecentEvent = {
  source: "kill" | "player";
  event_type: string;
  label: string;
  player_name: string | null;
  killer_name: string | null;
  victim_name: string | null;
  weapon: string | null;
  distance: number | null;
  occurred_at: string | null;
  created_at: string | null;
};

type PublicLeaderboardPlayer = {
  total_time_alive_seconds?: number;
  rank: number;
  player_name: string;
  player_id: null;
  server_name: string;
  server_slug: string | null;
  kills: number;
  deaths: number;
  kd: number | null;
  kd_label: string;
  longest_kill: number;
  last_seen: string | null;
  public_profile_handle?: string | null;
  public_profile_href?: string | null;
  public_profile_avatar_url?: string | null;
};

type PublicStats = {
  totalServers: number;
  pvpServers: number;
  pveServers: number;
  deathmatchServers: number;
  pvpPveServers: number;
  survivalServers: number;
  statsSyncActive: number;
  statsSyncPending: number;
};

type PublicServersResponse = {
  ok?: boolean;
  data?: PublicServersResponse;
  server?: PublicServer | null;
  servers?: PublicServer[];
  featuredServers?: PublicServer[];
  spotlightServers?: PublicServer[];
  recommendedServers?: PublicServer[];
  standardServers?: PublicServer[];
  stats?: PublicStats;
  access_level?: "full" | "preview";
  is_locked?: boolean;
  generated_at?: string;
  stale?: boolean;
  source?: string;
  fallback_reason?: string;
  error?: string;
};

type PublicServerGroups = {
  featuredServers: PublicServer[];
  spotlightServers: PublicServer[];
  recommendedServers: PublicServer[];
  standardServers: PublicServer[];
};

type PublicServerGroupPayload = Partial<Pick<PublicServersResponse, "featuredServers" | "spotlightServers" | "recommendedServers" | "standardServers">>;

type PublicNetworkCachePayload = {
  server?: PublicServer | null;
  servers?: PublicServer[];
  featuredServers?: PublicServer[];
  spotlightServers?: PublicServer[];
  recommendedServers?: PublicServer[];
  standardServers?: PublicServer[];
  stats?: PublicStats | null;
  cached_at?: string;
};

type PublicReview = {
  id: string;
  reviewer_name: string | null;
  reviewer_avatar_url: string | null;
  rating: number;
  title: string | null;
  body: string;
  created_at: string;
  updated_at: string;
  moderation_version?: number;
  owner_reply_version?: number;
  public_profile_handle?: string | null;
  public_profile_href?: string | null;
  owner_reply?: {
    body: string;
    author_name: string | null;
    created_at: string;
    updated_at: string;
  } | null;
  is_own_review?: boolean;
};

type ReviewsResponse = {
  average_rating: number;
  review_count: number;
  rating_breakdown: Record<"1" | "2" | "3" | "4" | "5", number>;
  reviews: PublicReview[];
  access_level?: "full" | "preview";
  is_locked?: boolean;
  locked_reason?: string | null;
  viewer?: {
    authenticated: boolean;
    can_review: boolean;
    can_reply?: boolean;
    reason: "login_required" | "owner" | "cooldown" | "server_not_found" | null;
    cooldown_until: string | null;
    existing_review_id: string | null;
  };
  error?: string;
};

const filters = ["All", ...PUBLIC_SERVER_DIRECTORY_MODES] as const;
const PUBLIC_NETWORK_LAST_GOOD_PREFIX = "dzn:lastGoodPublicNetwork:";
const PUBLIC_NETWORK_CACHE_MAX_AGE_MS = 10 * 60 * 1000;
const PUBLIC_NETWORK_LIVE_REFRESH_MS = 45_000;
type PublicLoadState = "loading_initial" | "loaded" | "refreshing" | "refresh_failed" | "empty_real_data" | "error_initial";
let hasLoggedBoostedServerDisplayPolished = false;

type VisualAccentStyle = CSSProperties & {
  "--dzn-card-accent"?: string;
  "--dzn-profile-accent"?: string;
};

type SavedServersStatus = "loading" | "ready" | "logged_out" | "error";

type SavedServersContextValue = {
  savedServerIds: Set<string>;
  savingServerIds: Set<string>;
  status: SavedServersStatus;
  error: string;
  toggleSavedServer: (linkedServerId: string) => Promise<void>;
};

type SavedServersPayload = {
  ok?: boolean;
  saved_server_ids?: unknown;
};

const SavedServersContext = createContext<SavedServersContextValue | null>(null);

export function PublicNetwork() {
  const slug = useSyncExternalStore(subscribeToPath, getCurrentSlug, getServerSlugSnapshot);
  // Remount on identity changes only. A mode switch or a background refresh keeps the current view.
  return <PublicNetworkView key={slug ? `profile:${slug}` : "directory"} slug={slug} />;
}

function PublicNetworkView({ slug }: { slug: string | null }) {
  const router = useRouter();
  // Restore only redacted snapshots in the load effect, after the exported HTML hydrates.
  const [servers, setServers] = useState<PublicServer[]>([]);
  const [server, setServer] = useState<PublicServer | null>(null);
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [serverGroups, setServerGroups] = useState<PublicServerGroups>(emptyPublicServerGroups);
  const filter = useSyncExternalStore<PublicServerDirectoryFilter>(subscribeToPath, currentDirectoryFilter, () => "All");
  const [loading, setLoading] = useState(true);
  const [loadState, setLoadState] = useState<PublicLoadState>("loading_initial");
  const [error, setError] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [savedServerIds, setSavedServerIds] = useState<Set<string>>(() => new Set());
  const [savingServerIds, setSavingServerIds] = useState<Set<string>>(() => new Set());
  const [savedServersStatus, setSavedServersStatus] = useState<SavedServersStatus>("loading");
  const [savedServersError, setSavedServersError] = useState("");
  const visibleDataRef = useRef(false);

  useEffect(() => {
    if (!hasLoggedBoostedServerDisplayPolished) {
      console.log("DZN BOOSTED SERVER DISPLAY POLISHED");
      console.log("DZN PUBLIC DATA LOADING HARDENED");
      console.log("DZN LAST GOOD PUBLIC DATA PRESERVED");
      console.log("DZN PUBLIC PAGES FIRST LOAD STABILISED");
      console.log("DZN ADM SYSTEM UNTOUCHED");
      hasLoggedBoostedServerDisplayPolished = true;
    }
  }, []);

  useEffect(() => {
    visibleDataRef.current = slug ? Boolean(server) : servers.length > 0 || Boolean(stats);
  }, [server, servers.length, slug, stats]);

  useEffect(() => {
    const refreshVisiblePublicCounts = () => {
      if (document.visibilityState === "hidden") return;
      setReloadNonce((value) => value + 1);
    };
    const interval = window.setInterval(refreshVisiblePublicCounts, PUBLIC_NETWORK_LIVE_REFRESH_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState !== "hidden") refreshVisiblePublicCounts();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const requestedSlug = slug;
    const cached = loadPublicNetworkCache(requestedSlug);
    const hasVisibleData = requestedSlug
      ? Boolean(cached?.server) || visibleDataRef.current
      : Boolean((cached?.servers?.length ?? 0) > 0 || cached?.stats) || visibleDataRef.current;

    async function load() {
      setLoading(!cached && !hasVisibleData);
      setLoadState(!cached && !hasVisibleData ? "loading_initial" : "refreshing");
      setError("");
      if (cached && !visibleDataRef.current) {
        setServer(requestedSlug ? cached.server ?? null : null);
        setServers(requestedSlug ? [] : cached.servers ?? []);
        setStats(requestedSlug ? null : cached.stats ?? null);
        setServerGroups(requestedSlug ? emptyPublicServerGroups() : publicServerGroupsFromPayload(cached, cached.servers ?? []));
      }
      try {
        const endpoint = requestedSlug ? `/api/public/servers?slug=${encodeURIComponent(requestedSlug)}` : "/api/public/servers";
        const data = await fetchJsonWithRetry<PublicServersResponse>(endpoint, {
          cache: "no-store",
          credentials: "include",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (controller.signal.aborted || requestedSlug !== slug) return;
        const payload = data.data && !data.servers && !data.server ? data.data : data;

        if (requestedSlug) {
          const matchedServer = payload.server ?? (await fetchPublicServerFallback(requestedSlug, controller.signal));
          if (controller.signal.aborted || requestedSlug !== slug) return;
          setServer(matchedServer);
          setServers([]);
          setStats(null);
          setServerGroups(emptyPublicServerGroups());
          if (matchedServer) savePublicNetworkCache(requestedSlug, { server: matchedServer });
          setLoadState(matchedServer ? "loaded" : "empty_real_data");
          if (matchedServer) console.log("DZN SERVER PROFILE SCOPED DATA LOADED");
        } else {
          const nextServers = Array.isArray(payload.servers) ? uniquePublicServers(payload.servers) : [];
          const nextStats = payload.stats ?? null;
          const nextGroups = publicServerGroupsFromPayload(payload, nextServers);
          setServers(nextServers);
          setStats(nextStats);
          setServer(null);
          setServerGroups(nextGroups);
          if (nextServers.length || hasMeaningfulPublicStats(nextStats)) savePublicNetworkCache(null, { servers: nextServers, stats: nextStats, ...nextGroups });
          setLoadState(nextServers.length > 0 ? "loaded" : "empty_real_data");
          console.log("DZN PUBLIC SERVERS FRESH DATA LOADED");
          console.log("DZN SERVER LIST RATINGS READY");
        }
        setError("");
      } catch (loadError) {
        if (controller.signal.aborted) return;
        const fallback = loadPublicNetworkCache(requestedSlug);
        if (fallback && !visibleDataRef.current) {
          setServer(requestedSlug ? fallback.server ?? null : null);
          setServers(requestedSlug ? [] : fallback.servers ?? []);
          setStats(requestedSlug ? null : fallback.stats ?? null);
          setServerGroups(requestedSlug ? emptyPublicServerGroups() : publicServerGroupsFromPayload(fallback, fallback.servers ?? []));
          setError("");
          setLoadState("loaded");
        } else if (hasVisibleData) {
          setError("");
          setLoadState("loaded");
        } else {
          setError(loadError instanceof Error ? loadError.message : "Unable to load public servers right now.");
          setLoadState("error_initial");
        }
      } finally {
        if (controller.signal.aborted) return;
        setLoading(false);
      }
    }

    load();
    return () => controller.abort();
  }, [reloadNonce, slug]);

  const sortedServers = useMemo(() => [...servers].sort((a, b) => serverSortRank(a) - serverSortRank(b)), [servers]);
  const calculatedStats = useMemo(() => {
    if (!stats) return buildStats(servers);
    // Responses and snapshots from an older deployment can still have case-sensitive mode counts.
    return servers.length ? { ...stats, ...countPublicServerDirectoryModes(servers) } : stats;
  }, [stats, servers]);
  const visibleSavedServerIdsKey = useMemo(() => {
    const ids = new Set<string>();
    if (server?.linked_server_id) ids.add(server.linked_server_id);
    for (const item of servers) {
      if (item.linked_server_id) ids.add(item.linked_server_id);
    }
    return [...ids].sort().join(",");
  }, [server, servers]);

  useEffect(() => {
    const ids = visibleSavedServerIdsKey.split(",").filter(Boolean);
    if (!ids.length) {
      let active = true;
      queueMicrotask(() => {
        if (!active) return;
        setSavedServerIds(new Set());
        setSavedServersStatus("ready");
        setSavedServersError("");
      });
      return () => {
        active = false;
      };
    }

    const controller = new AbortController();

    async function loadSavedServers() {
      try {
        const response = await fetch(`/api/player/saved-servers?server_ids=${encodeURIComponent(ids.join(","))}`, {
          cache: "no-store",
          credentials: "include",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setSavedServerIds(new Set());
          setSavedServersStatus("logged_out");
          setSavedServersError("");
          return;
        }
        if (!response.ok) throw new Error("Saved servers are unavailable right now.");

        const payload = (await response.json().catch(() => null)) as SavedServersPayload | null;
        const nextSavedIds = Array.isArray(payload?.saved_server_ids)
          ? payload.saved_server_ids.filter((value): value is string => typeof value === "string")
          : [];
        setSavedServerIds(new Set(nextSavedIds));
        setSavedServersStatus("ready");
        setSavedServersError("");
      } catch (error) {
        if (controller.signal.aborted) return;
        setSavedServersStatus("error");
        setSavedServersError(error instanceof Error ? error.message : "Saved servers are unavailable right now.");
      }
    }

    loadSavedServers();
    return () => controller.abort();
  }, [visibleSavedServerIdsKey]);

  const toggleSavedServer = useCallback(async (linkedServerId: string) => {
    if (!linkedServerId || savingServerIds.has(linkedServerId)) return;
    if (savedServersStatus === "logged_out") {
      router.push(`/login?returnTo=${encodeURIComponent(currentPageReturnTo("/servers"))}`);
      return;
    }
    if (savedServersStatus !== "ready" && savedServersStatus !== "error") return;

    const currentlySaved = savedServerIds.has(linkedServerId);
    setSavingServerIds((current) => new Set(current).add(linkedServerId));

    try {
      const response = await fetch("/api/player/saved-servers", {
        method: currentlySaved ? "DELETE" : "POST",
        cache: "no-store",
        credentials: "include",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ linked_server_id: linkedServerId }),
      });
      if (response.status === 401) {
        setSavedServersStatus("logged_out");
        setSavedServersError("");
        return;
      }
      if (!response.ok) throw new Error(currentlySaved ? "Could not remove this saved server." : "Could not save this server.");

      setSavedServerIds((current) => {
        const next = new Set(current);
        if (currentlySaved) next.delete(linkedServerId);
        else next.add(linkedServerId);
        return next;
      });
      setSavedServersStatus("ready");
      setSavedServersError("");
    } catch (error) {
      setSavedServersStatus("error");
      setSavedServersError(error instanceof Error ? error.message : "Saved servers are unavailable right now.");
    } finally {
      setSavingServerIds((current) => {
        const next = new Set(current);
        next.delete(linkedServerId);
        return next;
      });
    }
  }, [router, savedServerIds, savedServersStatus, savingServerIds]);

  const savedServersContext = useMemo<SavedServersContextValue>(() => ({
    savedServerIds,
    savingServerIds,
    status: savedServersStatus,
    error: savedServersError,
    toggleSavedServer,
  }), [savedServerIds, savedServersError, savedServersStatus, savingServerIds, toggleSavedServer]);

  return (
    <SavedServersContext.Provider value={savedServersContext}>
      <main className={`dzn-public-server-page relative min-h-screen overflow-hidden bg-[#02030a] text-white ${dir.root}`}>
        <div className={slug ? pf.sky : dir.sky} aria-hidden />
        <div className="relative z-10 flex min-h-screen flex-col">
          <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-3 py-3 sm:px-6 lg:px-8">
            {slug ? (
              <ServerProfileShell server={server} loading={loading} error={error} loadState={loadState} onRetry={() => setReloadNonce((value) => value + 1)} />
            ) : (
              <ServerBrowser allServers={sortedServers} groups={serverGroups} stats={calculatedStats} filter={filter} setFilter={setDirectoryFilter} loading={loading} loadState={loadState} error={error} onRetry={() => setReloadNonce((value) => value + 1)} />
            )}
          </div>
        </div>
      </main>
    </SavedServersContext.Provider>
  );
}

function ServerBrowser({
  allServers,
  groups,
  stats,
  filter,
  setFilter,
  loading,
  loadState,
  error,
  onRetry,
}: {
  allServers: PublicServer[];
  groups: PublicServerGroups;
  stats: PublicStats;
  filter: PublicServerDirectoryFilter;
  setFilter: (filter: PublicServerDirectoryFilter) => void;
  loading: boolean;
  loadState: PublicLoadState;
  error: string;
  onRetry: () => void;
}) {
  const saved = useContext(SavedServersContext);
  const player = useVisibleFilm();
  const [query, setQuery] = useState("");
  const [activePlatform, setPlatform] = useState("");
  const [order, setOrder] = useState("discovery");
  const [savedOnly, setSavedOnly] = useState(false);
  const isPreview = allServers.some((server) => server.is_locked);
  const initialError = loadState === "error_initial";
  const realEmpty = loadState === "empty_real_data";
  const available = !initialError && !loading;
  const onlySaved = savedOnly && saved?.status === "ready" && !isPreview;
  const terms = searchText(query).split(" ").filter(Boolean);
  const placements = useMemo(
    () => directoryPlacements(publicServerGroupsForFilter(groups, filter, allServers)),
    [allServers, filter, groups],
  );
  const matches = allServers.filter((server) => {
    if (onlySaved && !saved.savedServerIds.has(server.linked_server_id)) return false;
    const platform = directoryPlatform(server);
    if (activePlatform && platform !== activePlatform) return false;
    if (!terms.length) return true;
    const description = searchText([
      server.server_name, server.guild_name, server.public_region_label, platform, platform === "PlayStation" ? "PSN" : "",
      server.platform, server.map_name && publicMapLabel(server.map_name), modeInfo(server.server_type).label,
      ...parseTags(server.tags_json),
    ].join(" "));
    return terms.every((word) => description.includes(word));
  });
  const listings = filterPublicServerGroup(matches, filter);
  listings.sort((a, b) => {
    if (order === "players") return (b.current_players ?? -1) - (a.current_players ?? -1);
    if (order === "rating") return (b.average_rating ?? -1) - (a.average_rating ?? -1) || b.review_count - a.review_count;
    if (order === "rank") {
      const left = directoryRank(a) ?? Infinity;
      const right = directoryRank(b) ?? Infinity;
      return left === right ? a.server_name.localeCompare(b.server_name) : left - right;
    }
    // Keep promoted order and the supplied spotlight rotation ahead of organic listings.
    if (advertisingRank(a) || advertisingRank(b)) return advertisingRank(b) - advertisingRank(a);
    return (placements.get(a.linked_server_id)?.index ?? Number.MAX_SAFE_INTEGER) - (placements.get(b.linked_server_id)?.index ?? Number.MAX_SAFE_INTEGER);
  });
  function reset() {
    setQuery("");
    setFilter("All");
    setPlatform("");
    setSavedOnly(false);
  }

  return (
    <div className={dir.directory}>
      <header className={dir.hero}>
        <video ref={player} src="/media/server-directory/relay.mp4" poster="/media/server-directory/relay.webp"
          preload="none" muted loop playsInline disablePictureInPicture aria-hidden="true" tabIndex={-1} />
        <div className={dir.copy}>
          <span className={dir.kicker}><RadioTower size={16} aria-hidden /> DZN Network <b>/</b> Servers</span>
          <h1>Find your <em>server</em></h1>
          <div className={dir.summary}>
            <span><Globe2 size={16} aria-hidden /> {available ? <><strong>{stats.totalServers}</strong> verified {stats.totalServers === 1 ? "server" : "servers"}</> : initialError ? "Server list unavailable" : "Syncing"}</span>
            {available && <span><Activity size={16} aria-hidden />Stats sync <strong>{stats.statsSyncActive} active</strong>{stats.statsSyncPending ? ` · ${stats.statsSyncPending} pending` : ""}</span>}
          </div>
        </div>
        <Link href="/seasons" className={dir.seasons}><Trophy size={16} aria-hidden /> Seasons <ArrowRight size={15} aria-hidden /></Link>
      </header>

      <section aria-label="Find a server" className={dir.finder}>
        <div className={dir.toolbar}>
          <div className={dir.search}>
            <Search size={19} aria-hidden />
            <input type="search" aria-label="Search servers" placeholder="Search servers, maps or tags" maxLength={120}
              autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} />
            {query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={17} /></button>}
          </div>
          <label className={dir.select}>
            <Gamepad2 size={18} aria-hidden />
            <select aria-label="Platform" value={activePlatform} onChange={(event) => setPlatform(event.target.value)}>
              <option value="">All platforms</option>
              <option value="PlayStation">PSN</option>
              <option value="Xbox">Xbox</option>
              <option value="PC" disabled>PC coming soon</option>
            </select>
            <ChevronDown size={16} aria-hidden />
          </label>
          <label className={dir.select}>
            <ArrowDownWideNarrow size={18} aria-hidden />
            <select aria-label="Sort servers" value={order} onChange={(event) => setOrder(event.target.value)}>
              <option value="discovery">Discover</option>
              <option value="players">Most players</option>
              <option value="rating">Top rated</option>
              <option value="rank">Best rank</option>
            </select>
            <ChevronDown size={16} aria-hidden />
          </label>
        </div>
        <div className={dir.modes} role="group" aria-label="Game mode">
          {filters.map((item) => {
            const { label, icon: Icon } = modeInfo(item);
            const count = filterPublicServerGroup(matches, item).length;
            const countId = `mode-count-${item.replace(/[^a-z0-9]/gi, "")}`;
            return (
              <button type="button" key={item} aria-label={label} aria-describedby={available ? countId : undefined} aria-pressed={filter === item} onClick={() => setFilter(item)}>
                <Icon size={16} aria-hidden />{label}<span aria-hidden>{available ? count : "–"}</span>
                {available && <small id={countId} hidden>{count} matching {count === 1 ? "server" : "servers"}</small>}
              </button>
            );
          })}
        </div>
      </section>

      {isPreview && (
        <Link href="/login?returnTo=%2Fservers" className={dir.unlock}>
          <Lock size={15} aria-hidden /> Log in with Discord for full stats, invites and saved servers <ArrowRight size={16} aria-hidden />
        </Link>
      )}
      {error ? <MessagePanel message={error} onRetry={onRetry} /> : null}
      {loading ? <ServerSkeletonGrid /> : null}
      {available && realEmpty ? <EmptyPublicState /> : null}
      {available && !realEmpty && (
        <section aria-label="Standard server directory">
          <div className={dir.results}>
            <h2 aria-live="polite" aria-atomic="true">{onlySaved ? "Saved servers" : "All Public Servers"} <span>{listings.length} of {allServers.length}</span></h2>
            {saved?.status === "ready" && !isPreview && (
              <button className={dir.saved} type="button" aria-label="Saved servers only" aria-pressed={onlySaved} onClick={() => setSavedOnly(!onlySaved)}>
                <Star size={16} fill={onlySaved ? "currentColor" : "none"} aria-hidden />Saved
              </button>
            )}
            {filter !== "All" || query || activePlatform || onlySaved ? (
              <button type="button" onClick={reset}>Reset filters <X size={14} aria-hidden /></button>
            ) : null}
          </div>
          {listings.length ? (
            <div className={dir.grid}>
              {listings.map((item) => (
                <ServerCard key={item.linked_server_id || item.public_slug} server={item} placement={placements.get(item.linked_server_id)?.placement} />
              ))}
            </div>
          ) : (
            <div className={dir.empty}>
              <Search size={26} aria-hidden />
              <h3>{onlySaved && !saved.savedServerIds.size ? "No saved servers yet" : "No matching servers"}</h3>
              <p>{onlySaved && !saved.savedServerIds.size ? "Use the star on a server to keep it here." : "Try another name or change the filters."}</p>
              <button type="button" onClick={reset}>Show all servers <ArrowRight size={16} aria-hidden /></button>
            </div>
          )}
          <details className={dir.guide}>
            <summary><Compass size={16} aria-hidden /> How discovery works <ChevronDown size={15} aria-hidden /></summary>
            <p>Free and Pro listings remain visible here. Featured placements do not change competitive rank, score, K/D or reviews.</p>
            <p>Pro servers can rotate through the spotlight.</p>
            <p>Recommended by activity, reputation, profile quality and visibility settings.</p>
          </details>
        </section>
      )}
      <HistoricalServerArchive />
    </div>
  );
}

function directoryPlatform(server: PublicServer) {
  return publicServerPlatform(server.platform);
}

function searchText(value: string) {
  return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function modeInfo(value: string) {
  if (value === "All") return { label: value, icon: Globe2, art: "mixed" };
  const label = serverModeLabel(value, "Community");
  switch (listingMode(value)?.value) {
    case "pvp": return { label, icon: Crosshair, art: "pvp" };
    case "pve": return { label, icon: ShieldCheck, art: "pve" };
    case "deathmatch": return { label, icon: Skull, art: "deathmatch" };
    case "pvp_pve": return { label, icon: Swords, art: "mixed" };
    case "survival": return { label, icon: Trees, art: "survival" };
    default: return { label, icon: Compass, art: "mixed" };
  }
}

const placementInfo = {
  spotlight: { title: "Featured Pro Listings", label: "Pro spotlight", icon: Crown },
  featured: { title: "Featured Servers", label: "Featured", icon: Sparkles },
  recommended: { title: "Recommended Servers", label: "Recommended", icon: Compass },
} as const;
type DirectoryPlacement = keyof typeof placementInfo;

// One canonical listing per community. Use group IDs only, never a different copy of its public fields.
function directoryPlacements(groups: PublicServerGroups) {
  const result = new globalThis.Map<string, { placement: DirectoryPlacement; index: number }>();
  const { spotlightServers, featuredServers, recommendedServers } = groups;
  if (!spotlightServers.length && !featuredServers.length && !recommendedServers.length) return result;
  function add(group: PublicServer[], placement: DirectoryPlacement, limit: number) {
    let count = 0;
    for (const server of group) {
      if (result.has(server.linked_server_id)) continue;
      result.set(server.linked_server_id, { placement, index: result.size });
      if (++count === limit) break;
    }
  }
  add(spotlightServers, "spotlight", 3);
  add(featuredServers, "featured", 4);
  add(recommendedServers, "recommended", 6);
  return result;
}


function HistoricalServerArchive() {
  const [servers, setServers] = useState<Array<{ slug: string; name: string }>>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/public/server-archive", { signal: controller.signal, credentials: "same-origin" })
      .then((response) => response.ok ? response.json() : null)
      .then((body: { servers?: Array<{ slug: string; name: string }> } | null) => {
        if (!controller.signal.aborted && Array.isArray(body?.servers)) setServers(body.servers);
      })
      .catch(() => { /* An unavailable archive must not hide the live directory. */ });
    return () => controller.abort();
  }, []);
  if (!servers.length) return null;
  return (
    <details className={dir.archive}>
      <summary><Clock3 size={17} aria-hidden /> Historical servers <span>{servers.length}</span><ChevronDown size={16} aria-hidden /></summary>
      <p>These servers are offline. Their profiles and records are preserved.</p>
      <ul>
        {servers.map((server) => <li key={server.slug}>
          <Link href={publicServerProfileHref(server.slug)}>{server.name} <span>Legacy / Offline</span><ArrowRight size={16} aria-hidden /></Link>
        </li>)}
      </ul>
    </details>
  );
}

function VisibilityLabels({ server }: { server: PublicServer }) {
  const tier = server.visibilityTier ?? (server.premium_status === "premium" ? "premium" : server.isFeaturedEligible ? "enhanced" : "standard");
  const label = publicVisibilityTierLabel(tier, server.server_access?.source);
  const className = tier === "premium"
    ? "border-amber-300/30 bg-amber-300/12 text-amber-100"
    : tier === "enhanced"
      ? "border-cyan-300/25 bg-cyan-300/10 text-cyan-100"
      : "border-white/10 bg-white/[0.04] text-zinc-200";

  return (
    <div className="flex min-w-0 flex-wrap items-start gap-1.5">
      <span className={`max-w-full break-words rounded-md border px-2.5 py-1 text-[10px] font-black uppercase ${className}`}>{label}</span>
      {server.isSpotlightEligible ? (
        <span className="rounded-md border border-violet-300/25 bg-violet-400/10 px-2.5 py-1 text-[10px] font-black uppercase text-violet-100">
          Spotlight Eligible
        </span>
      ) : null}
    </div>
  );
}

function LoginToUnlockBanner({
  title,
  text,
  returnTo,
  className = "",
}: {
  title: string;
  text: string;
  returnTo: string;
  className?: string;
}) {
  return (
    <div className={`glass-surface animated-border rounded-xl p-5 ${className}`}>
      <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-violet-300/25 bg-violet-500/15 text-violet-100 shadow-[0_0_24px_rgba(139,92,246,0.24)]">
            <Lock className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-black uppercase tracking-[0.14em] text-violet-100">Discord login required</p>
            <h2 className="mt-1 text-xl font-black text-white">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-300">{text}</p>
          </div>
        </div>
        <Link href={`/login?returnTo=${encodeURIComponent(returnTo)}`} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-violet-500 px-5 py-3 text-xs font-black uppercase text-white shadow-[0_0_24px_rgba(139,92,246,0.32)] transition hover:bg-violet-400">
          Login with Discord
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}

function SavedServerButton({ server, variant = "card" }: { server: PublicServer; variant?: "card" | "compact" | "profile" }) {
  const savedServers = useContext(SavedServersContext);
  if (!savedServers) return null;

  const isSaved = savedServers.savedServerIds.has(server.linked_server_id);
  const isBusy = savedServers.savingServerIds.has(server.linked_server_id);
  const isLoading = savedServers.status === "loading";
  const isLoggedOut = savedServers.status === "logged_out";
  const isUnavailable = savedServers.status === "error";
  const label = isLoggedOut
    ? "Login to Save"
    : isBusy
      ? "Saving"
      : isSaved
        ? "Saved"
        : isUnavailable
          ? "Save Unavailable"
          : "Save Server";
  const title = isLoggedOut
    ? "Log in with Discord to save this server privately."
    : isSaved
      ? "Remove this server from your private saved list."
      : "Save this server to your private player list.";
  const sizeClass = variant === "profile"
    ? "min-h-11 px-4 py-2 text-xs"
    : variant === "compact"
      ? "px-3 py-2 text-[10px]"
      : "px-4 py-2 text-xs";
  const stateClass = isSaved
    ? "border-cyan-200/60 bg-cyan-300/18 text-cyan-50 shadow-[0_0_18px_rgba(34,211,238,0.16)]"
    : "border-white/12 bg-white/[0.05] text-zinc-200 hover:border-cyan-200/45 hover:bg-cyan-300/12 hover:text-white";
  const className = `inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border font-black uppercase transition ${sizeClass} ${stateClass}`;

  if (isLoggedOut) {
    return (
      <Link href={`/login?returnTo=${encodeURIComponent(currentPageReturnTo("/servers"))}`} className={className} title={title}>
        <Star className="h-4 w-4" aria-hidden="true" />
        {label}
      </Link>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={isSaved}
      disabled={isBusy || isLoading || isUnavailable}
      onClick={() => savedServers.toggleSavedServer(server.linked_server_id)}
      className={`${className} disabled:cursor-not-allowed disabled:opacity-55`}
      title={isUnavailable && savedServers.error ? savedServers.error : title}
    >
      <Star className="h-4 w-4" aria-hidden="true" fill={isSaved ? "currentColor" : "none"} />
      {label}
    </button>
  );
}

function directoryRank(server: PublicServer) {
  return server.rank !== null && Number.isSafeInteger(server.rank) && server.rank > 0 ? server.rank : null;
}

function ServerCard({ server, placement }: { server: PublicServer; placement?: DirectoryPlacement }) {
  const rank = directoryRank(server);
  const tags = parseTags(server.tags_json);
  const mode = modeInfo(server.server_type);
  const platform = directoryPlatform(server);
  const isAdvertised = Boolean(server.advertising?.is_featured || server.advertising?.is_boosted);
  const visualCardStyle = server.cardStyle ?? server.visualLoadout?.cardStyle ?? server.planVisualTreatment?.cardTreatment ?? "standard";
  const visualAccent = server.accentColour ?? server.visualLoadout?.accentColour ?? server.profileFrame?.glowColour ?? null;
  const cardAccentStyle: VisualAccentStyle | undefined = visualAccent ? { "--dzn-card-accent": visualAccent } : undefined;
  // Spotlight rotates. The Pro frame follows the public plan, independently of placement or paid promotion.
  const pro = server.plan_key === "pro" || (!server.plan_key && (
    server.visibilityTier === "premium" || server.premium_status === "premium" || placement === "spotlight"
  ));
  const feature = placement && placementInfo[placement];
  const trackingSource = placement ? `discovery_${placement}` : null;
  const activePromotionId = server.activePromotions?.[0]?.id ?? null;
  const playerLimit = server.max_players ?? server.player_slots;
  const occupancy = typeof server.current_players === "number" && playerLimit && playerLimit > 0
    ? Math.max(0, Math.min(100, server.current_players * 100 / playerLimit)) : null;
  const impression = useRef<HTMLElement>(null);

  useEffect(() => {
    const card = impression.current;
    if (!card || !trackingSource || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        trackPromotionEvent(server.linked_server_id, activePromotionId, "impression", trackingSource);
      }
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [activePromotionId, server.linked_server_id, trackingSource]);

  return (
    <article ref={impression} data-placement={placement} data-pro={pro || undefined}
      className={`${dir.card} dzn-server-listing-card ${isAdvertised ? "dzn-server-card--boosted" : ""} ${visualCardStyle !== "standard" ? `dzn-server-card--visual-${visualCardStyle}` : ""}`}
      style={cardAccentStyle}>
      <div className={dir.cover} style={{ backgroundImage: `url("/media/server-directory/${mode.art}.webp")` }}>
        {placement === "spotlight" && <ServerThemeBanner theme={server.themeBanner} overlay className={dir.theme} />}
        <div className={dir.labels}>
          {pro && placement !== "spotlight" && (
            <span className={dir.proLabel} title={publicListingPlanLabel(server.server_access?.source)}>
              <Crown size={14} aria-hidden />Pro
            </span>
          )}
          {feature && <span className={placement === "spotlight" ? dir.proLabel : undefined} title={feature.title}><feature.icon size={14} aria-hidden />{feature.label}</span>}
          <div className={dir.status}><StatusPill {...publicServerStatusPresentation(server)} /></div>
        </div>
        <div className={dir.identity}>
          <ServerProfileFrame frame={server.profileFrame} compact>
            <GuildIcon server={server} size="md" />
          </ServerProfileFrame>
          <div>
            <p>{server.guild_name && server.guild_name !== server.server_name ? server.guild_name : "DZN Network"}</p>
            <h2 title={server.server_name}>{server.server_name}</h2>
          </div>
        </div>
      </div>
      <div className={dir.body}>
        <div className={dir.meta}>
          <span><mode.icon size={16} aria-hidden />{mode.label}</span>
          {platform && <span><Gamepad2 size={16} aria-hidden />{platform}</span>}
          {server.map_name && <span><MapPin size={16} aria-hidden />{publicMapLabel(server.map_name)}</span>}
        </div>
        <dl className={dir.metrics}>
          <div>
            <dt>Players</dt><dd>{server.current_players == null ? "—" : formatPlayers(server)}</dd>
            {occupancy !== null && <span className={dir.bar} aria-hidden><i style={{ width: `${occupancy}%` }} /></span>}
          </div>
          <div title="Global server leaderboard">
            <dt><span className="sr-only">Global </span>Rank</dt>
            <dd className={dir.rank} data-place={rank ?? undefined}>
              {rank === null ? <small>Unranked</small> : (
                <>
                  {rank <= 3 && <Image src={`/leaderboards/medal-${rank}.webp`} width={24} height={24} alt="" unoptimized />}
                  #{rank}
                </>
              )}
            </dd>
          </div>
          <div><dt>Rating</dt><dd><ServerRatingChip server={server} /></dd></div>
        </dl>
        {(isAdvertised || server.advertising?.badge_label) && (
          <div className={dir.disclosure}>
            {server.advertising?.badge_label && <BoostedBadge server={server} />}
            {isAdvertised && <span>Paid visibility · organic rank unchanged</span>}
          </div>
        )}
        <div className={dir.more}>
          <ServerCardBadges badges={server.showcaseBadges ?? server.badges} max={placement === "spotlight" ? 8 : 6} className={dir.badges} />
          <details className={dir.details}>
            <summary><span className="sr-only">Server </span>Details <ChevronDown size={16} aria-hidden /></summary>
            {tags.length > 0 && <div className={dir.tags}>{tags.map((tag) => <span key={tag}>{tag}</span>)}</div>}
            {server.public_short_description && <p>{server.public_short_description}</p>}
            <div className="flex flex-wrap gap-2">
              {server.public_region_label && <StatusPill label={server.public_region_label} tone="cyan" />}
              <StatusPill label={`${formatNumber(server.total_kills)} kills`} tone="zinc" />
              <span title={scoreBreakdownTitle(server.score_breakdown)}><StatusPill label={`Score ${server.score_label}`} tone="emerald" /></span>
              {server.reputation && <StatusPill label={`${server.reputation.tier} reputation`} tone="cyan" />}
              {server.is_locked ? <StatusPill label="Login to view full stats" tone="violet" /> : (
                <>
                  <StatusPill label={`ADM ${server.adm_status}`} tone="zinc" />
                  <StatusPill label={`Stats sync ${server.stats_sync}`} tone={server.stats_sync === "Active" ? "emerald" : "zinc"} />
                </>
              )}
              <VisibilityLabels server={server} />
            </div>
            {server.nitrado_service_name && server.nitrado_service_name !== server.server_name && <p>In-game name · {server.nitrado_service_name}</p>}
            {server.visibilityExplanation?.summary && <p>{formatPublicVisibilitySummary(server.visibilityExplanation?.summary, server.server_access?.source)}</p>}
          </details>
        </div>
        <div className={dir.actions}>
          <SavedServerButton server={server} />
          <Link href={publicServerProfileHref(server.public_slug)} className={dir.open}
            onClick={() => { if (trackingSource) trackPromotionEvent(server.linked_server_id, activePromotionId, "click", trackingSource); }}>
            View Server <ArrowRight size={17} aria-hidden />
          </Link>
        </div>
      </div>
    </article>
  );
}


function ServerRatingChip({ server }: { server: PublicServer }) {
  const reviewCount = Math.max(0, Number(server.review_count) || 0);
  const averageRating = typeof server.average_rating === "number" && Number.isFinite(server.average_rating) ? server.average_rating : null;
  const hasReviews = reviewCount > 0 && averageRating !== null;

  if (!hasReviews) return <small>No reviews yet</small>;
  return (
    <>
      <Star size={16} fill="currentColor" aria-hidden />
      {averageRating.toFixed(1)}
      <small aria-label={`${reviewCount} reviews`}>({reviewCount})</small>
    </>
  );
}

function ServerReputationBadges({ server, compact = false }: { server: PublicServer; compact?: boolean }) {
  const reputation = server.reputation;
  const visualBadges = [
    ...(server.crowns ?? []).slice(0, compact ? 1 : 3),
    ...(server.earnedBadges ?? []).filter((badge) => badge.category === "seasonal").slice(0, compact ? 1 : 2),
    ...(server.earnedBadges ?? []).filter((badge) => badge.category === "founder").slice(0, compact ? 1 : 1),
  ];

  if (!reputation && visualBadges.length === 0 && server.plan_key !== "pro") return null;

  return (
    <div className={`mt-3 flex flex-wrap gap-2 ${compact ? "max-w-[320px]" : ""}`}>
      {reputation ? (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-cyan-300/20 bg-cyan-300/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-normal text-cyan-100">
          <ShieldCheck className="h-3.5 w-3.5" />
          {reputation.tier}
        </span>
      ) : null}
      {server.plan_key === "pro" ? (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-violet-300/20 bg-violet-400/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-normal text-violet-100">
          <Sparkles className="h-3.5 w-3.5" />
          {publicListingPlanLabel(server.server_access?.source)}
        </span>
      ) : null}
      {visualBadges.map((badge) => (
        <span key={badge.code} className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-amber-300/20 bg-amber-300/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-normal text-amber-100">
          {badge.category === "crown" ? <Crown className="h-3.5 w-3.5" /> : <Trophy className="h-3.5 w-3.5" />}
          <span className="truncate">{badge.name}</span>
        </span>
      ))}
    </div>
  );
}

function ServerAchievementPanel({ server }: { server: PublicServer }) {
  const earnedBadges = server.earnedBadges ?? [];
  const lockedBadges = server.lockedBadges ?? [];
  const achievementVault = uniquePublicBadges([
    ...earnedBadges,
    ...(server.showcaseBadges ?? []),
    ...(server.badges ?? []),
  ]);

  return (
    <GlassPanel title="Achievement Vault" icon={Crown}>
      <div className={pf.awards}>
        <div className={pf.reputation}>
          <ServerReputationBadges server={server} />
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-cyan-100/75">Server reputation</p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="mt-1 text-xs font-bold text-zinc-400">{server.reputation?.score ?? 0} reputation points</p>
            </div>
            <span className="rounded-md border border-violet-300/20 bg-violet-400/10 px-2.5 py-1 text-[10px] font-black uppercase text-violet-100">
              Weight {server.visibility_weight ?? 0}
            </span>
          </div>
        </div>

        <div className={pf.awardStats}>
          <AchievementStat label="Earned" value={earnedBadges.length} icon={Trophy} accent="text-amber-100" />
          <AchievementStat label="In Progress" value={lockedBadges.length} icon={Target} accent="text-cyan-100" />
          <AchievementStat label="Showcased" value={achievementVault.length} icon={Sparkles} accent="text-violet-100" />
        </div>

        <BadgeShowcase
          badges={achievementVault}
          title="Earned rewards"
          emptyText="No public rewards yet."
        />

        {lockedBadges.length ? (
          <div className="rounded-lg border border-white/10 bg-black/24 p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-zinc-500">Next rewards</p>
              <span className="rounded-md border border-cyan-300/20 bg-cyan-300/10 px-2 py-1 text-[10px] font-black uppercase text-cyan-100">{lockedBadges.length} available paths</span>
            </div>
            <div className={pf.progress}>
              {lockedBadges.slice(0, 6).map((badge) => (
                <LockedBadgeProgress key={badge.code} badge={badge} />
              ))}
            </div>
            {lockedBadges.length > 6 && (
              <details>
                <summary>All other rewards ({lockedBadges.length - 6}) <ChevronDown size={16} /></summary>
                <div className={pf.progress}>
                  {lockedBadges.slice(6).map(badge => <LockedBadgeProgress key={badge.code} badge={badge} />)}
                </div>
              </details>
            )}
          </div>
        ) : null}

        <p className="text-xs leading-5 text-slate-400">Only verified activity counts towards competitive rewards.</p>
      </div>
    </GlassPanel>
  );
}

function AchievementStat({ label, value, icon: Icon, accent }: { label: string; value: number; icon: typeof Activity; accent: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/24 p-3">
      <Icon className={`h-4 w-4 ${accent}`} />
      <p className="mt-3 text-xl font-black text-white">{value}</p>
      <p className="mt-1 text-[10px] font-black uppercase tracking-[0.12em] text-zinc-500">{label}</p>
    </div>
  );
}

function LockedBadgeProgress({ badge }: { badge: PublicLockedBadge }) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-black text-zinc-100">{badge.name}</p>
          <p className="mt-1 text-xs leading-5 text-zinc-500">{badge.requirementLabel}</p>
        </div>
        <span className="shrink-0 rounded-md border border-cyan-300/20 bg-cyan-300/10 px-2 py-1 text-[10px] font-black uppercase text-cyan-100">
          {Math.round(badge.progressPercent)}%
        </span>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-gradient-to-r from-cyan-300 to-violet-300" style={{ width: `${Math.max(0, Math.min(100, badge.progressPercent))}%` }} />
      </div>
    </div>
  );
}

function uniquePublicBadges(badges: VisualBadge[]) {
  const seen = new Set<string>();
  return badges
    .filter((badge) => badge.isPublic)
    .filter((badge) => {
      if (seen.has(badge.code)) return false;
      seen.add(badge.code);
      return true;
    })
    .sort((left, right) => right.sortOrder - left.sortOrder);
}

function ServerProfileShell({
  server,
  loading,
  error,
  loadState,
  onRetry,
}: {
  server: PublicServer | null;
  loading: boolean;
  error: string;
  loadState: PublicLoadState;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <div className="grid min-h-[70vh] place-items-center">
        <div className="glass-surface animated-border rounded-lg p-8 text-center">
          <div className="relative z-10">
            <Activity className="mx-auto h-10 w-10 animate-pulse text-violet-200" />
            <p className="mt-4 text-sm font-black uppercase text-zinc-300">Loading public server...</p>
          </div>
        </div>
      </div>
    );
  }

  if (error && !server) return <ProfileMessage tone="error" message={error} onRetry={onRetry} />;
  if (!server) return <ProfileMessage tone="empty" message="This public DZN server page was not found." />;
  return (
    <>
      {loadState === "refresh_failed" && error ? <MessagePanel message={error} onRetry={onRetry} /> : null}
      <ServerProfile key={server.linked_server_id} server={server} />
    </>
  );
}

export function ServerProfile({ server }: { server: PublicServer }) {
  const tags = parseTags(server.tags_json);
  const isLocked = Boolean(server.is_locked);
  const historicalLifecycle = Boolean(server.lifecycle?.historical);
  const profileHref = publicServerProfileHref(server.public_slug);
  const players = server.top_players ?? [];
  const survival = listingMode(server.server_type)?.value === "survival";
  const pvpLeaderboard = server.pvp_leaderboard ?? (survival ? [] : players);
  const kd = server.kd_label || calculateServerKd(server.total_kills, server.total_deaths);
  const scoreTitle = scoreBreakdownTitle(server.score_breakdown);
  const visualCardStyle = server.cardStyle ?? server.visualLoadout?.cardStyle ?? server.planVisualTreatment?.cardTreatment ?? "standard";
  const visualAccent = server.accentColour ?? server.visualLoadout?.accentColour ?? server.profileFrame?.glowColour ?? null;
  const profileAccentStyle: VisualAccentStyle | undefined = visualAccent ? { "--dzn-profile-accent": visualAccent } : undefined;
  const [advancedPayload, setAdvancedPayload] = useState<ServerAdvancedPayload | null>(null);
  const [advancedLoading, setAdvancedLoading] = useState(true);
  const [advancedError, setAdvancedError] = useState("");
  const [serverWarsPayload, setServerWarsPayload] = useState<ServerWarRecordPayload | null>(null);
  const [serverWarsLoading, setServerWarsLoading] = useState(true);
  const [serverWarsError, setServerWarsError] = useState("");

  useEffect(() => {
    if (isLocked) return;
    let active = true;

    async function loadAdvancedShowcase() {
      setAdvancedLoading(true);
      try {
        const data = await fetchJsonWithRetry<ServerAdvancedPayload>(`/api/public/servers/${encodeURIComponent(server.linked_server_id)}/leaderboards`, {
          cache: "no-store",
          credentials: "include",
          headers: { accept: "application/json" },
        });
        if (!active) return;
        setAdvancedPayload(data);
        setAdvancedError("");
      } catch (error) {
        if (!active) return;
        setAdvancedError(error instanceof Error ? error.message : "Advanced showcase data could not be loaded right now.");
      } finally {
        if (active) setAdvancedLoading(false);
      }
    }

    loadAdvancedShowcase();
    return () => {
      active = false;
    };
  }, [isLocked, server.linked_server_id]);

  useEffect(() => {
    if (isLocked) return;
    let active = true;

    async function loadServerWarsRecord() {
      setServerWarsLoading(true);
      try {
        const data = await fetchJsonWithRetry<ServerWarRecordPayload>(`/api/public/servers/${encodeURIComponent(server.linked_server_id)}/wars`, {
          cache: "no-store",
          credentials: "include",
          headers: { accept: "application/json" },
          retries: 1,
          timeoutMs: 10_000,
        });
        if (!active) return;
        setServerWarsPayload(data);
        setServerWarsError(data.message ?? "");
      } catch (error) {
        if (!active) return;
        setServerWarsError(error instanceof Error ? error.message : "Server Wars record could not be loaded right now.");
      } finally {
        if (active) setServerWarsLoading(false);
      }
    }

    loadServerWarsRecord();
    return () => {
      active = false;
    };
  }, [isLocked, server.linked_server_id]);


  const film = useVisibleFilm();
  const view = useSyncExternalStore(subscribeToPath, profileView, () => "overview" as const);
  const lastSync = formatRelativeTime(server.last_sync_at ?? server.metadata_last_checked_at);
  const group = server.guild_name?.trim();
  const map = publicMapLabel(server.map_name ?? server.mission);
  const platform = directoryPlatform(server);
  const canJoin = !historicalLifecycle && server.status.toLowerCase() === "live";

  return (
    <div className={pf.profile} style={profileAccentStyle}>
      <div className={pf.toolbar}>
        <Link href="/servers" aria-label="Back to servers"><ArrowLeft size={17} /> Servers</Link>
        <SavedServerButton server={server} variant="profile" />
      </div>

      <header className={`${pf.hero} ${visualCardStyle !== "standard" ? `dzn-profile-header--visual-${visualCardStyle}` : ""}`}>
        <div className={pf.cover}>
          <video ref={film} src="/media/server-profile/watch.mp4" aria-hidden="true" disablePictureInPicture
            muted loop playsInline preload="none" poster="/media/server-profile/watch.webp" />
          <ServerThemeBanner theme={server.themeBanner} overlay className={pf.theme} />
          <div className={pf.identity}>
            <div className={pf.crest}>
              <ServerProfileFrame frame={server.profileFrame}>
                <ServerHeroAvatar server={server} />
              </ServerProfileFrame>
            </div>
            <div className={pf.title}>
              <p>{!isLocked && group && group.toLowerCase() !== server.server_name.toLowerCase() ? group : isLocked ? "Public server preview" : "DZN Network"}</p>
              <h1>{server.server_name}</h1>
            </div>
            {!isLocked ? (
              <div className={pf.meta}>
                <MetaChip icon={Target} label={serverModeLabel(server.server_type)} />
                {platform && <MetaChip icon={Gamepad2} label={platform} />}
                <MetaChip icon={MapPin} label={map} />
              </div>
            ) : null}
            <ServerCardBadges badges={server.showcaseBadges ?? server.badges} max={8} className={pf.badges} />
          </div>
          {!isLocked ? <div className={pf.status}><StatusPill {...publicServerStatusPresentation(server)} /></div> : null}
        </div>
        {isLocked ? <GuestServerAvailability server={server} /> : (
          <div className={pf.metrics}>
            <HeroStat label="Players" value={formatPlayers(server)} icon={Users} />
            <HeroStat label="Global rank" value={server.rank ? `#${server.rank}` : "Pending"} icon={Trophy} />
            <HeroStat label="Server score" value={server.score_label} icon={Gauge} title={scoreTitle} />
            <HeroStat label="Total kills" value={server.total_kills?.toLocaleString("en-GB") ?? "—"} icon={Crosshair} />
            <HeroStat label="K/D ratio" value={kd} icon={BarChart3} />
            <HeroStat label="Unique players" value={server.unique_players?.toLocaleString("en-GB") ?? "—"} icon={UserRound} />
          </div>
        )}
      </header>

      {historicalLifecycle ? (
        <div className={pf.notice}>
          <strong>{server.lifecycle?.label ?? "Legacy / Offline"}</strong>
          <p>{server.lifecycle?.message ?? "Historical stats are preserved and recurring live sync is stopped."}</p>
        </div>
      ) : null}

      <div role="tablist" aria-label="Server profile" className={pf.tabs}>
        {profileViews.map(({ key, label, icon: Icon }, index) => (
          <button key={key} type="button" role="tab" aria-controls={`section-${key}`} id={`tab-${key}`}
            aria-selected={key === view} tabIndex={key === view ? 0 : -1}
            onClick={() => changeProfileView(key)}
            onKeyDown={event => {
              const end = profileViews.length - 1;
              const next = event.key === "Home" ? 0 : event.key === "End" ? end
                : event.key === "ArrowLeft" ? (index || end + 1) - 1
                : event.key === "ArrowRight" ? (index + 1) % profileViews.length : -1;
              if (next < 0) return;
              event.preventDefault();
              changeProfileView(profileViews[next].key);
            }}>
            <Icon size={18} aria-hidden />{label}
          </button>
        ))}
      </div>

      <section className={pf.panel} id="section-overview" aria-labelledby="tab-overview" role="tabpanel" hidden={view !== "overview"} tabIndex={0}>
        {isLocked ? (
          <>
            <GuestServerJoining server={server} />
            <LoginToUnlockBanner returnTo={profileHref} title="Full server details"
              text="Sign in for player rankings, activity, reviews and community invites." />
          </>
        ) : (
          <div className={pf.overview}>
            <CommunityInfoPanel server={server} canJoin={canJoin} tags={tags} />
            <div className={pf.pulse}>
              <RecentEventsPanel server={server} />
            </div>
          </div>
        )}
        {!isLocked ? (
          <details className={pf.health}>
            <summary>
              <RadioTower size={18} aria-hidden />
              <strong>Network status</strong>
              <span>{historicalLifecycle ? "Stats Preserved" : `Stats sync ${server.stats_sync} · ${lastSync}`}</span>
              <ChevronDown size={17} aria-hidden />
            </summary>
            <NetworkStatusPanel server={server} />
          </details>
        ) : <ServerTagsPanel tags={tags} />}
        <ProProfileAdvertPanel server={server} />
        <PublicVaultShowcase scope="server" subjectId={server.linked_server_id} displayName={server.server_name || server.nitrado_service_name || "DZN server"} />
      </section>

      <section className={pf.panel} id="section-rankings" aria-labelledby="tab-rankings" role="tabpanel" hidden={view !== "rankings"} tabIndex={0}>
        {isLocked ? (
          <LockedSectionPanel title={survival ? "Official Survival" : "PvP Leaderboard"} icon={Trophy} returnTo={profileHref}
            text={survival ? "Sign in to see player rankings and time alive." : "Sign in to see player rankings, K/D and longest kills."} />
        ) : (
          <>
            {survival && <PlayerRankingPanel players={server.survival_leaderboard ?? []} survival />}
            {(!survival || pvpLeaderboard.length > 0) && <PlayerRankingPanel players={pvpLeaderboard} />}
            <ServerAdvancedShowcasePanel payload={advancedPayload} loading={advancedLoading} error={advancedError} server={server} />
          </>
        )}
      </section>

      <section className={pf.panel} id="section-reviews" aria-labelledby="tab-reviews" role="tabpanel" hidden={view !== "reviews"} tabIndex={0}>
        <ReviewsPanel key={server.public_slug} server={server} />
      </section>

      <section className={pf.panel} id="section-trophies" aria-labelledby="tab-trophies" role="tabpanel" hidden={view !== "trophies"} tabIndex={0}>
        <ServerAchievementPanel server={server} />
        {!isLocked ? (
          <ProfileDisclosure id="server-wars" label="Server Wars history">
            <ServerWarsProfilePanel payload={serverWarsPayload} loading={serverWarsLoading} error={serverWarsError} />
          </ProfileDisclosure>
        ) : null}
      </section>
    </div>
  );
}

const profileViews = [
  { key: "overview", label: "Overview", icon: Compass },
  { key: "rankings", label: "Rankings", icon: BarChart3 },
  { key: "reviews", label: "Reviews", icon: Star },
  { key: "trophies", label: "Trophies", icon: Trophy },
] as const;

function profileView() {
  const requested = new URLSearchParams(window.location.search).get("view");
  return profileViews.find(item => item.key === requested)?.key ?? "overview";
}

function changeProfileView(key: typeof profileViews[number]["key"]) {
  const url = new URL(window.location.href);
  if (key === "overview") url.searchParams.delete("view");
  else url.searchParams.set("view", key);
  window.history.replaceState(window.history.state, "", url);
  const tab = document.getElementById(`tab-${key}`);
  tab?.focus({ preventScroll: true });
  // Bring the content into view on short screens without moving desktop readers.
  if (tab && tab.getBoundingClientRect().bottom > window.innerHeight * .62) {
    tab.scrollIntoView({ block: "start" });
  }
}

function ProProfileAdvertPanel({ server }: { server: PublicServer }) {
  const gallery = (server.gallery_images ?? []).filter((image) => image.url).slice(0, 4);
  const hasProVisuals = server.plan_key === "pro" && Boolean(server.advert_banner_url || server.owner_announcement || server.fresh_wipe_promo || gallery.length);
  if (!hasProVisuals) return null;

  return (
    <section className={pf.advert}>
      {server.advert_banner_url ? (
        <div className="relative aspect-[16/4] w-full max-w-full max-h-[280px] overflow-hidden border-b border-violet-300/18 bg-[#060a16]">
          <Image
            src={server.advert_banner_url}
            alt={server.advert_banner_alt || `${server.server_name} custom advert banner`}
            width={1280}
            height={320}
            unoptimized
            className="h-full w-full object-cover"
            loading="lazy"
            decoding="async"
          />
        </div>
      ) : null}

      <div className={pf.promos}>
        {(server.owner_announcement || server.fresh_wipe_promo) && <div className="grid gap-3">
          {server.owner_announcement ? (
            <div className="rounded-lg border border-cyan-300/18 bg-cyan-400/[0.07] p-4">
              <p className="text-[10px] font-black uppercase tracking-[0.16em] text-cyan-100/80">Owner Announcement</p>
              <p className="mt-2 whitespace-pre-line text-sm font-semibold leading-6 text-cyan-50">{server.owner_announcement}</p>
            </div>
          ) : null}
          {server.fresh_wipe_promo ? (
            <div className="rounded-lg border border-amber-300/22 bg-amber-400/[0.08] p-4">
              <p className="text-[10px] font-black uppercase tracking-[0.16em] text-amber-100/80">Fresh Wipe / Event Promo</p>
              <p className="mt-2 whitespace-pre-line text-sm font-semibold leading-6 text-amber-50">{server.fresh_wipe_promo}</p>
            </div>
          ) : null}
        </div>}

        {gallery.length ? (
          <div className={pf.gallery}>
            {gallery.map((image) => (
              <a key={image.id} href={image.url} target="_blank" rel="noreferrer" className="group relative aspect-video overflow-hidden rounded-lg border border-white/10 bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-200">
                <Image src={image.url} alt={`${server.server_name} gallery image`} className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]" loading="lazy" width={640} height={360} unoptimized />
                <span className="sr-only">Open gallery image</span>
              </a>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function ServerAdvancedShowcasePanel({
  payload,
  loading,
  error,
  server,
}: {
  payload: ServerAdvancedPayload | null;
  loading: boolean;
  error: string;
  server: PublicServer;
}) {
  const boards = (payload?.boards ?? []).filter((board) => board.rows.length > 0 || board.locked).slice(0, 6);
  const summary = payload?.summary;
  const exploration = payload?.exploration;

  return (
    <section className="dzn-advanced-showcase dzn-advanced-showcase--server glass-surface animated-border rounded-lg p-5" aria-labelledby="server-advanced-showcase-title">
      <div className="dzn-advanced-showcase__header">
        <div>
          <p className="dzn-advanced-showcase__eyebrow">Advanced Showcase</p>
          <h2 id="server-advanced-showcase-title">{server.server_name} Top 15 boards</h2>
          <p>
            Travel and exploration are estimates. Player locations stay private.
          </p>
        </div>
        <div className="dzn-advanced-showcase__meta">
          <span>{payload?.access?.effectivePlan ? `${showcasePlanLabel(payload.access.effectivePlan)} plan` : "Plan pending"}</span>
          <span>{summary?.lastUpdatedAt ? `Updated ${formatRelativeTime(summary.lastUpdatedAt)}` : "Awaiting data"}</span>
        </div>
      </div>

      {summary ? (
        <div className="dzn-advanced-summary">
          <AdvancedSummaryStat label="Build Score" value={payload?.access?.publicBuildShowcase ? formatNumber(summary.buildScore) : "Pro required"} icon={Hammer} />
          <AdvancedSummaryStat label="Raid Score" value={payload?.access?.publicBuildShowcase ? formatNumber(summary.raidScore) : "Pro required"} icon={ShieldCheck} />
          <AdvancedSummaryStat label="Distance" value={payload?.access?.publicTravelShowcase ? formatAdvancedDistance(summary.totalDistanceM) : "Pro required"} icon={Route} />
          <AdvancedSummaryStat label="Explored" value={payload?.access?.publicExplorationSummary ? `${summary.explorationPercent.toFixed(2)}%` : "Pro required"} icon={Compass} />
        </div>
      ) : null}

      {exploration?.supported && payload?.access?.publicExplorationSummary ? (
        <div className="dzn-exploration-preview" aria-label="Aggregate map exploration preview">
          <div className="dzn-exploration-preview__copy">
            <p className="text-[10px] font-black uppercase tracking-normal text-violet-200">Map Exploration</p>
            <h3>{publicMapLabel(exploration.mapDisplayName)}</h3>
            <p>
              {exploration.exploredCellsCount.toLocaleString("en-GB")} of {exploration.totalExplorableCells.toLocaleString("en-GB")} grid areas visited.
              {exploration.estimated ? " Estimated coverage, not a verified percentage of playable land." : ""}
            </p>
            <div className="dzn-exploration-privacy" aria-label="Location privacy status">
              <ShieldCheck aria-hidden="true" />
              <div>
                <strong>Aggregate coverage only</strong>
                <span>Exact locations, live positions and individual routes are never shown.</span>
              </div>
            </div>
          </div>
          <ExplorationMiniGrid exploration={exploration} />
        </div>
      ) : null}

      {loading ? (
        <div className="dzn-advanced-state">Loading advanced showcase...</div>
      ) : error ? (
        <div className="dzn-advanced-state">{error}</div>
      ) : boards.length ? (
        <div className="dzn-advanced-grid dzn-advanced-grid--compact">
          {boards.map((board) => (
            <ServerAdvancedBoardCard key={board.metricKey} board={board} />
          ))}
        </div>
      ) : (
        <div className="dzn-advanced-state">Advanced showcase data is awaiting enough imported ADM events.</div>
      )}
    </section>
  );
}

function ServerWarsProfilePanel({ payload, loading, error }: { payload: ServerWarRecordPayload | null; loading: boolean; error: string }) {
  const activeEvents = payload?.activeEvents ?? [];
  const trophies = payload?.trophies ?? [];
  const titles = payload?.currentChampionTitles ?? [];
  return (
    <GlassPanel title="Server Wars Trophy Cabinet" icon={Swords}>
      {loading ? (
        <div className="rounded-lg border border-white/10 bg-black/20 p-4 text-sm font-bold text-zinc-300">
          Loading Server Wars record...
        </div>
      ) : error ? (
        <div className="rounded-lg border border-cyan-300/20 bg-cyan-300/10 p-4 text-sm font-bold text-cyan-50">
          {error}
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        <AdvancedSummaryStat label="Active Wars" value={formatNumber(activeEvents.length)} icon={Swords} />
        <AdvancedSummaryStat label="Trophies" value={formatNumber(trophies.length)} icon={Trophy} />
        <AdvancedSummaryStat label="Titles" value={formatNumber(titles.length)} icon={Crown} />
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg border border-white/10 bg-black/20 p-4">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-zinc-500">Active Events</p>
          <div className="mt-3 space-y-2">
            {activeEvents.length ? activeEvents.slice(0, 4).map((event) => (
              <Link key={event.id} href={`/events/server-wars?event=${encodeURIComponent(event.slug)}`} className="block rounded-lg border border-white/10 bg-white/[0.03] p-3 transition hover:border-cyan-300/30">
                <p className="text-sm font-black text-white">{event.title}</p>
                <p className="mt-1 text-xs font-bold uppercase text-zinc-500">{event.status} · {event.scoringRulesetTitle}</p>
              </Link>
            )) : (
              <p className="text-sm font-bold text-zinc-400">No active Server Wars for this server yet.</p>
            )}
          </div>
        </div>
        <div className="rounded-lg border border-white/10 bg-black/20 p-4">
          <p className="text-xs font-black uppercase tracking-[0.16em] text-zinc-500">Trophies & Titles</p>
          <div className="mt-3 space-y-2">
            {titles.length ? titles.slice(0, 3).map((title, index) => (
              <div key={`${title.title ?? "title"}-${index}`} className="rounded-lg border border-amber-300/20 bg-amber-300/[0.08] p-3">
                <p className="text-sm font-black text-white">{title.title ?? "Current Champion"}</p>
                <p className="mt-1 text-xs font-bold uppercase text-amber-100/70">{title.category ?? "overall"}</p>
              </div>
            )) : trophies.length ? trophies.slice(0, 3).map((trophy) => (
              <div key={trophy.trophyKey} className="rounded-lg border border-amber-300/20 bg-amber-300/[0.08] p-3">
                <p className="text-sm font-black text-white">{trophy.title}</p>
                <p className="mt-1 text-xs font-bold uppercase text-amber-100/70">{trophy.category ?? "overall"}</p>
              </div>
            )) : (
              <p className="text-sm font-bold text-zinc-400">Completed Server Wars will award permanent trophies here.</p>
            )}
          </div>
        </div>
      </div>
      <p className="mt-4 text-xs font-bold uppercase tracking-[0.14em] text-zinc-500">
        Server Wars scores use event-window snapshots. Plans never boost score.
      </p>
    </GlassPanel>
  );
}

function AdvancedSummaryStat({ label, value, icon: Icon }: { label: string; value: string; icon: typeof Activity }) {
  return (
    <div className="dzn-advanced-summary__stat">
      <Icon className="h-4 w-4 text-cyan-100" />
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ServerAdvancedBoardCard({ board }: { board: AdvancedBoard }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <article className={`dzn-advanced-board dzn-advanced-board--${board.packageRequired}`}>
      <div className="dzn-advanced-board__head">
        <AdvancedBoardIcon category={board.category} />
        <div>
          <h3>{board.title}</h3>
          <p>{board.description}</p>
        </div>
      </div>
      <div className="dzn-advanced-board__badges">
        <span>{formatAdvancedCategory(board.category)}</span>
        <span>{showcasePlanLabel(board.packageRequired)}</span>
        {board.estimated ? <span>Estimated</span> : null}
      </div>
      {board.locked ? (
        <div className="dzn-advanced-board__locked">
          <Lock className="h-4 w-4" />
          <span>{board.lockedReason ?? "A higher DZN package is required."}</span>
        </div>
      ) : board.rows.length ? (
        <ol className="dzn-advanced-board__rows">
          {board.rows.slice(0, expanded ? 15 : 5).map((row) => (
            <li key={`${board.metricKey}-${row.rank}-${row.playerName ?? row.serverName ?? row.displayValue}`}>
              <span className={`dzn-rank-badge dzn-rank-badge--${rankTone(row.rank - 1)}`}>#{row.rank}</span>
              <div>
                <strong>{row.playerName ?? row.serverName ?? "Awaiting data"}</strong>
                <small>{[row.topPlayer ? `Top: ${row.topPlayer}` : null, row.estimated ? "Estimated" : null].filter(Boolean).join(" · ")}</small>
              </div>
              <b>{row.displayValue}</b>
            </li>
          ))}
        </ol>
      ) : (
        <div className="dzn-advanced-board__locked">Awaiting enough data.</div>
      )}
      {!board.locked && board.rows.length > 5 && (
        <button className={pf.expand} type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show top five" : `Show top ${Math.min(board.rows.length, 15)}`} <ChevronDown size={16} />
        </button>
      )}
    </article>
  );
}

function AdvancedBoardIcon({ category }: { category: string }) {
  if (category === "builds" || category === "pve") return <Hammer className="h-5 w-5" />;
  if (category === "travel") return <Route className="h-5 w-5" />;
  if (category === "exploration") return <Map className="h-5 w-5" />;
  if (category === "hybrid" || category === "overall") return <Compass className="h-5 w-5" />;
  return <Crosshair className="h-5 w-5" />;
}

function ExplorationMiniGrid({ exploration }: { exploration: NonNullable<ServerAdvancedPayload["exploration"]> }) {
  const gridSize = exploration.gridSize ?? 128;
  const cells = explorationPreviewCells(exploration.overlayCells, gridSize);
  const map = publicMapPresentation(exploration.mapDisplayName);
  return (
    <figure className="dzn-exploration-figure">
      <div
        className="dzn-exploration-mini-grid"
        role="img"
        aria-label={`${cells.length} highlighted aggregate areas on a ${map.label} terrain reference. Not a live location or player route.`}
        style={{ "--dzn-map-image": `url("${map.assetPath}")` } as CSSProperties}
      >
        <div className="dzn-exploration-mini-grid__shade" aria-hidden="true" />
        {cells.map((cell) => (
          <span
            key={cell.key}
            aria-hidden="true"
            style={{
              left: `${cell.left}%`,
              top: `${cell.top}%`,
              "--dzn-cell-alpha": cell.alpha,
            } as CSSProperties}
          />
        ))}
        <div className="dzn-exploration-mini-grid__stamp" aria-hidden="true">DZN GRID</div>
      </div>
      <figcaption>
        <span><i className="dzn-exploration-legend dzn-exploration-legend--quiet" />Visited</span>
        <span><i className="dzn-exploration-legend dzn-exploration-legend--active" />Frequent</span>
        <b>{cells.length ? `${cells.length} sampled grid ${cells.length === 1 ? "area" : "areas"}` : "No activity areas yet"}</b>
        <small>
          Original DZN {map.label} terrain reference. Coverage remains schematic.
          {map.referenceUrl ? (
            <a href={map.referenceUrl} target="_blank" rel="noreferrer" className="dzn-exploration-source-link">
              Open interactive map <ExternalLink aria-hidden="true" />
            </a>
          ) : null}
        </small>
      </figcaption>
    </figure>
  );
}

function EmptyPublicState() {
  return (
    <div className="mt-8 glass-surface animated-border rounded-lg p-8 text-center">
      <div className="relative z-10">
        <RadioTower className="mx-auto h-12 w-12 text-violet-200" />
        <h2 className="mt-5 text-2xl font-black uppercase text-white">No live public servers yet</h2>
        <p className="mt-3 text-zinc-300">No live public servers are available right now. Add your server to join DZN Network.</p>
        <Link href="/login?returnTo=/setup" className="mt-6 inline-flex items-center gap-2 rounded-lg bg-violet-500 px-5 py-3 text-xs font-black uppercase text-white">
          Add Your Server
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}

function ServerSkeletonGrid() {
  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-2">
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="glass-surface rounded-lg p-5">
          <div className="h-5 w-28 animate-pulse rounded bg-white/10" />
          <div className="mt-5 h-8 w-2/3 animate-pulse rounded bg-white/10" />
          <div className="mt-5 h-20 animate-pulse rounded bg-white/10" />
        </div>
      ))}
    </div>
  );
}

function ProfileMessage({ tone, message, onRetry }: { tone: "error" | "empty"; message: string; onRetry?: () => void }) {
  return (
    <div className="grid min-h-[70vh] place-items-center">
      <div className={`glass-surface animated-border max-w-xl rounded-lg p-8 text-center ${tone === "error" ? "border-red-300/20" : ""}`}>
        <div className="relative z-10">
          <RadioTower className="mx-auto h-12 w-12 text-violet-200" />
          <h1 className="mt-5 text-3xl font-black uppercase text-white">{tone === "error" ? "Server unavailable" : "Server not found"}</h1>
          <p className="mt-3 text-zinc-300">{message}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {onRetry ? (
              <button type="button" onClick={onRetry} className="inline-flex rounded-lg bg-violet-500 px-5 py-3 text-xs font-black uppercase text-white">
                Retry
              </button>
            ) : null}
            <Link href="/servers" className="inline-flex rounded-lg border border-white/10 bg-white/[0.04] px-5 py-3 text-xs font-black uppercase text-white">
              Browse servers
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function MessagePanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="mt-6 flex flex-col gap-3 rounded-lg border border-amber-300/20 bg-amber-400/10 p-4 text-sm font-bold text-amber-100 sm:flex-row sm:items-center sm:justify-between">
      <span>{message}</span>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="inline-flex shrink-0 rounded-lg border border-amber-200/30 bg-amber-300/10 px-3 py-2 text-xs font-black uppercase text-amber-50 transition hover:bg-amber-300/18">
          Retry
        </button>
      ) : null}
    </div>
  );
}

function subscribeToPath(onStoreChange: () => void) {
  ensureHistoryNavigationEvents();
  window.addEventListener("popstate", onStoreChange);
  window.addEventListener("dzn:navigation", onStoreChange);
  return () => {
    window.removeEventListener("popstate", onStoreChange);
    window.removeEventListener("dzn:navigation", onStoreChange);
  };
}

let historyEventsPatched = false;

function ensureHistoryNavigationEvents() {
  if (historyEventsPatched || typeof window === "undefined") return;
  historyEventsPatched = true;

  const notify = () => window.dispatchEvent(new Event("dzn:navigation"));
  const originalPushState = window.history.pushState;
  const originalReplaceState = window.history.replaceState;

  window.history.pushState = function pushState(...args) {
    const result = originalPushState.apply(this, args);
    notify();
    return result;
  };

  window.history.replaceState = function replaceState(...args) {
    const result = originalReplaceState.apply(this, args);
    notify();
    return result;
  };
}

function currentDirectoryFilter(): PublicServerDirectoryFilter {
  return listingMode(new URLSearchParams(window.location.search).get("mode"))?.type ?? "All";
}

function setDirectoryFilter(filter: PublicServerDirectoryFilter) {
  const url = new URL(window.location.href);
  const mode = listingMode(filter);
  if (mode) url.searchParams.set("mode", mode.value);
  else url.searchParams.delete("mode");
  window.history.replaceState(window.history.state, "", url);
}

function getCurrentSlug() {
  const querySlug = new URLSearchParams(window.location.search).get("slug");
  if (querySlug) return sanitizePublicSlug(querySlug);
  return getSlugFromPath(window.location.pathname);
}

function getServerSlugSnapshot() {
  return null;
}

function getSlugFromPath(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "servers" && parts[1] === "profile") return null;
  return parts[0] === "servers" && parts[1] ? decodeURIComponent(parts[1]) : null;
}

function currentPageReturnTo(fallback: string) {
  if (typeof window === "undefined") return fallback;
  return `${window.location.pathname}${window.location.search}`;
}

function safePublicProfileHref(value: string | null | undefined) {
  return typeof value === "string" && /^\/players\/[a-z0-9-]{3,48}$/.test(value) ? value : null;
}

function safePublicProfileAvatarUrl(value: string | null | undefined) {
  return typeof value === "string" && /^\/api\/public\/players\/[a-z0-9-]{3,48}\/avatar$/.test(value) ? value : null;
}

function GlassPanel({ title, icon: Icon, children }: { title: string; icon: typeof Activity; children: React.ReactNode }) {
  return (
    <section className={pf.card}>
      <div>
        <div className="flex items-center gap-2.5">
          <Icon className="h-5 w-5 text-violet-200" />
          <h2 className="text-base font-black uppercase text-white">{title}</h2>
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </section>
  );
}

function ProfileDisclosure({ id, label, children, contentClassName = "" }: { id: string; label: string; children: React.ReactNode; contentClassName?: string }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = `dzn-profile-disclosure-${id}`;
  return (
    <section className="dzn-profile-mobile-disclosure">
      <button
        type="button"
        className="dzn-profile-mobile-disclosure__button"
        aria-controls={contentId}
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        {label}
      </button>
      <div id={contentId} className={`dzn-profile-mobile-disclosure__content ${expanded ? "is-expanded" : ""} ${contentClassName}`}>{children}</div>
    </section>
  );
}

function LockedSectionPanel({ title, icon: Icon, text, returnTo }: { title: string; icon: typeof Activity; text: string; returnTo: string }) {
  return (
    <GlassPanel title={title} icon={Icon}>
      <LockedInlinePanel text={text} returnTo={returnTo} />
    </GlassPanel>
  );
}

function LockedInlinePanel({ text, returnTo }: { text: string; returnTo: string }) {
  return (
    <div className="rounded-xl border border-violet-300/20 bg-[radial-gradient(circle_at_18%_0%,rgba(139,92,246,0.18),transparent_40%),rgba(0,0,0,0.24)] p-4">
      <div className="flex gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-violet-300/25 bg-violet-500/15 text-violet-100">
          <Lock className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-black uppercase tracking-[0.14em] text-violet-100">Locked preview</p>
          <p className="mt-2 text-sm leading-6 text-zinc-300">{text}</p>
          <Link href={`/login?returnTo=${encodeURIComponent(returnTo)}`} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-violet-500 px-4 py-2.5 text-xs font-black uppercase text-white transition hover:bg-violet-400">
            Login with Discord
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </div>
  );
}

function ServerHeroAvatar({ server }: { server: PublicServer }) {
  const [failed, setFailed] = useState(false);
  if (server.guild_icon_url && !failed) {
    return (
      <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-white/15 bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={server.guild_icon_url} alt="" onError={() => setFailed(true)} className="h-full w-full object-cover" />
        <span className="absolute inset-0 rounded-xl border border-white/10" />
      </div>
    );
  }

  return (
    <div className="relative grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-lg border border-white/15 bg-black">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/media/dzn-logo.png" alt="" className="h-16 w-16 object-contain" />
      <span className="absolute inset-0 rounded-lg border border-white/10" />
    </div>
  );
}

function MetaChip({ icon: Icon, label }: { icon: typeof Activity; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-black/24 px-2.5 py-1.5">
      <Icon className="h-3.5 w-3.5 text-cyan-200" />
      {label}
    </span>
  );
}

function HeroStat({ icon: Icon, label, value, title }: { icon: typeof Activity; label: string; value: string; title?: string }) {
  return (
    <div title={title} className="min-w-0 rounded-md border border-white/10 bg-black/28 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-cyan-200" />
        <p className="text-[10px] font-black uppercase text-zinc-500">{label}</p>
      </div>
      <p className="mt-1 break-words text-sm font-black text-white [overflow-wrap:anywhere]">{value}</p>
    </div>
  );
}

const publicStatusTimeFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
});

function GuestServerAvailability({ server }: { server: PublicServer }) {
  const evidence = publicServerStatusEvidence(server.server_status_confirmed_at);
  const isLiveListing = server.status.trim().toLowerCase() === "live" && !server.lifecycle?.historical;
  const presentation = publicServerStatusPresentation(server);
  const status = isLiveListing && !evidence?.isFresh
    ? { label: "Current status unverified", tone: "zinc" as const }
    : presentation;
  const verifiedAt = evidence ? new Date(evidence.confirmedAt) : null;

  return (
    <section aria-label="Public server availability" className={pf.availability}>
      <div className="grid grid-cols-2 gap-3">
        <HeroStat label="Platform" value={directoryPlatform(server) || "Not confirmed"} icon={Gamepad2} />
        <HeroStat label="Map" value={publicMapLabel(server.map_name)} icon={Map} />
      </div>
      <HeroStat label="Server Type" value={serverModeLabel(server.server_type, "Not specified")} icon={Target} />
      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-black uppercase tracking-wide text-zinc-400">Server status</p>
          <StatusPill {...status} />
        </div>
        {verifiedAt ? (
          <p className="mt-2 text-xs leading-5 text-zinc-300">
            Last verified <time dateTime={verifiedAt.toISOString()}>{publicStatusTimeFormat.format(verifiedAt)} UTC</time>
            {isLiveListing && !evidence?.isFresh ? ". A fresh status check is not available." : "."}
          </p>
        ) : (
          <p className="mt-2 text-xs leading-5 text-zinc-400">No verified status check is available yet.</p>
        )}
      </div>
    </section>
  );
}

function GuestServerJoining({ server }: { server: PublicServer }) {
  const isLiveListing = server.status.trim().toLowerCase() === "live" && !server.lifecycle?.historical;
  const name = server.server_name?.trim();
  const platform = directoryPlatform(server);
  const shortDescription = server.public_short_description?.trim();
  const description = server.public_description?.trim();

  return (
    <section aria-label="About this server and how to join" className={`${pf.card} ${pf.joinGuide}`}>
      <div className="min-w-0">
        <h2 className="text-base font-black uppercase text-white">About this server</h2>
        {shortDescription ? <p className="mt-2 break-words text-sm font-bold leading-6 text-zinc-100">{shortDescription}</p> : null}
        {description && description !== shortDescription ? <ServerDescription text={description} /> : null}
        {!shortDescription && !description ? (
          <p className="mt-2 text-sm leading-6 text-zinc-400">The owner hasn’t added a public description yet.</p>
        ) : null}
      </div>
      <div className="min-w-0">
        <h2 className="text-base font-black uppercase text-white">How to join</h2>
        {isLiveListing && name ? (
          <>
            <p className="mt-2 break-words text-sm leading-6 text-zinc-300">
              {platform ? <>Open DayZ on <strong>{platform}</strong></> : <>Open the DayZ server browser</>}, choose <strong>Community</strong> and search for <strong>{name}</strong>.
            </p>
            {!platform ? <p className="mt-2 text-sm leading-6 text-zinc-400">This listing hasn’t confirmed its platform.</p> : null}
            <p className="mt-2 text-sm leading-6 text-zinc-400">If you can’t find it, sign in with Discord to check for a community invite or joining details from the owner.</p>
          </>
        ) : (
          <p className="mt-2 text-sm leading-6 text-zinc-400">Joining details aren’t available for this listing right now.</p>
        )}
      </div>
    </section>
  );
}

function ServerDescription({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 280 || text.split("\n").length > 4;
  const excerpt = text.slice(0, 280).split("\n").slice(0, 4).join("\n").trimEnd();
  return (
    <div className={pf.description}>
      <p>{expanded || !long ? text : `${excerpt}…`}</p>
      {long && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Show less" : "Read more"} <ChevronDown size={15} />
      </button>}
    </div>
  );
}

function CommunityInfoPanel({ server, canJoin, tags }: { server: PublicServer; canJoin: boolean; tags: string[] }) {
  const short = server.public_short_description?.trim();
  const description = server.public_description?.trim();
  const hasDescription = Boolean(short || description);
  const region = [server.public_language, server.public_region_label].filter(Boolean).join(" · ");
  const [copied, setCopied] = useState<"none" | "copied" | "manual">("none");
  useEffect(() => {
    if (copied !== "copied") return;
    const restore = window.setTimeout(() => setCopied("none"), 2500);
    return () => window.clearTimeout(restore);
  }, [copied]);

  async function copyName() {
    try {
      await navigator.clipboard.writeText(server.server_name);
      setCopied("copied");
    } catch {
      setCopied("manual");
    }
  }

  return (
    <GlassPanel title="Community" icon={MessageSquare}>
      <div className="grid gap-4">
        <div className={pf.actions}>
          {server.public_discord_invite && (
            <a href={server.public_discord_invite} target="_blank" rel="noreferrer" className={pf.join}>
              <MessageSquare size={17} /> Join Discord <ExternalLink size={14} />
            </a>
          )}
          <Link href={`/servers/${encodeURIComponent(server.public_slug)}/community`} aria-label="Community Members">
            <Users size={17} /> <span><span className={pf.communityLabel}>Community </span>Members</span>
          </Link>
          {canJoin && (
            <button type="button" onClick={copyName} aria-live="polite" title="Copy the name to search in DayZ">
              {copied === "copied" ? <><CheckCircle2 size={17} /> Name copied</> : <><Copy size={16} /> Copy name</>}
            </button>
          )}
          {copied === "manual" && <input aria-label="Select and copy the server name" readOnly onFocus={event => event.target.select()} value={server.server_name} />}
        </div>
        {region && <p className={pf.region}><Globe2 size={15} /> {region}</p>}
        {hasDescription ? (
          <div>
            {short && <p className={pf.lead}>{short}</p>}
            {description && description !== short && <ServerDescription text={description} />}
          </div>
        ) : (
          <p className="text-sm text-slate-300">{canJoin ? "Find this server by name in DayZ under Community." : "No public description yet."}</p>
        )}
        <ServerTagsPanel tags={tags} />
        {(server.public_rules || server.public_website_url) && (
          <details className={pf.rules}>
            <summary><ShieldCheck size={17} /> Server rules <ChevronDown size={17} /></summary>
            {server.public_rules && <p>{server.public_rules}</p>}
            {server.public_website_url && <a href={server.public_website_url} target="_blank" rel="noreferrer">Visit server website <ExternalLink size={15} /></a>}
          </details>
        )}
      </div>
    </GlassPanel>
  );
}

function ReviewsPanel({ server }: { server: PublicServer }) {
  const [data, setData] = useState<ReviewsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const wordCount = countWords(body);
  // The review endpoint is the identity-aware authority. The server card can be
  // a cached anonymous preview while a Discord session has already been restored.
  const reviewsLocked = data ? data.is_locked === true : Boolean(server.is_locked);
  const reviewAccessLoading = loading && data === null;

  const loadReviews = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/public/server-reviews?slug=${encodeURIComponent(server.public_slug)}`, {
        cache: "no-store",
        credentials: "include",
        headers: { accept: "application/json" },
        signal,
      });
      const payload = (await response.json().catch(() => ({}))) as ReviewsResponse;
      if (!response.ok) throw new Error(payload.error || "Unable to load reviews");
      setData(payload);
    } catch (loadError) {
      if (signal?.aborted) return;
      setError(loadError instanceof Error ? loadError.message : "Unable to load reviews");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [server.public_slug]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => loadReviews(controller.signal));
    console.log("DZN SERVER REVIEWS READY");
    return () => controller.abort();
  }, [loadReviews]);

  async function submitReview() {
    setMessage("");
    setError("");
    if (rating < 1) {
      setError("Choose a rating before submitting.");
      return;
    }
    if (body.trim().length < 20) {
      setError("Review must be at least 20 characters.");
      return;
    }
    if (wordCount > 250) {
      setError("Review must be 250 words or fewer.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch(`/api/servers/${encodeURIComponent(server.linked_server_id)}/reviews`, {
        method: "POST",
        cache: "no-store",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ rating, title, body }),
      });
      const payload = (await response.json().catch(() => ({}))) as ReviewsResponse & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not submit review.");
      setMessage("Review submitted.");
      setShowForm(false);
      setTitle("");
      setBody("");
      setRating(0);
      await loadReviews();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not submit review.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <GlassPanel title="Ratings & Reviews" icon={Star}>
      <div className={pf.reviewGrid}>
        <div className="rounded-xl border border-yellow-300/20 bg-yellow-300/[0.06] p-4">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-yellow-100/75">Community Rating</p>
          <p className="mt-3 text-5xl font-black text-white">{loading ? "…" : data?.review_count && data.average_rating != null ? data.average_rating.toFixed(1) : "—"}</p>
          <Stars rating={data?.average_rating ?? 0} />
          <p className="mt-2 text-xs font-bold text-zinc-400">{data?.review_count ? `${data.review_count} ${data.review_count === 1 ? "review" : "reviews"}` : loading ? "Checking ratings…" : error ? "Rating unavailable" : "No reviews yet"}</p>
          <div className="mt-4 grid gap-1.5">
            {[5, 4, 3, 2, 1].map((item) => (
              <RatingBar key={item} rating={item} count={Number(data?.rating_breakdown?.[String(item) as "1" | "2" | "3" | "4" | "5"] ?? 0)} total={data?.review_count ?? 0} />
            ))}
          </div>
        </div>

        <div className="grid gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm leading-6 text-zinc-400">
              Reviews from this community
            </p>
            {!reviewsLocked && data?.viewer?.authenticated && data.viewer.can_review ? (
              <button type="button" onClick={() => setShowForm((value) => !value)} className="inline-flex items-center justify-center rounded-lg bg-violet-500 px-4 py-3 text-xs font-black uppercase text-white transition hover:bg-violet-400">
                Leave a Review
              </button>
            ) : null}
          </div>

          {reviewAccessLoading ? <p className="rounded-lg border border-white/10 bg-black/24 px-3 py-3 text-sm font-bold text-zinc-300">Checking Discord review access...</p> : null}
          {!reviewAccessLoading && reviewsLocked ? (
            <LockedInlinePanel returnTo={`/servers/profile?slug=${server.public_slug}`} text="Log in with Discord to read full reviews and leave your own review for this server." />
          ) : null}
          {!reviewAccessLoading && !reviewsLocked && viewerReviewMessage(data) ? <p className="rounded-lg border border-white/10 bg-black/24 px-3 py-3 text-sm font-bold text-zinc-300">{viewerReviewMessage(data)}</p> : null}
          {!reviewsLocked && showForm ? (
            <div className="rounded-xl border border-violet-300/20 bg-black/30 p-4">
              <p className="text-sm font-black uppercase text-white">Leave a Review</p>
              <StarSelector value={rating} onChange={setRating} />
              <label className="mt-4 block">
                <span className="text-[10px] font-black uppercase text-zinc-500">Review Title</span>
                <input value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} placeholder="Amazing server!" className="mt-2 h-10 w-full rounded-lg border border-white/10 bg-black/30 px-3 text-sm font-bold text-white outline-none focus:border-violet-300/45" />
              </label>
              <label className="mt-4 block">
                <span className="flex items-center justify-between text-[10px] font-black uppercase text-zinc-500">
                  Your Review
                  <span className={wordCount > 250 ? "text-red-200" : "text-zinc-500"}>{wordCount} / 250 words</span>
                </span>
                <textarea value={body} maxLength={1500} rows={5} onChange={(event) => setBody(event.target.value)} placeholder="Tell players what your experience was like." className="mt-2 w-full resize-y rounded-lg border border-white/10 bg-black/30 px-3 py-3 text-sm font-bold leading-6 text-white outline-none focus:border-cyan-300/45" />
              </label>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-white/10 bg-white/[0.04] px-4 py-3 text-xs font-black uppercase text-zinc-200">Cancel</button>
                <button type="button" disabled={submitting || rating < 1 || body.trim().length < 20 || wordCount > 250} onClick={submitReview} className="rounded-lg bg-violet-500 px-4 py-3 text-xs font-black uppercase text-white transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-55">
                  {submitting ? "Submitting..." : "Submit Review"}
                </button>
              </div>
            </div>
          ) : null}
          {!reviewsLocked && message ? <p className="rounded-lg border border-emerald-300/20 bg-emerald-400/10 px-3 py-3 text-sm font-bold text-emerald-50">{message}</p> : null}
          {!reviewsLocked && error ? <p className="rounded-lg border border-red-300/20 bg-red-400/10 px-3 py-3 text-sm font-bold text-red-50">{error}</p> : null}
          {loading ? <p className="text-sm text-zinc-500">Loading reviews...</p> : null}
          {!reviewsLocked && !loading && !error && data && data.reviews.length === 0 ? <p className="text-sm leading-6 text-zinc-400">No reviews yet. Be the first to review this server.</p> : null}
          {!reviewsLocked && !loading && data?.reviews.length ? (
            <div className="grid gap-3">
              {data.reviews.slice(0, 5).map((review) => (
                <ReviewCard
                key={`${review.id}:${review.owner_reply_version ?? 0}`}
                  review={review}
                  serverId={server.linked_server_id}
                  canReply={Boolean(data.viewer?.can_reply)}
                  onReported={() => loadReviews()}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </GlassPanel>
  );
}

function ReviewCard({ review, serverId, canReply, onReported }: {
  review: PublicReview;
  serverId: string;
  canReply: boolean;
  onReported: () => void;
}) {
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyBody, setReplyBody] = useState(review.owner_reply?.body ?? "");
  const [replyState, setReplyState] = useState<"idle" | "saving" | "removing">("idle");
  const [replyError, setReplyError] = useState("");

  async function reportReview() {
    setReporting(true);
    try {
      const response = await fetch(`/api/public/server-reviews/${encodeURIComponent(review.id)}/report`, {
        method: "POST",
        cache: "no-store",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "Unsafe or abusive review" }),
      });
      if (response.ok) {
        setReported(true);
        onReported();
      }
    } finally {
      setReporting(false);
    }
  }

  async function saveReply() {
    setReplyError("");
    if (replyBody.trim().length < 10) {
      setReplyError("Server response must be at least 10 characters.");
      return;
    }
    setReplyState("saving");
    try {
      const response = await fetch(`/api/servers/${encodeURIComponent(serverId)}/reviews/${encodeURIComponent(review.id)}/reply`, {
        method: "POST",
        cache: "no-store",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ body: replyBody, reviewVersion: review.moderation_version, ownerReplyVersion: review.owner_reply_version }),
      });
      const payload = await response.json().catch(() => ({})) as { message?: string };
      if (!response.ok) throw new Error(payload.message ?? "Could not save the server response.");
      setReplyOpen(false);
      onReported();
    } catch (error) {
      setReplyError(error instanceof Error ? error.message : "Could not save the server response.");
    } finally {
      setReplyState("idle");
    }
  }

  async function removeReply() {
    setReplyError("");
    setReplyState("removing");
    try {
      const response = await fetch(`/api/servers/${encodeURIComponent(serverId)}/reviews/${encodeURIComponent(review.id)}/reply`, {
        method: "DELETE",
        cache: "no-store",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ reviewVersion: review.moderation_version, ownerReplyVersion: review.owner_reply_version }),
      });
      const payload = await response.json().catch(() => ({})) as { message?: string };
      if (!response.ok) throw new Error(payload.message ?? "Could not remove the server response.");
      setReplyBody("");
      setReplyOpen(false);
      onReported();
    } catch (error) {
      setReplyError(error instanceof Error ? error.message : "Could not remove the server response.");
    } finally {
      setReplyState("idle");
    }
  }

  return (
    <article className="rounded-xl border border-white/10 bg-black/24 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 gap-3">
          {review.reviewer_avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={review.reviewer_avatar_url} alt="" className="h-10 w-10 rounded-full object-cover" />
          ) : (
            <span className="grid h-10 w-10 rounded-full border border-violet-300/25 bg-violet-500/15 place-items-center text-sm font-black text-violet-100">{(review.reviewer_name ?? "P")[0]}</span>
          )}
          <div className="min-w-0">
            <PublicPlayerProfileName
              name={review.reviewer_name ?? "DZN player"}
              href={review.public_profile_href}
              className="break-words text-sm font-black text-white [overflow-wrap:anywhere]"
              showBadge
            />
            <p className="mt-1 text-[10px] font-black uppercase text-zinc-500">{formatRelativeTime(review.created_at)}</p>
          </div>
        </div>
        <Stars rating={review.rating} compact />
      </div>
      {review.title ? <h3 className="mt-3 break-words text-sm font-black text-white">{review.title}</h3> : null}
      <p className="mt-2 whitespace-pre-line text-sm leading-6 text-zinc-300">{review.body}</p>
      {review.owner_reply ? (
        <section className="mt-4 border-l-2 border-cyan-300/60 bg-cyan-300/[0.06] px-3 py-3" aria-label="Server response">
          <div className="flex items-center justify-between gap-3">
            <p className="inline-flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-cyan-100"><MessageSquare className="h-3.5 w-3.5" /> Server response</p>
            <span className="text-[10px] font-bold text-zinc-500">{formatRelativeTime(review.owner_reply.updated_at)}</span>
          </div>
          <p className="mt-2 whitespace-pre-line text-sm leading-6 text-zinc-200">{review.owner_reply.body}</p>
          {review.owner_reply.author_name ? <p className="mt-2 text-[10px] font-bold uppercase text-zinc-500">Posted by {review.owner_reply.author_name}</p> : null}
        </section>
      ) : null}
      {canReply ? (
        <div className="mt-4 border-t border-white/10 pt-3">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => { setReplyError(""); setReplyOpen((value) => !value); }} className="text-[10px] font-black uppercase text-cyan-200 transition hover:text-cyan-50">
              {review.owner_reply ? "Edit server response" : "Respond as server team"}
            </button>
            {review.owner_reply ? <button type="button" disabled={replyState !== "idle"} onClick={() => void removeReply()} className="text-[10px] font-black uppercase text-zinc-500 transition hover:text-rose-200 disabled:opacity-50">{replyState === "removing" ? "Removing..." : "Remove response"}</button> : null}
          </div>
          {replyOpen ? (
            <div className="mt-3 rounded-lg border border-cyan-300/20 bg-black/25 p-3">
              <label className="block">
                <span className="flex items-center justify-between text-[10px] font-black uppercase text-zinc-500"><span>Public server response</span><span>{replyBody.length} / 1000</span></span>
                <textarea value={replyBody} maxLength={1000} rows={4} onChange={(event) => setReplyBody(event.target.value)} placeholder="Respond constructively to this review." className="mt-2 w-full resize-y rounded-lg border border-white/10 bg-black/30 px-3 py-2.5 text-sm font-semibold leading-6 text-white outline-none focus:border-cyan-300/45" />
              </label>
              {replyError ? <p className="mt-2 text-xs font-bold text-rose-200">{replyError}</p> : null}
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <button type="button" disabled={replyState !== "idle"} onClick={() => setReplyOpen(false)} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-[10px] font-black uppercase text-zinc-200 disabled:opacity-50">Cancel</button>
                <button type="button" disabled={replyState !== "idle" || replyBody.trim().length < 10} onClick={() => void saveReply()} className="rounded-lg border border-cyan-300/40 bg-cyan-300/10 px-3 py-2 text-[10px] font-black uppercase text-cyan-50 disabled:opacity-50">{replyState === "saving" ? "Saving..." : "Publish response"}</button>
              </div>
            </div>
          ) : null}
          {!replyOpen && replyError ? <p className="mt-2 text-xs font-bold text-rose-200">{replyError}</p> : null}
        </div>
      ) : null}
      {!review.is_own_review ? (
        <button type="button" disabled={reporting || reported} onClick={reportReview} className="mt-3 text-[10px] font-black uppercase text-zinc-500 transition hover:text-orange-200 disabled:opacity-50">
          {reported ? "Reported" : reporting ? "Reporting..." : "Report"}
        </button>
      ) : null}
    </article>
  );
}

function Stars({ rating, compact = false }: { rating: number; compact?: boolean }) {
  const rounded = Math.round(rating);
  return (
    <div className={`mt-2 flex ${compact ? "gap-0.5" : "gap-1"}`} aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((item) => (
        <Star key={item} className={`${compact ? "h-3.5 w-3.5" : "h-4 w-4"} ${item <= rounded ? "fill-yellow-300 text-yellow-300" : "text-zinc-600"}`} />
      ))}
    </div>
  );
}

function StarSelector({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div className={pf.stars} role="radiogroup" aria-label="Your rating">
      {[1, 2, 3, 4, 5].map((item) => (
        <button key={item} type="button" role="radio" aria-label={`${item} ${item === 1 ? "star" : "stars"}`}
          aria-checked={item === value} tabIndex={item === (value || 1) ? 0 : -1}
          onClick={() => onChange(item)} className="text-yellow-300 transition hover:scale-110"
          onKeyDown={event => {
            const direction = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1
              : ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 0;
            if (!direction) return;
            event.preventDefault();
            const index = (item - 1 + direction + 5) % 5;
            onChange(index + 1);
            event.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus();
          }}>
          <Star className={`h-7 w-7 ${item <= value ? "fill-yellow-300" : ""}`} />
        </button>
      ))}
    </div>
  );
}

function RatingBar({ rating, count, total }: { rating: number; count: number; total: number }) {
  const percent = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div className="grid grid-cols-[28px_1fr_24px] items-center gap-2 text-[10px] font-black uppercase text-zinc-500">
      <span>{rating} star</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-white/10">
        <span className="block h-full bg-yellow-300" style={{ width: `${percent}%` }} />
      </span>
      <span className="text-right">{count}</span>
    </div>
  );
}

function ServerTagsPanel({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return <ul className={pf.tags} aria-label="Server tags">{tags.map(tag => <li key={tag}>{tag}</li>)}</ul>;
}

function PlayerRankingPanel({ players, survival = false }: { players: PublicLeaderboardPlayer[]; survival?: boolean }) {
  const [all, setAll] = useState(false);
  return (
    <GlassPanel title={survival ? "Official Survival" : "PvP Leaderboard"} icon={survival ? Trees : Trophy}>
      {survival && <p className="mb-3 text-sm text-slate-300">Time alive across completed sessions on this server.</p>}
      {players.length ? (
        <>
          <ol className={pf.ranking}>
            {players.slice(0, all ? players.length : 6).map(player => (
              <li key={`${player.rank}-${player.player_name}`}>
                <strong>#{player.rank}</strong>
                <PlayerAvatar player={player} compact />
                <div>
                  <PublicPlayerProfileName name={player.player_name} href={player.public_profile_href} className={pf.name} />
                  <p>
                    {survival && <span>{player.kills} kills</span>}
                    <span>{player.deaths} deaths</span><span>{formatKdLabel(player)} K/D</span>
                    {!survival && <span>{formatDistance(player.longest_kill)}</span>}
                  </p>
                </div>
                {survival
                  ? <b className="tabular-nums">{formatAliveTime(player.total_time_alive_seconds)}<small>Time alive</small></b>
                  : <b>{player.kills}<small>Kills</small></b>}
              </li>
            ))}
          </ol>
          <div className={pf.footer}>
            {players.length > 6 && <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show top six" : `View all ${players.length} players`}<ChevronDown size={16} /></button>}
            <Link href={survival ? "/leaderboards?mode=survival" : "/leaderboards"}>Global leaderboards <ArrowRight size={16} /></Link>
          </div>
        </>
      ) : <p className="text-sm text-slate-300">{survival ? "Rankings appear after a completed life or disconnect." : "No ranked players yet."}</p>}
    </GlassPanel>
  );
}

function RecentEventsPanel({ server }: { server: PublicServer }) {
  const [all, setAll] = useState(false);
  const events = server.recent_events ?? [];
  return (
    <GlassPanel title="Recent activity" icon={Activity}>
      {events.length ? (
        <>
          <ol className={pf.feed}>
            {events.slice(0, all ? 8 : 3).map((event, index) => {
              const EventIcon = eventIcon(event);
              return (
                <li key={`${event.source}-${event.event_type}-${event.occurred_at ?? event.created_at}-${index}`} data-type={event.source}>
                  <EventIcon size={18} aria-hidden />
                  <div><strong>{event.label}</strong><p>{publicEventDetail(event)}</p></div>
                  <small>{formatRelativeTime(event.occurred_at ?? event.created_at)}</small>
                </li>
              );
            })}
          </ol>
          {events.length > 3 && <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show less" : "More activity"} <ChevronDown size={16} />
          </button>}
        </>
      ) : (
        <p className="text-sm leading-6 text-slate-300">
          {server.lifecycle?.historical ? "No recorded events." : server.stats_sync === "Active"
            ? "No recent events. New activity appears after sync."
            : "Waiting for the first activity sync."}
        </p>
      )}
    </GlassPanel>
  );
}

function PublicPlayerProfileName({
  name,
  href,
  className = "",
  showBadge = false,
}: {
  name: string;
  href?: string | null;
  className?: string;
  showBadge?: boolean;
}) {
  const safeHref = safePublicProfileHref(href);
  if (!safeHref) return <span className={className}>{name}</span>;

  return (
    <Link
      href={safeHref}
      aria-label={`View public profile for ${name}`}
      className={`inline-flex max-w-full flex-wrap items-center gap-1.5 transition hover:text-cyan-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 ${className}`}
    >
      <span className="min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere]">{name}</span>
      {showBadge ? (
        <span className="rounded-full border border-cyan-300/25 bg-cyan-300/10 px-2 py-0.5 text-[9px] font-black uppercase tracking-normal text-cyan-100">
          Profile
        </span>
      ) : (
        <ExternalLink className="h-3 w-3 shrink-0 text-cyan-100" aria-hidden="true" />
      )}
    </Link>
  );
}

function PlayerAvatar({ player, compact = false }: { player: PublicLeaderboardPlayer; compact?: boolean }) {
  const avatarUrl = safePublicProfileAvatarUrl(player.public_profile_avatar_url);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const showAvatar = Boolean(avatarUrl && failedAvatarUrl !== avatarUrl);
  const initials = player.player_name
    .split(/[\s_-]+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <span data-player-avatar={player.player_name} className={`relative grid shrink-0 place-items-center overflow-hidden rounded-md border border-violet-300/25 bg-[#0b1020] text-xs font-black text-violet-100 ${compact ? "h-10 w-10" : "h-12 w-12"}`}>
      {showAvatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl ?? undefined}
          alt={`${player.player_name} Discord profile`}
          className="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setFailedAvatarUrl(avatarUrl)}
        />
      ) : (
        <>
          <UserRound className="h-5 w-5 opacity-50" />
          <span className="absolute bottom-0.5 text-[8px] text-zinc-500">{initials}</span>
        </>
      )}
      <span className="sr-only">{initials}</span>
    </span>
  );
}

function NetworkStatusPanel({ server }: { server: PublicServer }) {
  const historicalLifecycle = Boolean(server.lifecycle?.historical);
  const publicListing = server.network_status?.public_listing ?? (historicalLifecycle ? "Historical" : server.status.toLowerCase() === "live" ? "Active" : "Setup pending");

  return (
    <div className={pf.statusItems}>
        <StatusRow label="ADM Status" value={historicalLifecycle ? "History preserved" : server.adm_status} tone={historicalLifecycle ? "neutral" : server.adm_status === "Connected" ? "good" : server.adm_status === "Discovered" ? "warn" : "bad"} />
        <StatusRow label="Stats Sync" value={historicalLifecycle ? "Preserved" : server.stats_sync} tone={historicalLifecycle ? "neutral" : server.stats_sync === "Active" ? "good" : server.stats_sync === "Pending" ? "warn" : "bad"} />
        <StatusRow label="Total Joins" value={server.total_joins?.toLocaleString("en-GB") ?? "—"} tone="neutral" />
        <StatusRow label="Unique Players" value={server.unique_players?.toLocaleString("en-GB") ?? "—"} tone="neutral" />
        <StatusRow label="Public Listing" value={publicListing} tone={publicListing === "Historical" ? "neutral" : publicListing === "Setup pending" ? "warn" : "good"} />
        <StatusRow label="Last Sync" value={formatRelativeTime(server.last_sync_at ?? server.metadata_last_checked_at)} tone="neutral" />
    </div>
  );
}

function StatusRow({ label, value, tone }: { label: string; value: string; tone: "good" | "warn" | "bad" | "neutral" }) {
  const toneClassName = {
    good: "text-emerald-200",
    warn: "text-orange-200",
    bad: "text-red-200",
    neutral: "text-cyan-100",
  }[tone];
  const Icon = tone === "good" ? CheckCircle2 : tone === "warn" ? Clock3 : tone === "bad" ? Skull : Activity;
  return (
    <div className="flex items-center justify-between gap-4 border-b border-white/10 py-2.5 last:border-b-0">
      <div>
        <p className="text-[10px] font-black uppercase text-zinc-500">{label}</p>
        <p className="mt-1 text-sm font-bold text-white">{value}</p>
      </div>
      <Icon className={`h-4 w-4 ${toneClassName}`} />
    </div>
  );
}

function GuildIcon({ server, size }: { server: PublicServer; size: "md" | "lg" }) {
  const className = size === "lg" ? "h-20 w-20 text-3xl" : "h-14 w-14 text-xl";
  if (server.guild_icon_url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={server.guild_icon_url} alt="" className={`${className} rounded-lg object-cover`} />;
  }
  return (
    <span className={`${className} grid shrink-0 place-items-center rounded-lg border border-violet-300/25 bg-violet-500/15 font-black text-violet-100 shadow-[0_0_28px_rgba(139,92,246,0.26)]`}>
      {(server.guild_name ?? server.server_name ?? "D")[0]}
    </span>
  );
}

function StatusPill({ label, tone, pulse = false }: { label: string; tone: "emerald" | "cyan" | "violet" | "orange" | "zinc"; pulse?: boolean }) {
  const classes = {
    emerald: "border-emerald-300/25 bg-emerald-400/10 text-emerald-100",
    cyan: "border-cyan-300/25 bg-cyan-400/10 text-cyan-100",
    violet: "border-violet-300/25 bg-violet-400/10 text-violet-100",
    orange: "border-orange-300/25 bg-orange-400/10 text-orange-100",
    zinc: "border-white/10 bg-white/[0.04] text-zinc-200",
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-black uppercase ${classes}`}>
      {pulse ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300 shadow-[0_0_12px_rgba(110,231,183,0.95)]" /> : null}
      {label}
    </span>
  );
}

function BoostedBadge({ server }: { server: PublicServer }) {
  const label = server.advertising?.badge_label ?? "BOOSTED";
  const subtext = boostedBadgeSubtext(server.advertising);
  return (
    <span
      className="dzn-boosted-badge"
      title={`${label}. ${subtext}. Paid visibility only; organic rank and score are unchanged.`}
      aria-label={`${label}. ${subtext}. Paid visibility only; organic rank and score are unchanged.`}
    >
      <span className="dzn-boosted-badge__icon" aria-hidden="true">
        <Zap className="h-3.5 w-3.5" />
      </span>
      <span className="dzn-boosted-badge__text-wrap">
        <span className="dzn-boosted-badge__text">{label}</span>
        <span className="dzn-boosted-badge__subtext">{subtext}</span>
      </span>
    </span>
  );
}

function boostedBadgeSubtext(advertising: PublicServer["advertising"]) {
  if (!advertising) return "Recently bumped";
  if (advertising.is_featured) return "Featured visibility active";
  if (advertising.is_boosted) return advertising.boosted_time_left_label ? `Visibility active - ${advertising.boosted_time_left_label}` : "Recently bumped";
  return "Paid visibility active";
}

function parseTags(value: string) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

function emptyPublicServerGroups(): PublicServerGroups {
  return {
    featuredServers: [],
    spotlightServers: [],
    recommendedServers: [],
    standardServers: [],
  };
}

function publicServerGroupsFromPayload(payload: PublicServerGroupPayload | null | undefined, fallbackServers: PublicServer[] = []): PublicServerGroups {
  const derived = derivePublicServerGroups(fallbackServers);
  return {
    spotlightServers: payloadHasGroup(payload?.spotlightServers) ? uniquePublicServers(payload?.spotlightServers ?? []) : derived.spotlightServers,
    featuredServers: payloadHasGroup(payload?.featuredServers) ? uniquePublicServers(payload?.featuredServers ?? []) : derived.featuredServers,
    recommendedServers: payloadHasGroup(payload?.recommendedServers) ? uniquePublicServers(payload?.recommendedServers ?? []) : derived.recommendedServers,
    standardServers: payloadHasGroup(payload?.standardServers) ? uniquePublicServers(payload?.standardServers ?? []) : derived.standardServers,
  };
}

function publicServerGroupsForFilter(groups: PublicServerGroups, filter: PublicServerDirectoryFilter, fallbackServers: PublicServer[]): PublicServerGroups {
  const source = groupHasServers(groups) ? groups : derivePublicServerGroups(fallbackServers);
  return {
    spotlightServers: filterPublicServerGroup(source.spotlightServers, filter),
    featuredServers: filterPublicServerGroup(source.featuredServers, filter),
    recommendedServers: filterPublicServerGroup(source.recommendedServers, filter),
    standardServers: filterPublicServerGroup(source.standardServers, filter),
  };
}

function derivePublicServerGroups(servers: PublicServer[]): PublicServerGroups {
  const ordered = uniquePublicServers([...servers].sort((a, b) => discoveryValue(b) - discoveryValue(a)));
  const spotlightServers = ordered.filter((server) => server.isSpotlightEligible).slice(0, 3);
  const featuredServers = ordered.filter((server) => server.isFeaturedEligible).slice(0, 6);
  const recommendedServers = ordered.slice(0, 8);
  const highlightedIds = new Set([...spotlightServers, ...featuredServers, ...recommendedServers].map((server) => server.linked_server_id));
  const standardServers = servers.filter((server) => !highlightedIds.has(server.linked_server_id)).slice(0, 12);
  return { spotlightServers, featuredServers, recommendedServers, standardServers };
}

function filterPublicServerGroup(servers: PublicServer[], filter: PublicServerDirectoryFilter) {
  if (filter === "All") return servers;
  return servers.filter((server) => matchesPublicServerDirectoryMode(server.server_type, filter));
}

function uniquePublicServers(servers: PublicServer[]) {
  const seen = new Set<string>();
  const unique: PublicServer[] = [];
  for (const server of servers) {
    const key = server.linked_server_id || server.public_slug;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(server);
  }
  return unique;
}

function payloadHasGroup(value: unknown) {
  return Array.isArray(value) && value.length > 0;
}

function groupHasServers(groups: PublicServerGroups) {
  return groups.spotlightServers.length > 0 || groups.featuredServers.length > 0 || groups.recommendedServers.length > 0 || groups.standardServers.length > 0;
}

function discoveryValue(server: PublicServer) {
  const score = Number(server.discoveryScore ?? 0);
  return Number.isFinite(score) ? score : 0;
}

function serverSortRank(server: PublicServer) {
  const adScore = advertisingRank(server);
  if (adScore > 0) return -adScore;
  if (typeof server.rank === "number" && server.rank > 0) return server.rank;
  if (server.stats_sync === "Active") return 1000;
  if (server.adm_status === "Connected") return 1001;
  if (server.adm_status === "Discovered") return 1002;
  if (server.stats_sync === "Pending") return 1003;
  return 1004;
}

function advertisingRank(server: PublicServer) {
  const featuredUntil = server.advertising?.featured_until ? new Date(server.advertising.featured_until).getTime() : 0;
  const lastBumpedAt = server.advertising?.last_bumped_at ? new Date(server.advertising.last_bumped_at).getTime() : 0;
  if (server.advertising?.is_featured && Number.isFinite(featuredUntil) && featuredUntil > Date.now()) return 2_000_000_000 + featuredUntil / 1000;
  if (server.advertising?.is_boosted && Number.isFinite(lastBumpedAt)) return 1_000_000_000 + lastBumpedAt / 1000;
  return 0;
}

function publicServerProfileHref(slug: string) {
  return `/servers/profile?slug=${encodeURIComponent(slug)}`;
}

function trackPromotionEvent(serverId: string, promotionId: string | null, eventType: "impression" | "click", source: string) {
  if (typeof window === "undefined" || !serverId) return;
  const payload = JSON.stringify({
    serverId,
    eventType,
    source,
    promotionId,
  });
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon("/api/public/promotions/track", new Blob([payload], { type: "application/json" }));
      return;
    }
    void fetch("/api/public/promotions/track", {
      method: "POST",
      cache: "no-store",
      keepalive: true,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: payload,
    }).catch(() => undefined);
  } catch {
    // Promotion analytics must never block public browsing.
  }
}

function publicNetworkCacheKey(slug: string | null) {
  return `${PUBLIC_NETWORK_LAST_GOOD_PREFIX}${slug ? `profile:${slug}` : "listing"}`;
}

function loadPublicNetworkCache(slug: string | null): PublicNetworkCachePayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(publicNetworkCacheKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PublicNetworkCachePayload;
    if (parsed.cached_at && Date.now() - new Date(parsed.cached_at).getTime() > PUBLIC_NETWORK_CACHE_MAX_AGE_MS) return null;
    if (!isRedactedPublicNetworkCache(parsed)) {
      window.localStorage.removeItem(publicNetworkCacheKey(slug));
      return null;
    }
    if (slug) return parsed.server ? { server: parsed.server } : null;
    return Array.isArray(parsed.servers) || parsed.stats ? { servers: parsed.servers ?? [], stats: parsed.stats ?? null } : null;
  } catch {
    return null;
  }
}

function savePublicNetworkCache(slug: string | null, payload: PublicNetworkCachePayload) {
  if (typeof window === "undefined") return;
  if (!isRedactedPublicNetworkCache(payload)) return;
  try {
    const snapshot = stripVolatilePublicNetworkProfileLinks({ ...payload, cached_at: new Date().toISOString() });
    window.localStorage.setItem(publicNetworkCacheKey(slug), JSON.stringify(snapshot));
  } catch {
    // Storage can be unavailable in private/hardened contexts.
  }
}

function isRedactedPublicNetworkCache(payload: PublicNetworkCachePayload) {
  const visibleServers = payload.server ? [payload.server] : payload.servers ?? [];
  return visibleServers.length > 0 && visibleServers.every((server) => server.access_level === "preview" && server.is_locked === true);
}

function stripVolatilePublicNetworkProfileLinks(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripVolatilePublicNetworkProfileLinks);
  if (!value || typeof value !== "object") return value;

  const stripped: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (isVolatilePublicNetworkProfileLinkKey(key)) continue;
    stripped[key] = stripVolatilePublicNetworkProfileLinks(child);
  }
  return stripped;
}

function isVolatilePublicNetworkProfileLinkKey(key: string) {
  return key === "public_profile_handle"
    || key === "public_profile_href"
    || key === "player_public_profile_handle"
    || key === "player_public_profile_href";
}

async function fetchPublicServerFallback(slug: string, signal?: AbortSignal) {
  const data = await fetchJsonWithRetry<PublicServersResponse>("/api/public/servers", {
    cache: "no-store",
    credentials: "include",
    headers: { accept: "application/json" },
    signal,
  });
  const payload = data.data && !data.servers ? data.data : data;
  if (!Array.isArray(payload.servers)) return null;
  return payload.servers.find((server) => publicServerMatchesSlug(server, slug)) ?? null;
}

function publicServerMatchesSlug(server: PublicServer, slug: string) {
  const candidates = publicSlugCandidates(server.public_slug, server.server_name, server.nitrado_service_name, server.guild_name);
  return slugCandidates(slug).some((candidate) => candidates.has(candidate));
}

function publicSlugCandidates(...values: Array<string | null>) {
  const candidates = new Set<string>();
  for (const value of values) {
    for (const candidate of slugCandidates(value)) {
      candidates.add(candidate);
    }
  }
  return candidates;
}

function slugCandidates(value: string | null) {
  if (!value) return [];
  const normalized = value.trim().toLowerCase();
  const compact = normalized.replace(/[^a-z0-9]/g, "").slice(0, 90);
  const hyphenated = normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90);
  const preservedHyphen = normalized.replace(/[^a-z0-9-]/g, "").slice(0, 90);
  return Array.from(new Set([compact, hyphenated, preservedHyphen].filter(Boolean)));
}

function sanitizePublicSlug(value: string) {
  const slug = value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 90);
  return slug || null;
}

function formatNumber(value: number) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number)) return "0";
  return Intl.NumberFormat("en-GB", { notation: number >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(number);
}

function formatAdvancedDistance(value: number) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number <= 0) return "Awaiting data";
  if (number >= 1000) return `${(number / 1000).toFixed(1)} km`;
  return `${Math.round(number)} m`;
}

function formatAdvancedCategory(value: string) {
  if (value === "premium_showcase") return "Advanced Showcase";
  return value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function rankTone(index: number) {
  if (index === 0) return "gold";
  if (index === 1) return "cyan";
  if (index === 2) return "orange";
  return "standard";
}

function publicEventDetail(event: PublicRecentEvent) {
  if (event.source === "kill") {
    const matchup = `${event.killer_name ?? "Unknown player"} eliminated ${event.victim_name ?? "Unknown player"}`;
    const weapon = event.weapon ? ` with ${event.weapon}` : "";
    const distance = typeof event.distance === "number" && Number.isFinite(event.distance) ? ` from ${event.distance.toFixed(1)}m` : "";
    return `${matchup}${weapon}${distance}`;
  }
  return event.player_name ?? "Server activity";
}

function eventIcon(event: PublicRecentEvent) {
  if (event.source === "kill") return Crosshair;
  if (event.event_type === "player_connected" || event.event_type === "player_disconnected") return UserRound;
  if (event.event_type === "player_hit" || event.event_type === "player_hit_explosion" || event.event_type === "player_hit_unknown_attacker") return Target;
  if (event.event_type === "player_unconscious") return Activity;
  return RadioTower;
}

function formatKdLabel(player: PublicLeaderboardPlayer) {
  return player.kd_label || (typeof player.kd === "number" ? player.kd.toFixed(2) : "Awaiting data");
}

function countWords(value: string) {
  return value.trim() ? value.trim().split(/\s+/).filter(Boolean).length : 0;
}

function viewerReviewMessage(data: ReviewsResponse | null) {
  const viewer = data?.viewer;
  if (!viewer) return "";
  if (!viewer.authenticated) return "Log in with Discord to leave a review.";
  if (viewer.reason === "owner") return viewer.can_reply
    ? "You own this server, so you cannot review it. You can reply to approved reviews below."
    : "You own this server, so you cannot review it.";
  if (viewer.reason === "cooldown" && viewer.cooldown_until) return `You can update your review again in ${formatFutureDistance(viewer.cooldown_until)}.`;
  return "";
}

function formatFutureDistance(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "24 hours";
  const diffMs = date.getTime() - Date.now();
  if (diffMs <= 0) return "a few minutes";
  const hours = Math.ceil(diffMs / (60 * 60 * 1000));
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

function calculateServerKd(kills: number, deaths: number) {
  if (kills === 0 && deaths === 0) return "Awaiting data";
  if (kills > 0 && deaths === 0) return "Flawless";
  return deaths > 0 ? (kills / deaths).toFixed(2) : "0.00";
}

function scoreBreakdownTitle(breakdown: ScoreBreakdown | null) {
  if (!breakdown) {
    return "Score is based on confirmed kills, unique players, joins, longest kill, deaths, and sync health.";
  }
  return [
    "Score is based on confirmed kills, unique players, joins, longest kill, deaths, and sync health.",
    `Kills: ${breakdown.kills_points}`,
    `Unique players: ${breakdown.unique_players_points}`,
    `Joins: ${breakdown.joins_points}`,
    `Longest kill: ${breakdown.longest_kill_points}`,
    `Sync bonus: ${breakdown.sync_bonus}`,
    `PvP and suicide penalty: -${breakdown.death_penalty}`,
    `Final score: ${breakdown.final_score}`,
  ].join("\n");
}

function formatPlayers(server: PublicServer) {
  if (server.lifecycle?.historical) return "Offline";
  const current = typeof server.current_players === "number" ? server.current_players : null;
  const maxPlayers = server.max_players ?? server.player_slots;
  if (current !== null && maxPlayers) return `${current} / ${maxPlayers}`;
  if (current !== null) return String(current);
  return "Awaiting data";
}

function formatDistance(value: number) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? `${value.toFixed(1)}m` : "Awaiting data";
}

function formatRelativeTime(value: string | null) {
  if (!value) return "Awaiting data";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Awaiting data";
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60_000) return "now";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function buildStats(servers: PublicServer[]): PublicStats {
  return {
    totalServers: servers.length,
    ...countPublicServerDirectoryModes(servers),
    statsSyncActive: servers.filter((server) => server.stats_sync === "Active").length,
    statsSyncPending: servers.filter((server) => server.stats_sync !== "Active").length,
  };
}

function hasMeaningfulPublicStats(stats: PublicStats | null) {
  if (!stats) return false;
  return stats.totalServers > 0
    || stats.pvpServers > 0
    || stats.pveServers > 0
    || stats.deathmatchServers > 0
    || stats.pvpPveServers > 0
    || stats.survivalServers > 0
    || stats.statsSyncActive > 0
    || stats.statsSyncPending > 0;
}
