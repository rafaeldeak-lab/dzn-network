"use client";

import Link from "next/link";
import { eventUrl } from "./competition-view";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CheckCircle2, ChevronDown, Flag,
  Lightbulb, Loader2, MessageSquare, Plus, Radio, Send, Sparkles, TrendingUp,
} from "lucide-react";

import { fetchJsonWithRetry, FetchJsonError } from "@/lib/client-fetch";

type Suggestion = {
  id: string;
  title: string;
  description: string;
  competitionFormat: string;
  platform: string;
  mapName: string | null;
  suggestedServerScope: string;
  suggestedServerSlug: string | null;
  suggestedServerName: string | null;
  status: string;
  creatorResponse: string | null;
  convertedEventId: string | null;
  convertedEventSlug: string | null;
  upvotes: number;
  downvotes: number;
  netScore: number;
  totalVotes: number;
  userVote: -1 | 0 | 1;
  votePercentage: number | null;
  submittedAt: string;
};

type SuggestionsPayload = {
  ok: true;
  suggestions: Suggestion[];
  nextCursor: string | null;
  generatedAt: string;
  sort?: string;
  statusFilter?: string;
};

type SubmitPayload = {
  ok: boolean;
  status?: number;
  suggestion?: { id: string; title: string; moderationStatus: string; publicStatus: string };
  message?: string;
  error?: string;
};

type VotePayload = {
  ok: boolean;
  upvoteCount: number;
  downvoteCount: number;
  netScore: number;
  userVote: -1 | 0 | 1;
  message?: string;
};

type ReportPayload = {
  ok: boolean;
  suggestionId: string;
  idempotent?: boolean;
  message?: string;
};

type PublicServerOption = {
  public_slug?: string | null;
  slug?: string | null;
  server_name?: string | null;
  name?: string | null;
  platform?: string | null;
  map_name?: string | null;
};

type PublicServersPayload = {
  ok: boolean;
  servers?: PublicServerOption[];
};

const FORMAT_OPTIONS = [
  ["server_vs_server", "Server vs Server"],
  ["player_vs_player", "Player vs Player"],
  ["clan_squad", "Clan / Squad"],
  ["stat_race", "Timed Stat Race"],
  ["community_challenge", "Community Challenge"],
  ["manual_referee", "Manual / Referee"],
] as const;

const PLATFORM_OPTIONS = [
  ["playstation", "PlayStation"],
  ["unsure", "Unsure"],
] as const;

const SORT_OPTIONS = [
  ["trending", "Trending"],
  ["newest", "Newest"],
  ["most_supported", "Most Supported"],
  ["most_active", "Most Active"],
] as const;

const STATUS_OPTIONS = [
  ["all_public", "All Public"],
  ["shortlisted", "Shortlisted"],
  ["accepted", "Accepted"],
  ["converted_to_event", "Converted"],
] as const;

const REPORT_REASONS = [
  ["spam", "Spam"],
  ["abuse", "Abuse or harassment"],
  ["duplicate", "Duplicate"],
  ["unsafe_content", "Unsafe content"],
  ["personal_information", "Personal information"],
  ["other", "Other"],
] as const;

const MAX_ACCUMULATED_SUGGESTIONS = 100;

type SuggestionListRequestState = {
  requestId: number;
  latestRequestId: number;
  aborted?: boolean;
};

export function shouldApplySuggestionListResponse(state: SuggestionListRequestState) {
  return !state.aborted && state.requestId === state.latestRequestId;
}

export function nextSuggestionVote(previousVote: -1 | 0 | 1, clickedVote: -1 | 1): -1 | 0 | 1 {
  return previousVote === clickedVote ? 0 : clickedVote;
}

function isAbortedFetch(error: unknown) {
  return (error instanceof FetchJsonError && error.aborted)
    || (error instanceof DOMException && error.name === "AbortError");
}

const initialForm = {
  title: "",
  description: "",
  competition_format: "server_vs_server",
  platform: "playstation",
  map_name: "",
  suggested_server_slug: "",
  open_to_any_server: true,
  suggested_date_start: "",
  suggested_date_end: "",
  structure_notes: "",
  additional_notes: "",
};

