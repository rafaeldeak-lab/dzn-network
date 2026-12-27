"use client";

/* eslint-disable @next/next/no-img-element -- static trophy art is intentionally served directly on Cloudflare Pages. */

import { listingMode } from "@/lib/server-modes";
import Link from "next/link";
import { eventUrl } from "./competition-view";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  LoaderCircle,
  Target,
  CalendarDays,
  CheckCircle2,
  LockKeyhole,
  Plus,
  Server,
  ShieldCheck,
  Swords,
  Trophy,
  Users,
  Zap,
} from "lucide-react";

import { fetchJsonWithRetry } from "@/lib/client-fetch";
import {
  fallbackEventDetail,
  fallbackEventsPayload,
  fallbackServerEvents,
  type CompetitiveEvent,
  type EventActivity,
  type EventDetailPayload,
  type EventsPayload,
  type ServerEventsPayload,
} from "./event-data";
import { cn, eventImageStyle, formatDate, formatNumber } from "./event-format";
import { BracketView } from "./BracketView";
import { ClientTimeUntil } from "./ClientTimeUntil";
import { EventFilterPanel } from "./EventFilterPanel";
import { BracketFilm } from "./CompetitionFilm";
import { EventHero } from "./EventHero";
import { EventStatusBadge } from "./EventStatusBadge";
import { EventTabs, ScheduleLinks } from "./EventTabs";
import styles from "./competition.module.css";
import { LeaderboardTeaser } from "./LeaderboardTeaser";
import { LiveActivityFeed } from "./LiveActivityFeed";
import { PremiumLockedCard } from "./PremiumLockedCard";
import { ServerCategoryBadge } from "./ServerCategoryBadge";
import { ServerEventProfile } from "./ServerEventProfile";
import { ServerMark } from "./ServerMark";
import { TournamentTable } from "./TournamentTable";
import { ServerWarsTeaser } from "@/components/server-wars/server-wars-platform";
import {
  DznPulseBell,
  DznPulseProvider,
  usePulseContextOptional,
} from "@/components/dzn-pulse/dzn-pulse-provider";

type LoadState = "loading" | "loaded" | "stale";
type TournamentStatusFilter = "all" | "upcoming" | "active" | "completed" | string;

type AuthServer = {
  id: string;
  server_name?: string | null;
  display_name?: string | null;
  hostname?: string | null;
  nitrado_service_name?: string | null;
  server_category?: string | null;
  status?: string | null;
};

type AuthPayload = {
  authenticated: boolean;
  linkedServer?: AuthServer | null;
  linkedServers?: AuthServer[];
};

const CATEGORY_LABELS: Record<string, string> = {
  deathmatch: "Deathmatch",
  pvp: "PvP",
  pve: "PvE",
  pvp_pve: "PvP / PvE",
  survival: "Official Survival",
  hardcore: "Hardcore",
  roleplay: "Roleplay",
  faction_wars: "Faction Wars",
  vanilla: "Vanilla",
  modded: "Modded",
};

const EVENT_TYPE_OPTIONS = [
  ["capture_the_flag", "Capture The Flag"],
  ["community_cup", "Community Cup"],
  ["bot_tournament", "Bot Tournament"],
  ["faction_wars", "Faction Wars"],
  ["seasonal_wars", "Seasonal Wars"],
  ["kill_race", "Kill Race"],
  ["survival_challenge", "Survival Challenge"],
] as const;

function eventMatchesStatusFilter(eventStatus: string, status: TournamentStatusFilter) {
  const normalized = String(status || "all").toLowerCase();
  const event = String(eventStatus || "").toLowerCase();
  if (normalized === "all") return true;
  if (normalized === "upcoming") return ["upcoming", "registration_open", "standby"].includes(event);
  if (normalized === "active") return ["live", "active"].includes(event);
  if (normalized === "completed") return ["ended", "completed"].includes(event);
  return event === normalized;
}

function filterEventsForView(events: EventsPayload["events"], filters: { status?: string; type?: string; category?: string }) {
  return events.filter((event) => {
    const statusOk = eventMatchesStatusFilter(event.status, filters.status ?? "all");
    const typeOk = !filters.type || filters.type === "all" || event.event_type === filters.type;
    const categoryOk = !filters.category || filters.category === "all" || event.category === filters.category;
    return statusOk && typeOk && categoryOk;
  });
}

