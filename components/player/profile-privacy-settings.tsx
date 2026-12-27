"use client";

import { ExternalLink, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import field from "./profile-station.module.css";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { PublicProfileOwnerPreviewPanel } from "@/components/player/public-profile-owner-preview-panel";
import { CommunityDirectoryConsent } from "@/components/player/community-directory-consent";

type PrivacyPreferenceKey =
  | "public_profile_enabled"
  | "show_display_name"
  | "show_discord_identity"
  | "show_gameplay_summary"
  | "show_featured_server"
  | "show_xp_progress"
  | "show_challenge_progress"
  | "show_calling_cards"
  | "show_award_dates";

type PrivacyPreferences = Record<PrivacyPreferenceKey, boolean>;

type PrivacySection = {
  key: PrivacyPreferenceKey;
  label: string;
  description: string;
  default_value: boolean;
  enabled: boolean;
};

type PrivacyPayload = {
  ok: true;
  settings: PrivacyPreferences;
  sections: PrivacySection[];
  public_profile_status: "published" | "preferences_saved" | "private_by_default";
  public_profile_handle: string | null;
  public_profile_href: string | null;
  source: "player_profile_privacy_preferences" | "defaults" | "unavailable";
  updated_at: string | null;
  private: true;
  presentation_only: true;
  message: string;
  fairness_boundary: string[];
};

type PrivacyState =
  | { status: "loading"; data: null; message: null }
  | { status: "ready"; data: PrivacyPayload; message: string | null }
  | { status: "saving"; data: PrivacyPayload; message: string }
  | { status: "error"; data: PrivacyPayload | null; message: string };

async function requestPrivacyPreferences(): Promise<PrivacyPayload> {
  const response = await fetch("/api/player/profile/privacy", { cache: "no-store", credentials: "include" });
  const payload = (await response.json().catch(() => null)) as Partial<PrivacyPayload> & { message?: string } | null;

  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message ?? "Profile privacy settings are not available right now.");
  }

  return payload as PrivacyPayload;
}

async function updatePrivacyPreference(key: PrivacyPreferenceKey, enabled: boolean): Promise<PrivacyPayload> {
  const response = await fetch("/api/player/profile/privacy", {
    method: "PATCH",
    cache: "no-store",
    credentials: "include",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({ settings: { [key]: enabled } }),
  });
  const payload = (await response.json().catch(() => null)) as Partial<PrivacyPayload> & { message?: string } | null;

  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.message ?? "Profile privacy setting could not be saved.");
  }

  return payload as PrivacyPayload;
}

