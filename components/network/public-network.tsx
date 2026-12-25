"use client";

import { listingMode, serverModeLabel } from "@/lib/server-modes";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { explorationPreviewCells, formatPublicVisibilitySummary, publicListingPlanLabel, publicMapLabel, publicMapPresentation, publicVisibilityTierLabel, showcasePlanLabel } from "@/lib/showcase-labels";
import { motion } from "framer-motion";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock3,
  Compass,
  Crosshair,
  Crown,
  ExternalLink,
  Flame,
  Gauge,
  Gamepad2,
  Globe2,
  Hammer,
  Lock,
  Map,
  MapPin,
  Medal,
  MessageSquare,
  RadioTower,
  Route,
  Search,
  ShieldCheck,
  Trees,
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
import { PUBLIC_SERVER_DIRECTORY_MODES, countPublicServerDirectoryModes, matchesPublicServerDirectoryMode, type PublicServerDirectoryFilter } from "@/lib/public-server-directory-modes";
import { PublicVaultShowcase } from "@/components/vault/public-vault-showcase";

import { AnimatedBackground } from "@/components/dzn/animated-background";
import { BadgeShowcase, ServerCardBadges, ServerProfileFrame, ServerThemeBanner } from "@/components/badges/server-visuals";
import { LiveServerRail } from "@/components/servers/live-server-rail";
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
  const router = useRouter();
  const slug = useSyncExternalStore(subscribeToPath, getCurrentSlug, getServerSlugSnapshot);
  const initialCache = loadPublicNetworkCache(slug);
  const [servers, setServers] = useState<PublicServer[]>(() => slug ? [] : initialCache?.servers ?? []);
  const [server, setServer] = useState<PublicServer | null>(() => slug ? initialCache?.server ?? null : null);
  const [stats, setStats] = useState<PublicStats | null>(() => slug ? null : initialCache?.stats ?? null);
  const [serverGroups, setServerGroups] = useState<PublicServerGroups>(() => slug ? emptyPublicServerGroups() : publicServerGroupsFromPayload(initialCache, initialCache?.servers ?? []));
  const filter = useSyncExternalStore<PublicServerDirectoryFilter>(subscribeToPath, currentDirectoryFilter, () => "All");
  const [loading, setLoading] = useState(() => !initialCache);
  const [loadState, setLoadState] = useState<PublicLoadState>(() => initialCache ? "loaded" : "loading_initial");
  const [error, setError] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [savedServerIds, setSavedServerIds] = useState<Set<string>>(() => new Set());
  const [savingServerIds, setSavingServerIds] = useState<Set<string>>(() => new Set());
  const [savedServersStatus, setSavedServersStatus] = useState<SavedServersStatus>("loading");
  const [savedServersError, setSavedServersError] = useState("");
  const visibleDataRef = useRef(Boolean(initialCache));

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
      if (cached) {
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
          const nextServers = Array.isArray(payload.servers) ? payload.servers : [];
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
        if (fallback) {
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
  const filteredServers = useMemo(
    () => filterPublicServerGroup(sortedServers, filter),
    [filter, sortedServers],
  );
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
      <main className="dzn-public-server-page relative min-h-screen overflow-hidden bg-[#02030a] text-white">
        <AnimatedBackground compactOnMobile />
        <div className="relative z-10 flex min-h-screen flex-col">
          <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-5 py-6 sm:px-6 lg:px-8">
            {slug ? (
              <ServerProfileShell server={server} loading={loading} error={error} loadState={loadState} onRetry={() => setReloadNonce((value) => value + 1)} />
            ) : (
              <ServerBrowser servers={filteredServers} allServers={servers} groups={serverGroups} stats={calculatedStats} filter={filter} setFilter={setDirectoryFilter} loading={loading} loadState={loadState} error={error} onRetry={() => setReloadNonce((value) => value + 1)} />
            )}
          </div>
        </div>
      </main>
    </SavedServersContext.Provider>
  );
}

function ServerBrowser({
  servers,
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
  servers: PublicServer[];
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
  const isPreview = allServers.some((server) => server.is_locked);
  const initialError = loadState === "error_initial";
  const realEmpty = loadState === "empty_real_data";
  const visibleGroups = useMemo(() => publicServerGroupsForFilter(groups, filter, allServers), [allServers, filter, groups]);
  return (
    <div className="pb-16 pt-3 sm:pt-16">
      <motion.header
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45 }}
        className="max-w-4xl"
      >
        <h1 className="text-4xl font-black uppercase tracking-normal text-white sm:text-6xl">DZN Network Servers</h1>
        <p className="mt-4 max-w-2xl text-lg leading-8 text-zinc-300">
          Browse verified DayZ communities connected to DZN Network.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/seasons"
            className="inline-flex items-center gap-2 rounded-lg border border-purple-400/35 bg-purple-500/12 px-4 py-2 text-xs font-black uppercase tracking-[0.14em] text-purple-100 shadow-[0_0_18px_rgba(168,85,247,0.16)] transition hover:border-purple-300/70 hover:bg-purple-500/20"
          >
            <Trophy className="h-4 w-4" aria-hidden="true" />
            Seasons
          </Link>
        </div>
      </motion.header>

      {!initialError ? <StatsRow stats={loading ? null : stats} /> : null}
      {isPreview ? (
        <LoginToUnlockBanner
          className="mt-6"
          returnTo="/servers"
          title="Discord login required for full server stats"
          text="Log in with Discord to view detailed stats, reviews, recent activity, player rankings, and server Discord invites."
        />
      ) : null}

      <LiveServerRail className="mt-7" filter={filter} />

      <section className="mt-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {filters.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setFilter(item)}
                aria-pressed={filter === item}
                className={`rounded-lg border px-4 py-2 text-xs font-black uppercase transition ${
                  filter === item
                    ? "border-violet-300/45 bg-violet-500/20 text-white shadow-[0_0_24px_rgba(139,92,246,0.25)]"
                    : "border-white/10 bg-white/[0.04] text-zinc-300 hover:border-violet-300/30 hover:text-white"
                }`}
              >
                {serverModeLabel(item)}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-black/28 px-4 py-3 text-sm font-bold text-zinc-300">
            <Search className="h-4 w-4 text-violet-200" />
            {initialError ? "Server list unavailable" : loading ? "Scanning network..." : `${servers.length} visible of ${allServers.length} verified`}
          </div>
        </div>

        {error ? <MessagePanel message={error} onRetry={onRetry} /> : null}
        {loading ? <ServerSkeletonGrid /> : null}
        {!loading && !error && realEmpty && servers.length === 0 ? <EmptyPublicState /> : null}
        {!loading && !error && !realEmpty ? <VisibilityDiscoverySections groups={visibleGroups} /> : null}
        {!loading && servers.length > 0 ? (
          <section className="mt-8" aria-label="Standard server directory">
            <VisibilitySectionHeader
              icon={RadioTower}
              eyebrow="Standard Servers"
              title="All Public Servers"
              copy="Free and Pro listings remain visible here. Featured placements do not change competitive rank, score, K/D, or reviews."
              meta={`${servers.length} visible listings`}
            />
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              {servers.map((item, index) => (
                <ServerCard key={item.public_slug} server={item} index={index} />
              ))}
            </div>
          </section>
        ) : null}
      </section>
      <HistoricalServerArchive />
    </div>
  );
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
    <section className="mt-12 rounded-xl border border-white/10 bg-white/[0.03] p-5 sm:p-6" aria-label="Historical servers">
      <h2 className="text-xl font-black text-white">Historical servers</h2>
      <p className="mt-2 text-sm text-zinc-400">These servers are no longer live. Their profiles and past records remain part of the network.</p>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {servers.map((server) => <li key={server.slug}><Link href={publicServerProfileHref(server.slug)} className="block rounded-lg border border-white/10 px-4 py-3 text-sm font-bold text-violet-100 hover:border-violet-300/50 hover:text-white">{server.name} <span className="font-normal text-zinc-400">· Legacy / Offline</span></Link></li>)}
      </ul>
    </section>
  );
}