export function EventCreatePage() {
  const router = useRouter();
  const [auth, setAuth] = useState<AuthPayload | null>(null);
  const [authState, setAuthState] = useState<LoadState>("loading");
  const [selectedServerId, setSelectedServerId] = useState("");
  const [form, setForm] = useState({
    name: "",
    description: "",
    event_type: "capture_the_flag",
    starts_at: "",
    ends_at: "",
    server_limit: "16",
    team_limit: "16",
    status: "registration_open",
    tournament_channel_id: "",
    rules: "",
    rewards: "",
    visibility: "public",
  });
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetchJsonWithRetry<AuthPayload>("/api/auth/me", {
      cache: "no-store",
      credentials: "include",
      headers: { accept: "application/json" },
      timeoutMs: 10_000,
      retries: 1,
    })
      .then((payload) => {
        if (!active) return;
        setAuth(payload);
        const servers = payload.linkedServers?.length ? payload.linkedServers : payload.linkedServer ? [payload.linkedServer] : [];
        setSelectedServerId((current) => current || servers[0]?.id || "");
        setAuthState("loaded");
      })
      .catch(() => {
        if (!active) return;
        setAuth({ authenticated: false, linkedServers: [] });
        setAuthState("stale");
      });
    return () => {
      active = false;
    };
  }, []);

  const servers = useMemo(() => auth?.linkedServers?.length ? auth.linkedServers : auth?.linkedServer ? [auth.linkedServer] : [], [auth]);
  const selectedServer = servers.find((server) => server.id === selectedServerId) ?? servers[0] ?? null;
  const selectedCategory = normalizeClientCategory(selectedServer?.server_category);
  const canSubmit = Boolean(auth?.authenticated && selectedServer && selectedCategory && form.name.trim().length >= 3 && !submitting);

  const updateField = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!auth?.authenticated) {
      setMessage({ tone: "error", text: "Log in with Discord before creating an event." });
      return;
    }
    if (!selectedServer) {
      setMessage({ tone: "error", text: "Connect a server before creating an event." });
      return;
    }
    if (!selectedCategory) {
      setMessage({ tone: "error", text: "Set your server category before creating an event." });
      return;
    }
    setSubmitting(true);
    setMessage({ tone: "info", text: "Creating category-locked event..." });
    try {
      const payload = await fetchJsonWithRetry<{ ok: boolean; event_slug?: string; message?: string; error?: string }>(
        "/api/events/create",
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json", accept: "application/json" },
          timeoutMs: 12_000,
          body: JSON.stringify({
            ...form,
            hosting_server_id: selectedServer.id,
            server_limit: Number(form.server_limit),
            team_limit: Number(form.team_limit),
          }),
        },
      );
      if (!payload.ok || !payload.event_slug) throw new Error(payload.message ?? payload.error ?? "Event could not be created.");
      setMessage({ tone: "success", text: payload.message ?? "Event created." });
      router.push(eventUrl(payload.event_slug));
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Event could not be created." });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <EventsShell>
      <HeaderLine
        title="OFFICIAL EVENTS"
        subtitle="Official DZN events are creator-managed. Use Event Control for creator-only official creation."
        action={<EventActionLink href="/events">Events Hub</EventActionLink>}
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <form onSubmit={submit} className="space-y-5 rounded-xl border border-white/10 bg-white/[0.035] p-5 shadow-[0_30px_110px_rgba(0,0,0,0.32)]">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Event Name">
              <input value={form.name} onChange={(event) => updateField("name", event.target.value)} className={eventInputClass()} maxLength={90} placeholder="NukeTown Friday Kill Race" />
            </Field>
            <Field label="Event Type">
              <select value={form.event_type} onChange={(event) => updateField("event_type", event.target.value)} className={eventInputClass()}>
                {EVENT_TYPE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Hosting Server">
            <select value={selectedServerId} onChange={(event) => setSelectedServerId(event.target.value)} className={eventInputClass()} disabled={authState === "loading"}>
              {servers.length ? servers.map((server) => (
                <option key={server.id} value={server.id}>{serverDisplayLabel(server)}</option>
              )) : <option value="">No connected servers found</option>}
            </select>
          </Field>
          <div className="rounded-lg border border-cyan-300/18 bg-cyan-400/8 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <ShieldCheck className="h-5 w-5 text-cyan-100" />
              <span className="text-xs font-black uppercase text-cyan-50">Same Category Lock</span>
              {selectedCategory ? <ServerCategoryBadge category={selectedCategory} label={CATEGORY_LABELS[selectedCategory]} /> : <span className="rounded-md border border-amber-300/35 bg-amber-400/12 px-2.5 py-1 text-[10px] font-black uppercase text-amber-100">Set category first</span>}
            </div>
            <p className="mt-3 text-sm leading-6 text-zinc-300">
              The event category is locked to the selected hosting server. Only servers in the same category can register for this event.
            </p>
          </div>
          <Field label="Description">
            <textarea value={form.description} onChange={(event) => updateField("description", event.target.value)} className={`${eventInputClass()} min-h-24 resize-y`} maxLength={500} placeholder="Short public event description." />
          </Field>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Start Date">
              <input type="datetime-local" value={form.starts_at} onChange={(event) => updateField("starts_at", event.target.value)} className={eventInputClass()} />
            </Field>
            <Field label="End Date">
              <input type="datetime-local" value={form.ends_at} onChange={(event) => updateField("ends_at", event.target.value)} className={eventInputClass()} />
            </Field>
            <Field label="Max Servers / Teams">
              <input type="number" min={2} max={128} value={form.server_limit} onChange={(event) => {
                updateField("server_limit", event.target.value);
                updateField("team_limit", event.target.value);
              }} className={eventInputClass()} />
            </Field>
            <Field label="Registration Status">
              <select value={form.status} onChange={(event) => updateField("status", event.target.value)} className={eventInputClass()}>
                <option value="registration_open">Registration Open</option>
                <option value="upcoming">Upcoming</option>
                <option value="standby">Standby</option>
              </select>
            </Field>
            <Field label="Tournament Channel ID">
              <input value={form.tournament_channel_id} onChange={(event) => updateField("tournament_channel_id", event.target.value)} className={eventInputClass()} placeholder="Optional Discord channel ID" />
            </Field>
            <Field label="Visibility">
              <select value={form.visibility} onChange={(event) => updateField("visibility", event.target.value)} className={eventInputClass()}>
                <option value="public">Public</option>
                <option value="unlisted">Unlisted</option>
                <option value="private">Private</option>
              </select>
            </Field>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Rules">
              <textarea value={form.rules} onChange={(event) => updateField("rules", event.target.value)} className={`${eventInputClass()} min-h-32 resize-y`} maxLength={4000} placeholder="Roster rules, scoring, anti-alt notes, and dispute policy." />
            </Field>
            <Field label="Rewards">
              <textarea value={form.rewards} onChange={(event) => updateField("rewards", event.target.value)} className={`${eventInputClass()} min-h-32 resize-y`} maxLength={2000} placeholder="Champion badges, featured placement, credits, or community rewards." />
            </Field>
          </div>
          {message ? (
            <div className={cn(
              "rounded-lg border px-4 py-3 text-sm font-bold",
              message.tone === "error" && "border-rose-300/25 bg-rose-500/10 text-rose-100",
              message.tone === "success" && "border-emerald-300/25 bg-emerald-500/10 text-emerald-100",
              message.tone === "info" && "border-cyan-300/25 bg-cyan-500/10 text-cyan-100",
            )}>{message.text}</div>
          ) : null}
          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-violet-300/35 bg-violet-500/24 px-5 py-3 text-xs font-black uppercase text-white shadow-[0_0_28px_rgba(124,58,237,0.24)] transition hover:bg-violet-500/34 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting ? <CheckCircle2 className="h-4 w-4 animate-pulse" /> : <Plus className="h-4 w-4" />}
            {submitting ? "Creating Event..." : "Create Event"}
          </button>
        </form>
        <aside className="space-y-5">
          <PremiumLockedCard title="PRO EVENT TOOL" message="Event creation and cross-server matching use your Pro entitlement. Free users keep teaser access." />
          <InfoPanel title="Creation Safeties" rows={[
            ["Category", selectedCategory ? `${CATEGORY_LABELS[selectedCategory]} only` : "Set category first"],
            ["Telemetry", "Reads existing ADM aggregates only"],
            ["Registration", "Same-category guard enforced by API"],
            ["Stats", "No historical player data is changed"],
          ]} />
          <div className="rounded-lg border border-white/10 bg-white/[0.035] p-4">
            <h2 className="flex items-center gap-2 text-sm font-black uppercase text-white"><CalendarDays className="h-4 w-4 text-violet-200" />Owner checklist</h2>
            {[
              "Select the hosting server.",
              "Confirm its server category.",
              "Set the event window.",
              "Publish rules and rewards.",
            ].map((item) => (
              <div key={item} className="mt-3 flex items-center gap-2 text-sm text-zinc-300">
                <LockKeyhole className="h-3.5 w-3.5 text-cyan-200" />
                {item}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </EventsShell>
  );
}

export function EventsHubPage() {
  const fallback = useMemo(() => fallbackEventsPayload(), []);
  const { data, loadState } = useEventsPayload("/api/events?limit=24", fallback);
  const liveActivity = useLiveEventActivity();
  const published = data.source === "live" ? data.events : [];
  const active = published.filter((event) => eventMatchesStatusFilter(event.status, "active"));
  const upcoming = published.filter((event) => eventMatchesStatusFilter(event.status, "upcoming"));
  const featured = active[0] ?? upcoming[0] ?? published[0];

  return (
    <EventsShell>
      <EventHero />
      {loadState !== "loaded" ? <StaleNotice state={loadState} source={data.source} /> : !featured ? (
        <CompetitionCentreLaunchPanel />
      ) : (
        <>
          <div className={styles.empty}><h2>Tournament schedule</h2><ScheduleLinks /></div>
          <div className={styles.workspace}>
            <section aria-label="Featured competition">
              <FeaturedEventStage event={featured} />
              {active.length ? <LiveEventsRail events={active.slice(0, 3)} /> : <UpcomingEventsPanel events={upcoming.slice(0, 3)} />}
            </section>
          </div>
          {active.length > 0 && upcoming.length > 0 && <UpcomingEventsPanel events={upcoming.slice(0, 3)} />}
          <NetworkEventStats summary={data.summary} />
        </>
      )}
      <BracketFilm />
      <CompetitionDestinations />
      <ServerWarsTeaser hideWhenEmpty />
      {liveActivity.length > 0 && <LiveActivityFeed activity={liveActivity} />}
      <details className={styles.panel}>
        <summary className="cursor-pointer py-2 font-bold text-white">Which servers can compete together?</summary>
        <p><strong>SAME CATEGORY ONLY</strong> · Deathmatch can only fight Deathmatch, and PvP servers face other PvP servers. Check a tournament’s category and rules before entering.</p>
        <p>Official DZN events are creator-managed. <Link href="/events/suggest">Suggest an event or vote on ideas</Link> with your Discord account.</p>
      </details>
    </EventsShell>
  );
}

function CompetitionCentreLaunchPanel() {
  return (
    <section data-featured-event className={styles.empty}>
      <div>
        <h2>No tournaments scheduled yet</h2>
        <p>Have an idea for the first one? <Link href="/events/suggest">Suggest an event or vote</Link></p>
      </div>
      <ScheduleLinks />
    </section>
  );
}

function CompetitionDestinations() {
  const destinations = [
    ["Server Wars", "Compare server scores", "/events/server-wars", "/media/server-wars-showdown/server-wars-banner-concept.webp", "#cb9cff", Swords],
    ["Challenges", "Explore kill races", "/events/challenges", "/media/player-hub/survival-command.webp", "#8be8ff", Target],
    ["Seasons", "See standings and rewards", "/seasons", "/media/competition-centre/cup.webp", "#ffd27c", Trophy],
  ] as const;

  return (
    <nav aria-label="Competition formats" className={styles.tiles}>
      {destinations.map(([label, description, href, image, colour, Icon]) => (
        <Link key={href} href={href} className={styles.tile} style={{ "--scene": `url(${image})`, "--ink": colour } as CSSProperties}>
          <Icon size={25} />
          <strong>{label}</strong>
          <span>{description}</span>
          <ArrowUpRight size={32} />
        </Link>
      ))}
    </nav>
  );
}

function FeaturedEventStage({ event }: { event: CompetitiveEvent }) {
  const live = event.status === "live";
  const ended = event.status === "ended";
  const timingLabel = ended ? "Ended" : live ? "Ends" : "Starts";
  const timingValue = ended || live ? event.ends_at : event.starts_at;
  return (
    <section data-featured-event className="relative min-w-0 min-h-[330px] overflow-hidden rounded-xl border border-cyan-300/24 bg-cover bg-center" style={eventImageStyle(event.banner_url)}>
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(2,6,23,0.96),rgba(2,6,23,0.7)_58%,rgba(2,6,23,0.32))]" />
      <div className="relative flex min-h-[330px] max-w-4xl flex-col justify-between p-5 sm:p-7">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-md border border-violet-300/40 bg-violet-500/22 px-3 py-1.5 text-[10px] font-black uppercase text-white"><Trophy className="h-3.5 w-3.5" />Featured event</span>
          <PulseEventSpotlight event={event} />
          <EventStatusBadge status={event.status} />
          <ServerCategoryBadge category={event.category} label={event.category_label} compact />
        </div>
        <div>
          <p className="text-[10px] font-black uppercase text-cyan-200">{event.event_type_label}</p>
          <h2 className="mt-2 max-w-3xl text-3xl font-black uppercase text-white sm:text-5xl">{event.name}</h2>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-200">{event.description}</p>
          <div className="mt-5 flex flex-wrap gap-4 text-[11px] font-black uppercase text-zinc-300">
            <span className="inline-flex items-center gap-2"><CalendarDays className="h-4 w-4 text-cyan-300" />{formatDate(event.starts_at)}</span>
            <span className="inline-flex items-center gap-2"><Users className="h-4 w-4 text-violet-300" />{formatNumber(event.total_participants)} participants</span>
            <span className="inline-flex items-center gap-2"><Server className="h-4 w-4 text-emerald-300" />{formatNumber(event.registered_servers)} servers</span>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link href={eventUrl(event.slug)} className="inline-flex items-center gap-2 rounded-md border border-cyan-200/55 bg-cyan-400/22 px-5 py-3 text-xs font-black uppercase text-white transition hover:bg-cyan-400/32">{live ? "Open live event" : ended ? "View results" : "View event"}<ArrowRight className="h-4 w-4" /></Link>
            <div className="rounded-md border border-white/12 bg-black/38 px-4 py-3 text-[10px] font-black uppercase text-zinc-300">{timingLabel} <span className="ml-1 text-white"><ClientTimeUntil value={timingValue} /></span></div>
          </div>
        </div>
      </div>
    </section>
  );
}