const templates = [
  {
    format: "server_vs_server", title: "Hold the bridge", art: "bridge",
    hint: "Capture the crossing and defend it.",
    description: "Two servers in the same category send equal squads to opposite ends of a railway bridge. Each side has one life per round and identical starting gear. Hold the centre for three minutes to win the round. The first team to win two rounds takes the match.",
  },
  {
    format: "stat_race", title: "Midnight sprint", art: "race",
    hint: "Race through checkpoints before dawn.",
    description: "Start at the coast at night with a torch, a compass and one bandage. Runners must reach three marked checkpoints on foot in order. Marshals record each arrival and the fastest verified finish wins. No vehicles, outside supplies or help from teammates are allowed.",
  },
  {
    format: "community_challenge", title: "Operation airdrop", art: "drop",
    hint: "Recover supplies and bring them home.",
    description: "Teams of four have thirty minutes to find a marked supply drop and carry its contents back to camp. Every team starts with the same equipment. Each item returned scores one point. A marshal checks the supplies at the finish and the quickest team wins a tie.",
  },
] as const;

export function EventSuggestionsPage({ film }: { film: ReactNode }) {
  const router = useRouter();
  const [sort, setSort] = useState("trending");
  const [statusFilter, setStatusFilter] = useState("all_public");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState(initialForm);
  const [editing, setEditing] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [serversReady, setServersReady] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const report = useRef<HTMLDialogElement>(null);
  const hasDraft = form !== initialForm;
  const preview = templates.find(t => t.format === form.competition_format) ?? templates[0];
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const [voteState, setVoteState] = useState<Record<string, -1 | 0 | 1>>({});
  const [pendingVotes, setPendingVotes] = useState<Record<string, boolean>>({});
  const [serverOptions, setServerOptions] = useState<PublicServerOption[]>([]);
  const [reportDraft, setReportDraft] = useState<{ suggestion: Suggestion; reason: string; note: string } | null>(null);
  const [pendingReports, setPendingReports] = useState<Record<string, boolean>>({});
  const [boardMessage, setBoardMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const suggestionListRequestIdRef = useRef(0);
  const suggestionListAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (reportDraft && !report.current?.open) report.current?.showModal();
  }, [reportDraft]);

  useEffect(() => {
    if (!editing || form.open_to_any_server || serversReady) return;
    let active = true;
    fetchJsonWithRetry<PublicServersPayload>("/api/public/servers?limit=60", {
      headers: { accept: "application/json" },
      timeoutMs: 10_000,
      retries: 1,
    })
      .then((payload) => {
        if (!active) return;
        setServerOptions((payload.servers ?? []).filter((server) => Boolean(server.public_slug ?? server.slug)).slice(0, 80));
      })
      .catch(() => {
        if (active) setServerOptions([]);
      }).finally(() => { if (active) setServersReady(true); });
    return () => {
      active = false;
    };
  }, [editing, form.open_to_any_server, serversReady]);

  const wordCount = form.description.split(/\s+/).filter(Boolean).length;
  const canLoadMore = Boolean(nextCursor && suggestions.length < MAX_ACCUMULATED_SUGGESTIONS);

  const invalidateSuggestionListRequests = useCallback(() => {
    suggestionListRequestIdRef.current += 1;
    suggestionListAbortRef.current?.abort();
    suggestionListAbortRef.current = null;
  }, []);

  function updateField(key: keyof typeof form, value: string | boolean) {
    setForm((current) => ({ ...current, [key]: value }));
    setSubmitMessage(null);
  }

  function showEditor(open: boolean, template?: typeof templates[number]) {
    if (template && !hasDraft) {
      setForm({ ...initialForm, competition_format: template.format, title: template.title, description: template.description });
    }
    setEditing(open);
    setBoardMessage(null);
    setSubmitMessage(null);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    });
  }

  function changeSort(value: string) {
    if (value === sort) return;
    invalidateSuggestionListRequests();
    setSort(value);
  }

  function changeStatus(value: string) {
    if (value === statusFilter) return;
    invalidateSuggestionListRequests();
    setStatusFilter(value);
  }

  const loadSuggestions = useCallback(async (options: { append: boolean; cursor: string | null }) => {
    const requestId = suggestionListRequestIdRef.current + 1;
    suggestionListRequestIdRef.current = requestId;
    suggestionListAbortRef.current?.abort();
    const controller = new AbortController();
    suggestionListAbortRef.current = controller;
    const params = new URLSearchParams({
      sort,
      status: statusFilter,
      limit: "20",
    });
    if (options.cursor) params.set("cursor", options.cursor);
    try {
      const nextPayload = await fetchJsonWithRetry<SuggestionsPayload>(`/api/events/suggestions?${params.toString()}`, {
        headers: { accept: "application/json" },
        signal: controller.signal,
        timeoutMs: 10_000,
        retries: 1,
      });
      if (!shouldApplySuggestionListResponse({
        requestId,
        latestRequestId: suggestionListRequestIdRef.current,
        aborted: controller.signal.aborted,
      })) {
        return { requestId, applied: false, aborted: controller.signal.aborted };
      }
      setLoadError(null);
      setNextCursor(nextPayload.nextCursor);
      setSuggestions((current) => {
        if (!shouldApplySuggestionListResponse({
          requestId,
          latestRequestId: suggestionListRequestIdRef.current,
          aborted: controller.signal.aborted,
        })) {
          return current;
        }
        const merged = options.append ? mergeSuggestions(current, nextPayload.suggestions) : dedupeSuggestions(nextPayload.suggestions);
        return merged.slice(0, MAX_ACCUMULATED_SUGGESTIONS);
      });
      return { requestId, applied: true, aborted: false };
    } catch (error) {
      if (isAbortedFetch(error) || !shouldApplySuggestionListResponse({
        requestId,
        latestRequestId: suggestionListRequestIdRef.current,
        aborted: controller.signal.aborted,
      })) {
        return { requestId, applied: false, aborted: true };
      }
      throw error;
    } finally {
      if (suggestionListAbortRef.current === controller) suggestionListAbortRef.current = null;
    }
  }, [sort, statusFilter]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setLoadingInitial(true);
      setLoadingMore(false);
      setLoadError(null);
      loadSuggestions({ append: false, cursor: null })
        .then((result) => result)
        .catch((error) => {
          if (!active || isAbortedFetch(error)) return;
          setLoadError(error instanceof Error ? error.message : "Suggestions could not be loaded.");
          setSuggestions([]);
          setNextCursor(null);
          return null;
        })
        .then((result) => {
          if (!active) return;
          if (result === null || (result && shouldApplySuggestionListResponse({
            requestId: result.requestId,
            latestRequestId: suggestionListRequestIdRef.current,
          }))) {
            setLoadingInitial(false);
          }
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [loadSuggestions]);

  useEffect(() => {
    return () => invalidateSuggestionListRequests();
  }, [invalidateSuggestionListRequests]);

  async function loadMore() {
    if (!canLoadMore || loadingMore) return;
    setLoadingMore(true);
    setLoadError(null);
    try {
      await loadSuggestions({ append: true, cursor: nextCursor });
    } catch (error) {
      if (isAbortedFetch(error)) return;
      setLoadError(error instanceof Error ? error.message : "More suggestions could not be loaded.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function retryCurrentList() {
    setLoadingInitial(true);
    setLoadError(null);
    let requestId: number | null = null;
    try {
      const result = await loadSuggestions({ append: false, cursor: null });
      requestId = result.requestId;
    } catch (error) {
      if (isAbortedFetch(error)) return;
      setLoadError(error instanceof Error ? error.message : "Suggestions could not be loaded.");
    } finally {
      if (requestId === null || shouldApplySuggestionListResponse({
        requestId,
        latestRequestId: suggestionListRequestIdRef.current,
      })) {
        setLoadingInitial(false);
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (form.title.trim().length < 8 || wordCount < 40 || wordCount > 250) {
      setSubmitMessage({ tone: "error", text: form.title.trim().length < 8
        ? "Give your idea a title of at least 8 characters." : "Use 40 to 250 words to explain your idea." });
      return;
    }
    if (form.suggested_date_start && form.suggested_date_end && form.suggested_date_end < form.suggested_date_start) {
      setOptionsOpen(true);
      setSubmitMessage({ tone: "error", text: "The end date must be on or after the start date." });
      return;
    }
    if (!form.open_to_any_server && !form.suggested_server_slug) {
      setOptionsOpen(true);
      setSubmitMessage({ tone: "error", text: "Choose a public server or keep the suggestion open to any server." });
      return;
    }
    setSubmitting(true);
    setNeedsLogin(false);
    setSubmitMessage({ tone: "info", text: "Sending your idea for review…" });
    try {
      const result = await fetchJsonWithRetry<SubmitPayload>("/api/events/suggestions", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(form),
        timeoutMs: 12_000,
        retries: 0,
      });
      if (!result.ok) throw new Error(result.message ?? result.error ?? "Suggestion could not be submitted.");
      showEditor(false);
      setSubmitMessage({ tone: "success", text: result.message ?? "Idea sent for review. It will appear here if approved." });
      setOptionsOpen(false);
      setForm(initialForm);
    } catch (error) {
      if (error instanceof FetchJsonError && error.status === 401) {
        setSubmitMessage(null);
        setNeedsLogin(true);
        return;
      }
      setSubmitMessage({ tone: "error", text: error instanceof Error ? error.message : "Suggestion could not be submitted." });
    } finally {
      setSubmitting(false);
    }
  }

  async function vote(suggestion: Suggestion, value: 1 | -1) {
    if (pendingVotes[suggestion.id]) return;
    const previousVote = voteState[suggestion.id] ?? suggestion.userVote ?? 0;
    const nextVote = nextSuggestionVote(previousVote, value);
    const previousSuggestion = suggestions.find((item) => item.id === suggestion.id) ?? suggestion;
    setPendingVotes((current) => ({ ...current, [suggestion.id]: true }));
    setBoardMessage(null);
    setVoteState((current) => ({ ...current, [suggestion.id]: nextVote }));
    setSuggestions((current) => current.map((item) => item.id === suggestion.id ? applyOptimisticVote(item, previousVote, nextVote) : item));
    try {
      const result = await fetchJsonWithRetry<VotePayload>(`/api/events/suggestions/${encodeURIComponent(suggestion.id)}/vote`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ vote_value: nextVote }),
        timeoutMs: 8_000,
        retries: 0,
      });
      setSuggestions((current) => current.map((item) => item.id === suggestion.id ? {
        ...item,
        upvotes: result.upvoteCount,
        downvotes: result.downvoteCount,
        netScore: result.netScore,
        totalVotes: result.upvoteCount + result.downvoteCount,
        userVote: result.userVote,
        votePercentage: result.upvoteCount + result.downvoteCount ? Math.round((result.upvoteCount / (result.upvoteCount + result.downvoteCount)) * 100) : null,
      } : item));
      setVoteState((current) => ({ ...current, [suggestion.id]: result.userVote }));
    } catch (error) {
      setBoardMessage({ tone: "error", text: error instanceof Error ? error.message : "Your vote could not be saved. Please try again." });
      setSuggestions((current) => current.map((item) => item.id === suggestion.id ? previousSuggestion : item));
      setVoteState((current) => ({ ...current, [suggestion.id]: previousVote }));
      if (error instanceof FetchJsonError && error.status === 401) {
        router.push(`/login?returnTo=${encodeURIComponent("/events/suggest")}`);
      }
    } finally {
      setPendingVotes((current) => ({ ...current, [suggestion.id]: false }));
    }
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reportDraft || pendingReports[reportDraft.suggestion.id]) return;
    setPendingReports((current) => ({ ...current, [reportDraft.suggestion.id]: true }));
    setBoardMessage(null);
    try {
      const result = await fetchJsonWithRetry<ReportPayload>(`/api/events/suggestions/${encodeURIComponent(reportDraft.suggestion.id)}/report`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ reason: reportDraft.reason, note: reportDraft.note }),
        timeoutMs: 8_000,
        retries: 0,
      });
      if (!result.ok) throw new Error(result.message ?? "Report could not be submitted.");
      setBoardMessage({ tone: "success", text: result.message ?? "Report received for moderator review." });
      setReportDraft(null);
    } catch (error) {
      if (error instanceof FetchJsonError && error.status === 401) {
        router.push(`/login?returnTo=${encodeURIComponent("/events/suggest")}`);
        return;
      }
      setBoardMessage({ tone: "error", text: error instanceof Error ? error.message : "Report could not be submitted." });
    } finally {
      setPendingReports((current) => reportDraft ? { ...current, [reportDraft.suggestion.id]: false } : current);
    }
  }

  return (
    <div className="ideas">
      <header className="ideas-hero" data-events-hero data-editing={editing}>
        {film}
        <div className="ideas-copy">
          <div className="ideas-band"><Radio size={17} /> DZN Events <span aria-hidden="true" /></div>
          <h1 ref={heading} tabIndex={-1}>{editing ? "Your " : "Community "}<em>{editing ? "idea" : "ideas"}</em></h1>
          {!editing && <p>Pitch the next competition or vote for your favourite.</p>}
          <button type="button" className={editing ? "ideas-back" : "ideas-primary"} disabled={submitting} onClick={() => showEditor(!editing)}>
            {editing ? <><ArrowLeft /> Back to voting</> : <><Plus /> {hasDraft ? "Resume draft" : "Suggest an idea"}</>}
          </button>
        </div>
      </header>

      {!editing ? (
        <section className="ideas-board" aria-label="Community voting">
          {submitMessage && <Message {...submitMessage} />}
          <div className="ideas-toolbar">
            <h2><MessageSquare /> Voting board</h2>
            <SegmentedOptions options={STATUS_OPTIONS} value={statusFilter} onChange={changeStatus} />
            <label className="ideas-sort">
              <TrendingUp aria-hidden="true" />
              <select aria-label="Sort ideas" value={sort} onChange={event => changeSort(event.target.value)}>
                {SORT_OPTIONS.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
              </select>
            </label>
          </div>
          {loadingInitial ? <InlineLoading label="Loading suggestions" /> : null}
          {loadError ? (
            <div className="grid gap-3">
              <Message tone="error" text={loadError} />
              <button type="button" onClick={retryCurrentList} className="w-fit rounded-lg border border-white/10 bg-black/30 px-4 py-2 text-xs font-black uppercase text-zinc-300 hover:text-white">
                Retry
              </button>
            </div>
          ) : null}
          {!loadError && !loadingInitial && suggestions.length === 0 && (
            statusFilter === "all_public" ? (
              <div className="ideas-empty">
                <div>
                  <h2><Sparkles /> {hasDraft ? "Your draft is ready" : "Start with a template"}</h2>
                  <p>{hasDraft ? "Continue editing or discard your draft to see templates." : "No public ideas yet. Pick a template to get started."}</p>
                </div>
                {hasDraft ? (
                  <div className="ideas-resume">
                    <strong>{form.title.trim() || "Untitled idea"}</strong>
                    <button type="button" className="ideas-back" onClick={() => {
                      if (window.confirm("Discard this draft and show the templates?")) {
                        setForm(initialForm);
                        setOptionsOpen(false);
                        setNeedsLogin(false);
                      }
                    }}>Discard draft</button>
                  </div>
                ) : (
                  <div className="ideas-templates">
                    {templates.map(t => (
                      <button key={t.format} type="button" data-art={t.art} aria-label={"Use template " + t.title} onClick={() => showEditor(true, t)}>
                        <span className="ideas-art" />
                        <span className="ideas-chip">{FORMAT_OPTIONS.find(option => option[0] === t.format)?.[1]}</span>
                        <span className="ideas-template-copy"><strong>{t.title}</strong>{t.hint}</span>
                        <ArrowRight />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="ideas-reset">
                <span>No ideas in this stage yet.</span>
                <button type="button" className="ideas-back" onClick={() => changeStatus("all_public")}>Show all ideas <ArrowRight /></button>
              </div>
            )
          )}
          {!reportDraft && boardMessage && <Message {...boardMessage} />}

          <div className="ideas-posts" aria-busy={loadingInitial || loadingMore}>
            {!loadingInitial && suggestions.map((suggestion) => (
              <SuggestionCard
                key={suggestion.id}
                suggestion={suggestion}
                onVote={vote}
                onOpenReport={(next) => {
                  setBoardMessage(null);
                  setReportDraft({ suggestion: next, reason: "unsafe_content", note: "" });
                }}
                vote={voteState[suggestion.id] ?? suggestion.userVote ?? 0}
                votePending={Boolean(pendingVotes[suggestion.id])}
                reportPending={Boolean(pendingReports[suggestion.id])}
              />
            ))}
          </div>

          {!loadingInitial && suggestions.length > 0 && <div className="ideas-paging">
            {canLoadMore ? (
              <button type="button" onClick={loadMore} disabled={loadingMore} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-cyan-300/25 bg-cyan-300/10 px-4 py-2 text-xs font-black uppercase text-cyan-50 disabled:cursor-not-allowed disabled:opacity-60">
                {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {loadingMore ? "Loading more" : "Load more"}
              </button>
            ) : null}
            {!loadingInitial && suggestions.length > 0 && !nextCursor ? <span className="text-xs font-bold uppercase text-zinc-500">End of results</span> : null}
            {suggestions.length >= MAX_ACCUMULATED_SUGGESTIONS ? <span className="text-xs font-bold uppercase text-zinc-500">Showing latest {MAX_ACCUMULATED_SUGGESTIONS}</span> : null}
          </div>}
        </section>
      ) : (
        <section className="ideas-editor">
          <form onSubmit={submit}>
            <fieldset disabled={submitting}>
              <h2><Lightbulb /> Event details</h2>
              {!hasDraft && (
                <select className={inputClass()} value="" aria-label="Start from a template" onChange={event => {
                  const template = templates.find(t => t.format === event.target.value);
                  if (template) showEditor(true, template);
                }}>
                  <option value="" disabled>Start from a template (optional)</option>
                  {templates.map(t => <option key={t.format} value={t.format}>{t.title}</option>)}
                </select>
              )}
              <Field label="Title">
                <input value={form.title} onChange={event => updateField("title", event.target.value)} required minLength={8} maxLength={90} className={inputClass()} placeholder="Event title (8–90 characters)" />
              </Field>
              <Field label="How does it work?">
                <textarea value={form.description} onChange={event => updateField("description", event.target.value)} required maxLength={2400} rows={5} className={inputClass()} placeholder="Who plays? What are the rules? How do you win?" />
              </Field>
              <div className="ideas-count" data-ready={wordCount >= 40 && wordCount <= 250}>
                <span>{wordCount} {wordCount === 1 ? "word" : "words"}</span>
                <span>{wordCount < 40 ? (40 - wordCount) + " more needed" : wordCount > 250 ? "Remove " + (wordCount - 250) + " words" : "Within 40–250 words"}</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Format">
                  <select value={form.competition_format} onChange={(event) => updateField("competition_format", event.target.value)} className={inputClass()}>
                    {FORMAT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </Field>
                <Field label="Platform">
                  <select value={form.platform} onChange={(event) => updateField("platform", event.target.value)} className={inputClass()}>
                    {PLATFORM_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </Field>
              </div>
              <small>Xbox in testing &middot; PC coming soon</small>
              <details open={optionsOpen} onToggle={event => setOptionsOpen(event.currentTarget.open)}>
                <summary>Map, server, dates &amp; notes <ChevronDown /></summary>
                <div className="ideas-extras">
                  <Field label="Map or preference">
                    <input value={form.map_name} onChange={(event) => updateField("map_name", event.target.value)} maxLength={80} className={inputClass()} placeholder="Chernarus, Livonia, any" />
                  </Field>
                  <label className="flex items-start gap-3 rounded-lg border border-white/10 bg-black/20 p-3 text-sm text-zinc-300">
                    <input type="checkbox" checked={form.open_to_any_server} onChange={(event) => updateField("open_to_any_server", event.target.checked)} className="mt-1" />
                    Open to any eligible server
                  </label>
                  {!form.open_to_any_server ? (
                    <>
                      <Field label="Suggested public server">
                        <select value={form.suggested_server_slug} onChange={(event) => updateField("suggested_server_slug", event.target.value)} className={inputClass()}>
                          <option value="">Choose a public server</option>
                          {serverOptions.map((server) => {
                            const slug = server.public_slug ?? server.slug ?? "";
                            return <option key={slug} value={slug}>{server.server_name ?? server.name ?? slug}</option>;
                          })}
                        </select>
                      </Field>
                      {!serversReady ? <span role="status">Loading servers…</span> : serverOptions.length === 0 && (
                        <button type="button" className="ideas-back" onClick={() => setServersReady(false)}>No servers found. Retry</button>
                      )}
                    </>
                  ) : null}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Preferred start">
                      <input type="date" value={form.suggested_date_start} onChange={(event) => updateField("suggested_date_start", event.target.value)} className={inputClass()} />
                    </Field>
                    <Field label="Preferred end">
                      <input type="date" value={form.suggested_date_end} onChange={(event) => updateField("suggested_date_end", event.target.value)} className={inputClass()} />
                    </Field>
                  </div>
                  <Field label="Proposed structure">
                    <textarea value={form.structure_notes} onChange={(event) => updateField("structure_notes", event.target.value)} maxLength={1000} className={`${inputClass()} min-h-24 resize-y`} placeholder="Round robin, best-of-three, timed kill race, manual referee..." />
                  </Field>
                  <Field label="Additional notes">
                    <textarea value={form.additional_notes} onChange={(event) => updateField("additional_notes", event.target.value)} maxLength={1000} className={`${inputClass()} min-h-20 resize-y`} placeholder="Scheduling constraints, referee needs, or moderation context." />
                  </Field>
                </div>
              </details>
              {submitMessage && <Message {...submitMessage} />}
              {needsLogin && (
                <p className="ideas-login" role="alert"><a href="/login?returnTo=%2Fevents%2Fsuggest" target="_blank" rel="noopener noreferrer">Sign in with Discord in a new tab</a>, then return here to submit your draft.</p>
              )}
              <button type="submit" disabled={submitting} className="ideas-primary">
                {submitting ? <Loader2 className="animate-spin" /> : <Send />} {submitting ? "Sending…" : "Submit for moderation"}
              </button>
              <small>Sign in to submit. DZN reviews ideas before public voting.</small>
            </fieldset>
          </form>
          <aside className="ideas-preview" data-art={preview.art} aria-label="Draft preview">
            <span className="ideas-art" />
            <span className="ideas-chip">Draft preview</span>
            <div>
              <small>{FORMAT_OPTIONS.find(option => option[0] === form.competition_format)?.[1]}</small>
              <h2>{form.title.trim() || "Your event title"}</h2>
              <p>{form.description || "Your description will appear here."}</p>
            </div>
          </aside>
        </section>
      )}

      {reportDraft ? (
        <dialog ref={report} className="ideas-report" aria-labelledby="ideas-report-title" onCancel={event => {
          if (pendingReports[reportDraft.suggestion.id]) event.preventDefault();
          else setReportDraft(null);
        }}>
          <form onSubmit={submitReport} className="grid gap-2">
            <div className="flex items-center gap-2">
              <Flag className="h-5 w-5 text-rose-200" />
              <h2 id="ideas-report-title">Report suggestion</h2>
            </div>
            <p className="mt-2 text-sm leading-6 text-zinc-400">{reportDraft.suggestion.title}</p>
            <div className="mt-4 grid gap-4">
              <Field label="Reason">
                <select value={reportDraft.reason} onChange={(event) => setReportDraft((current) => current ? { ...current, reason: event.target.value } : current)} className={inputClass()}>
                  {REPORT_REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
              <Field label="Optional note">
                <textarea value={reportDraft.note} onChange={(event) => setReportDraft((current) => current ? { ...current, note: event.target.value } : current)} maxLength={280} className={`${inputClass()} min-h-24 resize-y`} />
              </Field>
            </div>
            {boardMessage && <Message {...boardMessage} />}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" disabled={pendingReports[reportDraft.suggestion.id]} onClick={() => setReportDraft(null)} className="rounded-lg border border-white/10 bg-black/30 px-4 py-2 text-xs font-black uppercase text-zinc-300 hover:text-white">
                Cancel
              </button>
              <button type="submit" disabled={Boolean(pendingReports[reportDraft.suggestion.id])} className="inline-flex items-center gap-2 rounded-lg border border-rose-300/25 bg-rose-300/10 px-4 py-2 text-xs font-black uppercase text-rose-100 disabled:cursor-not-allowed disabled:opacity-60">
                {pendingReports[reportDraft.suggestion.id] ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flag className="h-4 w-4" />}
                {pendingReports[reportDraft.suggestion.id] ? "Submitting" : "Submit report"}
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </div>
  );
}

function SegmentedOptions({ options, value, onChange }: { options: readonly (readonly [string, string])[]; value: string; onChange: (value: string) => void }) {
  return (
    <div className="ideas-filters" role="group" aria-label="Filter by status">
      {options.map(([nextValue, label]) => (
        <button
          key={nextValue}
          type="button"
          onClick={() => onChange(nextValue)}
          aria-pressed={value === nextValue}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function SuggestionCard({
  suggestion,
  onVote,
  onOpenReport,
  vote,
  votePending,
  reportPending,
}: {
  suggestion: Suggestion;
  onVote: (suggestion: Suggestion, value: 1 | -1) => void;
  onOpenReport: (suggestion: Suggestion) => void;
  vote: number;
  votePending: boolean;
  reportPending: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const shorten = suggestion.description.length > 195;
  const excerpt = suggestion.description.slice(0, 190).replace(/\s+\S*$/, "");
  return (
    <article className="ideas-post">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-cyan-300/25 bg-cyan-300/10 px-2 py-1 text-[10px] font-black uppercase text-cyan-100">{formatLabel(suggestion.status)}</span>
            <span className="text-xs font-bold text-zinc-500">{new Date(suggestion.submittedAt).toLocaleDateString()}</span>
          </div>
          <h3 className="mt-2 text-xl font-black text-white">{suggestion.title}</h3>
        </div>
        {suggestion.convertedEventSlug ? (
          <Link href={eventUrl(suggestion.convertedEventSlug)} className="rounded-lg border border-emerald-300/30 bg-emerald-300/10 px-3 py-2 text-[11px] font-black uppercase text-emerald-100">
            Converted to Event
          </Link>
        ) : suggestion.status === "converted_to_event" ? (
          <span className="rounded-lg border border-emerald-300/20 bg-emerald-300/[0.06] px-3 py-2 text-[11px] font-black uppercase text-emerald-100">
            Draft under creator review
          </span>
        ) : null}
      </div>
      <p className="mt-3 text-sm leading-6 text-zinc-300">
        {shorten && !expanded ? excerpt + "\u2026" : suggestion.description}
      </p>
      {shorten && (
        <button type="button" className="ideas-read" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
          {expanded ? "Show less" : "Read full idea"} <ChevronDown size={15} />
        </button>
      )}
      <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-bold uppercase text-zinc-400">
        <span>{formatLabel(suggestion.competitionFormat)}</span>
        <span>/</span>
        <span>{formatLabel(suggestion.platform)}</span>
        {suggestion.mapName ? <><span>/</span><span>{suggestion.mapName}</span></> : null}
        <span>/</span>
        <span>{suggestedServerLabel(suggestion)}</span>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="ideas-votes">
          <VoteButton active={vote === 1} disabled={votePending} label={`${suggestion.upvotes} upvotes`} onClick={() => onVote(suggestion, 1)} icon="up" />
          <VoteButton active={vote === -1} disabled={votePending} label={`${suggestion.downvotes} downvotes`} onClick={() => onVote(suggestion, -1)} icon="down" />
          <span className="rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs font-black text-zinc-300">Net {suggestion.netScore}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          <button type="button" disabled={reportPending} onClick={() => onOpenReport(suggestion)} className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-xs font-black text-zinc-300 hover:text-white disabled:cursor-not-allowed disabled:opacity-60">
            {reportPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Flag className="h-3.5 w-3.5" />}
            {reportPending ? "Reporting" : "Report"}
          </button>
          {suggestion.votePercentage !== null ? <span>{suggestion.votePercentage}% support</span> : null}
          <span>{suggestion.totalVotes} {suggestion.totalVotes === 1 ? "vote" : "votes"}</span>
        </div>
      </div>
      {suggestion.votePercentage !== null && (
        <div aria-hidden="true" className="ideas-support">
          <span style={{ width: Math.max(0, Math.min(100, suggestion.votePercentage)) + "%" }} />
        </div>
      )}
      {suggestion.creatorResponse ? (
        <div className="mt-4 rounded-lg border border-emerald-300/20 bg-emerald-300/[0.06] p-3 text-sm text-emerald-50">
          <CheckCircle2 className="mr-2 inline h-4 w-4" />
          {suggestion.creatorResponse}
        </div>
      ) : null}
    </article>
  );
}

function VoteButton({ active, label, icon, onClick, disabled }: { active: boolean; label: string; icon: "up" | "down"; onClick: () => void; disabled: boolean }) {
  const Icon = icon === "up" ? ArrowUp : ArrowDown;
  return (
    <button type="button" disabled={disabled} aria-busy={disabled} aria-pressed={active} data-vote={icon} onClick={onClick} className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-black disabled:cursor-not-allowed disabled:opacity-60 ${active ? "border-cyan-300/40 bg-cyan-300/12 text-cyan-50" : "border-white/10 bg-black/25 text-zinc-300 hover:text-white"}`}>
      <Icon className="h-3.5 w-3.5" />
      {disabled ? "Saving" : label}
    </button>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-2">
      <span className="text-[11px] font-black uppercase tracking-[0.16em] text-zinc-400">{label}</span>
      {children}
    </label>
  );
}

function Message({ tone, text }: { tone: "success" | "error" | "info"; text: string }) {
  const classes = tone === "success"
    ? "border-emerald-300/25 bg-emerald-300/10 text-emerald-100"
    : tone === "error"
      ? "border-rose-300/25 bg-rose-300/10 text-rose-100"
      : "border-cyan-300/25 bg-cyan-300/10 text-cyan-100";
  return <div role={tone === "error" ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${classes}`}>{text}</div>;
}

function InlineLoading({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.035] p-3 text-sm text-zinc-300" aria-busy="true">
      <Loader2 className="h-4 w-4 animate-spin text-cyan-200" />
      {label}
    </div>
  );
}

function inputClass() {
  return "min-h-11 rounded-lg border border-white/10 bg-black/35 px-3 py-2 text-sm text-white outline-none transition focus:border-cyan-300/45 focus:ring-2 focus:ring-cyan-300/10";
}

function formatLabel(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function suggestedServerLabel(suggestion: Suggestion) {
  if (suggestion.suggestedServerName) return suggestion.suggestedServerName;
  if (suggestion.suggestedServerScope === "specific_server_unavailable") return "Specific Server Unavailable";
  return formatLabel(suggestion.suggestedServerScope);
}

function mergeSuggestions(current: Suggestion[], incoming: Suggestion[]) {
  const byId = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()];
}

function dedupeSuggestions(incoming: Suggestion[]) {
  return mergeSuggestions([], incoming);
}

function applyOptimisticVote(suggestion: Suggestion, previousVote: -1 | 0 | 1, nextVote: -1 | 0 | 1): Suggestion {
  let upvotes = suggestion.upvotes;
  let downvotes = suggestion.downvotes;
  if (previousVote === 1) upvotes -= 1;
  if (previousVote === -1) downvotes -= 1;
  if (nextVote === 1) upvotes += 1;
  if (nextVote === -1) downvotes += 1;
  upvotes = Math.max(0, upvotes);
  downvotes = Math.max(0, downvotes);
  const totalVotes = upvotes + downvotes;
  return {
    ...suggestion,
    upvotes,
    downvotes,
    netScore: upvotes - downvotes,
    totalVotes,
    userVote: nextVote,
    votePercentage: totalVotes ? Math.round((upvotes / totalVotes) * 100) : null,
  };
}