function VisibilityDiscoverySections({ groups }: { groups: PublicServerGroups }) {
  const spotlightServers = groups.spotlightServers.slice(0, 3);
  const spotlightIds = new Set(spotlightServers.map((server) => server.linked_server_id));
  const featuredServers = groups.featuredServers.filter((server) => !spotlightIds.has(server.linked_server_id)).slice(0, 4);
  const featuredIds = new Set([...spotlightIds, ...featuredServers.map((server) => server.linked_server_id)]);
  const recommendedServers = groups.recommendedServers.filter((server) => !featuredIds.has(server.linked_server_id)).slice(0, 6);

  if (!spotlightServers.length && !featuredServers.length && !recommendedServers.length) return null;

  return (
    <div className="mt-7 grid gap-7">
      {spotlightServers.length ? (
        <section aria-label="Featured Pro Listings">
          <VisibilitySectionHeader
            icon={Crown}
            eyebrow="Pro Spotlight"
            title="Featured Pro Listings"
            copy="Pro listings eligible for featured rotation with enhanced presentation treatment. Placement never changes ratings, competitive stats, or leaderboard rank."
            meta="1-3 spotlight listings"
            tone="premium"
          />
          <div className="mt-4 grid gap-4 xl:grid-cols-3">
            {spotlightServers.map((server, index) => (
              <DiscoveryServerCard key={`spotlight-${server.linked_server_id}`} server={server} index={index} variant="spotlight" />
            ))}
          </div>
        </section>
      ) : null}

      {featuredServers.length ? (
        <section aria-label="Featured Servers">
          <VisibilitySectionHeader
            icon={Sparkles}
            eyebrow="Featured"
            title="Featured Servers"
            copy="Pro listings eligible for enhanced discovery rotation."
            meta={`${featuredServers.length} featured`}
          />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {featuredServers.map((server, index) => (
              <DiscoveryServerCard key={`featured-${server.linked_server_id}`} server={server} index={index} variant="featured" />
            ))}
          </div>
        </section>
      ) : null}

      {recommendedServers.length ? (
        <section aria-label="Recommended Servers">
          <VisibilitySectionHeader
            icon={Target}
            eyebrow="Recommended"
            title="Recommended Servers"
            copy="Recommended by activity, reputation, profile quality and visibility settings."
            meta={`${recommendedServers.length} recommendations`}
          />
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {recommendedServers.map((server, index) => (
              <DiscoveryServerCard key={`recommended-${server.linked_server_id}`} server={server} index={index} variant="recommended" />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function VisibilitySectionHeader({
  icon: Icon,
  eyebrow,
  title,
  copy,
  meta,
  tone = "default",
}: {
  icon: typeof Activity;
  eyebrow: string;
  title: string;
  copy: string;
  meta?: string;
  tone?: "default" | "premium";
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className={`flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] ${tone === "premium" ? "text-amber-100" : "text-violet-100"}`}>
          <Icon className="h-4 w-4" />
          {eyebrow}
        </p>
        <h2 className="mt-2 text-2xl font-black uppercase text-white sm:text-3xl">{title}</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400" title="Visibility affects discovery placement only, not competitive leaderboard rank.">
          {copy}
        </p>
      </div>
      {meta ? (
        <span className="inline-flex w-fit rounded-lg border border-white/10 bg-black/28 px-3 py-2 text-[10px] font-black uppercase tracking-[0.14em] text-zinc-300">
          {meta}
        </span>
      ) : null}
    </div>
  );
}

function DiscoveryServerCard({ server, index, variant }: { server: PublicServer; index: number; variant: "spotlight" | "featured" | "recommended" }) {
  const visualCardStyle = server.cardStyle ?? server.visualLoadout?.cardStyle ?? server.planVisualTreatment?.cardTreatment ?? "standard";
  const visualAccent = server.accentColour ?? server.visualLoadout?.accentColour ?? server.profileFrame?.glowColour ?? null;
  const cardAccentStyle: VisualAccentStyle | undefined = visualAccent ? { "--dzn-card-accent": visualAccent } : undefined;
  const tags = parseTags(server.tags_json).slice(0, variant === "spotlight" ? 4 : 3);
  const isSpotlight = variant === "spotlight";
  const trackingSource = `discovery_${variant}`;
  const activePromotionId = server.activePromotions?.[0]?.id ?? null;

  useEffect(() => {
    trackPromotionEvent(server.linked_server_id, activePromotionId, "impression", trackingSource);
  }, [activePromotionId, server.linked_server_id, trackingSource]);

  return (
    <motion.article
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, delay: index * 0.04 }}
      className={`dzn-server-listing-card relative overflow-hidden rounded-xl border border-white/10 bg-[#060817]/82 p-4 shadow-[0_18px_70px_rgba(0,0,0,0.34)] backdrop-blur-xl ${isSpotlight ? "shadow-[0_24px_90px_rgba(250,204,21,0.12)]" : ""} ${visualCardStyle !== "standard" ? `dzn-server-card--visual-${visualCardStyle}` : ""}`}
      style={cardAccentStyle}
    >
      {isSpotlight ? <ServerThemeBanner theme={server.themeBanner} overlay /> : null}
      <div className="relative z-10 flex h-full flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <ServerProfileFrame frame={server.profileFrame} compact>
              <GuildIcon server={server} size="md" />
            </ServerProfileFrame>
            <div className="min-w-0">
              <p className="truncate text-[10px] font-black uppercase tracking-[0.14em] text-violet-100/70">{server.guild_name ?? "DZN Network"}</p>
              <p className="mt-1 truncate text-xs font-bold text-zinc-400">{serverModeLabel(server.server_type)}</p>
            </div>
          </div>
          <h3 className="break-words text-xl font-black uppercase text-white">{server.server_name}</h3>
          <ServerRatingChip server={server} />
          <VisibilityLabels server={server} />
        </div>

        <ServerCardBadges badges={server.showcaseBadges ?? server.badges} max={isSpotlight ? 8 : 6} />

        <div className="grid grid-cols-[repeat(auto-fit,minmax(100px,1fr))] gap-2">
          <MiniMetric label="Kills" value={formatNumber(server.total_kills)} />
          <MiniMetric label="Players" value={formatPlayers(server)} />
          <MiniMetric label="Reputation" value={server.reputation?.tier ?? "Bronze"} />
        </div>

        {tags.length ? (
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <span key={`${server.linked_server_id}-${tag}`} className="rounded-md border border-cyan-300/15 bg-cyan-300/10 px-2.5 py-1 text-[10px] font-bold text-cyan-100">
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
          <p className="min-w-0 break-words text-[10px] font-bold uppercase text-zinc-500">{formatPublicVisibilitySummary(server.visibilityExplanation?.summary, server.server_access?.source) ?? "Discovery placement"}</p>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <SavedServerButton server={server} variant="compact" />
            <Link
              href={publicServerProfileHref(server.public_slug)}
              onClick={() => trackPromotionEvent(server.linked_server_id, activePromotionId, "click", trackingSource)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-violet-500 px-3 py-2 text-[10px] font-black uppercase text-white transition hover:bg-violet-400"
            >
              View
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </motion.article>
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

function StatsRow({ stats }: { stats: PublicStats | null }) {
  const rows = [
    { label: "Total Servers", value: stats?.totalServers, icon: RadioTower, tone: "violet" },
    { label: "PvP Servers", value: stats?.pvpServers, icon: Crosshair, tone: "red" },
    { label: "PvE Servers", value: stats?.pveServers, icon: ShieldCheck, tone: "cyan" },
    { label: "Deathmatch", value: stats?.deathmatchServers, icon: Skull, tone: "orange" },
    { label: "PvP / PvE", value: stats?.pvpPveServers, icon: Compass, tone: "violet" },
    { label: "Official Survival", value: stats?.survivalServers, icon: Trees, tone: "emerald" },
    { label: "Stats Sync", value: null, icon: Activity, tone: "emerald", syncSummary: true },
  ];

  return (
    <div className="dzn-server-directory-metrics mt-6 grid grid-cols-2 gap-3 sm:mt-9 sm:grid-cols-3 xl:grid-cols-[repeat(6,minmax(0,1fr))_1.6fr]">
      {rows.map((row, index) => (
        <motion.div
          key={row.label}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: index * 0.04 }}
          className={`glass-surface animated-border rounded-lg p-4 ${row.syncSummary ? "col-span-full xl:col-span-1" : ""}`}
        >
          <div className="relative z-10">
            <row.icon className={`h-6 w-6 ${toneClass(row.tone)}`} />
            {!stats ? (
              <p className="mt-4 text-2xl font-black text-white">Syncing</p>
            ) : row.syncSummary ? (
              <div aria-label={`${stats.statsSyncActive} Active, ${stats.statsSyncPending} Pending`} className="mt-4 flex flex-wrap items-center gap-1.5">
                <span className="whitespace-nowrap rounded-md border border-emerald-300/25 bg-emerald-400/10 px-2.5 py-1 text-sm font-black text-emerald-100">
                  {stats.statsSyncActive} Active
                </span>
                <span className="whitespace-nowrap rounded-md border border-orange-300/25 bg-orange-400/10 px-2.5 py-1 text-sm font-black text-orange-100">
                  {stats.statsSyncPending} Pending
                </span>
              </div>
            ) : (
              <p className="mt-4 text-2xl font-black text-white">{row.value}</p>
            )}
            <p className="mt-1 text-xs font-black uppercase text-zinc-500">{row.label}</p>
          </div>
        </motion.div>
      ))}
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

function ServerCard({ server, index }: { server: PublicServer; index: number }) {
  const tags = parseTags(server.tags_json);
  const scoreTitle = scoreBreakdownTitle(server.score_breakdown);
  const isLocked = Boolean(server.is_locked);
  const isAdvertised = Boolean(server.advertising?.is_featured || server.advertising?.is_boosted);
  const playerCountLabel = formatPlayers(server);
  const visualCardStyle = server.cardStyle ?? server.visualLoadout?.cardStyle ?? server.planVisualTreatment?.cardTreatment ?? "standard";
  const visualAccent = server.accentColour ?? server.visualLoadout?.accentColour ?? server.profileFrame?.glowColour ?? null;
  const cardAccentStyle: VisualAccentStyle | undefined = visualAccent ? { "--dzn-card-accent": visualAccent } : undefined;
  return (
    <motion.article
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, delay: index * 0.05 }}
      whileHover={{ y: -5 }}
      className={`dzn-server-listing-card glass-surface animated-border rounded-lg p-5 ${isAdvertised ? "dzn-server-card--boosted" : ""} ${visualCardStyle !== "standard" ? `dzn-server-card--visual-${visualCardStyle}` : ""}`}
      style={cardAccentStyle}
    >
      <div className="relative z-10">
        {isAdvertised ? <span className="dzn-boosted-card-line" aria-hidden="true" /> : null}
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <ServerProfileFrame frame={server.profileFrame} compact>
              <GuildIcon server={server} size="md" />
            </ServerProfileFrame>
            <div className="min-w-0">
              <p className="truncate text-xs font-black uppercase text-violet-200/70">{server.guild_name ?? "Discord community"}</p>
              <h2 className="mt-1 truncate text-2xl font-black text-white">{server.server_name}</h2>
              <p className="mt-1 truncate text-sm font-bold text-zinc-400">{server.nitrado_service_name ?? server.server_name}</p>
              <ServerRatingChip server={server} />
              <ServerCardBadges badges={server.showcaseBadges ?? server.badges} className="mt-3" />
              <ServerReputationBadges server={server} compact />
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
            {server.advertising?.badge_label ? <BoostedBadge server={server} /> : null}
            <StatusPill {...publicServerStatusPresentation(server)} />
          </div>
        </div>
        {isAdvertised ? (
          <p className="dzn-boosted-note mt-4" title="Paid visibility only. Organic rank and score are unchanged.">
            Paid visibility - organic rank unchanged
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap gap-2">
          <StatusPill label="Public Listing" tone="cyan" />
          <StatusPill label={serverModeLabel(server.server_type)} tone="violet" />
          <StatusPill label={server.rank ? `Rank #${server.rank}` : "Rank Pending"} tone={server.rank ? "emerald" : "zinc"} />
          {server.reputation ? <StatusPill label={`${server.reputation.tier} Reputation`} tone="cyan" /> : null}
          {server.plan_key === "pro" ? <StatusPill label={publicListingPlanLabel(server.server_access?.source)} tone="violet" /> : null}
          <span title={scoreTitle} className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300/25 bg-emerald-400/10 px-3 py-1.5 text-xs font-black uppercase text-emerald-100">
            Score {server.score_label}
          </span>
          {playerCountLabel !== "Awaiting data" ? <StatusPill label={`${playerCountLabel} players`} tone="zinc" /> : null}
          {isLocked ? (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-violet-300/25 bg-violet-400/10 px-3 py-1.5 text-xs font-black uppercase text-violet-100">
              <Lock className="h-3.5 w-3.5" />
              Login to view full stats
            </span>
          ) : (
            <>
              <StatusPill label={server.adm_status === "Discovered" ? "ADM Logs Discovered" : `ADM ${server.adm_status}`} tone={server.adm_status === "Historical" ? "zinc" : server.adm_status === "Connected" ? "emerald" : server.adm_status === "Discovered" ? "cyan" : "orange"} />
              <StatusPill label={`Stats Sync ${server.stats_sync}`} tone={server.stats_sync === "Active" ? "emerald" : server.stats_sync === "Pending" ? "orange" : "zinc"} />
            </>
          )}
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {tags.length ? tags.map((tag) => <span key={tag} className="rounded-md border border-cyan-300/20 bg-cyan-300/10 px-3 py-1.5 text-xs font-bold text-cyan-100">{tag}</span>) : <span className="text-sm text-zinc-500">No tags listed</span>}
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs font-bold uppercase text-zinc-500">{publicCardFooter(server)}</p>
          <div className="flex flex-wrap items-center gap-2">
            <SavedServerButton server={server} />
            <Link href={publicServerProfileHref(server.public_slug)} className="inline-flex items-center gap-2 rounded-lg bg-violet-500 px-4 py-2 text-xs font-black uppercase text-white shadow-[0_0_24px_rgba(139,92,246,0.3)] transition hover:bg-violet-400">
              View Server
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </div>
    </motion.article>
  );
}

function ServerRatingChip({ server }: { server: PublicServer }) {
  const reviewCount = Math.max(0, Number(server.review_count) || 0);
  const averageRating = typeof server.average_rating === "number" && Number.isFinite(server.average_rating) ? server.average_rating : null;
  const hasReviews = reviewCount > 0 && averageRating !== null;

  return (
    <div
      className={`dzn-server-rating-chip mt-3 ${hasReviews ? "" : "dzn-server-rating-chip--empty"}`}
      aria-label={hasReviews ? `${averageRating.toFixed(1)} out of 5 based on ${reviewCount} ${reviewCount === 1 ? "review" : "reviews"}` : "No reviews yet. Be the first to review."}
      title={hasReviews ? `${averageRating.toFixed(1)} out of 5 based on ${reviewCount} ${reviewCount === 1 ? "review" : "reviews"}` : "No reviews yet. Be the first to review!"}
    >
      <div className="dzn-server-rating-main">
        <RatingStars rating={hasReviews ? averageRating : 0} />
        {hasReviews ? <span className="dzn-server-rating-value">{averageRating.toFixed(1)}</span> : null}
      </div>
      <div className="dzn-server-rating-copy">
        {hasReviews ? (
          <span className="dzn-server-rating-count">Based on {reviewCount} {reviewCount === 1 ? "review" : "reviews"}</span>
        ) : (
          <>
            <span className="dzn-server-rating-empty">No reviews yet</span>
            <span className="dzn-server-rating-count">Be the first to review!</span>
          </>
        )}
      </div>
    </div>
  );
}

function RatingStars({ rating }: { rating: number }) {
  const filledStars = Math.max(0, Math.min(5, Math.round(Number.isFinite(rating) ? rating : 0)));

  return (
    <span className="dzn-server-rating-stars" aria-hidden="true">
      {Array.from({ length: 5 }, (_, index) => {
        const filled = index < filledStars;
        return (
          <Star
            key={index}
            className={`dzn-server-rating-star ${filled ? "dzn-server-rating-star--filled" : "dzn-server-rating-star--empty"}`}
            fill={filled ? "currentColor" : "none"}
          />
        );
      })}
    </span>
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
      <div className="grid gap-4">
        <div className="rounded-lg border border-cyan-300/15 bg-cyan-300/[0.06] p-3">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-cyan-100/75">Server reputation</p>
          <div className="mt-2 flex items-end justify-between gap-3">
            <div>
              <p className="text-2xl font-black uppercase text-white">{server.reputation?.tier ?? "Bronze"}</p>
              <p className="mt-1 text-xs font-bold text-zinc-400">{server.reputation?.score ?? 0} reputation points</p>
            </div>
            <span className="rounded-md border border-violet-300/20 bg-violet-400/10 px-2.5 py-1 text-[10px] font-black uppercase text-violet-100">
              Weight {server.visibility_weight ?? 0}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <AchievementStat label="Earned" value={earnedBadges.length} icon={Trophy} accent="text-amber-100" />
          <AchievementStat label="In Progress" value={lockedBadges.length} icon={Target} accent="text-cyan-100" />
          <AchievementStat label="Showcased" value={achievementVault.length} icon={Sparkles} accent="text-violet-100" />
        </div>

        <BadgeShowcase
          badges={achievementVault}
          title="Earned rewards"
          emptyText="This server has not earned a public reward yet. Progress cards below show the next available server achievements."
        />

        {lockedBadges.length ? (
          <div className="rounded-lg border border-white/10 bg-black/24 p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-zinc-500">Next rewards</p>
              <span className="rounded-md border border-cyan-300/20 bg-cyan-300/10 px-2 py-1 text-[10px] font-black uppercase text-cyan-100">{lockedBadges.length} available paths</span>
            </div>
            <div className="mt-3 grid gap-2">
              {lockedBadges.slice(0, 8).map((badge) => (
                <LockedBadgeProgress key={badge.code} badge={badge} />
              ))}
            </div>
          </div>
        ) : null}

        <p className="text-xs leading-5 text-zinc-500">Rewards reflect verified DZN server activity, reputation, status, and seasonal outcomes. Pro improves presentation; it does not grant competitive results.</p>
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
          <p className="truncate text-sm font-black uppercase text-zinc-100">{badge.name}</p>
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
      <ServerProfile server={server} />
    </>
  );
}

export function ServerProfile({ server }: { server: PublicServer }) {
  const tags = parseTags(server.tags_json);
  const isLocked = Boolean(server.is_locked);
  const statsPending = server.stats_sync === "Pending";
  const statsActiveWithoutKills = server.stats_sync === "Active" && server.total_kills === 0;
  const historicalLifecycle = Boolean(server.lifecycle?.historical);
  const profileHref = publicServerProfileHref(server.public_slug);
  const players = server.top_players ?? [];
  const pvpLeaderboard = server.pvp_leaderboard ?? players;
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
    console.log("DZN LIVE SERVER PROFILE LOADED");
  }, []);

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

  return (
    <div className="relative pb-8 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/servers" className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-black uppercase text-zinc-200 transition hover:border-violet-300/35 hover:text-white">
          <ArrowLeft className="h-4 w-4" />
          Back to servers
        </Link>
        <SavedServerButton server={server} variant="profile" />
      </div>

      <motion.header initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className={`relative mt-4 overflow-hidden rounded-lg border border-white/10 bg-[#050815]/88 ${visualCardStyle !== "standard" ? `dzn-profile-header--visual-${visualCardStyle}` : ""}`} style={profileAccentStyle}>
        <ServerThemeBanner theme={server.themeBanner} overlay />
        <div className="relative z-10 grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4 sm:flex-row">
            <ServerProfileFrame frame={server.profileFrame}>
              <ServerHeroAvatar server={server} />
            </ServerProfileFrame>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-violet-300/25 bg-violet-400/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-violet-100">DZN Network</span>
                {!isLocked ? <StatusPill {...publicServerStatusPresentation(server)} /> : null}
              </div>
              <h1 className="mt-2 max-w-full break-words text-3xl font-black uppercase leading-none text-white [overflow-wrap:anywhere] sm:text-4xl">
                {server.server_name}
              </h1>
              <p className="mt-2 break-words text-sm font-bold text-zinc-300 [overflow-wrap:anywhere]">{isLocked ? "Public server preview" : server.nitrado_service_name ?? server.guild_name ?? "Verified DZN community"}</p>
              {!isLocked ? (
                <>
                  <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-bold uppercase text-zinc-400">
                    <MetaChip icon={Gamepad2} label={server.platform ?? "Platform awaiting data"} />
                    <MetaChip icon={Target} label={serverModeLabel(server.server_type)} />
                    <MetaChip icon={Map} label={publicMapLabel(server.map_name ?? server.mission)} />
                    <MetaChip icon={MapPin} label={publicServerStatusPresentation(server).label} />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <StatusPill label={historicalLifecycle ? "ADM History Preserved" : server.adm_status === "Connected" ? "ADM Connected" : server.adm_status === "Discovered" ? "ADM Discovered" : "ADM Needs Review"} tone={historicalLifecycle ? "zinc" : server.adm_status === "Connected" ? "emerald" : server.adm_status === "Discovered" ? "cyan" : "orange"} />
                    <StatusPill label={historicalLifecycle ? "Stats Preserved" : `Stats Sync ${server.stats_sync}`} tone={historicalLifecycle ? "zinc" : server.stats_sync === "Active" ? "emerald" : server.stats_sync === "Pending" ? "orange" : "zinc"} />
                  </div>
                </>
              ) : null}
              <ServerCardBadges badges={server.showcaseBadges ?? server.badges} max={8} className="mt-3" />
              {!isLocked ? <ServerReputationBadges server={server} /> : null}
            </div>
          </div>

          {isLocked ? (
            <GuestServerAvailability server={server} />
          ) : (
            <div className="grid gap-2 rounded-lg border border-white/10 bg-black/38 p-3">
              <div className="grid grid-cols-2 gap-2">
                <HeroStat label="Players" value={formatPlayers(server)} icon={UserRound} />
                <HeroStat label="Unique Players" value={String(server.unique_players)} icon={Users} />
                <HeroStat label="Total Kills" value={String(server.total_kills)} icon={Crosshair} />
                <HeroStat label="K/D Ratio" value={kd} icon={BarChart3} />
                <HeroStat label="Global Rank" value={server.rank ? `#${server.rank}` : "Pending"} icon={Trophy} />
                <HeroStat label="Server Score" value={server.score_label} icon={Gauge} title={scoreTitle} />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-md border border-cyan-300/15 bg-cyan-300/[0.06] px-3 py-2">
                <p className="text-[10px] font-black uppercase text-cyan-200/70">Last Sync</p>
                <p className="text-xs font-black text-white">{formatRelativeTime(server.last_sync_at ?? server.metadata_last_checked_at)}</p>
              </div>
            </div>
          )}
        </div>
      </motion.header>

      {historicalLifecycle ? (
        <div className="mt-5 rounded-lg border border-cyan-300/20 bg-cyan-400/10 p-5 text-sm font-bold leading-6 text-cyan-50">
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-cyan-100/75">{server.lifecycle?.label ?? "Legacy / Offline"}</p>
          <p className="mt-2">{server.lifecycle?.message ?? "Historical stats are preserved and recurring live sync is stopped."}</p>
        </div>
      ) : null}

      {!isLocked && statsPending ? (
        <div className="mt-5 rounded-lg border border-orange-300/20 bg-orange-400/10 p-5 text-sm font-bold leading-6 text-orange-50">
          Stats sync is pending while this server is being prepared.
        </div>
      ) : null}
      {!isLocked && statsActiveWithoutKills ? (
        <div className="mt-5 rounded-lg border border-cyan-300/20 bg-cyan-400/10 p-5 text-sm font-bold leading-6 text-cyan-50">
          Player activity is syncing. PvP kills will appear once detected.
        </div>
      ) : null}
      {isLocked ? (
        <>
          <GuestServerJoining server={server} />
          <LoginToUnlockBanner
            className="mt-5"
            returnTo={profileHref}
            title="Full server details"
            text="Log in with Discord for detailed stats, player rankings, reviews, recent activity and any community invite the owner has added."
          />
        </>
      ) : null}

      <ProProfileAdvertPanel server={server} />

      <PublicVaultShowcase scope="server" subjectId={server.linked_server_id} displayName={server.server_name || server.nitrado_service_name || "DZN server"} />

      <section className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid gap-4">
          <ServerTagsPanel tags={tags} />
          {!isLocked ? <CommunityInfoPanel server={server} /> : null}
          <ReviewsPanel key={server.public_slug} server={server} />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
            {isLocked ? (
              <>
                <LockedSectionPanel title="PvP Leaderboard" icon={Trophy} returnTo={profileHref} text="Log in to view this server's ranked players, kills, K/D, deaths, and longest kill records." />
                <LockedSectionPanel title="Recent Activity" icon={Crosshair} returnTo={profileHref} text="Recent synced activity is available after Discord login." />
              </>
            ) : (
              <>
                <PvpLeaderboardPanel players={pvpLeaderboard} />
                <RecentEventsPanel server={server} />
              </>
            )}
          </div>

          {!isLocked ? (
            <>
              <ServerAdvancedShowcasePanel payload={advancedPayload} loading={advancedLoading} error={advancedError} server={server} />
              <ProfileDisclosure id="server-wars" label="Server Wars history">
                <ServerWarsProfilePanel payload={serverWarsPayload} loading={serverWarsLoading} error={serverWarsError} />
              </ProfileDisclosure>
            </>
          ) : null}

          <ProfileDisclosure id="factions-achievements" label="Factions and achievements" contentClassName="grid gap-4 md:grid-cols-2">
              <FeaturePreviewPanel title="Factions" icon={Users} text="Faction profiles and territory status are planned for this public page." variant="faction" />
              <ServerAchievementPanel server={server} />
          </ProfileDisclosure>
        </div>

        <aside className="grid content-start gap-4 lg:sticky lg:top-20 lg:self-start">
          <div className="dzn-profile-top-players-aside">
            <GlassPanel title="Top Players" icon={Flame}>
              {isLocked ? (
                <LockedInlinePanel returnTo={profileHref} text="Log in to unlock detailed player rankings." />
              ) : (
                <TopPlayersPanel players={players} />
              )}
            </GlassPanel>
          </div>
          {isLocked ? (
            <LockedSectionPanel title="Network Status" icon={BarChart3} returnTo={profileHref} text="Sync health, joins, and detailed server status are available to logged-in members." />
          ) : (
            <NetworkStatusPanel server={server} />
          )}
        </aside>
      </section>
    </div>
  );
}

function ProProfileAdvertPanel({ server }: { server: PublicServer }) {
  const gallery = (server.gallery_images ?? []).filter((image) => image.url).slice(0, 4);
  const hasProVisuals = server.plan_key === "pro" && Boolean(server.advert_banner_url || server.owner_announcement || server.fresh_wipe_promo || gallery.length);
  if (!hasProVisuals) return null;

  return (
    <section className="mt-4 overflow-hidden rounded-lg border border-violet-300/24 bg-[#070b16]/92">
      {server.advert_banner_url ? (
        <div className="relative aspect-[16/4] min-h-[120px] max-h-[220px] overflow-hidden border-b border-violet-300/18 bg-[#060a16]">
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
          <div className="absolute inset-0 bg-gradient-to-t from-[#050812] via-[#050812]/35 to-transparent" aria-hidden="true" />
          <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-violet-100">Pro Server Listing</p>
              <h2 className="mt-1 text-2xl font-black uppercase text-white">{server.server_name}</h2>
            </div>
            <span className="rounded-lg border border-violet-200/35 bg-violet-500/22 px-3 py-2 text-[10px] font-black uppercase text-violet-50">Enhanced profile</span>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid gap-3">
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
        </div>

        {gallery.length ? (
          <div className="grid grid-cols-2 gap-2">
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
            Package-gated combat, build, travel, and exploration boards derived from imported ADM events. Travel and exploration are estimated and raw coordinates stay hidden.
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
          {board.rows.slice(0, 5).map((row) => (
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
        <b>{cells.length ? `${cells.length} sampled grid areas` : "No activity areas yet"}</b>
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
    <section className="glass-surface animated-border rounded-lg p-4">
      <div className="relative z-10">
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
  if (server.guild_icon_url) {
    return (
      <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-white/15 bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={server.guild_icon_url} alt="" className="h-full w-full object-cover" />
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
    <section aria-label="Public server availability" className="grid gap-3 rounded-xl border border-violet-300/20 bg-black/42 p-4">
      <div className="grid grid-cols-2 gap-3">
        <HeroStat label="Platform" value={server.platform?.trim() || "Not confirmed"} icon={Gamepad2} />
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
  const platform = server.platform?.trim();
  const shortDescription = server.public_short_description?.trim();
  const description = server.public_description?.trim();

  return (
    <section aria-label="About this server and how to join" className="glass-surface animated-border mt-5 grid gap-5 rounded-lg p-4 sm:grid-cols-2 sm:p-5">
      <div className="min-w-0">
        <h2 className="text-base font-black uppercase text-white">About this server</h2>
        {shortDescription ? <p className="mt-2 break-words text-sm font-bold leading-6 text-zinc-100">{shortDescription}</p> : null}
        {description && description !== shortDescription ? (
          <p className="mt-2 whitespace-pre-line break-words text-sm leading-6 text-zinc-300">{description}</p>
        ) : null}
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

function CommunityInfoPanel({ server }: { server: PublicServer }) {
  const hasDescription = Boolean(server.public_short_description || server.public_description || server.public_rules || server.public_language || server.public_region_label || server.public_discord_invite || server.public_website_url);
  const languageRegion = [server.public_language, server.public_region_label].filter(Boolean).join(" / ") || "Not specified";
  const hasDiscord = Boolean(server.public_discord_invite);
  const hasRulesUrl = Boolean(server.public_website_url);
  const rulesNotes = server.public_rules || "No public rules added yet.";

  useEffect(() => {
    console.log("DZN COMMUNITY INFO LAYOUT POLISHED");
  }, []);

  return (
    <GlassPanel title="Community Info" icon={MessageSquare}>
      <div className="grid gap-4">
        <Link href={`/servers/${encodeURIComponent(server.public_slug)}/community`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-cyan-300/25 bg-cyan-400/10 px-4 py-3 text-xs font-black uppercase text-cyan-50 transition hover:border-cyan-200/55 hover:bg-cyan-400/18 sm:justify-self-start">
          Community Members
          <Users className="h-4 w-4" />
        </Link>
        {hasDescription ? (
          <>
            {server.public_short_description ? <p className="text-base font-black leading-7 text-white">{server.public_short_description}</p> : null}
            {server.public_description ? <p className="whitespace-pre-line text-sm font-medium leading-7 text-zinc-300">{server.public_description}</p> : <p className="text-sm leading-6 text-zinc-500">This server has not added a full public description yet.</p>}

            <div className="grid items-start gap-2.5 sm:grid-cols-3">
              <CommunityInfoMiniCard label="Language / Region" value={languageRegion} tone="violet" />
              <CommunityInfoMiniCard label="Discord" value={hasDiscord ? "Available" : "Not Added"} tone={hasDiscord ? "emerald" : "muted"} />
              <CommunityInfoMiniCard label="Website / Rules" value={hasRulesUrl ? "Available" : "Not Added"} tone={hasRulesUrl ? "cyan" : "muted"} />
            </div>

            <div className="h-auto min-h-0 self-start rounded-lg border border-cyan-300/12 bg-black/22 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-zinc-500">Rules / Notes</p>
                <span className="rounded-full border border-violet-300/16 bg-violet-400/8 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.12em] text-violet-200">
                  Public Listing
                </span>
              </div>
              <p className="whitespace-pre-line text-sm font-semibold leading-6 text-zinc-200">{rulesNotes}</p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              {server.public_discord_invite ? (
                <a href={server.public_discord_invite} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-500 px-4 py-3 text-xs font-black uppercase text-white shadow-[0_0_24px_rgba(139,92,246,0.32)] transition hover:bg-violet-400">
                  Join Discord
                  <ExternalLink className="h-4 w-4" />
                </a>
              ) : (
                <span className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] px-4 py-3 text-xs font-black uppercase text-zinc-400">
                  Discord invite not added yet
                </span>
              )}
              {server.public_website_url ? (
                <a href={server.public_website_url} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-300/25 bg-cyan-400/10 px-4 py-3 text-xs font-black uppercase text-cyan-50 transition hover:border-cyan-200/55 hover:bg-cyan-400/18">
                  View Rules
                  <Globe2 className="h-4 w-4" />
                </a>
              ) : null}
            </div>
          </>
        ) : (
          <p className="text-sm leading-6 text-zinc-400">This server has not added a public description yet.</p>
        )}
      </div>
    </GlassPanel>
  );
}

function CommunityInfoMiniCard({ label, value, tone }: { label: string; value: string; tone: "violet" | "cyan" | "emerald" | "muted" }) {
  const toneClass = {
    violet: "border-violet-300/18 bg-violet-400/[0.06] text-violet-100",
    cyan: "border-cyan-300/18 bg-cyan-400/[0.06] text-cyan-100",
    emerald: "border-emerald-300/18 bg-emerald-400/[0.06] text-emerald-100",
    muted: "border-white/10 bg-white/[0.035] text-zinc-300",
  }[tone];

  return (
    <div className={`h-auto min-h-0 self-start rounded-lg border px-3 py-2.5 ${toneClass}`}>
      <p className="text-[9px] font-black uppercase tracking-[0.14em] text-zinc-500">{label}</p>
      <p className="mt-1.5 break-words text-sm font-black leading-5 [overflow-wrap:anywhere]">{value}</p>
    </div>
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
      <div className="grid gap-5 xl:grid-cols-[220px_minmax(0,1fr)]">
        <div className="rounded-xl border border-yellow-300/20 bg-yellow-300/[0.06] p-4">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-yellow-100/75">Community Rating</p>
          <p className="mt-3 text-5xl font-black text-white">{loading ? "..." : (data?.average_rating ?? 0).toFixed(1)}</p>
          <Stars rating={data?.average_rating ?? 0} />
          <p className="mt-2 text-xs font-bold text-zinc-400">Based on {data?.review_count ?? 0} reviews</p>
          <div className="mt-4 grid gap-1.5">
            {[5, 4, 3, 2, 1].map((item) => (
              <RatingBar key={item} rating={item} count={Number(data?.rating_breakdown?.[String(item) as "1" | "2" | "3" | "4" | "5"] ?? 0)} total={data?.review_count ?? 0} />
            ))}
          </div>
        </div>

        <div className="grid gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm leading-6 text-zinc-400">
              Reviews are moderated and scoped to this server only.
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
    <div className="mt-3 flex gap-2" role="radiogroup" aria-label="Your rating">
      {[1, 2, 3, 4, 5].map((item) => (
        <button key={item} type="button" onClick={() => onChange(item)} className="text-yellow-300 transition hover:scale-110">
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
  if (!tags.length) {
    return (
      <GlassPanel title="Server Tags" icon={ShieldCheck}>
        <p className="text-sm text-zinc-500">No tags added yet.</p>
      </GlassPanel>
    );
  }

  return (
    <GlassPanel title="Server Tags" icon={ShieldCheck}>
      <div className="flex flex-wrap gap-2">
        {tags.map((tag) => (
          <span key={tag} className="rounded-md border border-cyan-300/20 bg-cyan-300/10 px-3 py-1.5 text-xs font-black text-cyan-100 shadow-[0_0_18px_rgba(34,211,238,0.08)]">
            {tag}
          </span>
        ))}
      </div>
    </GlassPanel>
  );
}

function PvpLeaderboardPanel({ players }: { players: PublicLeaderboardPlayer[] }) {
  return (
    <GlassPanel title="PvP Leaderboard" icon={Trophy}>
      {players.length ? (
        <>
          <div className="grid gap-1.5">
            {players.slice(0, 6).map((player) => (
              <div key={`pvp-${player.rank}-${player.player_name}`} className="grid min-w-0 grid-cols-[2rem_2.5rem_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-white/10 bg-black/24 px-2.5 py-2">
                <span className={`text-center text-sm font-black ${player.rank <= 3 ? "text-amber-200" : "text-violet-200"}`}>#{player.rank}</span>
                <PlayerAvatar player={player} compact />
                <div className="min-w-0">
                  <PublicPlayerProfileName name={player.player_name} href={player.public_profile_href} className="block truncate text-sm font-black text-white" />
                  <p className="mt-0.5 truncate text-[10px] font-bold uppercase text-zinc-500">{player.deaths} deaths · {formatKdLabel(player)} K/D · {formatDistance(player.longest_kill)}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-black text-emerald-200">{player.kills}</p>
                  <p className="text-[9px] font-black uppercase text-zinc-600">kills</p>
                </div>
              </div>
            ))}
          </div>
          <Link href="/leaderboards" className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-violet-300/35 bg-violet-500/12 px-4 py-2.5 text-xs font-black uppercase text-violet-100 transition hover:border-violet-200/70 hover:bg-violet-500/22">
            View Full PvP Leaderboard
            <ArrowRight className="h-4 w-4" />
          </Link>
        </>
      ) : (
        <p className="text-sm leading-6 text-zinc-400">No ranked players yet.</p>
      )}
    </GlassPanel>
  );
}

function RecentEventsPanel({ server }: { server: PublicServer }) {
  return (
    <GlassPanel title="Recent Synced Events" icon={Crosshair}>
      {server.recent_events.length ? (
        <>
          <div className="max-h-[420px] overflow-y-auto pr-1">
            <div className="grid gap-2">
              {server.recent_events.slice(0, 8).map((event, index) => {
                const EventIcon = eventIcon(event);
                return (
            <div key={`${event.source}-${event.event_type}-${event.occurred_at ?? event.created_at ?? index}`} className="rounded-lg border border-white/10 bg-black/24 p-3 transition duration-300 hover:border-cyan-300/25 hover:bg-cyan-300/[0.055]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-red-300/20 bg-red-400/10 text-red-100">
                    <EventIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                  <p className="text-xs font-black uppercase text-cyan-200">{event.label}</p>
                    <p className="mt-1 text-sm font-bold leading-5 text-white">{publicEventDetail(event)}</p>
                  </div>
                </div>
                    <span className="shrink-0 text-[10px] font-black uppercase text-zinc-500">{formatRelativeTime(event.occurred_at ?? event.created_at)}</span>
              </div>
            </div>
                );
              })}
            </div>
          </div>
          <Link href="/leaderboards" className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-violet-300/35 bg-violet-500/12 px-4 py-3 text-xs font-black uppercase text-violet-100 transition hover:border-violet-200/70 hover:bg-violet-500/22">
            View All Activity
            <ArrowRight className="h-4 w-4" />
          </Link>
        </>
      ) : (
        <p className="text-sm leading-6 text-zinc-400">
          {server.stats_sync === "Active"
            ? "Player activity is syncing. PvP kills will appear once detected."
            : "Stats sync is pending while this server is being prepared."}
        </p>
      )}
    </GlassPanel>
  );
}

function TopPlayersPanel({ players }: { players: PublicLeaderboardPlayer[] }) {
  if (!players.length) {
    return (
      <div className="rounded-lg border border-white/10 bg-black/24 p-4">
        <p className="text-sm font-black uppercase text-white">No ranked players yet</p>
        <p className="mt-2 text-sm leading-6 text-zinc-400">
          Player rankings will appear after kills are detected.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-1.5">
      {players.slice(0, 5).map((player) => (
        <div key={`${player.rank}-${player.player_name}`} className="grid min-w-0 grid-cols-[2rem_2.75rem_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-white/10 bg-black/24 px-2.5 py-2 transition hover:border-violet-300/30">
          <span className={`text-center text-sm font-black ${player.rank <= 3 ? "text-amber-200" : "text-violet-200"}`}>#{player.rank}</span>
          <PlayerAvatar player={player} compact />
          <div className="min-w-0">
            <PublicPlayerProfileName name={player.player_name} href={player.public_profile_href} className="block truncate text-sm font-black text-white" showBadge />
            <p className="mt-0.5 truncate text-[10px] font-bold text-zinc-500">K/D {formatKdLabel(player)} · {formatDistance(player.longest_kill)}</p>
          </div>
          <div className="text-right">
            <p className="text-sm font-black text-emerald-200">{player.kills}</p>
            <p className="text-[9px] font-black uppercase text-zinc-600">kills</p>
          </div>
        </div>
      ))}
    </div>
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
      <span className="break-words [overflow-wrap:anywhere]">{name}</span>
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
  const syncHealth = historicalLifecycle ? "Historical" : server.stats_sync === "Active" ? "Online" : "Watching";
  return (
    <GlassPanel title="Network Status" icon={BarChart3}>
      <div className="grid gap-2">
        <StatusRow label="ADM Status" value={historicalLifecycle ? "History preserved" : server.adm_status} tone={historicalLifecycle ? "neutral" : server.adm_status === "Connected" ? "good" : server.adm_status === "Discovered" ? "warn" : "bad"} />
        <StatusRow label="Stats Sync" value={historicalLifecycle ? "Preserved" : server.stats_sync} tone={historicalLifecycle ? "neutral" : server.stats_sync === "Active" ? "good" : server.stats_sync === "Pending" ? "warn" : "bad"} />
        <StatusRow label="Total Joins" value={String(server.total_joins)} tone="neutral" />
        <StatusRow label="Unique Players" value={String(server.unique_players)} tone="neutral" />
        <StatusRow label="Public Listing" value={publicListing} tone={publicListing === "Historical" ? "neutral" : publicListing === "Setup pending" ? "warn" : "good"} />
        <StatusRow label="Last Sync" value={formatRelativeTime(server.last_sync_at ?? server.metadata_last_checked_at)} tone="neutral" />
        <StatusRow label="Sync Health" value={syncHealth} tone={historicalLifecycle ? "neutral" : server.stats_sync === "Active" ? "good" : "warn"} />
      </div>
    </GlassPanel>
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

function FeaturePreviewPanel({ title, text, icon: Icon, variant }: { title: string; text: string; icon: typeof Activity; variant: "faction" | "achievement" }) {
  return (
    <GlassPanel title={title} icon={Icon}>
      <div className="flex items-center justify-between gap-4">
        <p className="max-w-[220px] text-sm leading-6 text-zinc-400">{text}</p>
        <span className="relative grid h-20 w-20 shrink-0 place-items-center rounded-xl border border-violet-300/25 bg-violet-500/12 text-violet-100 shadow-[0_0_34px_rgba(139,92,246,0.28)]">
          {variant === "faction" ? <Sparkles className="h-9 w-9" /> : <Medal className="h-9 w-9" />}
          <span className="absolute inset-2 rounded-lg border border-violet-200/10" />
        </span>
      </div>
    </GlassPanel>
  );
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-white/10 bg-black/24 p-3">
      <p className="text-[10px] font-black uppercase text-zinc-500">{label}</p>
      <p className="mt-1 max-w-full break-words text-sm font-bold text-white [overflow-wrap:anywhere]">{value}</p>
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

function toneClass(tone: string) {
  if (tone === "emerald") return "text-emerald-200";
  if (tone === "cyan") return "text-cyan-200";
  if (tone === "orange") return "text-orange-200";
  if (tone === "red") return "text-red-200";
  return "text-violet-200";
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

function publicCardFooter(server: PublicServer) {
  if (server.stats_sync === "Active") return "Sync active";
  if (server.adm_status === "Connected") return "ADM connected";
  if (server.adm_status === "Discovered") return "ADM discovered";
  return "Awaiting sync data";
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