function PulseEventSpotlight({ event }: { event: CompetitiveEvent | null }) {
  const pulse = usePulseContextOptional();
  if (!pulse?.enabled || !event) return null;
  return <span className="inline-flex items-center gap-2 rounded-md border border-cyan-300/35 bg-cyan-400/12 px-3 py-1.5 text-[10px] font-black uppercase text-cyan-100"><Activity className="h-3.5 w-3.5" />Pulse tracked</span>;
}

function LiveEventsRail({ events }: { events: CompetitiveEvent[] }) {
  return (
    <section data-live-events className="min-w-0 rounded-xl border border-white/10 bg-[#050915]/94 p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="inline-flex items-center gap-2 text-sm font-black uppercase text-white"><span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.85)]" />Live now</h2>
        <Link href="/events/tournaments?status=active" className="text-[10px] font-black uppercase text-cyan-200">View all</Link>
      </div>
      <div className="mt-4 space-y-3">
        {events.length ? events.map((event) => (
          <Link key={event.id} href={eventUrl(event.slug)} className="group grid grid-cols-[72px_1fr_auto] items-center gap-3 border border-white/10 bg-white/[0.035] p-2 transition hover:border-cyan-300/35 hover:bg-cyan-400/[0.06]">
            <span className="h-14 bg-cover bg-center" style={eventImageStyle(event.banner_url)} />
            <span className="min-w-0"><span className="block truncate text-xs font-black uppercase text-white">{event.name}</span><span className="mt-1 block text-[10px] uppercase text-zinc-400">{formatNumber(event.total_participants)} participants</span></span>
            <ArrowRight className="h-4 w-4 text-zinc-600 transition group-hover:text-cyan-200" />
          </Link>
        )) : <div className="border border-dashed border-white/12 p-4 text-sm leading-6 text-zinc-400">No events are live right now. Browse the schedule for the next competition.</div>}
      </div>
    </section>
  );
}