export function PlayerProfilePrivacySettings({ onSaved }: { onSaved?: () => void } = {}) {
  const [verifiedHandle, setVerifiedHandle] = useState<string | null>(null);
  const [state, setState] = useState<PrivacyState>({ status: "loading", data: null, message: null });

  useEffect(() => {
    let active = true;
    requestPrivacyPreferences()
      .then((data) => {
        if (active) setState({ status: "ready", data, message: null });
      })
      .catch((error: unknown) => {
        if (active) setState({ status: "error", data: null, message: errorMessage(error) });
      });

    return () => {
      active = false;
    };
  }, []);

  const publicStatus = useMemo(() => {
    const data = state.data;
    if (!data) return { label: "Checking", tone: "border-slate-300/20 bg-white/8 text-slate-100" };
    if (data.public_profile_status === "published") {
      return { label: "Published", tone: "border-emerald-300/35 bg-emerald-300/12 text-emerald-100" };
    }
    if (data.settings.public_profile_enabled) {
      return { label: "Preferences saved", tone: "border-cyan-300/35 bg-cyan-300/12 text-cyan-100" };
    }
    return { label: "Private by default", tone: "border-amber-300/35 bg-amber-300/12 text-amber-100" };
  }, [state.data]);

  async function onToggle(key: PrivacyPreferenceKey, enabled: boolean) {
    if (!state.data || state.status === "saving") return;
    const previous = state.data;
    const optimistic = {
      ...previous,
      settings: { ...previous.settings, [key]: enabled },
      sections: previous.sections.map((section) => section.key === key ? { ...section, enabled } : section),
    };
    setState({ status: "saving", data: optimistic, message: "Saving profile display preferences." });

    try {
      const next = await updatePrivacyPreference(key, enabled);
      setState({ status: "ready", data: next, message: "Profile display preferences saved." });
      onSaved?.();
    } catch (error) {
      setState({ status: "error", data: previous, message: errorMessage(error) });
    }
  }

  return (
    <section id="profile-settings" className={field.privacy} aria-busy={state.status === "loading"}>
      <div className={field.flex}>
        <h2><ShieldCheck aria-hidden="true" /> Profile Privacy Preferences</h2>
        <span className={`inline-flex w-fit items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-black uppercase ${publicStatus.tone}`}>
          {state.data?.settings.public_profile_enabled ? <Eye aria-hidden="true" className="h-4 w-4" /> : <EyeOff aria-hidden="true" className="h-4 w-4" />}
          {state.status === "saving" ? "Saving…" : publicStatus.label}
        </span>
      </div>

      {state.status === "loading" ? (
        <div className="mt-5 flex items-center gap-2 rounded-md border border-white/10 bg-white/6 p-4 text-sm font-semibold text-slate-300">
          <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
          Loading profile privacy preferences
        </div>
      ) : null}

      {state.data ? (
        <div className={field.privacyGrid}>
          <CommunityDirectoryConsent
            handle={state.data.settings.public_profile_enabled ? state.data.public_profile_handle : null}
            canCopy={state.status !== "saving" && !!verifiedHandle && verifiedHandle === state.data.public_profile_handle}
          />
          <div className={field.switchPanel}>
            <div className={field.flex}>
              <h3>What people see</h3>
              <button type="button" className={field.jump} disabled={state.status === "saving"} onClick={() => {
                const preview = document.getElementById("profile-visitor-view");
                preview?.focus({ preventScroll: true });
                preview?.scrollIntoView({ block:"start" });
              }}>Preview ↓</button>
            </div>
            <p>{state.data.settings.public_profile_enabled
              ? "Each switch saves automatically."
              : "Your profile is private. These settings apply when you publish."}</p>
            <div className={field.switches}>
            {state.data.sections.map((section) => (
              <PrivacyToggle
                key={section.key}
                section={section}
                saving={state.status === "saving"}
                onToggle={onToggle}
              />
            ))}
            </div>
            <div role="status" className={field.feedback} data-error={state.status === "error"}>
              {state.status === "saving" && <Loader2 aria-hidden="true" className="animate-spin" />}
              {state.message || (state.data.updated_at ? "Last saved · " + formatSavedAt(state.data.updated_at) : "No saved changes yet")}
            </div>
            <details className={field.fold}>
              <summary>How privacy works</summary>
              <p>Choose which approved sections can appear on your public DZN profile link. Profile attribution across other DZN surfaces remains blocked.</p>
              <p>{state.data.message}</p>
              {state.data.fairness_boundary.map(line => <p key={line}>{line}</p>)}
              {state.status !== "saving" && state.data.settings.public_profile_enabled && state.data.public_profile_status === "published" && state.data.public_profile_href ? (
                <Link href={state.data.public_profile_href} className={field.textLink}>
                  View Public Profile <ExternalLink aria-hidden="true" />
                </Link>
              ) : null}
            </details>
          </div>
          {state.status === "saving" ? <div className={field.preview} role="status">Updating visitor preview…</div> :
          <PublicProfileOwnerPreviewPanel
            publicProfileEnabled={state.data.settings.public_profile_enabled}
            publicProfileHref={state.data.public_profile_href}
            publicProfileHandle={state.data.public_profile_handle}
            onVerifiedHandle={setVerifiedHandle}
            sections={state.data.sections}
          />}
        </div>
      ) : null}
      {state.status === "error" && !state.data && <p role="alert" className={field.feedback}>{state.message}</p>}
    </section>
  );
}

const captions: Record<PrivacyPreferenceKey, string> = {
  public_profile_enabled: "Let visitors open your DZN profile.",
  show_display_name: "Your DZN player name.",
  show_discord_identity: "Your Discord photo and connection status.",
  show_gameplay_summary: "Stats across linked public servers.",
  show_featured_server: "A highlight from a linked server.",
  show_xp_progress: "XP and items you also share in the Vault.",
  show_challenge_progress: "Progress on challenges you enter.",
  show_calling_cards: "Calling cards you’ve earned.",
  show_award_dates: "When you earned each award.",
};

function PrivacyToggle({
  section,
  saving,
  onToggle,
}: {
  section: PrivacySection;
  saving: boolean;
  onToggle: (key: PrivacyPreferenceKey, enabled: boolean) => void;
}) {
  const enabled = section.enabled;
  return (
    <button
      type="button"
      onClick={() => onToggle(section.key, !enabled)}
      disabled={saving}
      className={field.switchRow}
      data-master={section.key === "public_profile_enabled"}
      aria-describedby={"setting-" + section.key}
      aria-pressed={enabled}
      aria-label={`${enabled ? "Hide" : "Show"} ${section.label} on public profile surfaces`}
    >
      <span>
        <strong>{section.label}</strong>
        <span id={"setting-" + section.key}>{captions[section.key] ?? section.description}</span>
      </span>
      <span aria-hidden="true" className={field.toggle}><i /></span>
    </button>
  );
}

function formatSavedAt(value: string | null) {
  if (!value) return "not saved yet";
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "saved recently";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Profile privacy settings are not available right now.";
}
