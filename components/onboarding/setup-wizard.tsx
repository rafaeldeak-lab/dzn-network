"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  BarChart3,
  Check,
  CheckCircle2,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  ExternalLink,
  HelpCircle,
  KeyRound,
  Loader2,
  LockKeyhole,
  Search,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Tags,
  Trophy,
  Users,
  X,
  AlertTriangle,
  Bot,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  clearOnboardingDraft,
  getDiscordBotStatus,
  getGuilds,
  getMe,
  getOnboardingDraft,
  getNitradoServices,
  goLive,
  logoutAndRedirect,
  saveOnboarding,
  saveOnboardingDraft,
  testAdmPath,
  testOnboarding,
  validateNitradoToken,
  type XboxCheck,
} from "./api";
import type { AdmApiDebug, DiscordBotStatusResponse, DiscordGuild, LinkedServer, NitradoService, OnboardingChecks } from "./types";
import { DznLogo } from "@/components/dzn/dzn-logo";
import { getServerCategoryOption, SERVER_CATEGORY_OPTIONS } from "./server-category-options";
import { DZN_BOT_INSTALL_PERMISSIONS } from "@/lib/discord-bot-permissions";
import { DZN_PUBLIC_DISCORD_INVITE_URL } from "@/lib/public-discord";
import { DZN_SUPPORT_EMAIL_HREF } from "@/lib/support";

import { canStartOwnerSetup } from "./owner-setup-access";
import { getOnboardingStepLabel, onboardingStepLabels as steps } from "@/lib/onboarding-steps";

const serverTypes = ["PVP", "DEATHMATCH", "PVE", "PVP / PVE"];
const tags = [
  "Raid Focused",
  "Factions",
  "Base Building",
  "Trader / Economy",
  "Events",
  "Survival",
  "Hardcore",
  "No Base Decay",
  "Custom Maps",
  "Weekend Raids",
  "KOS",
  "Active Admins",
  "New Player Friendly",
  "Roleplay",
  "Modded",
];

type PublicListingForm = {
  public_short_description: string;
  public_description: string;
  public_discord_invite: string;
  public_website_url: string;
  public_rules: string;
  public_language: string;
  public_region_label: string;
};

type VerificationStage = {
  label: string;
  checkLabel: string;
};

type VerificationProgress = {
  running: boolean;
  activeIndex: number;
  completedCount: number;
  startedAt: string | null;
  lastCheckedAt: string | null;
};

const VERIFICATION_STAGES: VerificationStage[] = [
  { label: "Discord server selected", checkLabel: "Discord server selected" },
  { label: "Bot token readable", checkLabel: "Bot token readable" },
  { label: "Bot installed in guild", checkLabel: "DZN bot installed" },
  { label: "Channel discovery", checkLabel: "Channels discovered" },
  { label: "Nitrado token decrypt", checkLabel: "Nitrado token valid" },
  { label: "Nitrado service fetch", checkLabel: "Nitrado service connected" },
  { label: "DayZ server detected", checkLabel: "DayZ server detected" },
  { label: "ADM log discovery", checkLabel: "ADM logs discovered" },
  { label: "Metadata sync", checkLabel: "Server metadata synced" },
  { label: "Stats sync / readable activity check", checkLabel: "Stats sync" },
  { label: "Ready to publish calculation", checkLabel: "Ready to publish" },
];

const INITIAL_VERIFICATION_PROGRESS: VerificationProgress = {
  running: false,
  activeIndex: -1,
  completedCount: 0,
  startedAt: null,
  lastCheckedAt: null,
};

type DraftSaveStatus = "loading" | "unavailable" | "idle" | "saving" | "saved" | "failed";

async function loadOnboardingDraftWithRetry() {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await getOnboardingDraft();
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError;
}