function UpcomingEventsPanel({ events }: { events: CompetitiveEvent[] }) {
  return (
    <section data-upcoming-events className="min-w-0 rounded-xl border border-white/10 bg-[#050915]/94 p-4">
      <SectionHeader title="Upcoming events" href="/events/tournaments?status=upcoming" />
      <div className="mt-3 space-y-3">
        {events.length ? events.map((event) => (
          <article key={event.id} className="grid grid-cols-[62px_1fr] gap-3 border border-white/10 bg-black/24 p-3">
            <div className="border border-violet-300/24 bg-violet-500/10 px-2 py-2 text-center"><span className="block text-[10px] font-black uppercase text-violet-200">{event.starts_at ? new Date(event.starts_at).toLocaleString("en-GB", { month: "short", timeZone: "UTC" }) : "TBD"}</span><span className="block text-xl font-black text-white">{event.starts_at ? new Date(event.starts_at).getUTCDate() : "-"}</span></div>
            <div className="min-w-0"><h3 className="truncate text-sm font-black uppercase text-white">{event.name}</h3><p className="mt-1 line-clamp-1 text-xs text-zinc-400">{event.event_type_label} · {event.category_label}</p><Link href={eventUrl(event.slug)} className="mt-2 inline-flex items-center gap-1 text-[10px] font-black uppercase text-cyan-200">View details<ArrowRight className="h-3.5 w-3.5" /></Link></div>
          </article>
        )) : <div className="border border-dashed border-white/12 p-4 text-sm leading-6 text-zinc-400">No upcoming events are published yet. Check back for the next registration window.</div>}
      </div>
    </section>
  );
}

function NetworkEventStats({ summary }: { summary: EventsPayload["summary"] }) {
  const stats = [
    [Users, formatNumber(summary.registered_servers), "competing servers"],
    [Zap, formatNumber(summary.active_events), "live events"],
    [Trophy, formatNumber(summary.completed_events), "completed events"],
    [Activity, formatNumber(summary.total_participants), "participants"],
  ] as const;
  return (
    <section data-event-stats className="grid grid-cols-2 rounded-lg border border-cyan-300/18 bg-cyan-400/[0.035] xl:grid-cols-4">
      {stats.map(([Icon, value, label]) => <div key={label} className="flex items-center gap-3 border-white/8 px-5 py-4 sm:border-r last:border-r-0"><Icon className="h-6 w-6 text-cyan-300" /><div><div className="text-xl font-black text-white">{value}</div><div className="text-[10px] font-black uppercase text-zinc-400">{label}</div></div></div>)}
    </section>
  );
}

export function EventsTournamentsPage() {
  const params = useSearchParams();
  const slug = params.get("event");
  if (!slug) return <TournamentSchedule />;
  return params.get("view") === "bracket"
    ? <EventBracketPage key={slug} slug={slug} />
    : <EventDetailPage key={slug} slug={slug} />;
}

function TournamentSchedule() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const status = searchParams.get("status") || "all";
  const [type, setType] = useState("all");
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const term = search.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(term), 300);
    return () => window.clearTimeout(timer);
  }, [term]);
  function handleStatus(nextStatus: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (nextStatus === "all") params.delete("status");
    else params.set("status", nextStatus);
    const queryString = params.toString();
    router.push(queryString ? `/events/tournaments?${queryString}` : "/events/tournaments", { scroll: false });
  }
  function reset() {
    if (status !== "all") handleStatus("all");
    setType("all");
    setCategory("all");
    setSearch("");
    setDebouncedSearch("");
  }
  const params = new URLSearchParams({ limit: "100", full: "true" });
  if (status !== "all") params.set("status", status);
  if (debouncedSearch) params.set("q", debouncedSearch);
  if (type !== "all") params.set("type", type);
  if (category !== "all") params.set("category", category);
  const fallback = useMemo(() => fallbackEventsPayload(), []);
  const { data, loadState } = useEventsPayload(`/api/events?${params}`, fallback);
  const visibleEvents = data.source === "live"
    ? filterEventsForView(data.events, { status, type, category })
    : [];
  const filtered = [category, type, status].some((filter) => filter !== "all") || Boolean(search.trim());

  return (
    <EventsShell>
      <EventHero page="tournaments" />
      <EventFilterPanel status={status} type={type} category={category} search={search}
        onSearch={setSearch} onStatus={handleStatus} onType={setType} onCategory={setCategory} onReset={reset} />
      {term !== debouncedSearch ? <p role="status" className="text-sm text-violet-200">Searching tournaments…</p> :
        loadState !== "loaded" ? <StaleNotice state={loadState} source={data.source} /> : (
        <>
          <p role="status" className="text-sm font-semibold text-zinc-300">
            {visibleEvents.length ? `${visibleEvents.length} tournament${visibleEvents.length === 1 ? "" : "s"} shown` : filtered ? "No tournaments match these filters." : "No tournaments scheduled yet."}
          </p>
          {visibleEvents.length ? <TournamentTable events={visibleEvents} /> : filtered ? (
            <div className={styles.empty}>
              <p>Try a different status, category or search term.</p>
              <button type="button" onClick={reset} className={styles.reset}>Show all tournaments</button>
            </div>
          ) : <CompetitionDestinations />}
        </>
      )}
      <BracketFilm />
    </EventsShell>
  );
}