export function SetupWizard() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [redirectingToPricing, setRedirectingToPricing] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [step, setStep] = useState(0);
  const [guilds, setGuilds] = useState<DiscordGuild[]>([]);
  const [services, setServices] = useState<NitradoService[]>([]);
  const [selectedGuild, setSelectedGuild] = useState("");
  const [serverType, setServerType] = useState("PVP");
  const [serverCategory, setServerCategory] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [publicListing, setPublicListing] = useState<PublicListingForm>(() => emptyPublicListing());
  const [tokenInput, setTokenInput] = useState("");
  const [tokenValid, setTokenValid] = useState(false);
  const [serviceIdInput, setServiceIdInput] = useState("");
  const [webInterfaceUrl, setWebInterfaceUrl] = useState("");
  const [detectedServiceId, setDetectedServiceId] = useState("");
  const [validatedService, setValidatedService] = useState<NitradoService | null>(null);
  const [directServiceValidated, setDirectServiceValidated] = useState(false);
  const [selectedService, setSelectedService] = useState("");
  const [validatedLinkedServerId, setValidatedLinkedServerId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [operation, setOperation] = useState<SetupOperation | null>(null);
  const busy = operation !== null;
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message && !busy) alertRef.current?.scrollIntoView({ block: "nearest" });
  }, [message, busy]);
  const [checks, setChecks] = useState<OnboardingChecks | null>(null);
  const [publishedServer, setPublishedServer] = useState<LinkedServer | null>(null);
  const [publicationComplete, setPublicationComplete] = useState(false);
  const [reviewMode, setReviewMode] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [draftCleanupWarning, setDraftCleanupWarning] = useState("");
  const [guildRefreshing, setGuildRefreshing] = useState(false);
  const [guildRefreshMessage, setGuildRefreshMessage] = useState("");
  const [botStatus, setBotStatus] = useState<DiscordBotStatusResponse | null>(null);
  const [botChecking, setBotChecking] = useState(false);
  const [botStatusMessage, setBotStatusMessage] = useState("");
  const [verificationProgress, setVerificationProgress] = useState<VerificationProgress>(INITIAL_VERIFICATION_PROGRESS);
  const [draftStatus, setDraftStatus] = useState<DraftSaveStatus>("loading");
  const [draftAvailable, setDraftAvailable] = useState(false);
  const [draftUpdatedAt, setDraftUpdatedAt] = useState<string | null>(null);
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [restartArmed, setRestartArmed] = useState(false);
  const [restartBusy, setRestartBusy] = useState(false);
  const draftSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const draftAutosaveTimerRef = useRef<number | null>(null);
  const draftSaveRevisionRef = useRef(0);
  const draftFlushSuppressedRef = useRef(false);
  const draftFlushPendingRef = useRef<() => void>(() => undefined);

  const loadDiscordGuilds = useCallback(async (fresh: boolean) => {
    try {
      return await getGuilds({ fresh });
    } catch (error) {
      if (fresh) {
        setGuildRefreshMessage(error instanceof Error ? error.message : "Unable to refresh Discord servers.");
        return getGuilds();
      }
      throw error;
    }
  }, []);

  useEffect(() => {
    async function load() {
      try {
        const auth = await getMe();
        if (!canStartOwnerSetup(auth.navigation)) {
          setAuthenticated(true);
          setRedirectingToPricing(true);
          const billingState = new URLSearchParams(window.location.search).get("billing");
          router.replace(`/pricing?billing=${billingState === "success" ? "confirmation_pending" : "setup_required"}`);
          return;
        }
        setAuthenticated(true);
        const [guildResult, draftLoad] = await Promise.all([
          loadDiscordGuilds(true),
          loadOnboardingDraftWithRetry()
            .then((result) => ({ result, failed: false }))
            .catch(() => ({ result: { ok: false, available: false, draft: null }, failed: true })),
        ]);
        const draftResult = draftLoad.result;
        const draftLoadFailed = draftLoad.failed;
        setGuilds(guildResult.guilds);
        const linkedServer = auth.linkedServer;
        const draft = draftResult.draft;
        const reviewRequested = window.location.hash === "#review-test";
        setReviewMode(reviewRequested);
        if (reviewRequested && linkedServer?.guild_id) {
          setSelectedGuild(linkedServer.guild_id);
        } else if (draft?.discordGuildId && guildResult.guilds.some((guild) => guild.guild_id === draft.discordGuildId)) {
          setSelectedGuild(draft.discordGuildId);
        } else if (linkedServer?.guild_id) {
          setSelectedGuild(linkedServer.guild_id);
        } else if (guildResult.guilds[0]) {
          setSelectedGuild(guildResult.guilds[0].guild_id);
        }

        if (reviewRequested && linkedServer) {
          const existingService: NitradoService = {
            id: linkedServer.nitrado_service_id,
            name: linkedServer.nitrado_service_name || linkedServer.server_name,
            game: linkedServer.game ?? "DayZ",
            region: linkedServer.region ?? undefined,
            platform: linkedServer.platform ?? undefined,
            ipAddress: linkedServer.ip_address ?? undefined,
            playerSlots: linkedServer.player_slots ?? undefined,
            status: linkedServer.status,
          };
          setServerType(linkedServer.server_type || "PVP");
          setServerCategory(linkedServer.server_category ?? "");
          setSelectedTags(parseLinkedServerTags(linkedServer.tags_json));
          setPublicListing(publicListingFromLinkedServer(linkedServer));
          setServices([existingService]);
          setValidatedService(existingService);
          setSelectedService(existingService.id);
          setValidatedLinkedServerId(linkedServer.id);
          setTokenValid(true);
          setDirectServiceValidated(true);
          setStep(5);
        } else if (draftResult.available && draft) {
          setServerType(draft.serverType || "PVP");
          setServerCategory(draft.serverCategory ?? "");
          setSelectedTags(draft.tags);
          setPublicListing(draft.publicListing);
          setValidatedLinkedServerId(draft.linkedServerId);
          setSelectedService(draft.nitradoServiceId ?? "");
          setDirectServiceValidated(draft.directServiceValidated);
          setTokenValid(Boolean(draft.linkedServerId));
          const existing = auth.linkedServers?.find((server) => server.id === draft.linkedServerId) ?? linkedServer;
          if (existing && draft.nitradoServiceId && existing.nitrado_service_id === draft.nitradoServiceId) {
            const existingService = nitradoServiceFromLinkedServer(existing);
            setServices([existingService]);
            setValidatedService(existingService);
          } else if (draft.linkedServerId && draft.nitradoServiceId) {
            const serviceResult = await getNitradoServices(draft.linkedServerId).catch(() => ({ services: [] }));
            setServices(serviceResult.services);
            setValidatedService(serviceResult.services.find((service) => service.id === draft.nitradoServiceId) ?? null);
          }
          setStep(draft.currentStep);
          setDraftUpdatedAt(draft.updatedAt);
          setDraftStatus("saved");
        }
        setDraftAvailable(!draftLoadFailed && draftResult.available);
        if (draftLoadFailed) setDraftStatus("failed");
        else if (!draftResult.available) setDraftStatus("unavailable");
        else if (draft) setDraftStatus("saved");
        else if (!draft) setDraftStatus("idle");
        setDraftHydrated(true);
      } catch {
        setAuthenticated(false);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [loadDiscordGuilds, router]);

  useEffect(() => {
    if (!authenticated || !draftHydrated || !draftAvailable || reviewMode || publicationComplete || (step === 6 && publishedServer)) return;
    const revision = ++draftSaveRevisionRef.current;
    let saveQueued = false;
    const payload = {
      currentStep: step,
      discordGuildId: selectedGuild || null,
      serverType,
      server_category: serverCategory || null,
      tags: selectedTags,
      publicListing,
      linkedServerId: validatedLinkedServerId,
      nitradoServiceId: selectedService || null,
      directServiceValidated,
    };
    window.setTimeout(() => {
      if (revision === draftSaveRevisionRef.current) setDraftStatus("saving");
    }, 0);

    const queueSave = (keepalive = false) => {
      if (saveQueued) return;
      saveQueued = true;
      const performSave = async () => {
        try {
          const result = await saveOnboardingDraft(payload, { keepalive });
          if (revision !== draftSaveRevisionRef.current) return;
          setDraftUpdatedAt(result.draft?.updatedAt ?? new Date().toISOString());
          setDraftStatus("saved");
        } catch {
          if (revision === draftSaveRevisionRef.current) setDraftStatus("failed");
        }
      };
      if (keepalive) {
        const immediateSave = performSave();
        draftSaveChainRef.current = Promise.allSettled([draftSaveChainRef.current, immediateSave]).then(() => undefined);
        return;
      }
      draftSaveChainRef.current = draftSaveChainRef.current.catch(() => undefined).then(performSave);
    };

    draftAutosaveTimerRef.current = window.setTimeout(() => {
      draftAutosaveTimerRef.current = null;
      queueSave();
    }, 800);
    draftFlushPendingRef.current = () => {
      if (draftFlushSuppressedRef.current || saveQueued) return;
      if (draftAutosaveTimerRef.current !== null) {
        window.clearTimeout(draftAutosaveTimerRef.current);
        draftAutosaveTimerRef.current = null;
      }
      queueSave(true);
    };
    return () => {
      if (draftAutosaveTimerRef.current !== null) {
        window.clearTimeout(draftAutosaveTimerRef.current);
        draftAutosaveTimerRef.current = null;
      }
    };
  }, [
    authenticated,
    directServiceValidated,
    draftAvailable,
    draftHydrated,
    publicListing,
    publicationComplete,
    publishedServer,
    reviewMode,
    selectedGuild,
    selectedService,
    selectedTags,
    serverCategory,
    serverType,
    step,
    validatedLinkedServerId,
  ]);

  useEffect(() => {
    const flushPendingDraft = () => draftFlushPendingRef.current();
    window.addEventListener("beforeunload", flushPendingDraft);
    window.addEventListener("pagehide", flushPendingDraft);
    return () => {
      flushPendingDraft();
      window.removeEventListener("beforeunload", flushPendingDraft);
      window.removeEventListener("pagehide", flushPendingDraft);
    };
  }, []);

  useEffect(() => {
    if (!loading && !authenticated) {
      router.replace("/login?returnTo=/setup");
    }
  }, [authenticated, loading, router]);

  async function refreshDiscordGuilds() {
    setGuildRefreshing(true);
    setGuildRefreshMessage("");
    try {
      const result = await getGuilds({ fresh: true });
      setGuilds(result.guilds);
      setSelectedGuild((current) => current && result.guilds.some((guild) => guild.guild_id === current)
        ? current
        : result.guilds[0]?.guild_id ?? "");
      setGuildRefreshMessage("Discord servers refreshed.");
      console.log("DZN DISCORD GUILDS REFRESHED");
    } catch (error) {
      setGuildRefreshMessage(error instanceof Error ? error.message : "Unable to refresh Discord servers. Log out and back in to refresh Discord permissions.");
    } finally {
      setGuildRefreshing(false);
    }
  }

  const selectedGuildData = useMemo(
    () => guilds.find((guild) => guild.guild_id === selectedGuild),
    [guilds, selectedGuild],
  );
  const selectedServiceData = useMemo(
    () => services.find((service) => service.id === selectedService) ?? validatedService ?? undefined,
    [services, selectedService, validatedService],
  );
  const stepLabels = useMemo(
    () => steps.map((label, index) => getOnboardingStepLabel(index, directServiceValidated) ?? label),
    [directServiceValidated],
  );

  const checkDiscordBot = useCallback(async () => {
    if (!selectedGuild) {
      setBotStatus(null);
      setBotStatusMessage("No Discord server is selected. Please choose a server first.");
      return null;
    }
    setBotChecking(true);
    setBotStatusMessage("");
    try {
      const result = await getDiscordBotStatus(selectedGuild);
      setBotStatus(result);
      setChecks((current) => mergeChecksWithBotStatus(current, result, selectedGuild));
      setVerificationProgress((current) => ({
        ...current,
        lastCheckedAt: result.checked_at ?? new Date().toISOString(),
      }));
      setBotStatusMessage(result.ok
        ? "DZN Bot is installed and channels were discovered."
        : result.error_message ?? "DZN Bot connection could not be verified yet.");
      return result;
    } catch (error) {
      setBotStatus(null);
      setBotStatusMessage(error instanceof Error ? error.message : "DZN Bot connection check failed.");
      setVerificationProgress((current) => ({
        ...current,
        lastCheckedAt: new Date().toISOString(),
      }));
      return null;
    } finally {
      setBotChecking(false);
    }
  }, [selectedGuild]);

  useEffect(() => {
    if (!authenticated || !selectedGuild) return;
    const timer = window.setTimeout(() => {
      void checkDiscordBot();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authenticated, selectedGuild, checkDiscordBot]);

  async function validateTokenWithServiceId() {
    setOperation("access");
    setMessage("");
    try {
      const normalizedServiceId = serviceIdInput.trim();
      if (!normalizedServiceId) throw new Error("Nitrado Service ID is required");
      const result = await validateNitradoToken({
        token: tokenInput,
        serviceId: normalizedServiceId,
        discordGuildId: selectedGuild,
        serverType,
        server_category: serverCategory || null,
        tags: selectedTags,
      });
      setTokenInput("");
      setTokenValid(true);
      setChecks(null);
      setValidatedLinkedServerId(result.linkedServerId ?? null);
      setVerificationProgress((current) => ({
        ...current,
        lastCheckedAt: new Date().toISOString(),
      }));
      if (result.service) {
        setValidatedService(result.service);
        setServices([result.service]);
        setSelectedService(result.service.id);
      }
      setDirectServiceValidated(true);
      setStep(4);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Nitrado token validation failed");
    } finally {
      setOperation(null);
    }
  }

  async function findServicesInstead() {
    setOperation("token");
    setMessage("");
    try {
      const result = await validateNitradoToken({
        token: tokenInput,
        discordGuildId: selectedGuild,
        serverType,
        server_category: serverCategory || null,
        tags: selectedTags,
      });
      setTokenInput("");
      setTokenValid(true);
      setChecks(null);
      setValidatedLinkedServerId(result.linkedServerId ?? null);
      setVerificationProgress((current) => ({
        ...current,
        lastCheckedAt: new Date().toISOString(),
      }));
      setDirectServiceValidated(false);
      setValidatedService(null);
      setOperation("services");
      const serviceResult = await getNitradoServices(result.linkedServerId);
      setServices(serviceResult.services);
      if (serviceResult.services[0]) setSelectedService(serviceResult.services[0].id);
      setStep(4);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Nitrado service discovery failed");
    } finally {
      setOperation(null);
    }
  }

  async function saveAndReview() {
    setOperation("save");
    setMessage("");
    try {
      const saved = await saveOnboarding({
        discordGuildId: selectedGuild,
        serverType,
        tags: selectedTags,
        ...publicListing,
        nitradoServiceId: selectedService,
        linkedServerId: validatedLinkedServerId,
      });
      setValidatedLinkedServerId(saved.linkedServerId);
      setChecks(null);
      setVerificationProgress(INITIAL_VERIFICATION_PROGRESS);
      setStep(5);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save onboarding");
    } finally {
      setOperation(null);
    }
  }

  async function runTest() {
    setOperation("discord");
    setChecks(null);
    setMessage("");
    const startedAt = new Date().toISOString();
    setVerificationProgress({
      running: true,
      activeIndex: 0,
      completedCount: 0,
      startedAt,
      lastCheckedAt: null,
    });
    try {
      let latestBotStatus: DiscordBotStatusResponse | null = botStatus;
      if (selectedGuild) {
        setVerificationProgress((current) => ({
          ...current,
          activeIndex: 1,
          completedCount: Math.max(current.completedCount, 1),
        }));
        latestBotStatus = await checkDiscordBot();
      }
      setVerificationProgress((current) => ({
        ...current,
        activeIndex: 4,
        completedCount: Math.max(current.completedCount, 4),
      }));
      if (!validatedLinkedServerId) throw new Error("Save the selected server before running checks.");
      setOperation("logs");
      const result = await testOnboarding(validatedLinkedServerId, true);
      const mergedChecks = mergeChecksWithBotStatus(result.checks, latestBotStatus, selectedGuild);
      setChecks(mergedChecks);
      setVerificationProgress({
        running: false,
        activeIndex: -1,
        completedCount: VERIFICATION_STAGES.length,
        startedAt,
        lastCheckedAt: latestBotStatus?.checked_at ?? new Date().toISOString(),
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Verification test failed");
      setVerificationProgress((current) => ({
        ...current,
        running: false,
        activeIndex: -1,
        lastCheckedAt: new Date().toISOString(),
      }));
    } finally {
      setOperation(null);
    }
  }

  async function runManualAdmPathTest(path: string) {
    setOperation("path");
    setMessage("");
    try {
      if (!validatedLinkedServerId) throw new Error("Save the selected server before running checks.");
      const result = await testAdmPath(path, validatedLinkedServerId);
      setChecks(result.checks);
      setVerificationProgress((current) => ({
        ...current,
        lastCheckedAt: new Date().toISOString(),
      }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ADM path test failed");
    } finally {
      setOperation(null);
    }
  }

  async function publish() {
    setOperation("publish");
    setMessage("");
    setPublishError("");
    setDraftCleanupWarning("");
    try {
      if (!validatedLinkedServerId) throw new Error("Save the selected server before publishing.");
      await goLive(validatedLinkedServerId);
      setOperation("finish");
      draftFlushSuppressedRef.current = true;
      setPublicationComplete(true);
      if (draftAutosaveTimerRef.current !== null) {
        window.clearTimeout(draftAutosaveTimerRef.current);
        draftAutosaveTimerRef.current = null;
      }
      await draftSaveChainRef.current.catch(() => undefined);
      const refreshed = await getMe().catch(() => null);
      setPublishedServer(refreshed?.linkedServers?.find((item) => item.id === validatedLinkedServerId)
        ?? (refreshed?.linkedServer?.id === validatedLinkedServerId ? refreshed.linkedServer : null));
      const preserveUnrelatedDraft = reviewMode;
      const draftSchemaUnavailable = draftHydrated && !draftAvailable && draftStatus === "unavailable";
      let draftCleared = preserveUnrelatedDraft || draftSchemaUnavailable;
      for (let attempt = 0; !draftCleared && attempt < 3; attempt++) {
        try {
          await clearOnboardingDraft();
          draftCleared = true;
        } catch {
          if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
      if (draftCleared) {
        if (!preserveUnrelatedDraft) {
          setDraftUpdatedAt(null);
          setDraftStatus("idle");
        }
      } else {
        setDraftStatus("failed");
        setDraftCleanupWarning("Your server is live, but saved setup progress could not be cleared. DZN will not overwrite it; retry setup cleanup before starting another setup.");
      }
      setStep(6);
    } catch (error) {
      setPublishError(error instanceof Error ? error.message : "Go-live failed");
      setStep(6);
    } finally {
      setOperation(null);
    }
  }

  async function restartSetup() {
    if (!restartArmed) {
      setRestartArmed(true);
      return;
    }
    setRestartBusy(true);
    draftFlushSuppressedRef.current = true;
    let resetDraftStatus: typeof draftStatus = draftAvailable ? "idle" : "unavailable";
    try {
      if (draftAutosaveTimerRef.current !== null) {
        window.clearTimeout(draftAutosaveTimerRef.current);
        draftAutosaveTimerRef.current = null;
      }
      await draftSaveChainRef.current.catch(() => undefined);
      if (draftStatus !== "unavailable") {
        await clearOnboardingDraft();
        setDraftAvailable(true);
        resetDraftStatus = "idle";
      }
      setReviewMode(false);
      if (window.location.hash === "#review-test") {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      }
      setPublicationComplete(false);
      setStep(0);
      setSelectedGuild(guilds[0]?.guild_id ?? "");
      setServerType("PVP");
      setServerCategory("");
      setSelectedTags([]);
      setPublicListing(emptyPublicListing());
      setTokenInput("");
      setTokenValid(false);
      setServiceIdInput("");
      setWebInterfaceUrl("");
      setDetectedServiceId("");
      setValidatedService(null);
      setDirectServiceValidated(false);
      setSelectedService("");
      setValidatedLinkedServerId(null);
      setChecks(null);
      setPublishedServer(null);
      setPublishError("");
      setDraftCleanupWarning("");
      setMessage("");
      setVerificationProgress(INITIAL_VERIFICATION_PROGRESS);
      setDraftUpdatedAt(null);
      setDraftStatus(resetDraftStatus);
      setRestartArmed(false);
    } catch {
      setDraftStatus("failed");
    } finally {
      setRestartBusy(false);
      window.setTimeout(() => {
        draftFlushSuppressedRef.current = false;
      }, 0);
    }
  }

  async function signOut() {
    draftFlushPendingRef.current();
    await draftSaveChainRef.current.catch(() => undefined);
    await logoutAndRedirect();
  }

  function toggleTag(tag: string) {
    setSelectedTags((current) => {
      if (current.includes(tag)) return current.filter((item) => item !== tag);
      if (current.length >= 5) return current;
      return [...current, tag];
    });
  }

  function updateWebInterfaceUrl(value: string) {
    setWebInterfaceUrl(value);
    const id = extractNitradoServiceId(value);
    setDetectedServiceId(id);
    if (id) setServiceIdInput(id);
  }

  if (loading || redirectingToPricing) return <SetupFrame><LoadingState /></SetupFrame>;

  if (!authenticated) {
    return (
      <SetupFrame>
        <div className="glass-surface animated-border mx-auto max-w-2xl rounded-lg p-8 text-center">
          <div className="relative z-10">
            <ShieldCheck className="mx-auto h-12 w-12 text-violet-200" />
            <h1 className="mt-5 text-3xl font-black uppercase text-white">Login required</h1>
            <p className="mt-3 text-zinc-300">
              Connect Discord before selecting a guild and verifying your Nitrado DayZ server.
            </p>
            <Link className="mt-6 inline-flex rounded-lg bg-violet-500 px-5 py-3 text-xs font-black uppercase text-white" href="/login?returnTo=/setup">
              Login with Discord
            </Link>
          </div>
        </div>
      </SetupFrame>
    );
  }

  return (
    <SetupFrame onLogout={signOut}>
      {operation && <SetupActivity operation={operation} />}
      {!operation && (guildRefreshing || (step === 1 && botChecking)) && <SetupActivity operation={guildRefreshing ? "guilds" : "discord"} />}
      <SetupProgressBand
        percent={setupCompletionPercent(step, publicationComplete)}
        saveStatus={draftStatus}
        savedAt={draftUpdatedAt}
        restartArmed={restartArmed}
        restartBusy={restartBusy}
        onRestart={() => void restartSetup()}
        onCancelRestart={() => setRestartArmed(false)}
      />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <aside className="glass-surface animated-border rounded-lg p-5">
          <div className="relative z-10">
            <p className="text-xs font-black uppercase text-violet-200/70">Verification flow</p>
            <h1 className="mt-2 text-2xl font-black uppercase text-white">Server onboarding</h1>
            <div className="mt-6 space-y-3">
              {stepLabels.map((label, index) => (
                <button
                  key={label}
                  className={`flex w-full items-center gap-3 rounded-lg border px-3 py-3 text-left text-sm font-bold transition ${
                    index === step
                      ? "border-violet-300/45 bg-violet-400/14 text-white"
                      : index < step
                        ? "border-emerald-300/25 bg-emerald-400/8 text-emerald-100"
                        : "border-white/10 bg-white/[0.03] text-zinc-400"
                  }`}
                  disabled={busy}
                  onClick={() => { if (index < step) { setMessage(""); setStep(index); } }}
                  type="button"
                >
                  <span className="grid h-7 w-7 place-items-center rounded-md border border-white/10 bg-black/20 text-xs">
                    {index < step ? <Check className="h-4 w-4" /> : index + 1}
                  </span>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </aside>

        <section className="glass-surface animated-border min-h-[620px] rounded-lg p-5 sm:p-7">
          <div className="relative z-10">
            <AnimatePresence mode="wait">
              <motion.div
                key={step}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.28 }}
              >
                {step === 0 ? (
                  <GuildStep
                    guilds={guilds}
                    selectedGuild={selectedGuild}
                    setSelectedGuild={(value) => {
                      setSelectedGuild(value);
                      setBotStatus(null);
                      setBotStatusMessage("");
                      setChecks(null);
                      setVerificationProgress(INITIAL_VERIFICATION_PROGRESS);
                    }}
                    onNext={() => setStep(1)}
                    onRefresh={refreshDiscordGuilds}
                    refreshing={guildRefreshing}
                    refreshMessage={guildRefreshMessage}
                  />
                ) : null}
                {step === 1 ? (
                  <BotInstallStep guild={selectedGuildData} status={botStatus} checking={botChecking} message={botStatusMessage} onCheck={checkDiscordBot} onNext={() => setStep(2)} />
                ) : null}
                {step === 2 ? (
                  <TypeStep serverType={serverType} setServerType={setServerType} serverCategory={serverCategory} setServerCategory={setServerCategory} selectedTags={selectedTags} toggleTag={toggleTag} publicListing={publicListing} setPublicListing={setPublicListing} onNext={() => setStep(3)} />
                ) : null}
                {step === 3 ? (
                  <TokenStep
                    tokenInput={tokenInput}
                    setTokenInput={setTokenInput}
                    serviceIdInput={serviceIdInput}
                    setServiceIdInput={setServiceIdInput}
                    webInterfaceUrl={webInterfaceUrl}
                    setWebInterfaceUrl={updateWebInterfaceUrl}
                    detectedServiceId={detectedServiceId}
                    tokenValid={tokenValid}
                    busy={busy}
                    onValidateServiceId={validateTokenWithServiceId}
                    onFindServices={findServicesInstead}
                  />
                ) : null}
                {step === 4 ? (
                  directServiceValidated && validatedService ? (
                    <ConfirmedServiceStep service={validatedService} onNext={() => setStep(5)} />
                  ) : (
                    <ServiceStep services={services} selectedService={selectedService} setSelectedService={setSelectedService} onNext={saveAndReview} busy={busy} />
                  )
                ) : null}
                {step === 5 && validatedLinkedServerId && selectedServiceData &&
                  /dayzxb|xbox|^xb|^x1\b/i.test([selectedServiceData.platform, selectedServiceData.game].join(" ")) ? (
                  <PrivateXboxReview key={validatedLinkedServerId} id={validatedLinkedServerId} name={selectedServiceData.name} />
                ) : null}
                {step === 5 ? (
                  <ReviewStep
                    guild={selectedGuildData}
                    service={selectedServiceData}
                    serverType={serverType}
                    serverCategory={serverCategory}
                    tags={selectedTags}
                    checks={checks}
                    botStatus={botStatus}
                    verificationProgress={verificationProgress}
                    busy={busy}
                    onTest={runTest}
                    onTestAdmPath={runManualAdmPathTest}
                    onGoLive={publish}
                  />
                ) : null}
                {step === 6 ? (
                  <LiveStep
                    server={publishedServer}
                    publicationComplete={publicationComplete}
                    service={selectedServiceData}
                    checks={checks}
                    finalError={publishError}
                    cleanupWarning={draftCleanupWarning}
                    onRetryTest={async () => {
                      await runTest();
                      setStep(5);
                    }}
                    onBack={() => setStep(5)}
                  />
                ) : null}
              </motion.div>
            </AnimatePresence>
            {message ? (
              <div ref={alertRef} role="alert" className="mt-5 scroll-m-6 rounded-lg border border-amber-300/30 bg-amber-400/10 px-4 py-3 text-sm font-bold text-amber-100">
                {message.startsWith("Xbox tracking is in testing") ? (
                  <><p>Xbox tracking is in testing. New links are paused.</p>
                    <p className="mt-2 font-normal">DZN recognised an Xbox rental. Only the approved pilot server can connect while we verify Xbox tracking. A replacement token or a different plan won’t change this.</p></>
                ) : message}
                {/current plan allows/i.test(message) ? (
                  <Link
                    href="/dashboard"
                    className="ml-3 inline-flex rounded-md border border-violet-300/30 bg-violet-400/15 px-3 py-1 text-xs font-black uppercase tracking-[0.18em] text-violet-100 transition hover:border-violet-200/70 hover:bg-violet-400/25"
                  >
                    Upgrade Plan
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </SetupFrame>
  );
}

function PrivateXboxReview({ id, name }: { id: string; name: string }) {
  const [result, setResult] = useState<XboxCheck | null>(null);
  const [failure, setFailure] = useState("");
  const [checking, setChecking] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    function checkWhenVisible() {
      if (!active) return;
      if (document.visibilityState !== "visible") {
        document.addEventListener("visibilitychange", checkWhenVisible);
        return;
      }
      document.removeEventListener("visibilitychange", checkWhenVisible);
      void check();
    }
    async function check() {
      setChecking(true);
      try {
        const response = await testOnboarding(id);
        if (!active) return;
        if (!response.privateXbox) throw new Error("Private Xbox check unavailable.");
        setResult(response.privateXbox);
        setFailure("");
        if (!response.privateXbox.summary?.sessions) {
          timer = window.setTimeout(checkWhenVisible, 60000);
        }
      } catch (error) {
        if (active) {
          setFailure(error instanceof Error ? error.message : "Unable to read the Xbox log.");
          setResult(null);
        }
      } finally {
        if (active) setChecking(false);
      }
    }
    timer = window.setTimeout(() => void check(), 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkWhenVisible);
    };
  }, [id, revision]);

  const stats = result?.summary;
  return (
    <section aria-label="Xbox session check" className="mb-6 space-y-3 rounded-xl border border-cyan-300/25 bg-cyan-950/20 p-5">
      <p className="text-xs font-bold uppercase tracking-widest text-cyan-300">Xbox pilot · Session check</p>
      <h2 className="break-words text-2xl font-black">{name}</h2>
      <p className="text-sm text-slate-300">This checks sessions in the latest admin log. Use Run test below to verify the server, then Go live to publish its profile and stats. The game password stays private.</p>
      <div className="rounded-xl border border-cyan-300/25 bg-cyan-500/5 p-4" role="status">
        {checking && <p className="mb-2 flex items-center gap-2 text-sm text-cyan-200"><Loader2 className="h-4 w-4 motion-safe:animate-spin" />Checking Xbox access and matching joins with logouts in the latest admin log…</p>}
        <p className="font-bold">{failure || (!result ? "" : !stats ? "Waiting for a readable admin log" :
          stats.sessions ? "Matched a join and logout for the same player" :
            stats.joins ? "Join detected. Log out to finish the check." : "Log readable. Join the Xbox server to start.")}</p>
        {stats && <p className="mt-2 text-sm">Joins {stats.joins} · Logouts {stats.leaves} · Player lists {stats.snapshots} · Complete sessions {stats.sessions}</p>}
        {stats?.lastSessionSeconds != null && <p className="mt-2 text-sm">Last session lasted {Math.floor(stats.lastSessionSeconds / 60)}m {stats.lastSessionSeconds % 60}s.</p>}
        {result && <p className="mt-2 text-xs text-slate-300">Last checked at {new Date(result.checkedAt).toLocaleTimeString()}</p>}
      </div>
      <button type="button" disabled={checking} onClick={() => setRevision(n => n + 1)}
        className="rounded-lg bg-violet-600 px-4 py-3 text-sm font-bold disabled:opacity-60">{checking ? "Checking…" : "Check Xbox log again"}</button>
    </section>
  );
}

function SetupProgressBand({
  percent,
  saveStatus,
  savedAt,
  restartArmed,
  restartBusy,
  onRestart,
  onCancelRestart,
}: {
  percent: number;
  saveStatus: DraftSaveStatus;
  savedAt: string | null;
  restartArmed: boolean;
  restartBusy: boolean;
  onRestart: () => void;
  onCancelRestart: () => void;
}) {
  const remaining = Math.max(0, 100 - percent);
  const saveLabel = saveStatus === "saving"
    ? "Saving your progress..."
    : saveStatus === "saved"
      ? `Progress saved${savedAt ? ` ${formatDraftSavedAt(savedAt)}` : ""}`
      : saveStatus === "failed"
        ? "Progress could not be saved. Your completed server data is unchanged."
        : saveStatus === "unavailable"
          ? "Automatic draft saving is awaiting activation."
          : "Your answers save automatically.";

  return (
    <section className="mb-5 border-y border-cyan-300/15 bg-cyan-300/[0.04] px-4 py-4 sm:px-5" aria-label="Setup progress">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-[220px] flex-1">
          <div className="flex items-center justify-between gap-4 text-xs font-black uppercase text-cyan-100">
            <span>Setup {percent}% complete</span>
            <span className="text-zinc-400">{remaining}% remaining</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-sm bg-white/10">
            <div className="h-full bg-gradient-to-r from-cyan-300 via-emerald-300 to-violet-300 transition-[width] duration-300" style={{ width: `${percent}%` }} />
          </div>
          <p className={`mt-2 text-xs ${saveStatus === "failed" ? "text-amber-200" : "text-zinc-400"}`} aria-live="polite">{saveLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {restartArmed ? (
            <button type="button" onClick={onCancelRestart} disabled={restartBusy} className="rounded-md border border-white/10 px-3 py-2 text-xs font-black uppercase text-zinc-300">
              Keep progress
            </button>
          ) : null}
          <button
            type="button"
            onClick={onRestart}
            disabled={restartBusy}
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-black uppercase ${restartArmed ? "border-rose-300/35 bg-rose-300/10 text-rose-100" : "border-white/10 bg-white/[0.03] text-zinc-300"}`}
          >
            <RefreshCw className={`h-4 w-4 ${restartBusy ? "animate-spin" : ""}`} aria-hidden="true" />
            {restartArmed ? "Confirm restart" : "Restart setup"}
          </button>
        </div>
      </div>
      {restartArmed ? (
        <p className="mt-3 text-xs leading-5 text-rose-100">
          This clears only your saved wizard answers. It does not delete a linked server, saved token, subscription, or imported data.
        </p>
      ) : null}
    </section>
  );
}

function SetupFrame({ children, onLogout }: { children: React.ReactNode; onLogout?: () => void }) {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#02030a] px-5 py-8 text-white sm:px-6 lg:px-8">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_12%,rgba(139,92,246,0.25),transparent_30%),radial-gradient(circle_at_80%_0%,rgba(14,165,233,0.14),transparent_26%),linear-gradient(180deg,#02030a_0%,#07101f_52%,#02030a_100%)]" />
      <div className="scanline absolute inset-0 opacity-20" />
      <div className="relative z-10 mx-auto max-w-7xl">
        <nav className="mb-8 flex min-h-[104px] items-center justify-between">
          <DznLogo />
          <div className="flex items-center gap-3">
            <Link href="/servers" className="hidden rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-black uppercase text-zinc-200 sm:inline-flex">
              Servers
            </Link>
            <Link href="/login?returnTo=/setup" className="hidden rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-black uppercase text-zinc-200 md:inline-flex">
              Add Your Server
            </Link>
            <Link href="/dashboard" className="rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-black uppercase text-zinc-200">
              Dashboard
            </Link>
            {onLogout ? (
              <button type="button" onClick={onLogout} className="rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-black uppercase text-zinc-200">
                Logout
              </button>
            ) : null}
          </div>
        </nav>
        {children}
      </div>
    </main>
  );
}

const setupActivity = {
  guilds: ["Refreshing Discord servers", "Finding communities you own or manage."],
  discord: ["Checking Discord", "Looking for the DZN bot and channels where it can post updates."],
  access: ["Checking Nitrado access", "Verifying that your token can read this service ID and checking its DayZ platform."],
  token: ["Validating your token", "Checking whether Nitrado accepts the service permission."],
  services: ["Finding DayZ servers", "Reading the rentals available to this token and filtering for supported platforms."],
  save: ["Saving your link", "Matching the rental to your Discord community and checking your plan’s available slots."],
  logs: ["Checking DayZ and its logs", "DZN verifies the rental, reads its server details and looks for a readable admin log. If available, the first stats import can start."],
  path: ["Testing the log path", "Checking whether Nitrado can open the selected ADM file and read player activity."],
  publish: ["Publishing your server", "Confirming the verified link still belongs to you before listing the server."],
  finish: ["Finishing setup", "Refreshing your server details and closing the saved draft."],
} as const;
type SetupOperation = keyof typeof setupActivity;

function SetupActivity({ operation }: { operation: SetupOperation }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [title, description] = setupActivity[operation];
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-5 z-[90] mx-auto max-w-xl rounded-xl border border-cyan-300/35 bg-[#090d20] p-4 text-white shadow-2xl shadow-black/80 sm:bottom-8">
      <div className="flex items-start gap-3">
        <Loader2 aria-hidden className="mt-1 h-5 w-5 shrink-0 text-cyan-300 motion-safe:animate-spin" />
        <div role="status" aria-atomic="true" className="min-w-0 flex-1">
          <p className="font-black">{title}</p>
          <p className="mt-1 text-sm leading-5 text-slate-200">{description}</p>
          {seconds >= 12 && <p className="mt-2 text-xs text-cyan-200">Still waiting for a response. Keep this page open. There’s no need to submit again.</p>}
        </div>
        <span aria-hidden className="rounded-md bg-cyan-300/10 px-2 py-1 font-mono text-xs text-cyan-200">{seconds}s</span>
      </div>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <div className="text-center" role="status">
        <Loader2 className="mx-auto h-10 w-10 motion-safe:animate-spin text-violet-200" />
        <p className="mt-4 font-bold">Opening server setup</p>
        <p className="mt-1 text-sm text-zinc-300">Checking owner access, Discord communities and your saved progress…</p>
      </div>
    </div>
  );
}

function GuildStep({
  guilds,
  selectedGuild,
  setSelectedGuild,
  onNext,
  onRefresh,
  refreshing,
  refreshMessage,
}: {
  guilds: DiscordGuild[];
  selectedGuild: string;
  setSelectedGuild: (value: string) => void;
  onNext: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  refreshMessage: string;
}) {
  useEffect(() => {
    console.log("DZN DISCORD SERVER LINK LIST READY");
  }, [guilds.length]);

  return (
    <Step title="Select Discord Server" icon={Users} description="Choose the Discord community you want to link to DZN Network.">
      <div className="mb-4 flex flex-col gap-3 rounded-lg border border-cyan-300/15 bg-cyan-400/8 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-black uppercase text-cyan-100">Latest Discord servers</p>
          <p className="mt-1 text-sm leading-6 text-zinc-300">Only servers you own or administer are shown.</p>
          <p className="mt-1 text-sm leading-6 text-zinc-400">
            Can&apos;t see a new Discord server? Click Refresh Discord Servers or log out and back in to refresh Discord permissions.
          </p>
        </div>
        <button
          type="button"
          disabled={refreshing}
          onClick={onRefresh}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-cyan-300/30 bg-cyan-400/12 px-4 py-3 text-xs font-black uppercase text-cyan-50 transition hover:border-cyan-300/55 hover:bg-cyan-400/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "Refreshing..." : "Refresh Discord Servers"}
        </button>
      </div>
      {refreshMessage ? (
        <p className="mb-4 rounded-lg border border-white/10 bg-white/[0.04] px-4 py-3 text-sm font-bold text-zinc-200">
          {refreshMessage}
        </p>
      ) : null}
      <div className="grid gap-3">
        {guilds.length ? guilds.map((guild) => (
          <button key={guild.guild_id} type="button" onClick={() => setSelectedGuild(guild.guild_id)} className={`flex items-center gap-4 rounded-lg border p-4 text-left transition ${selectedGuild === guild.guild_id ? "border-violet-300/50 bg-violet-400/12" : "border-white/10 bg-white/[0.03]"}`}>
            {guild.icon_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={guild.icon_url} alt="" className="h-12 w-12 rounded-lg" />
            ) : (
              <span className="grid h-12 w-12 place-items-center rounded-lg bg-violet-500/20 text-lg font-black">{guild.name[0]}</span>
            )}
            <span className="flex-1">
              <span className="block font-black text-white">{guild.name}</span>
              <span className="mt-1 block text-sm text-zinc-400">This Discord server can be linked to DZN Network.</span>
              <span className="mt-2 flex flex-wrap gap-2">
                <span className="rounded-md border border-violet-300/25 bg-violet-400/10 px-2 py-1 text-[10px] font-black uppercase text-violet-100">
                  {guild.owner ? "Owner" : "Administrator"}
                </span>
                <span className="rounded-md border border-emerald-300/25 bg-emerald-400/10 px-2 py-1 text-[10px] font-black uppercase text-emerald-100">
                  Ready to link
                </span>
              </span>
            </span>
          </button>
        )) : (
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-5">
            <p className="text-sm font-black uppercase text-white">No manageable Discord servers found.</p>
            <p className="mt-2 text-sm leading-6 text-zinc-300">
              You need to own the server or have Administrator permission. If you just created a server, click Refresh Discord Servers. If it still does not appear, log out and log back in.
            </p>
          </div>
        )}
      </div>
      <WizardButton disabled={!selectedGuild} onClick={onNext}>Continue</WizardButton>
    </Step>
  );
}

function BotInstallStep({
  guild,
  status,
  checking,
  message,
  onCheck,
  onNext,
}: {
  guild?: DiscordGuild;
  status: DiscordBotStatusResponse | null;
  checking: boolean;
  message: string;
  onCheck: () => Promise<DiscordBotStatusResponse | null>;
  onNext: () => void;
}) {
  const botInstalled = Boolean(status?.bot_connected && status.channels_available);
  const postableCount = status?.postable_channels_count ?? 0;
  const inviteUrl = status?.invite_url ?? `https://discord.com/oauth2/authorize?permissions=${DZN_BOT_INSTALL_PERMISSIONS}&scope=bot%20applications.commands`;

  return (
    <Step
      title="Add DZN Bot"
      icon={Bot}
      description="Install the DZN bot in the Discord server selected during setup."
    >
      <div className="rounded-xl border border-cyan-300/15 bg-cyan-400/8 p-4">
        <p className="text-sm font-black uppercase text-cyan-100">Discord automation requires the bot</p>
        <p className="mt-2 text-sm leading-6 text-zinc-300">
          Connecting a Discord server lets DZN know which server you own. Installing the DZN bot lets DZN read channels, post embeds, edit updates, and run automation.
        </p>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className={`rounded-lg border p-4 ${botInstalled ? "border-emerald-300/25 bg-emerald-400/10" : "border-amber-300/25 bg-amber-400/10"}`}>
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/10 bg-black/24">
              {botInstalled ? <CheckCircle2 className="h-5 w-5 text-emerald-100" /> : <AlertTriangle className="h-5 w-5 text-amber-100" />}
            </span>
            <div>
              <p className="text-sm font-black uppercase text-white">{botInstalled ? "DZN Bot installed" : "DZN Bot not verified yet"}</p>
              <p className="mt-2 text-sm leading-6 text-zinc-200">
                {botInstalled
                  ? `DZN found ${status?.channels_fetched_count ?? 0} channels in ${guild?.name ?? "this Discord server"} and ${postableCount} can be used for posting.`
                  : "DZN Bot is not installed in this Discord server yet. Add the bot to enable auto-posts, channel discovery, slash commands, and Discord automation."}
              </p>
              {message ? <p className="mt-3 text-sm font-bold leading-6 text-zinc-200">{message}</p> : null}
              {status?.error_code ? (
                <p className="mt-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs font-black uppercase text-amber-100">
                  {status.error_code}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-white/10 bg-black/24 p-4">
          <p className="text-xs font-black uppercase text-zinc-400">Selected Discord Server</p>
          <p className="mt-2 text-lg font-black text-white">{guild?.name ?? "No server selected"}</p>
          <div className="mt-4 grid gap-2 text-xs font-bold text-zinc-300">
            <p>Bot token configured: {status?.bot_token_configured ? "Yes" : status ? "No" : "Checking"}</p>
            <p>Bot connected: {status?.bot_connected ? "Yes" : "No"}</p>
            <p>Channels discovered: {status?.channels_fetched_count ?? 0}</p>
            <p>Postable channels: {postableCount}</p>
          </div>
        </div>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <a
          href={inviteUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-violet-300/35 bg-violet-500 px-5 py-3 text-xs font-black uppercase text-white transition hover:bg-violet-400"
        >
          Add / Reconnect DZN Bot <ExternalLink className="h-4 w-4" />
        </a>
        <button
          type="button"
          disabled={checking}
          onClick={() => void onCheck()}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-300/30 bg-cyan-400/12 px-5 py-3 text-xs font-black uppercase text-cyan-50 transition hover:border-cyan-300/55 hover:bg-cyan-400/20 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} />
          {checking ? "Checking..." : "Verify Bot Connection"}
        </button>
      </div>

      {!botInstalled ? (
        <p className="mt-4 rounded-lg border border-amber-300/20 bg-amber-400/10 px-4 py-3 text-sm font-bold leading-6 text-amber-50">
          Add the bot, return to this page, then click Verify Bot Connection. The invite requests only View Channels, Send Messages, Embed Links, and Read Message History.
        </p>
      ) : null}

      <WizardButton disabled={!botInstalled} onClick={onNext}>Continue</WizardButton>
    </Step>
  );
}

function TypeStep({
  serverType,
  setServerType,
  serverCategory,
  setServerCategory,
  selectedTags,
  toggleTag,
  publicListing,
  setPublicListing,
  onNext,
}: {
  serverType: string;
  setServerType: (value: string) => void;
  serverCategory: string;
  setServerCategory: (value: string) => void;
  selectedTags: string[];
  toggleTag: (tag: string) => void;
  publicListing: PublicListingForm;
  setPublicListing: (value: PublicListingForm | ((current: PublicListingForm) => PublicListingForm)) => void;
  onNext: () => void;
}) {
  const updateListingField = (field: keyof PublicListingForm, value: string) => {
    setPublicListing((current) => ({ ...current, [field]: value }));
  };

  return (
    <Step title="Server Type & Categories" icon={Tags} description="Choose the primary mode and up to five tags that describe your server.">
      <div className="grid gap-3 sm:grid-cols-4">
        {serverTypes.map((type) => (
          <button key={type} type="button" onClick={() => setServerType(type)} className={`rounded-lg border p-4 text-sm font-black uppercase transition ${serverType === type ? "border-violet-300/50 bg-violet-500/20 text-white" : "border-white/10 bg-white/[0.03] text-zinc-300"}`}>
            {type}
          </button>
        ))}
      </div>
      <div className="mt-6 rounded-xl border border-amber-300/20 bg-amber-400/10 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-100">Server Category</p>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-zinc-300">
              Required for DZN Events and matchmaking. Same-category rules keep Deathmatch, PvP, PvE, Roleplay, Hardcore, and other event brackets separated.
            </p>
          </div>
          <span className="rounded-md border border-amber-300/25 bg-amber-300/10 px-2 py-1 text-[10px] font-black uppercase text-amber-100">
            Events Ready
          </span>
        </div>
        <label className="mt-4 block">
          <span className="text-[10px] font-black uppercase tracking-[0.12em] text-zinc-400">Canonical Category</span>
          <select
            value={serverCategory}
            onChange={(event) => setServerCategory(event.target.value)}
            className="mt-2 h-11 w-full rounded-lg border border-white/10 bg-black/28 px-3 text-sm font-bold text-white outline-none transition focus:border-amber-300/45 focus:bg-amber-300/[0.04]"
          >
            <option value="" className="bg-zinc-950 text-white">Choose category</option>
            {SERVER_CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value} className="bg-zinc-950 text-white">{option.label}</option>
            ))}
          </select>
        </label>
        {!serverCategory ? (
          <p className="mt-3 text-xs font-bold leading-5 text-amber-100">
            You can finish setup without this, but the dashboard will keep reminding you until a category is set.
          </p>
        ) : null}
      </div>
      <div className="mt-6 rounded-xl border border-violet-300/20 bg-[radial-gradient(circle_at_20%_0%,rgba(139,92,246,0.18),transparent_34%),rgba(5,10,24,0.68)] p-4 shadow-[0_0_36px_rgba(139,92,246,0.12)]">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-violet-100">Public Server Listing</p>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-zinc-400">
              This information appears on your public server page so players can decide if they want to join your community.
            </p>
          </div>
          <span className="rounded-md border border-cyan-300/20 bg-cyan-400/10 px-2 py-1 text-[10px] font-black uppercase text-cyan-100">
            Optional
          </span>
        </div>
        <div className="mt-4 grid gap-4">
          <ListingTextInput
            label="Server Tagline / Short Description"
            maxLength={160}
            value={publicListing.public_short_description}
            onChange={(value) => updateListingField("public_short_description", value)}
            placeholder="High-action PvP server with events, traders, factions, and weekend raids."
          />
          <ListingTextarea
            label="Full Server Description"
            maxLength={1500}
            rows={5}
            value={publicListing.public_description}
            onChange={(value) => updateListingField("public_description", value)}
            placeholder="Tell players what makes your server worth joining. Mention events, raid rules, economy, factions, traders, loot style, wipe schedule, and community vibe."
          />
          <div className="grid gap-4 md:grid-cols-2">
            <ListingTextInput
              label="Discord Invite Link"
              maxLength={200}
              value={publicListing.public_discord_invite}
              onChange={(value) => updateListingField("public_discord_invite", value)}
              placeholder="https://discord.gg/yourinvite"
            />
            <ListingTextInput
              label="Website / Rules Link (optional)"
              maxLength={300}
              value={publicListing.public_website_url}
              onChange={(value) => updateListingField("public_website_url", value)}
              placeholder="https://your-server-rules.com"
            />
          </div>
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_260px]">
            <ListingTextarea
              label="Server Rules / Notes (optional)"
              maxLength={1000}
              rows={4}
              value={publicListing.public_rules}
              onChange={(value) => updateListingField("public_rules", value)}
              placeholder="Raid weekends Friday-Sunday. No cheating/exploits. Respect event rules."
            />
            <div className="grid gap-4 content-start">
              <ListingTextInput
                label="Language (optional)"
                maxLength={40}
                value={publicListing.public_language}
                onChange={(value) => updateListingField("public_language", value)}
                placeholder="English"
              />
              <ListingTextInput
                label="Region (optional)"
                maxLength={80}
                value={publicListing.public_region_label}
                onChange={(value) => updateListingField("public_region_label", value)}
                placeholder="UK / EU"
              />
            </div>
          </div>
        </div>
      </div>
      <p className="mt-6 text-xs font-black uppercase text-zinc-500">{selectedTags.length}/5 optional tags selected</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {tags.map((tag) => (
          <button key={tag} type="button" onClick={() => toggleTag(tag)} className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${selectedTags.includes(tag) ? "border-cyan-300/40 bg-cyan-300/12 text-cyan-100" : "border-white/10 bg-white/[0.03] text-zinc-400"}`}>
            {tag}
          </button>
        ))}
      </div>
      <WizardButton onClick={onNext}>Continue</WizardButton>
    </Step>
  );
}

function ListingTextInput({ label, value, maxLength, placeholder, onChange }: { label: string; value: string; maxLength: number; placeholder: string; onChange: (value: string) => void }) {
  return (
    <label className="block">
      <span className="flex items-center justify-between gap-3 text-[10px] font-black uppercase tracking-[0.12em] text-zinc-400">
        {label}
        <span className={value.length > maxLength ? "text-red-200" : "text-zinc-500"}>{value.length} / {maxLength}</span>
      </span>
      <input
        value={value}
        maxLength={maxLength + 40}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="mt-2 h-11 w-full rounded-lg border border-white/10 bg-black/28 px-3 text-sm font-bold text-white outline-none transition placeholder:text-zinc-600 focus:border-cyan-300/45 focus:bg-cyan-300/[0.04]"
      />
      {value.length > maxLength ? <span className="mt-1 block text-xs font-bold text-red-200">Keep this field under {maxLength} characters.</span> : null}
    </label>
  );
}

function ListingTextarea({ label, value, maxLength, placeholder, rows, onChange }: { label: string; value: string; maxLength: number; placeholder: string; rows: number; onChange: (value: string) => void }) {
  return (
    <label className="block">
      <span className="flex items-center justify-between gap-3 text-[10px] font-black uppercase tracking-[0.12em] text-zinc-400">
        {label}
        <span className={value.length > maxLength ? "text-red-200" : "text-zinc-500"}>{value.length} / {maxLength}</span>
      </span>
      <textarea
        value={value}
        rows={rows}
        maxLength={maxLength + 100}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="mt-2 w-full resize-y rounded-lg border border-white/10 bg-black/28 px-3 py-3 text-sm font-bold leading-6 text-white outline-none transition placeholder:text-zinc-600 focus:border-violet-300/45 focus:bg-violet-300/[0.04]"
      />
      {value.length > maxLength ? <span className="mt-1 block text-xs font-bold text-red-200">Keep this field under {maxLength} characters.</span> : null}
    </label>
  );
}

function TokenStep({
  tokenInput,
  setTokenInput,
  serviceIdInput,
  setServiceIdInput,
  webInterfaceUrl,
  setWebInterfaceUrl,
  detectedServiceId,
  tokenValid,
  busy,
  onValidateServiceId,
  onFindServices,
}: {
  tokenInput: string;
  setTokenInput: (value: string) => void;
  serviceIdInput: string;
  setServiceIdInput: (value: string) => void;
  webInterfaceUrl: string;
  setWebInterfaceUrl: (value: string) => void;
  detectedServiceId: string;
  tokenValid: boolean;
  busy: boolean;
  onValidateServiceId: () => void;
  onFindServices: () => void;
}) {
  const [showToken, setShowToken] = useState(false);
  const [showServiceGuide, setShowServiceGuide] = useState(false);
  const [showPermissionGuide, setShowPermissionGuide] = useState(false);
  const directMethodReady = Boolean(tokenInput.trim() && serviceIdInput.trim());

  return (
    <Step
      title="Connect Your Nitrado Server"
      icon={KeyRound}
      description="PlayStation servers can connect now. PC support is coming soon. DZN uses your Nitrado Long-Life Token and Service ID to verify ownership and read DayZ server logs."
    >
      <div className="mb-5 rounded-lg border border-amber-300/25 bg-amber-300/[0.06] p-4 text-sm text-amber-100">
        <p className="font-bold">Xbox tracking is in testing. New links are paused.</p>
        <p className="mt-1">This applies to Xbox only. Unless you’re in the Xbox pilot, wait for Xbox support before creating a token. Approved testers can use Method A.</p>
      </div>
      <div className="grid gap-5 xl:grid-cols-[1fr_330px]">
        <div className="space-y-5">
          <GuideSection title="1. Create Your Nitrado Token">
            <div className="flex flex-col gap-3 sm:flex-row">
              <a
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-violet-500 px-4 text-xs font-black uppercase text-white shadow-[0_0_24px_rgba(139,92,246,0.35)] transition hover:bg-violet-400"
                href="https://server.nitrado.net/eng/developer/tokens"
                rel="noreferrer"
                target="_blank"
              >
                Open Nitrado Token Page
                <ExternalLink className="h-4 w-4" />
              </a>
              <a
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 text-xs font-black uppercase text-zinc-200 transition hover:border-violet-300/30"
                href="https://server.nitrado.net/eng/services"
                rel="noreferrer"
                target="_blank"
              >
                Open My Nitrado Services
                <ExternalLink className="h-4 w-4" />
              </a>
            </div>
            <p className="mt-3 text-sm text-zinc-400">
              If the button does not open the correct page, log in to Nitrado and go to: Account - Developer Portal - Long-Life Tokens.
            </p>
            <div className="mt-4 grid gap-3 lg:grid-cols-[1fr_280px]">
              <MiniChecklist
                items={[
                  "Description: DZN Network Access",
                  "Enable only: service",
                  "Click Create",
                  "Copy the token once it appears",
                ]}
              />
              <NitradoTokenMockup />
            </div>
          </GuideSection>

          <GuideSection title="2. Use Only The Required Permission">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-emerald-300/20 bg-emerald-400/10 p-4">
                <p className="text-xs font-black uppercase text-emerald-100">Required</p>
                <p className="mt-3 flex items-center gap-2 text-sm font-black text-white"><Check className="h-4 w-4 text-emerald-200" />service</p>
              </div>
              <div className="rounded-lg border border-red-300/20 bg-red-400/8 p-4">
                <p className="text-xs font-black uppercase text-red-100">Not required</p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold text-red-100/80">
                  {["rootserver", "ssh_keys", "user_edit", "service_order", "user_info"].map((permission) => (
                    <span key={permission} className="inline-flex items-center gap-1 rounded-md border border-red-300/20 px-2 py-1"><X className="h-3 w-3" />{permission}</span>
                  ))}
                </div>
              </div>
            </div>
            <p className="mt-3 text-sm text-zinc-400">
              DZN only needs the service permission to verify your DayZ server and read server information/logs. rootserver, ssh_keys, user_edit, service_order and user_info are not required unless DZN explicitly adds a later feature that needs them.
            </p>
            <p className="mt-2 text-sm text-zinc-400">
              The same Nitrado long-life token can be reused for multiple services under the same Nitrado account, but each server needs its own Service ID saved and validated.
            </p>
          </GuideSection>

          <GuideSection title="3. Choose One Setup Method">
            <div className="rounded-lg border border-cyan-300/20 bg-cyan-400/10 px-4 py-3 text-sm font-bold leading-6 text-cyan-50">
              Use either Method A or Method B. You do not need both. If you already know your Service ID, Method A is the fastest path.
            </div>
            <div className="grid gap-4">
              <div className="rounded-lg border border-emerald-300/20 bg-emerald-400/8 p-4">
                <p className="text-xs font-black uppercase text-emerald-100">Method A - Paste token + Service ID</p>
                <p className="mt-2 text-sm leading-6 text-zinc-300">
                  Preferred when you already know the Service ID. DZN validates that token against this specific server and re-saves it encrypted with the current TOKEN_ENCRYPTION_KEY.
                </p>
              </div>
              <div>
                <label className="text-xs font-black uppercase text-zinc-500" htmlFor="nitrado-token">Nitrado API Token</label>
                <div className="mt-2 flex h-12 items-center rounded-lg border border-white/10 bg-black/30 focus-within:border-violet-300/60">
                  <input
                    id="nitrado-token"
                    value={tokenInput}
                    onChange={(event) => setTokenInput(event.target.value)}
                    type={showToken ? "text" : "password"}
                    autoComplete="off"
                    placeholder="Paste your Nitrado Long-Life Token"
                    className="h-full min-w-0 flex-1 bg-transparent px-4 text-sm text-white outline-none placeholder:text-zinc-600"
                  />
                  <button
                    aria-label={showToken ? "Hide token" : "Show token"}
                    className="grid h-12 w-12 place-items-center text-zinc-400 transition hover:text-violet-100"
                    onClick={() => setShowToken((value) => !value)}
                    type="button"
                  >
                    {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-2 text-sm font-bold text-orange-100/90">
                  Never share this token publicly. DZN encrypts it and never shows it again.
                </p>
              </div>

              <div>
                <label className="text-xs font-black uppercase text-zinc-500" htmlFor="nitrado-service-id">Nitrado Service ID</label>
                <input
                  id="nitrado-service-id"
                  value={serviceIdInput}
                  onChange={(event) => setServiceIdInput(event.target.value.replace(/\D/g, ""))}
                  inputMode="numeric"
                  placeholder="Example: 18765761"
                  className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-black/30 px-4 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-violet-300/60"
                />
                <p className="mt-2 text-sm text-zinc-400">Find this number in your Nitrado Web Interface URL.</p>
                <p className="mt-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-bold text-zinc-300">
                  webinterface.nitrado.net/18765761/wi/gameserver - Service ID = 18765761
                </p>
              </div>

              <div className={`rounded-lg border p-4 transition ${directMethodReady ? "border-white/10 bg-white/[0.02] opacity-60" : "border-violet-300/15 bg-violet-400/8"}`}>
                <p className="text-xs font-black uppercase text-violet-100">Method B - Paste Web Interface URL / Find My Services</p>
                <p className="mt-2 text-sm leading-6 text-zinc-300">
                  Use this only if you do not know the Service ID. Pasting the Nitrado Web Interface URL extracts the Service ID, or DZN can list services available to the token.
                </p>
                <label className="text-xs font-black uppercase text-zinc-500" htmlFor="nitrado-web-url">Paste Nitrado Web Interface URL</label>
                <input
                  id="nitrado-web-url"
                  value={webInterfaceUrl}
                  onChange={(event) => setWebInterfaceUrl(event.target.value)}
                  placeholder="https://webinterface.nitrado.net/18765761/wi/gameserver/..."
                  className="mt-2 h-12 w-full rounded-lg border border-white/10 bg-black/30 px-4 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-violet-300/60"
                />
                {detectedServiceId ? (
                  <p className="mt-2 text-sm font-black text-emerald-100">Detected Service ID: {detectedServiceId}</p>
                ) : null}
                {directMethodReady ? (
                  <p className="mt-2 text-xs font-bold uppercase tracking-[0.12em] text-zinc-500">
                    Token + Service ID is filled. You can skip this method.
                  </p>
                ) : null}
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-3 lg:flex-row">
              <button
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-violet-500 px-5 text-xs font-black uppercase text-white shadow-[0_0_28px_rgba(139,92,246,0.42)] transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
                disabled={!tokenInput || !serviceIdInput || busy}
                onClick={onValidateServiceId}
                type="button"
              >
                {busy ? "Validating" : tokenValid ? "Validated" : "Validate Token + Service ID"}
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-5 text-xs font-black uppercase text-zinc-100 transition hover:border-violet-300/30 disabled:cursor-not-allowed disabled:opacity-45"
                disabled={!tokenInput || busy}
                onClick={onFindServices}
                type="button"
              >
                <Search className="h-4 w-4" />
                Find My Services Instead
              </button>
            </div>
          </GuideSection>
        </div>

        <aside className="space-y-4">
          <HelpPanel
            onOpenPermissions={() => setShowPermissionGuide((value) => !value)}
            onOpenServiceGuide={() => setShowServiceGuide((value) => !value)}
          />
          {showServiceGuide ? <ServiceIdGuide /> : null}
          {showPermissionGuide ? <PermissionGuide /> : null}
          <TrustCard />
        </aside>
      </div>
    </Step>
  );
}

function ConfirmedServiceStep({ service, onNext }: { service: NitradoService; onNext: () => void }) {
  return (
    <Step title="Confirm Nitrado Server" icon={Server} description="DZN verified that your token can access this DayZ service. Continue when the details look right.">
      <ServerFoundCard service={service} />
      <button
        className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-violet-500 px-5 text-xs font-black uppercase text-white shadow-[0_0_28px_rgba(139,92,246,0.42)] transition hover:bg-violet-400"
        onClick={onNext}
        type="button"
      >
        Continue to Log Check
        <ChevronRight className="h-4 w-4" />
      </button>
    </Step>
  );
}

function GuideSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-white/10 bg-black/24 p-4">
      <h3 className="text-sm font-black uppercase text-white">{title}</h3>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function MiniChecklist({ items }: { items: string[] }) {
  return (
    <div className="grid gap-2">
      {items.map((item) => (
        <div key={item} className="flex items-center gap-3 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-sm font-bold text-zinc-200">
          <Check className="h-4 w-4 text-emerald-200" />
          {item}
        </div>
      ))}
    </div>
  );
}

function NitradoTokenMockup() {
  const permissions = [
    ["service", true],
    ["rootserver", false],
    ["ssh_keys", false],
    ["user_edit", false],
    ["service_order", false],
    ["user_info", false],
  ] as const;
  return (
    <div className="rounded-lg border border-violet-300/20 bg-[#080a14] p-4 shadow-[0_0_28px_rgba(139,92,246,0.14)]">
      <p className="text-xs font-black uppercase text-violet-200/70">Long-Life Token</p>
      <div className="mt-3 rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm font-bold text-zinc-200">DZN Network Access</div>
      <div className="mt-3 grid gap-2">
        {permissions.map(([permission, checked]) => (
          <div key={permission} className="flex items-center justify-between rounded-md border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-bold text-zinc-300">
            <span>{permission}</span>
            <span className={`grid h-4 w-4 place-items-center rounded-sm border ${checked ? "border-emerald-300 bg-emerald-400/20 text-emerald-100" : "border-zinc-600 text-transparent"}`}>
              <Check className="h-3 w-3" />
            </span>
          </div>
        ))}
      </div>
      <div className="mt-4 rounded-md bg-yellow-400 px-3 py-2 text-center text-xs font-black uppercase text-black">Create</div>
    </div>
  );
}

function HelpPanel({ onOpenServiceGuide, onOpenPermissions }: { onOpenServiceGuide: () => void; onOpenPermissions: () => void }) {
  return (
    <div className="rounded-lg border border-violet-300/15 bg-violet-950/10 p-4">
      <p className="text-xs font-black uppercase text-violet-200/70">Need help?</p>
      <div className="mt-3 grid gap-2">
        <button type="button" onClick={onOpenServiceGuide} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-3 text-left text-sm font-bold text-zinc-100 transition hover:border-violet-300/30">
          View Setup Guide
        </button>
        <a href={DZN_PUBLIC_DISCORD_INVITE_URL} rel="noreferrer" target="_blank" className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-3 text-sm font-bold text-zinc-100 transition hover:border-violet-300/30">
          Join Discord
        </a>
        <a href={DZN_SUPPORT_EMAIL_HREF} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-3 text-sm font-bold text-zinc-100 transition hover:border-violet-300/30">
          Contact Support
        </a>
        <button type="button" onClick={onOpenServiceGuide} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-3 text-left text-sm font-bold text-zinc-100 transition hover:border-violet-300/30">
          Where do I find my Service ID?
        </button>
        <button type="button" onClick={onOpenPermissions} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-3 text-left text-sm font-bold text-zinc-100 transition hover:border-violet-300/30">
          What permissions should I enable?
        </button>
      </div>
    </div>
  );
}

function ServiceIdGuide() {
  return (
    <div className="rounded-lg border border-cyan-300/20 bg-cyan-400/8 p-4">
      <HelpCircle className="h-5 w-5 text-cyan-100" />
      <p className="mt-3 text-sm font-black uppercase text-white">Where do I find my Service ID?</p>
      <ol className="mt-3 space-y-2 text-sm text-zinc-300">
        <li>1. Open your Nitrado Web Interface.</li>
        <li>2. Look at the browser URL.</li>
        <li>3. Copy the number after webinterface.nitrado.net/</li>
        <li>4. Example: webinterface.nitrado.net/18765761/wi/gameserver</li>
      </ol>
      <p className="mt-3 rounded-lg border border-white/10 bg-black/24 px-3 py-2 text-sm font-black text-cyan-100">Service ID = 18765761</p>
    </div>
  );
}

function PermissionGuide() {
  return (
    <div className="rounded-lg border border-emerald-300/20 bg-emerald-400/8 p-4">
      <ShieldCheck className="h-5 w-5 text-emerald-100" />
      <p className="mt-3 text-sm font-black uppercase text-white">What permissions should I enable?</p>
      <p className="mt-2 text-sm text-zinc-300">Enable only service. Leave rootserver, ssh_keys, user_edit, service_order, and user_info disabled.</p>
    </div>
  );
}

function TrustCard() {
  return (
    <div className="rounded-lg border border-white/10 bg-black/24 p-4">
      <LockKeyhole className="h-5 w-5 text-violet-100" />
      <p className="mt-3 text-sm font-black uppercase text-white">We only request what we need</p>
      <p className="mt-2 text-sm text-zinc-400">
        DZN uses your token only to verify your Nitrado DayZ server and read required server/log information. We do not access billing, rootserver systems, SSH keys, or unrelated services.
      </p>
      <div className="mt-3 grid gap-2 text-sm font-bold text-zinc-300">
        {["Token encrypted before storage", "Token never shown again", "No FTP/MySQL passwords displayed", "No billing access", "You can revoke the token in Nitrado anytime"].map((item) => (
          <span key={item} className="flex items-center gap-2"><Check className="h-4 w-4 text-emerald-200" />{item}</span>
        ))}
      </div>
    </div>
  );
}

function ServerFoundCard({ service }: { service: NitradoService }) {
  const rows = [
    ["Server name", service.name],
    ["Service ID", service.id],
    ["Game", service.game || "DayZ"],
    ["Platform", service.platform],
    ["IP address", service.ipAddress],
    ["Player slots", service.playerSlots ? String(service.playerSlots) : undefined],
    ["Status", service.status],
  ].filter(([, value]) => Boolean(value)) as [string, string][];

  return (
    <div className="rounded-lg border border-emerald-300/20 bg-emerald-400/8 p-5">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg border border-emerald-300/20 bg-emerald-400/15 text-emerald-100">
          <Check className="h-5 w-5" />
        </span>
        <div>
          <p className="text-xs font-black uppercase text-emerald-100/80">Nitrado Server Found</p>
          <h3 className="text-xl font-black text-white">{service.name}</h3>
        </div>
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-2">
        {rows.map(([label, value]) => <Summary key={label} label={label} value={value} />)}
      </div>
    </div>
  );
}

function ServiceStep({ services, selectedService, setSelectedService, onNext, busy }: { services: NitradoService[]; selectedService: string; setSelectedService: (value: string) => void; onNext: () => void; busy: boolean }) {
  return (
    <Step title="Select Nitrado Service" icon={Server} description="Only services detected as DayZ game servers are available for selection.">
      <div className="grid gap-3">
        {services.map((service) => (
          <button key={service.id} type="button" onClick={() => setSelectedService(service.id)} className={`rounded-lg border p-4 text-left transition ${selectedService === service.id ? "border-violet-300/50 bg-violet-400/12" : "border-white/10 bg-white/[0.03]"}`}>
            <span className="block font-black text-white">{service.name}</span>
            <span className="mt-1 block text-sm text-zinc-400">{service.game}{service.region ? ` - ${service.region}` : ""}</span>
          </button>
        ))}
      </div>
      <WizardButton disabled={!selectedService || busy} onClick={onNext}>Save and review</WizardButton>
    </Step>
  );
}

function ReviewStep({
  guild,
  service,
  serverType,
  serverCategory,
  tags,
  checks,
  botStatus,
  verificationProgress,
  busy,
  onTest,
  onTestAdmPath,
  onGoLive,
}: {
  guild?: DiscordGuild;
  service?: NitradoService;
  serverType: string;
  serverCategory: string;
  tags: string[];
  checks: OnboardingChecks | null;
  botStatus: DiscordBotStatusResponse | null;
  verificationProgress: VerificationProgress;
  busy: boolean;
  onTest: () => void;
  onTestAdmPath: (path: string) => Promise<void>;
  onGoLive: () => void;
}) {
  const [manualAdmPath, setManualAdmPath] = useState("");
  const setupReview = getSetupReviewState({ guild, service, checks, botStatus, verificationProgress });
  const xboxPilot = /dayzxb|xbox|^xb|^x1\b/i.test([service?.platform, service?.game].join(" "));
  const canGoLive = setupReview.requiredPassed && (!xboxPilot || Boolean(checks?.admLogsFound));
  const categoryLabel = getServerCategoryOption(serverCategory)?.label ?? "Not set";
  return (
    <Step title="Review & Test" icon={ShieldCheck} description="Confirm details and run the owner verification checks before publishing.">
      <div className="grid gap-3 md:grid-cols-2">
        <Summary label="Discord guild" value={guild?.name ?? "Not selected"} />
        <Summary label="Nitrado service" value={service?.name ?? "Not selected"} />
        <Summary label="Server type" value={serverType} />
        <Summary label="Server category" value={categoryLabel} />
        <Summary label="Tags" value={tags.length ? tags.join(", ") : "No optional tags"} />
      </div>
      <SetupResultBanner review={setupReview} busy={busy} progress={verificationProgress} />
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {setupReview.checks.map((check) => (
          <SetupCheckCard key={check.label} check={check} />
        ))}
      </div>
      <div className="mt-5 rounded-xl border border-amber-300/20 bg-amber-400/10 p-4">
        <p className="text-sm font-black uppercase text-amber-100">Required Nitrado Log Settings</p>
        <p className="mt-2 text-sm leading-6 text-zinc-200">
          Open your server in Nitrado and go to Settings &gt; General &gt; Base settings. Check the four options below.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-white/10 bg-black/24 px-3 py-3 text-sm font-bold text-zinc-100">
            Reduce Log Output: <span className="text-amber-100">Disabled</span>
          </div>
          <div className="rounded-lg border border-white/10 bg-black/24 px-3 py-3 text-sm font-bold text-zinc-100">
            Log Playerlist: <span className="text-amber-100">Enabled</span>
          </div>
          <div className="rounded-lg border border-white/10 bg-black/24 px-3 py-3 text-sm font-bold text-zinc-100">
            Admin Log: <span className="text-amber-100">Enabled</span>
          </div>
          <div className="rounded-lg border border-white/10 bg-black/24 px-3 py-3 text-sm font-bold text-zinc-100">
            Server Log: <span className="text-amber-100">Enabled</span>
          </div>
        </div>
        <p className="mt-3 text-xs font-bold leading-5 text-zinc-400">
          Only save and restart your DayZ server if you changed a setting. Check for an .ADM file under Information &gt; Log Files in Nitrado. DZN Dashboard &gt; Sync Health shows import progress; it does not change Nitrado settings.
        </p>
      </div>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <WizardButton disabled={busy || verificationProgress.running} onClick={onTest}>{busy || verificationProgress.running ? "Testing" : "Run test"}</WizardButton>
        <WizardButton disabled={!canGoLive || busy} onClick={onGoLive}>Go live</WizardButton>
      </div>
      {!canGoLive ? (
        <p className="mt-4 rounded-lg border border-white/10 bg-black/24 px-4 py-3 text-sm font-bold leading-6 text-zinc-300">
          Run the test and pass the required Discord server, DZN bot, Nitrado, DayZ service, and metadata checks before publishing. {xboxPilot ? "The Xbox pilot also needs a readable admin log." : "You can publish while the admin log check is pending."}
        </p>
      ) : null}
      <AdvancedDiagnostics
        checks={checks}
        manualAdmPath={manualAdmPath}
        setManualAdmPath={setManualAdmPath}
        busy={busy}
        onTestAdmPath={onTestAdmPath}
      />
    </Step>
  );
}

type FriendlyCheck = {
  label: string;
  message: string;
  status: "passed" | "warning" | "failed" | "pending" | "running";
  required?: boolean;
};

type SetupReviewState = {
  status: "success" | "warning" | "failed" | "pending";
  title: string;
  message: string;
  requiredPassed: boolean;
  checks: FriendlyCheck[];
  attention: FriendlyCheck[];
};

function getAdmSetupEvidence(checks: OnboardingChecks | null) {
  const admBackfill = checks?.admBackfill;
  const newestAdmFile = admBackfill?.newest_available_adm_file ?? checks?.admLog?.newestAdmFileName ?? null;
  const newestReadableAdmFile = admBackfill?.newest_readable_adm_file ?? (checks?.admLog?.sampleReadSucceeded ? checks.admLog.newestAdmFileName : null) ?? null;
  const latestProcessedAdmFile = admBackfill?.latest_processed_adm_file ?? null;
  const admBackfillStatus = String(admBackfill?.status ?? "").toLowerCase();
  const activeBackfillJobs = (admBackfill?.created_jobs ?? []).filter((job) => /queued|running|processing|created|pending|retry/i.test(String(job.status ?? "")));
  const activeAdmBackfillJob = admBackfill?.active_job && /queued|running|processing|created|pending|retry/i.test(String(admBackfill.active_job.status ?? ""))
    ? admBackfill.active_job
    : null;
  const admImportInProgress = Boolean(
    activeAdmBackfillJob
      || activeBackfillJobs.length > 0
      || ["created", "queued", "processing", "in_progress", "scheduled"].some((value) => admBackfillStatus.includes(value)),
  );
  const admDiscovered = Boolean(
    checks?.admLogsFound
      || checks?.admLog?.admFileExists
      || newestAdmFile
      || (admBackfill?.files_found ?? 0) > 0,
  );
  const admReadable = Boolean(
    (checks?.admLogsFound && checks?.admLog?.sampleReadSucceeded)
      || newestReadableAdmFile
      || latestProcessedAdmFile
      || admImportInProgress,
  );
  return { newestAdmFile, newestReadableAdmFile, latestProcessedAdmFile, admImportInProgress, admDiscovered, admReadable };
}

function getSetupReviewState({
  guild,
  service,
  checks,
  botStatus,
  verificationProgress = INITIAL_VERIFICATION_PROGRESS,
}: {
  guild?: DiscordGuild;
  service?: NitradoService;
  checks: OnboardingChecks | null;
  botStatus?: DiscordBotStatusResponse | null;
  verificationProgress?: VerificationProgress;
}): SetupReviewState {
  const { newestAdmFile, newestReadableAdmFile, latestProcessedAdmFile, admImportInProgress, admDiscovered, admReadable } = getAdmSetupEvidence(checks);
  const metadataSynced = checks ? Boolean(checks.metadataSynced) : Boolean(service?.name);
  const selectedGuildId = guild?.guild_id ?? null;
  const freshBotStatus = botStatus?.guild_id && selectedGuildId && botStatus.guild_id === selectedGuildId ? botStatus : null;
  const checksGuildMatches = !checks?.discordBotGuildId || (selectedGuildId !== null && checks.discordBotGuildId === selectedGuildId);
  const hasBotEvidence = Boolean(freshBotStatus || (checks && checksGuildMatches));
  const discordBotConnected = freshBotStatus ? Boolean(freshBotStatus.bot_connected) : checksGuildMatches ? Boolean(checks?.discordBotConnected) : false;
  const discordChannelsAvailable = freshBotStatus ? Boolean(freshBotStatus.channels_available) : checksGuildMatches ? Boolean(checks?.discordChannelsAvailable) : false;
  const discordPostableChannelCount = freshBotStatus?.postable_channels_count ?? (checksGuildMatches ? checks?.discordPostableChannelCount : 0) ?? 0;
  const discordErrorMessage = freshBotStatus?.error_message ?? (checksGuildMatches ? checks?.discordBotErrorMessage : "The selected Discord server changed. Run the bot check again for this guild.") ?? null;
  const discordErrorCode = freshBotStatus?.error_code ?? (checksGuildMatches ? checks?.discordBotErrorCode : "guild_mismatch") ?? null;
  const botTokenReadable = freshBotStatus
    ? Boolean(freshBotStatus.bot_token_configured)
    : checks && checksGuildMatches
      ? discordErrorCode === "missing_bot_token"
        ? false
        : discordBotConnected || discordChannelsAvailable
      : false;
  const checkRows: FriendlyCheck[] = [
    {
      label: "Discord server selected",
      status: guild ? "passed" : "failed",
      message: guild ? "Discord server connected." : "Select a Discord server you own or administer.",
      required: true,
    },
    {
      label: "Bot token readable",
      status: hasBotEvidence ? botTokenReadable ? "passed" : "failed" : "pending",
      message: hasBotEvidence
        ? botTokenReadable
          ? "DISCORD_BOT_TOKEN is configured and DZN can verify the bot."
          : discordErrorMessage ?? "DISCORD_BOT_TOKEN is missing from Cloudflare Pages production. Add/rotate it, redeploy Pages, then click Verify Bot Connection."
        : "Run the test to confirm DZN can read DISCORD_BOT_TOKEN at runtime.",
      required: true,
    },
    {
      label: "DZN bot installed",
      status: hasBotEvidence ? discordBotConnected ? "passed" : "failed" : "pending",
      message: !hasBotEvidence
        ? "Run the test to confirm the DZN bot is installed in the selected Discord server."
        : discordBotConnected
          ? "DZN bot is installed in the selected Discord server."
          : discordErrorMessage ?? "DZN Bot is not installed in this Discord server yet. Add the bot to enable auto-posts, channel discovery, slash commands, and Discord automation.",
      required: true,
    },
    {
      label: "Channels discovered",
      status: hasBotEvidence ? discordChannelsAvailable ? "passed" : "failed" : "pending",
      message: !hasBotEvidence
        ? "Run the test to confirm DZN can fetch Discord channels with the bot."
        : discordChannelsAvailable
          ? `${discordPostableChannelCount} channels can currently be used for DZN posting.`
          : discordErrorMessage ?? "DZN could not fetch channels from the selected Discord server. Reconnect the bot and run the test again.",
      required: true,
    },
    {
      label: "Nitrado token valid",
      status: !checks ? "pending" : checks.tokenValid ? "passed" : "failed",
      message: !checks ? "Run the test to confirm Nitrado access." : checks.tokenValid ? "Nitrado access confirmed." : checks.tokenErrorMessage ?? "Your Nitrado token was rejected. Check the token and try again.",
      required: true,
    },
    {
      label: "Nitrado service connected",
      status: !checks ? (service ? "pending" : "failed") : checks.serviceAccess ? "passed" : "failed",
      message: !checks ? (service ? "Ready to verify selected service." : "Select or validate a Nitrado service first.") : checks.serviceAccess ? "Nitrado service access confirmed." : "No DayZ service was found for that Service ID.",
      required: true,
    },
    {
      label: "DayZ server detected",
      status: !checks ? "pending" : checks.dayzServiceDetected ? "passed" : "failed",
      message: !checks ? "Run the test to confirm this is a DayZ server." : checks.dayzServiceDetected ? "DayZ server found." : "This service does not look like a DayZ server.",
      required: true,
    },
    {
      label: "ADM logs discovered",
      status: !checks ? "pending" : admDiscovered ? "passed" : "warning",
      message: !checks
        ? "Run the test to search for ADM logs."
        : admDiscovered
          ? newestAdmFile
            ? `ADM log files discovered. Newest visible file: ${newestAdmFile}.`
            : "ADM log files discovered."
          : "DZN connected to Nitrado, but could not find ADM log files yet. Restart the server and try again after the next log update.",
    },
    {
      label: "Stats sync",
      status: !checks ? "pending" : admImportInProgress ? "running" : latestProcessedAdmFile ? "passed" : admReadable ? "warning" : admDiscovered ? "warning" : "warning",
      message: !checks
        ? "Stats sync checks run after ADM discovery."
        : admImportInProgress
          ? `Processing newest ADM logs${newestReadableAdmFile ? ` (${newestReadableAdmFile})` : ""}.`
          : latestProcessedAdmFile
            ? `Latest processed ADM file: ${latestProcessedAdmFile}.`
            : admReadable
              ? "Readable ADM activity is available. Stats will appear after the next readable activity import."
          : admDiscovered
            ? "ADM logs found. Stats will appear after the next readable activity import."
            : "PvP stats will begin syncing once ADM logs are discovered and readable.",
    },
    {
      label: "Server metadata synced",
      status: !checks ? "pending" : metadataSynced ? "passed" : "failed",
      message: !checks ? "Run the test to sync server name, slots, and category." : metadataSynced ? "Server name, slots, and category were detected." : "Required server metadata could not be synced from Nitrado.",
      required: true,
    },
    {
      label: "Ready to publish",
      status: !checks ? "pending" : "pending",
      message: !checks ? "Run the test to confirm readiness." : "Waiting for required checks.",
    },
  ];

  const activeStage = verificationProgress.running ? VERIFICATION_STAGES[verificationProgress.activeIndex] : null;
  const rowsWithProgress = checkRows.map((check) => (
    activeStage?.checkLabel === check.label && check.status !== "passed" && check.status !== "failed"
      ? {
          ...check,
          status: "running" as const,
          message: `Checking now: ${activeStage.label}.`,
        }
      : check
  ));

  const requiredPassed = rowsWithProgress.every((check) => !check.required || check.status === "passed");
  const hasFailedRequired = rowsWithProgress.some((check) => check.required && check.status === "failed");
  const hasWarnings = rowsWithProgress.some((check) => check.status === "warning");
  const status = verificationProgress.running || !checks ? "pending" : hasFailedRequired ? "failed" : hasWarnings ? "warning" : "success";
  const readyIndex = rowsWithProgress.findIndex((check) => check.label === "Ready to publish");
  if (readyIndex >= 0) {
    rowsWithProgress[readyIndex] = {
      ...rowsWithProgress[readyIndex],
      status: verificationProgress.running ? rowsWithProgress[readyIndex].status : requiredPassed ? "passed" : status === "failed" ? "failed" : "pending",
      message: verificationProgress.running
        ? rowsWithProgress[readyIndex].message
        : requiredPassed
          ? "Required setup checks passed. You can publish this server."
          : "Complete the required checks before publishing.",
    };
  }

  const attention = rowsWithProgress.filter((check) => check.status === "failed" || check.status === "warning");
  if (status === "success") {
    return {
      status,
      title: "Ready to go live",
      message: "Your server is connected. DZN can detect your DayZ service and will begin syncing stats from ADM logs as data becomes available.",
      requiredPassed,
      checks: rowsWithProgress,
      attention,
    };
  }
  if (status === "warning") {
    return {
      status,
      title: "Almost ready",
      message: "Your server was found, but some optional sync checks are still waiting for Nitrado log activity.",
      requiredPassed,
      checks: rowsWithProgress,
      attention,
    };
  }
  if (status === "failed") {
    return {
      status,
      title: "Setup needs attention",
      message: "We could not complete verification. Fix the issue below and run the test again.",
      requiredPassed,
      checks: rowsWithProgress,
      attention,
    };
  }
  return {
    status,
    title: "Run verification",
    message: "Run the test to confirm Discord, Nitrado, DayZ service, metadata, and ADM readiness.",
    requiredPassed,
    checks: rowsWithProgress,
    attention,
  };
}

function SetupResultBanner({ review, busy, progress }: { review: SetupReviewState; busy: boolean; progress: VerificationProgress }) {
  const tone = review.status === "success" ? "emerald" : review.status === "failed" ? "red" : review.status === "warning" ? "orange" : "violet";
  const className = {
    emerald: "border-emerald-300/25 bg-emerald-400/10 text-emerald-50",
    red: "border-red-300/25 bg-red-400/10 text-red-50",
    orange: "border-orange-300/25 bg-orange-400/10 text-orange-50",
    violet: "border-violet-300/20 bg-violet-400/10 text-violet-50",
  }[tone];
  const phase = progress.activeIndex < 4 ? setupActivity.discord : setupActivity.logs;
  return (
    <div className={`mt-5 rounded-lg border p-4 ${className}`}>
      <div className="flex items-start gap-3">
        {progress.running ? <Loader2 className="mt-1 h-5 w-5 shrink-0 animate-spin" /> : review.status === "failed" ? <AlertTriangle className="mt-1 h-5 w-5 shrink-0" /> : review.status === "success" ? <CheckCircle2 className="mt-1 h-5 w-5 shrink-0" /> : <ShieldCheck className="mt-1 h-5 w-5 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p className="text-xs font-black uppercase opacity-75">{busy ? "Verification running" : review.title}</p>
          <p className="mt-1 text-sm font-bold leading-6 text-white">{busy ? "Running setup checks..." : review.message}</p>
          {progress.running ? (
            <div className="mt-4 text-sm">
              <p className="font-bold">Current step: {phase[0]}</p>
              <p className="mt-1">{phase[1]}</p>
            </div>
          ) : progress.lastCheckedAt ? (
            <p className="mt-3 text-xs font-bold uppercase tracking-[0.12em] opacity-70">
              Last checked at {formatCheckedAt(progress.lastCheckedAt)}
            </p>
          ) : null}
          {review.attention.length && review.status !== "pending" ? (
            <ul className="mt-3 space-y-1 text-sm leading-6">
              {review.attention.slice(0, 3).map((item) => (
                <li key={item.label}>- {item.message}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SetupCheckCard({ check }: { check: FriendlyCheck }) {
  const Icon = check.status === "passed" ? CheckCircle2 : check.status === "failed" ? X : check.status === "warning" ? AlertTriangle : check.status === "running" ? Loader2 : ShieldCheck;
  return (
    <div className={`rounded-lg border p-4 ${setupStatusClass(check.status)}`}>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-current/20 bg-black/20">
          <Icon className={`h-5 w-5 ${check.status === "running" ? "animate-spin" : ""}`} />
        </span>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-black uppercase text-white">{check.label}</p>
            <span className="rounded-md border border-current/20 bg-black/20 px-2 py-1 text-[10px] font-black uppercase">
              {statusLabel(check.status)}
            </span>
          </div>
          <p className="mt-2 text-sm leading-6 opacity-85">{check.message}</p>
        </div>
      </div>
    </div>
  );
}

function setupStatusClass(status: FriendlyCheck["status"]) {
  if (status === "passed") return "border-emerald-300/25 bg-emerald-400/10 text-emerald-100";
  if (status === "failed") return "border-red-300/25 bg-red-400/10 text-red-100";
  if (status === "warning") return "border-orange-300/25 bg-orange-400/10 text-orange-100";
  if (status === "running") return "border-cyan-300/25 bg-cyan-400/10 text-cyan-100";
  return "border-white/10 bg-white/[0.04] text-zinc-300";
}

function statusLabel(status: FriendlyCheck["status"]) {
  if (status === "passed") return "Passed";
  if (status === "failed") return "Failed";
  if (status === "warning") return "Warning";
  if (status === "running") return "Running";
  return "Pending";
}

function formatInternalStatusLabel(value: string | null | undefined) {
  return String(value ?? "Waiting")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function AdvancedDiagnostics({
  checks,
  manualAdmPath,
  setManualAdmPath,
  busy,
  onTestAdmPath,
}: {
  checks: OnboardingChecks | null;
  manualAdmPath: string;
  setManualAdmPath: (value: string) => void;
  busy: boolean;
  onTestAdmPath: (path: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const admLog = checks?.admLog;
  const admBackfill = checks?.admBackfill;
  return (
    <div className="mt-6 rounded-lg border border-violet-300/15 bg-violet-950/10 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-black uppercase text-violet-100">Advanced diagnostics</p>
          <p className="mt-1 text-sm text-zinc-400">Technical diagnostics for support only.</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="inline-flex items-center justify-center rounded-lg border border-violet-300/25 bg-violet-400/10 px-4 py-2 text-xs font-black uppercase text-violet-50 transition hover:border-violet-300/45"
        >
          {open ? "Hide technical details" : "Show technical details"}
        </button>
      </div>
      {open ? (
        <div className="mt-4 max-h-[360px] overflow-auto rounded-lg border border-white/10 bg-black/30 p-4">
          <div>
            <label className="text-xs font-black uppercase text-zinc-500" htmlFor="manual-adm-path">
              Manual ADM log path
            </label>
            <div className="mt-2 flex flex-col gap-3 lg:flex-row">
              <input
                id="manual-adm-path"
                value={manualAdmPath}
                onChange={(event) => setManualAdmPath(event.target.value)}
                placeholder="dayzps/config/DayZServer_PS4_x64_2026-05-14_12-01-39.ADM"
                className="h-12 flex-1 rounded-lg border border-white/10 bg-black/30 px-4 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-violet-300/60"
              />
              <button
                type="button"
                disabled={busy || !manualAdmPath.trim()}
                onClick={() => onTestAdmPath(manualAdmPath)}
                className="h-12 rounded-lg bg-violet-500 px-5 text-xs font-black uppercase text-white shadow-[0_0_24px_rgba(139,92,246,0.35)] transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Test ADM Path
              </button>
            </div>
          </div>
          {admLog ? (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <Summary label="Newest ADM file" value={redactDiagnosticValue(admLog.newestAdmFileName ?? "Not found")} />
              <Summary label="ADM path found" value={redactDiagnosticValue(admLog.admPath ?? "Not found")} />
              <Summary label="Last checked" value={formatCheckedAt(admLog.lastCheckedAt)} />
              <Summary label="Sample read" value={admLog.sampleReadSucceeded ? "Succeeded" : "Waiting for readable ADM data"} />
            </div>
          ) : null}
          {admBackfill ? (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              <Summary label="ADM backfill status" value={formatInternalStatusLabel(admBackfill.status)} />
              <Summary label="Newest available ADM" value={redactDiagnosticValue(admBackfill.newest_available_adm_file ?? "Not found")} />
              <Summary label="Newest readable ADM" value={redactDiagnosticValue(admBackfill.newest_readable_adm_file ?? "Waiting")} />
              <Summary label="Latest processed ADM" value={redactDiagnosticValue(admBackfill.latest_processed_adm_file ?? "Waiting")} />
            </div>
          ) : null}
          {admLog?.debug ? <AdmApiDebugPanel debug={admLog.debug} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function LiveStep({ server, publicationComplete, service, checks, finalError, cleanupWarning, onRetryTest, onBack }: { server: LinkedServer | null; publicationComplete: boolean; service?: NitradoService; checks: OnboardingChecks | null; finalError: string; cleanupWarning: string; onRetryTest: () => void | Promise<void>; onBack: () => void }) {
  const reduceMotion = useReducedMotion();
  const serverName = server?.display_name ?? server?.hostname ?? server?.server_name ?? service?.name ?? "Your DayZ server";
  const publicHref = server?.public_slug ? `/servers/profile?slug=${encodeURIComponent(server.public_slug)}` : "/servers";
  const isFailure = Boolean(finalError || !publicationComplete);
  const { admImportInProgress, latestProcessedAdmFile, admDiscovered, admReadable } = getAdmSetupEvidence(checks);
  const stats = admImportInProgress
    ? { title: "Stats import queued or running", message: "No action needed while DZN processes the logs.", ready: false }
    : latestProcessedAdmFile
      ? { title: "Stats import processed", message: "DZN has processed an admin log. Stats only appear when the log contains supported activity.", ready: true }
      : !checks
        ? { title: "Stats status not confirmed", message: "DZN has not confirmed the log import yet.", ready: false }
        : admReadable
          ? { title: "Waiting for the first stats import", message: "DZN can read the admin log, but has not confirmed an import yet.", ready: false }
          : admDiscovered
            ? { title: "Admin log found but not readable yet", message: "In Nitrado, check that the .ADM file for this server opens under Information > Log Files.", ready: false }
            : { title: "Waiting for the first admin log", message: "In Nitrado, check that Admin Log is enabled under Settings > General, then look for an .ADM file under Information > Log Files.", ready: false };

  useEffect(() => {
    console.log(isFailure ? "DZN SETUP FAILURE STATE LOADED" : "DZN SETUP SUCCESS CELEBRATION LOADED");
  }, [isFailure]);

  if (isFailure) {
    const attention = getSetupReviewState({ service, checks }).attention[0];
    return <SetupFailureState reason={finalError || attention?.message || "We could not complete your server setup yet."} onRetryTest={onRetryTest} onBack={onBack} />;
  }

  return (
    <div className="relative overflow-hidden rounded-lg">
      {!reduceMotion ? <CelebrationField /> : null}
      <div className="relative z-10 glass-surface animated-border overflow-hidden rounded-lg p-6 text-center sm:p-8">
        <div className="relative z-10">
          <motion.div
            initial={reduceMotion ? false : { scale: 0.75, opacity: 0 }}
            animate={reduceMotion ? undefined : { scale: [0.75, 1.12, 1], opacity: 1 }}
            transition={{ duration: 0.72, ease: "easeOut" }}
            className="mx-auto grid h-20 w-20 place-items-center rounded-lg border border-emerald-300/35 bg-emerald-400/15 text-emerald-100 shadow-[0_0_46px_rgba(52,211,153,0.45)]"
          >
            <CheckCircle2 className="h-11 w-11" />
          </motion.div>
          <motion.h2
            initial={reduceMotion ? false : { opacity: 0, y: 14 }}
            animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.12 }}
            className="mt-7 bg-gradient-to-r from-white via-emerald-100 to-violet-100 bg-clip-text text-4xl font-black uppercase text-transparent sm:text-5xl"
          >
            Server listed
          </motion.h2>
          <p className="mt-3 text-xl font-black text-white">{serverName}</p>
          <div className="mt-4 flex justify-center">
            <span className="rounded-lg border border-emerald-300/25 bg-emerald-400/10 px-4 py-2 text-xs font-black uppercase text-emerald-100">
              Public listing
            </span>
          </div>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-zinc-300">
            Your server is now listed on DZN Network.
          </p>
          {cleanupWarning ? (
            <p className="mx-auto mt-4 max-w-2xl rounded-lg border border-amber-300/25 bg-amber-400/10 px-4 py-3 text-sm font-bold leading-6 text-amber-50" role="status">
              {cleanupWarning}
            </p>
          ) : null}
          <div className={`mx-auto mt-4 max-w-2xl rounded-lg border px-4 py-3 text-sm leading-6 ${stats.ready ? "border-emerald-300/20 bg-emerald-400/10 text-emerald-50" : "border-amber-300/25 bg-amber-400/10 text-amber-50"}`} role="status">
            <p className="font-bold">{stats.title}</p>
            <p>{stats.message}</p>
            <p className="mt-1">To check progress, open the DZN Dashboard, select {serverName}, then open Sync Health.</p>
          </div>

          <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { title: "Global Rankings", icon: Trophy },
              { title: "Player Profiles", icon: Users },
              { title: "Live Kill Feed", icon: Crosshair },
              { title: "Server Analytics", icon: BarChart3 },
            ].map((item) => (
              <div key={item.title} className="rounded-lg border border-white/10 bg-black/24 p-4 text-left">
                <item.icon className="h-6 w-6 text-violet-200" />
                <p className="mt-3 text-sm font-black uppercase text-white">{item.title}</p>
                <p className="mt-2 text-xs leading-5 text-zinc-500">Available when DZN has imported the relevant activity.</p>
              </div>
            ))}
          </div>

          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link href="/dashboard" className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-violet-500 px-5 text-xs font-black uppercase text-white shadow-[0_0_28px_rgba(139,92,246,0.42)] transition hover:bg-violet-400">
              Open Dashboard
              <ChevronRight className="h-4 w-4" />
            </Link>
            <Link href={publicHref} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-emerald-300/20 bg-emerald-400/10 px-5 text-xs font-black uppercase text-emerald-50 transition hover:border-emerald-300/40">
              View Public Page
            </Link>
            <Link href="/servers" className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-5 text-xs font-black uppercase text-zinc-100 transition hover:border-violet-300/35 hover:text-white">
              View Network
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

function SetupFailureState({ reason, onRetryTest, onBack }: { reason: string; onRetryTest: () => void | Promise<void>; onBack: () => void }) {
  return (
    <div className="relative overflow-hidden rounded-lg">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_18%,rgba(248,113,113,0.18),transparent_28%),radial-gradient(circle_at_80%_70%,rgba(251,191,36,0.12),transparent_24%)]" />
      <div className="relative z-10 glass-surface animated-border rounded-lg border-red-300/20 p-6 text-center sm:p-8">
        <motion.div
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: [0.9, 1.05, 1], opacity: 1 }}
          transition={{ duration: 0.55, ease: "easeOut" }}
          className="mx-auto grid h-20 w-20 place-items-center rounded-lg border border-orange-300/35 bg-orange-400/15 text-orange-100 shadow-[0_0_42px_rgba(251,146,60,0.32)]"
        >
          <AlertTriangle className="h-11 w-11" />
        </motion.div>
        <h2 className="mt-7 text-4xl font-black uppercase text-white sm:text-5xl">Setup Needs Attention</h2>
        <p className="mt-3 text-lg font-bold text-zinc-300">We could not complete your server setup yet.</p>
        <div className="mx-auto mt-6 max-w-2xl rounded-lg border border-orange-300/20 bg-orange-400/10 p-4 text-left">
          <p className="text-xs font-black uppercase text-orange-100/80">What happened</p>
          <p className="mt-2 text-sm font-bold leading-6 text-orange-50">{friendlyFailureReason(reason)}</p>
          <p className="mt-4 text-xs font-black uppercase text-zinc-400">Next steps</p>
          <ol className="mt-2 space-y-1 text-sm leading-6 text-zinc-300">
            <li>1. Review the failed or warning check on Review & Test.</li>
            <li>2. Wait a few minutes if Nitrado has just restarted or created a new ADM log.</li>
            <li>3. Run the test again after making changes.</li>
          </ol>
        </div>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <button type="button" onClick={onRetryTest} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-violet-500 px-5 text-xs font-black uppercase text-white shadow-[0_0_28px_rgba(139,92,246,0.42)] transition hover:bg-violet-400">
            Run Test Again
            <RefreshCw className="h-4 w-4" />
          </button>
          <button type="button" onClick={onBack} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-5 text-xs font-black uppercase text-zinc-100 transition hover:border-violet-300/35 hover:text-white">
            Back to Review & Test
          </button>
          <a href={DZN_SUPPORT_EMAIL_HREF} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-orange-300/20 bg-orange-400/10 px-5 text-xs font-black uppercase text-orange-50 transition hover:border-orange-300/40">
            Contact Support
          </a>
        </div>
      </div>
    </div>
  );
}

function Step({ title, description, icon: Icon, children }: { title: string; description: string; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <div>
      <span className="grid h-12 w-12 place-items-center rounded-lg border border-violet-300/25 bg-violet-400/10 text-violet-100">
        <Icon className="h-6 w-6" />
      </span>
      <h2 className="mt-5 text-3xl font-black uppercase text-white sm:text-4xl">{title}</h2>
      <p className="mt-3 max-w-2xl text-zinc-300">{description}</p>
      <div className="mt-7">{children}</div>
    </div>
  );
}

function WizardButton({ children, disabled, onClick }: { children: React.ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-violet-500 px-5 text-xs font-black uppercase text-white shadow-[0_0_28px_rgba(139,92,246,0.42)] transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45">
      {children}
      <ChevronRight className="h-4 w-4" />
    </button>
  );
}

function CelebrationField() {
  const confetti = Array.from({ length: 34 }, (_, index) => ({
    id: `confetti-${index}`,
    left: `${8 + ((index * 23) % 84)}%`,
    delay: index * 0.035,
    x: (index % 2 === 0 ? 1 : -1) * (22 + (index % 7) * 10),
    rotate: (index % 2 === 0 ? 1 : -1) * (120 + (index % 8) * 26),
    color: ["bg-violet-300", "bg-emerald-300", "bg-cyan-200", "bg-white", "bg-yellow-200"][index % 5],
  }));
  const particles = Array.from({ length: 18 }, (_, index) => ({
    id: `success-particle-${index}`,
    left: `${12 + ((index * 31) % 78)}%`,
    top: `${32 + ((index * 17) % 38)}%`,
    delay: index * 0.09,
  }));

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <motion.div
        initial={{ opacity: 0, scale: 0.82 }}
        animate={{ opacity: [0, 0.85, 0], scale: [0.82, 1.18, 1.34] }}
        transition={{ duration: 3.6, ease: "easeOut" }}
        className="absolute left-1/2 top-1/2 h-72 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-400/18 blur-3xl"
      />
      {confetti.map((item) => (
        <motion.span
          key={item.id}
          initial={{ opacity: 0, y: 40, x: 0, rotate: 0, scale: 0.8 }}
          animate={{ opacity: [0, 1, 1, 0], y: [-8, -130, -190], x: [0, item.x, item.x * 1.35], rotate: item.rotate, scale: [0.8, 1, 0.92] }}
          transition={{ duration: 3.2, delay: item.delay, ease: "easeOut" }}
          className={`absolute bottom-[16%] h-2 w-5 rounded-sm ${item.color} shadow-[0_0_18px_rgba(255,255,255,0.28)]`}
          style={{ left: item.left }}
        />
      ))}
      {particles.map((item) => (
        <motion.span
          key={item.id}
          initial={{ opacity: 0, y: 18, scale: 0.6 }}
          animate={{ opacity: [0, 0.9, 0], y: [-8, -58], scale: [0.6, 1.1, 0.7] }}
          transition={{ duration: 3.8, delay: item.delay, ease: "easeOut" }}
          className="absolute grid h-8 w-8 place-items-center text-violet-100/70"
          style={{ left: item.left, top: item.top }}
        >
          <Sparkles className="h-4 w-4" />
        </motion.span>
      ))}
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/24 p-4">
      <p className="text-xs font-black uppercase text-zinc-500">{label}</p>
      <p className="mt-2 break-words font-bold text-white">{value}</p>
    </div>
  );
}

function AdmApiDebugPanel({ debug }: { debug: AdmApiDebug }) {
  const methods = debug.methodsTried.slice(0, 80);
  const diagnosticsObject = sanitizeDiagnostics({
    message: debug.message,
    exactManualPath: debug.exactManualPath,
    newestSelectedAdmFile: debug.selectedGameSpecificAdmFile,
    exactSelectedAdmPath: debug.exactSelectedAdmPath,
    apiLogFilePathTested: debug.apiLogFilePathTested,
    gameserverUsernameFound: debug.gameserverUsernameFound,
    gameSpecificLogFilesFound: debug.gameSpecificLogFilesFound,
    gameSpecificLogFilesReturned: debug.gameSpecificLogFilesReturned,
    gameSpecificAdmFilesFound: debug.gameSpecificAdmFilesFound,
    sampleReadStatus: debug.sampleReadStatus,
    sampleReadSucceeded: debug.sampleReadSucceeded,
    pathsChecked: debug.pathsChecked,
    pathVariants: debug.pathVariants,
    listAttempts: debug.listAttempts,
    methodsTried: methods,
  });
  return (
    <div className="mt-5 rounded-lg border border-violet-300/15 bg-violet-950/10 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs font-black uppercase text-violet-200/70">Technical ADM diagnostics</p>
        <span className="text-xs font-bold text-zinc-500">{formatCheckedAt(debug.lastCheckedAt)}</span>
      </div>
      {debug.message ? (
        <p className="mt-3 rounded-lg border border-orange-300/20 bg-orange-400/10 px-3 py-2 text-sm font-bold text-orange-100">
          {friendlyAdmMessage(debug.message)}
        </p>
      ) : null}
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <Summary label="ADM path tested" value={redactDiagnosticValue(debug.exactManualPath ?? debug.apiLogFilePathTested ?? "Not provided")} />
        <Summary label="Selected ADM path" value={redactDiagnosticValue(debug.exactSelectedAdmPath ?? "Not selected")} />
        <Summary label="Gameserver username found" value={debug.gameserverUsernameFound ? "yes" : "no"} />
        <Summary label="game_specific.log_files found" value={debug.gameSpecificLogFilesFound ? "yes" : "no"} />
        <Summary label="Log files returned" value={String(debug.gameSpecificLogFilesReturned)} />
        <Summary label="Sample read status" value={debug.sampleReadStatus} />
        <Summary label="Sample read succeeded" value={debug.sampleReadSucceeded ? "yes" : "no"} />
      </div>
      <DebugList title="Paths checked" items={(debug.pathsChecked.length ? debug.pathsChecked : ["No paths checked"]).map(redactDiagnosticValue).slice(0, 24)} />
      <DebugList title="ADM files found" items={(debug.filesFound.length ? debug.filesFound : ["No ADM files returned by API"]).map(redactDiagnosticValue).slice(0, 24)} />
      <div className="mt-4">
        <p className="text-xs font-black uppercase text-zinc-500">Methods tried</p>
        <div className="mt-2 grid gap-2 pr-1">
          {methods.map((attempt, index) => (
            <div key={`${attempt.method}-${attempt.path ?? attempt.dir ?? "detail"}-${attempt.search ?? "none"}-${index}`} className="grid gap-2 rounded-lg border border-white/10 bg-black/24 p-3 text-xs text-zinc-300 md:grid-cols-[70px_90px_90px_1fr]">
              <span className="font-black text-violet-100">{attempt.pathVariantLabel ?? "-"}</span>
              <span className="font-black text-violet-100">{attempt.method}</span>
              <span className={attempt.status === "OK" ? "font-black text-emerald-100" : "font-black text-orange-100"}>
                {attempt.status}{attempt.httpStatusCode ? ` / ${attempt.httpStatusCode}` : ""}
              </span>
              <span className="break-words">{attempt.pathRedacted || attempt.redactedPath || attempt.path ? `path: ${redactDiagnosticValue(attempt.pathRedacted ?? attempt.redactedPath ?? attempt.path ?? "")}` : `dir: ${redactDiagnosticValue(attempt.dir ?? "-")}`}</span>
            </div>
          ))}
        </div>
      </div>
      <pre className="mt-4 max-h-52 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/30 p-3 font-mono text-[11px] leading-5 text-zinc-300">
        {JSON.stringify(diagnosticsObject, null, 2)}
      </pre>
      {debug.samplePreview ? (
        <div className="mt-4">
          <p className="text-xs font-black uppercase text-zinc-500">Sample preview</p>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/30 p-3 text-xs leading-5 text-zinc-300">
            {redactDiagnosticValue(debug.samplePreview)}
          </pre>
        </div>
      ) : null}
    </div>
  );
}

function DebugList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="mt-4">
      <p className="text-xs font-black uppercase text-zinc-500">{title}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {items.map((item) => (
          <span key={item} className="break-all rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-bold text-zinc-300">
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

function sanitizeDiagnostics(value: unknown): unknown {
  if (typeof value === "string") return redactDiagnosticValue(value);
  if (Array.isArray(value)) return value.map(sanitizeDiagnostics);
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (/(token|secret|password|credential|authorization|auth_url|download_url)/i.test(key)) {
      result[key] = "[redacted]";
    } else {
      result[key] = sanitizeDiagnostics(child);
    }
  }
  return result;
}

function redactDiagnosticValue(value: string) {
  return value
    .replace(/\/games\/\{gameserver-username\}\/noftp/gi, "/games/[gameserver]/noftp")
    .replace(/\/games\/[^/\s]+\/noftp/gi, "/games/[gameserver]/noftp")
    .replace(/token=([^&\s]+)/gi, "token=[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
}

function friendlyAdmMessage(value: string) {
  if (/not yet readable|did not return|file api|sample read/i.test(value)) {
    return "ADM logs found, waiting for Nitrado to make the latest file readable.";
  }
  if (/could not list|not found/i.test(value)) {
    return "DZN connected to Nitrado, but could not find ADM log files yet.";
  }
  return redactDiagnosticValue(value);
}

function friendlyFailureReason(value: string) {
  if (/token|unauthorized|access/i.test(value)) return "Your Nitrado token was rejected or no longer has access. Check the token and try again.";
  if (/service/i.test(value) && /not found|missing|selected/i.test(value)) return "No DayZ service was found for that Service ID. Confirm the Service ID and token access.";
  if (/dayz/i.test(value)) return "This Nitrado service does not look like a DayZ server.";
  if (/adm|log|readable|file api/i.test(value)) return "ADM logs were found, but Nitrado has not made the latest file readable yet. This can happen shortly after a restart.";
  return value;
}

function formatCheckedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatDraftSavedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `at ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function setupCompletionPercent(step: number, published: boolean) {
  if (published) return 100;
  return step === 6 ? 86 : Math.max(0, Math.min(86, Math.round((step / 7) * 100)));
}

function mergeChecksWithBotStatus(
  checks: OnboardingChecks | null,
  status: DiscordBotStatusResponse | null,
  selectedGuildId: string,
): OnboardingChecks | null {
  if (!checks || !status?.guild_id || !selectedGuildId || status.guild_id !== selectedGuildId) return checks;
  return {
    ...checks,
    discordBotConnected: Boolean(status.bot_connected),
    discordChannelsAvailable: Boolean(status.channels_available),
    discordPostableChannelCount: status.postable_channels_count,
    discordBotGuildId: status.guild_id,
    discordBotCheckedAt: status.checked_at,
    discordBotErrorCode: status.error_code,
    discordBotErrorMessage: status.error_message,
  };
}

function extractNitradoServiceId(value: string) {
  const direct = value.trim().match(/^\d{5,}$/);
  if (direct) return direct[0];
  const webInterface = value.match(/webinterface\.nitrado\.net\/(\d+)/i);
  if (webInterface?.[1]) return webInterface[1];
  const services = value.match(/server\.nitrado\.net\/.*?services\/(\d+)/i);
  if (services?.[1]) return services[1];
  return "";
}

function parseLinkedServerTags(value: string) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function emptyPublicListing(): PublicListingForm {
  return {
    public_short_description: "",
    public_description: "",
    public_discord_invite: "",
    public_website_url: "",
    public_rules: "",
    public_language: "",
    public_region_label: "",
  };
}

function publicListingFromLinkedServer(server: LinkedServer): PublicListingForm {
  return {
    public_short_description: server.public_short_description ?? "",
    public_description: server.public_description ?? "",
    public_discord_invite: server.public_discord_invite ?? "",
    public_website_url: server.public_website_url ?? "",
    public_rules: server.public_rules ?? "",
    public_language: server.public_language ?? "",
    public_region_label: server.public_region_label ?? "",
  };
}

function nitradoServiceFromLinkedServer(server: LinkedServer): NitradoService {
  return {
    id: server.nitrado_service_id,
    name: server.nitrado_service_name || server.server_name,
    game: server.game ?? "DayZ",
    region: server.region ?? undefined,
    platform: server.platform ?? undefined,
    ipAddress: server.ip_address ?? undefined,
    playerSlots: server.player_slots ?? undefined,
    status: server.status,
  };
}