export function EventDetailPage({ slug: slugProp }: { slug?: string } = {}) {
  const routeSlug = useSlugParam();
  const slug = slugProp ?? routeSlug;
  const { data, loadState } = useEventDetail(slug);
  if (loadState !== "loaded" || data.source !== "live") {
    return <EventsShell><StaleNotice state={loadState} source={data.source} /></EventsShell>;
  }
  const event = data.event;
  return (
    <EventsShell>
      <EventHero event={event} detail />
      <EventDetailTabs slug={event.slug} active="Overview" />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          <LeaderboardTeaser rows={data.leaderboard} locked={data.premiumLocked} title="Event Leaderboard" />
          <div id="event-rules" className="grid scroll-mt-24 gap-4 md:grid-cols-2">
            <InfoPanel title="Event Info" rows={[
              ["Start Date", event.starts_at ? new Date(event.starts_at).toUTCString() : "TBD"],
              ["End Date", event.ends_at ? new Date(event.ends_at).toUTCString() : "TBD"],
              ["Type", event.event_type_label],
              ["Format", `${event.registered_servers} servers · ${event.match_count} matches`],
              ["Point System", event.event_type === "capture_the_flag" ? "Flag captures and roster-verified actions" : "Metric tally based on event type"],
            ]} />
            <InfoPanel title="Rules & Rewards" rows={[
              ["Rules", event.rules ?? "Servers compete within the same category."],
              ["Rewards", event.rewards ?? "No rewards announced."],
            ]} />
          </div>
          <div id="teams" className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3">
            <h2 className="font-bold">Participating servers</h2>
            <Link href={eventUrl(event.slug, true)} className="py-3 text-sm font-bold text-violet-200">View bracket</Link>
          </div>
          {!data.registered_servers.length && <p className="text-sm text-zinc-300">No participating servers to show yet.</p>}
          <div className="grid gap-3 md:grid-cols-2">
            {data.registered_servers.map((server) => (
              <div key={server.registration_id} className="rounded-lg border border-white/10 bg-white/[0.035] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2"><ServerMark name={server.server_name} iconUrl={server.guild_icon_url} /><div className="truncate font-black uppercase text-white">{server.server_name}</div></div>
                  <ServerCategoryBadge category={server.category} label={server.category_label} compact />
                </div>
                <p className="mt-3 text-xs font-semibold text-zinc-300">Score · {formatNumber(server.score)}</p>
              </div>
            ))}
          </div>
        </div>
        <aside className="space-y-5">
          <LiveActivityFeed activity={data.activity_feed} />
          <PremiumLockedCard message="Full bracket insights, advanced score history, and full event telemetry unlock with DZN Pro." />
        </aside>
      </div>
    </EventsShell>
  );
}

export function EventBracketPage({ slug: slugProp }: { slug?: string } = {}) {
  const routeSlug = useSlugParam();
  const slug = slugProp ?? routeSlug;
  const { data, loadState } = useEventDetail(slug);
  if (loadState !== "loaded" || data.source !== "live") {
    return <EventsShell><StaleNotice state={loadState} source={data.source} /></EventsShell>;
  }
  return (
    <EventsShell>
      <HeaderLine title="BRACKET" subtitle={`${data.event.name} · ${data.event.category_label}`} action={<EventActionLink href={eventUrl(data.event.slug)}>Overview</EventActionLink>} />
      <EventDetailTabs slug={data.event.slug} active="Bracket" />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_260px]">
        <BracketView matches={data.matches} category={data.event.category} categoryLabel={data.event.category_label} />
        <aside className="space-y-4">
          <div className="rounded-lg border border-amber-300/20 bg-[radial-gradient(circle_at_78%_20%,rgba(251,191,36,0.14),transparent_34%),rgba(255,255,255,0.035)] p-4">
            <img src="/media/competition-centre/cup.webp" alt="" aria-hidden="true" className="mx-auto h-24 w-24 object-contain " />
            <h2 className="mt-2 text-center text-sm font-black uppercase text-white">Champion record</h2>
            <p className="mt-2 text-center text-xs leading-5 text-zinc-400">Season winners appear only after an official event is completed and its results are finalised.</p>
          </div>
          <PremiumLockedCard title="Share Bracket" message="Full bracket exports and share cards are premium event tools." />
        </aside>
      </div>
    </EventsShell>
  );
}

export function EventsChallengesPage() {
  const fallback = useMemo(() => fallbackEventsPayload(), []);
  const { data, loadState } = useEventsPayload("/api/events?type=kill_race&limit=24", fallback);
  const [category, setCategory] = useState("all");
  const races = data.source === "live" ? data.events.filter((event) => event.event_type === "kill_race") : [];
  const categories = [...new Set(races.map((event) => event.category))];

  return (
    <EventsShell>
      <EventHero page="challenges" />
      {loadState !== "loaded" ? <StaleNotice state={loadState} source={data.source} /> : races.length ? (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter challenges">
            {["all", ...categories].map((value) => (
              <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)}
                className="cursor-pointer min-h-11 rounded-lg border border-white/20 px-4 text-sm font-bold aria-pressed:border-violet-300 aria-pressed:bg-violet-500/30">
                {CATEGORY_LABELS[value] ?? "All categories"}
              </button>
            ))}
          </div>
          <TournamentTable events={filterEventsForView(races, { category })} />
        </>
      ) : <ChallengeLaunchPreview />}
      <BracketFilm />
      <PremiumLockedCard title="CROSS-SERVER MATCHING" message="Cross-server matching is a Pro platform feature." />
    </EventsShell>
  );
}

function ChallengeLaunchPreview() {
  return (
    <section className={styles.panel}>
      <h2>No kill races published yet</h2>
      <p>When a race opens, check the category, scoring rules and start time before you enter.</p>
      <p><Link href="/events/tournaments">Browse all tournaments</Link> or <Link href="/store#rewards">explore the reward catalogue</Link>.</p>
    </section>
  );
}

export function ServerEventsPage({ slug: slugProp }: { slug?: string } = {}) {
  const routeSlug = useSlugParam();
  const slug = slugProp ?? routeSlug;
  const { data, loadState } = useServerEvents(slug);
  return (
    <EventsShell>
      <HeaderLine title="SERVER EVENTS" subtitle="Server-specific event identity, compatible tournaments, trophies, and match history." action={<EventActionLink href="/events">Events Hub</EventActionLink>} />
      <StaleNotice state={loadState} source={data.source} />
      <ServerEventProfile profile={data} />
    </EventsShell>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[10px] font-black uppercase tracking-normal text-zinc-400">{label}</span>
      <div className="mt-2">{children}</div>
    </label>
  );
}

function eventInputClass() {
  return "w-full rounded-lg border border-white/10 bg-black/36 px-3 py-3 text-sm font-bold text-white outline-none transition placeholder:text-zinc-600 focus:border-violet-300/50 focus:bg-black/48";
}

function serverDisplayLabel(server: AuthServer) {
  return server.display_name || server.hostname || server.server_name || server.nitrado_service_name || `Server ${server.id}`;
}

function normalizeClientCategory(value: unknown) {
  const raw = String(value ?? "").trim().toLowerCase().replace(/[\s/-]+/g, "_");
  if (!raw) return null;
  if (["deathmatch", "dm", "death_match"].includes(raw)) return "deathmatch";
  if (listingMode(raw)?.value === "survival") return "survival";
  if (["pvp", "pvp_only"].includes(raw)) return "pvp";
  if (["pve", "pve_only"].includes(raw)) return "pve";
  if (["pvp_pve", "pvpve", "mixed"].includes(raw)) return "pvp_pve";
  if (["hardcore", "hc"].includes(raw)) return "hardcore";
  if (["roleplay", "rp"].includes(raw)) return "roleplay";
  if (["faction_wars", "factions"].includes(raw)) return "faction_wars";
  if (["vanilla", "modded"].includes(raw)) return raw;
  return null;
}

function EventsShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const active = pathname === "/events" ? "Overview" : pathname === "/events/challenges" ? "Challenges" : "Tournaments";
  return (
    <DznPulseProvider enablePopups>
      <main className={styles.shell}>
        <div className={styles.wrap}>
          <EventTabs active={active} tools={<PulseEventsSidebarItem />} />
          {children}
        </div>
      </main>
    </DznPulseProvider>
  );
}

function PulseEventsSidebarItem() {
  const pulse = usePulseContextOptional();
  if (!pulse?.enabled) return null;
  return (
    <div className={styles.tools}>
      <Link href="/dzn-pulse" className="inline-flex min-h-11 items-center gap-2 text-xs font-bold text-violet-200">
        <Activity size={16} /> DZN Pulse
      </Link>
      <DznPulseBell />
    </div>
  );
}

function useEventsPayload(endpoint: string, fallback: EventsPayload) {
  const [result, setResult] = useState<{ endpoint: string; data: EventsPayload; loadState: LoadState }>();
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    fetchJsonWithRetry<EventsPayload>(endpoint, { credentials: "include", headers: { accept: "application/json" }, timeoutMs: 12_000, signal: controller.signal })
      .then((payload) => {
        if (!active) return;
        if (!payload.ok || !Array.isArray(payload.events) || !["live", "display_fallback"].includes(payload.source)) {
          setResult({ endpoint, data: fallback, loadState: "stale" });
          return;
        }
        setResult({ endpoint, data: payload, loadState: "loaded" });
      })
      .catch(() => {
        if (active) setResult({ endpoint, data: fallback, loadState: "stale" });
      });
    return () => { active = false; controller.abort(); };
  }, [endpoint, fallback]);
  return result?.endpoint === endpoint ? result : { data: fallback, loadState: "loading" as const };
}

function useLiveEventActivity() {
  const [activity, setActivity] = useState<EventActivity[]>([]);
  useEffect(() => {
    let active = true;
    fetchJsonWithRetry<{ ok: boolean; source: string; activity?: EventActivity[] }>("/api/events/live-feed?limit=6", {
      credentials: "include",
      headers: { accept: "application/json" },
      timeoutMs: 12_000,
    })
      .then((payload) => {
        if (!active) return;
        setActivity(payload.ok && payload.source === "live" && Array.isArray(payload.activity) ? payload.activity : []);
      })
      .catch(() => {
        if (active) setActivity([]);
      });
    return () => {
      active = false;
    };
  }, []);
  return activity;
}

function useEventDetail(slug: string) {
  const fallback = useMemo(() => fallbackEventDetail(slug), [slug]);
  const [data, setData] = useState<EventDetailPayload>(fallback);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  useEffect(() => {
    fetchJsonWithRetry<EventDetailPayload>(`/api/events/${encodeURIComponent(slug)}?full=true`, { credentials: "include", headers: { accept: "application/json" }, timeoutMs: 12_000 })
      .then((payload) => {
        if (payload.ok && payload.event) {
          setData(payload);
          setLoadState("loaded");
          return;
        }
        setData(fallback);
        setLoadState("loaded");
      })
      .catch(() => setLoadState("stale"));
  }, [fallback, slug]);
  return { data, loadState };
}

function useServerEvents(slug: string) {
  const fallback = useMemo(() => fallbackServerEvents(slug), [slug]);
  const [data, setData] = useState<ServerEventsPayload>(fallback);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  useEffect(() => {
    fetchJsonWithRetry<ServerEventsPayload>(`/api/servers/${encodeURIComponent(slug)}/events`, { credentials: "include", headers: { accept: "application/json" }, timeoutMs: 12_000 })
      .then((payload) => {
        if (payload.ok && payload.server) {
          setData(payload);
          setLoadState("loaded");
          return;
        }
        setData(fallback);
        setLoadState("loaded");
      })
      .catch(() => setLoadState("stale"));
  }, [fallback, slug]);
  return { data, loadState };
}

function useSlugParam() {
  const params = useParams<{ slug?: string }>();
  const slug = params?.slug;
  return Array.isArray(slug) ? slug[0] ?? "dzn-season-1" : slug ?? "dzn-season-1";
}

function SectionHeader({ title, href }: { title: string; href: string }) {
  return (
    <div className="flex items-center justify-between">
      <h2 className="text-sm font-black uppercase text-white">{title}</h2>
      <Link href={href} className="text-[10px] font-black uppercase text-violet-200 transition hover:text-white">View all</Link>
    </div>
  );
}

function HeaderLine({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-white/10 bg-[radial-gradient(circle_at_24%_0%,rgba(124,58,237,0.18),transparent_32%),rgba(3,7,18,0.86)] p-6 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-4xl font-black uppercase text-white sm:text-5xl">{title}</h1>
        <p className="mt-2 text-sm text-zinc-400">{subtitle}</p>
      </div>
      {action}
    </section>
  );
}

function EventActionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center justify-center rounded-lg border border-violet-300/35 bg-violet-500/18 px-4 py-3 text-xs font-black uppercase text-violet-50 transition hover:bg-violet-500/28">
      {children}
    </Link>
  );
}

function InfoPanel({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  return (
    <section className="rounded-lg border border-white/10 bg-white/[0.035] p-4">
      <h2 className="text-sm font-black uppercase text-white">{title}</h2>
      <div className="mt-4 space-y-3">
        {rows.map(([label, value]) => (
          <div key={label} className="rounded-md border border-white/8 bg-black/24 p-3">
            <div className="text-[10px] font-black uppercase text-zinc-400">{label}</div>
            <div className="mt-1 text-sm text-zinc-200">{value}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

function EventDetailTabs({ slug, active }: { slug: string; active: "Overview" | "Bracket" }) {
  const overview = eventUrl(slug);
  return (
    <nav className={styles.schedule} aria-label="Event details">
      <Link href={overview} aria-current={active === "Overview" ? "page" : undefined}>Overview</Link>
      <Link href={eventUrl(slug, true)} aria-current={active === "Bracket" ? "page" : undefined}>Bracket</Link>
      <Link href={overview + "#event-rules"}>Rules &amp; rewards</Link>
      <Link href={overview + "#teams"}>Teams</Link>
    </nav>
  );
}

function StaleNotice({ state, source }: { state: LoadState; source: string }) {
  if (state === "loaded" && source === "live") return null;
  if (state === "stale") {
    return (
      <div role="alert" className={styles.empty}>
        <p>We couldn’t load the latest event details.</p>
        <button type="button" className={styles.reset} onClick={() => window.location.reload()}>Try again</button>
      </div>
    );
  }
  return (
    <div className={styles.panel} role="status">
      {state === "loading" ? (
        <span className="inline-flex items-center gap-2 text-sm font-bold text-violet-200"><LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" size={18} />Checking the event schedule…</span>
      ) : <p>Competition Centre beta — no verified event is published yet. <Link href="/events">Return to events</Link></p>}
    </div>
  );
}
