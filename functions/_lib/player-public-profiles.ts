import { requireDb } from "./db";
import { readTrustedPlayerFeaturedServer, readTrustedPlayerGameplayAggregate } from "./player-stat-bridge";
import { readActiveStoreSupporterCards } from "./store-entitlements";
import type { Env, SessionUser } from "./types";

export type PlayerPublicProfilePreferences = {
  public_profile_enabled: boolean;
  show_discord_identity: boolean;
  show_display_name: boolean;
  show_gameplay_summary: boolean;
  show_featured_server: boolean;
  show_xp_progress: boolean;
  show_challenge_progress: boolean;
  show_calling_cards: boolean;
  show_award_dates: boolean;
};

export type PlayerPublicProfileHandle = {
  handle: string;
  href: string;
  status: "active" | "disabled";
  created_at: string | null;
  updated_at: string | null;
};

export type PublicProfileLink = {
  handle: string;
  href: string;
  avatar_url?: string | null;
};

type PublicProfileLinkRow = {
  discord_id: string | null;
  handle: string | null;
  avatar: string | null;
  discord_identity_enabled: number | null;
};

export type PublicDiscordAvatarSource = {
  discord_id: string;
  avatar_hash: string;
};

export type PublicPlayerProfilePayload = {
  ok: true;
  handle: string;
  href: string;
  display_name: string;
  discord_profile: {
    visible: boolean;
    connected: boolean;
    avatar_url: string | null;
  };
  published_at: string | null;
  updated_at: string | null;
  sections: {
    display_name: {
      visible: boolean;
      value: string | null;
    };
    gameplay_summary: {
      visible: boolean;
      totals: {
        kills: number;
        deaths: number;
        ranked_deaths: number;
        suicides: number;
        longest_kill_distance: number;
        linked_public_servers: number;
      } | null;
      last_seen_at: string | null;
    };
    featured_server: {
      visible: boolean;
      server: {
        public_slug: string;
        href: string;
        server_name: string;
        server_type: string;
        platform: string | null;
        map_name: string | null;
        kills: number;
        deaths: number;
        longest_kill_distance: number;
        last_seen_at: string | null;
      } | null;
    };
    xp_progress: {
      visible: boolean;
      status: "not_available_yet" | "hidden";
      message: string;
    };
    challenge_progress: {
      visible: boolean;
      status: "not_available_yet" | "hidden";
      message: string;
    };
    calling_cards: {
      visible: boolean;
      status: "available" | "not_available_yet" | "hidden";
      message: string;
      items: Array<{ product_key: string; name: string; granted_at: string }>;
    };
    award_dates: {
      visible: boolean;
      status: "not_available_yet" | "hidden";
      message: string;
    };
  };
  privacy: {
    public_profile_enabled: true;
    visible_sections: string[];
  };
  safety: {
    public_safe: true;
    read_only: true;
    presentation_only: true;
    private_identifiers_exposed: false;
    raw_award_evidence_exposed: false;
  };
  fairness_boundary: string[];
};

type ExistingPublicProfileRow = {
  handle: string;
  status: "active" | "disabled" | null;
  created_at: string | null;
  updated_at: string | null;
};

type PublicPlayerProfileOwnerRow = ExistingPublicProfileRow & {
  user_id: string;
  discord_id: string;
  username: string | null;
  avatar: string | null;
  public_profile_enabled: number | null;
  show_display_name: number | null;
  show_gameplay_summary: number | null;
  show_featured_server: number | null;
  show_xp_progress: number | null;
  show_challenge_progress: number | null;
  show_calling_cards: number | null;
  show_award_dates: number | null;
  preferences_updated_at: string | null;
};

type PublicPlayerAggregateRow = {
  linked_public_servers: number | null;
  kills: number | null;
  deaths: number | null;
  ranked_deaths: number | null;
  suicides: number | null;
  longest_kill_distance: number | null;
  last_seen_at: string | null;
};

const fallbackHandlePrefix = "dzn-player";
const maxPublicProfileLinkLookupIds = 100;
const publicProfileLinkLookupChunkSize = 50;
export function publicProfileHref(handle: string) {
  return `/players/${handle}`;
}

export async function readPublicProfileLinksByDiscordIds(
  env: Env,
  discordIds: Array<string | null | undefined>,
): Promise<Map<string, PublicProfileLink>> {
  const ids = uniqueDiscordIds(discordIds).slice(0, maxPublicProfileLinkLookupIds);
  const links = new Map<string, PublicProfileLink>();
  if (ids.length === 0 || !env.DB) return links;

  const db = requireDb(env);
  for (let index = 0; index < ids.length; index += publicProfileLinkLookupChunkSize) {
    const chunk = ids.slice(index, index + publicProfileLinkLookupChunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    const consentAwareRows = await db
      .prepare(
        `SELECT
          users.discord_id,
          users.avatar,
          player_public_profiles.handle,
          player_public_discord_identity_preferences.enabled AS discord_identity_enabled
         FROM users
         INNER JOIN player_public_profiles ON player_public_profiles.user_id = users.id
         INNER JOIN player_profile_privacy_preferences
           ON player_profile_privacy_preferences.user_id = users.id
         LEFT JOIN player_public_discord_identity_preferences
           ON player_public_discord_identity_preferences.user_id = users.id
         WHERE users.discord_id IN (${placeholders})
           AND player_public_profiles.status = 'active'
           AND player_profile_privacy_preferences.public_profile_enabled = 1`,
      )
      .bind(...chunk)
      .all<PublicProfileLinkRow>()
      .catch(() => null);

    // Public handles existed before the independent Discord identity consent table.
    // Keep those links working while failing closed for avatar disclosure.
    const rows = consentAwareRows ?? await db
      .prepare(
        `SELECT
          users.discord_id,
          NULL AS avatar,
          player_public_profiles.handle,
          0 AS discord_identity_enabled
         FROM users
         INNER JOIN player_public_profiles ON player_public_profiles.user_id = users.id
         INNER JOIN player_profile_privacy_preferences
           ON player_profile_privacy_preferences.user_id = users.id
         WHERE users.discord_id IN (${placeholders})
           AND player_public_profiles.status = 'active'
           AND player_profile_privacy_preferences.public_profile_enabled = 1`,
      )
      .bind(...chunk)
      .all<PublicProfileLinkRow>()
      .catch(() => null);

    if (!rows) return links;

    for (const row of rows.results ?? []) {
      if (!row.discord_id || !row.handle) continue;
      links.set(row.discord_id, {
        handle: row.handle,
        href: publicProfileHref(row.handle),
        avatar_url: row.discord_identity_enabled === 1 && validDiscordAvatar(row.discord_id, row.avatar)
          ? `/api/public/players/${encodeURIComponent(row.handle)}/avatar`
          : null,
      });
    }
  }

  return links;
}

export function normalizePublicProfileHandle(value: unknown) {
  return normalizeHandleToken(value, 48);
}

function normalizeHandleToken(value: unknown, maxLength: number) {
  const source = typeof value === "string" ? value : "";
  const boundedMaxLength = Math.max(3, Math.min(Math.trunc(maxLength), 48));
  const normalized = source
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, boundedMaxLength)
    .replace(/^-+|-+$/g, "");
  return normalized.length >= 3 ? normalized : fallbackHandlePrefix;
}

function uniqueDiscordIds(values: Array<string | null | undefined>) {
  const ids = new Set<string>();
  for (const value of values) {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed) ids.add(trimmed);
  }
  return [...ids];
}

export async function readCurrentPublicProfileHandle(env: Env, userId: string): Promise<PlayerPublicProfileHandle | null> {
  const db = requireDb(env);
  const row = await db
    .prepare(
      `SELECT handle, status, created_at, updated_at
       FROM player_public_profiles
       WHERE user_id = ?
       LIMIT 1`,
    )
    .bind(userId)
    .first<ExistingPublicProfileRow>();

  if (!row?.handle) return null;
  return {
    handle: row.handle,
    href: publicProfileHref(row.handle),
    status: row.status === "disabled" ? "disabled" : "active",
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function ensureCurrentPublicProfileHandle(
  env: Env,
  user: SessionUser,
  knownProfile?: PlayerPublicProfileHandle | null,
): Promise<PlayerPublicProfileHandle> {
  const existing = knownProfile === undefined
    ? await readCurrentPublicProfileHandle(env, user.id)
    : knownProfile;
  if (existing?.status === "active") return existing;

  const db = requireDb(env);
  const baseHandle = normalizeHandleToken(user.username, 39);
  const now = new Date().toISOString();

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const suffix = crypto.randomUUID().slice(0, attempt === 0 ? 6 : 8).toLowerCase();
    const candidate = normalizePublicProfileHandle(`${baseHandle}-${suffix}`);
    const existingHandle = await db
      .prepare("SELECT user_id FROM player_public_profiles WHERE handle = ? LIMIT 1")
      .bind(candidate)
      .first<{ user_id: string }>();
    if (existingHandle && existingHandle.user_id !== user.id) continue;

    try {
      const activated = await db
        .prepare(
          `INSERT INTO player_public_profiles (
            id,
            user_id,
            handle,
            status,
            created_at,
            updated_at
          ) VALUES (?, ?, ?, 'active', ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET
            status = 'active',
            updated_at = excluded.updated_at
          RETURNING handle, status, created_at, updated_at`,
        )
        .bind(crypto.randomUUID(), user.id, candidate, now, now)
        .first<ExistingPublicProfileRow>();
      if (!activated?.handle) throw new Error("public_profile_handle_unavailable");
      return {
        handle: activated.handle,
        href: publicProfileHref(activated.handle),
        status: activated.status === "disabled" ? "disabled" : "active",
        created_at: activated.created_at,
        updated_at: activated.updated_at,
      };
    } catch (error) {
      if (attempt < 9 && isHandleCollision(error)) continue;
      throw error;
    }
  }

  throw new Error("public_profile_handle_unavailable");
}

function isHandleCollision(error: unknown) {
  return error instanceof Error && /unique constraint failed: player_public_profiles\.handle|constraint failed/i.test(error.message);
}

export async function readPublicPlayerProfileByHandle(env: Env, rawHandle: unknown): Promise<PublicPlayerProfilePayload | null> {
  const handle = normalizeLookupHandle(rawHandle);
  if (!handle) return null;

  const db = requireDb(env);
  const row = await db
    .prepare(
      `SELECT
        player_public_profiles.user_id,
        player_public_profiles.handle,
        player_public_profiles.status,
        player_public_profiles.created_at,
        player_public_profiles.updated_at,
        users.discord_id,
        users.username,
        users.avatar,
        player_profile_privacy_preferences.public_profile_enabled,
        player_profile_privacy_preferences.show_display_name,
        player_profile_privacy_preferences.show_gameplay_summary,
        player_profile_privacy_preferences.show_featured_server,
        player_profile_privacy_preferences.show_xp_progress,
        player_profile_privacy_preferences.show_challenge_progress,
        player_profile_privacy_preferences.show_calling_cards,
        player_profile_privacy_preferences.show_award_dates,
        player_profile_privacy_preferences.updated_at AS preferences_updated_at
       FROM player_public_profiles
       INNER JOIN users ON users.id = player_public_profiles.user_id
       INNER JOIN player_profile_privacy_preferences
         ON player_profile_privacy_preferences.user_id = player_public_profiles.user_id
       WHERE player_public_profiles.handle = ?
         AND player_public_profiles.status = 'active'
         AND player_profile_privacy_preferences.public_profile_enabled = 1
       LIMIT 1`,
    )
    .bind(handle)
    .first<PublicPlayerProfileOwnerRow>();

  if (!row?.discord_id || row.public_profile_enabled !== 1) return null;

  const preferences = rowToPreferences(row);
  preferences.show_discord_identity = await readDiscordIdentityConsent(db, row.user_id);
  const supporterCardLivemode = env.STRIPE_SECRET_KEY?.startsWith("sk_live_")
    ? true
    : env.STRIPE_SECRET_KEY?.startsWith("sk_test_")
      ? false
      : null;
  const [aggregate, featuredServer, supporterCards] = await Promise.all([
    preferences.show_gameplay_summary ? readPublicPlayerAggregate(db, row.discord_id) : Promise.resolve(null),
    preferences.show_featured_server ? readPublicPlayerFeaturedServer(db, row.discord_id) : Promise.resolve(null),
    preferences.show_calling_cards && supporterCardLivemode !== null
      ? readActiveStoreSupporterCards(db, row.user_id, supporterCardLivemode)
      : Promise.resolve([]),
  ]);

  const visibleSections = visiblePublicProfileSections(preferences);
  const displayName = preferences.show_display_name ? safeDisplayName(row.username) : "DZN Player";
  const discordAvatarUrl = preferences.show_discord_identity && validDiscordAvatar(row.discord_id, row.avatar)
    ? `/api/public/players/${encodeURIComponent(row.handle)}/avatar`
    : null;

  return {
    ok: true,
    handle: row.handle,
    href: publicProfileHref(row.handle),
    display_name: displayName,
    discord_profile: {
      visible: preferences.show_discord_identity,
      connected: preferences.show_discord_identity,
      avatar_url: discordAvatarUrl,
    },
    published_at: row.created_at,
    updated_at: latestDateString(row.updated_at, row.preferences_updated_at),
    sections: {
      display_name: {
        visible: preferences.show_display_name,
        value: preferences.show_display_name ? displayName : null,
      },
      gameplay_summary: {
        visible: preferences.show_gameplay_summary,
        totals: preferences.show_gameplay_summary ? {
          kills: numberOrZero(aggregate?.kills),
          deaths: numberOrZero(aggregate?.deaths),
          ranked_deaths: numberOrZero(aggregate?.ranked_deaths),
          suicides: numberOrZero(aggregate?.suicides),
          longest_kill_distance: numberOrZero(aggregate?.longest_kill_distance),
          linked_public_servers: numberOrZero(aggregate?.linked_public_servers),
        } : null,
        last_seen_at: preferences.show_gameplay_summary ? aggregate?.last_seen_at ?? null : null,
      },
      featured_server: {
        visible: preferences.show_featured_server,
        server: preferences.show_featured_server && featuredServer ? {
          public_slug: featuredServer.public_slug,
          href: `/servers/profile?slug=${encodeURIComponent(featuredServer.public_slug)}`,
          server_name: featuredServer.server_name || "DZN Server",
          server_type: featuredServer.server_type || "DayZ",
          platform: featuredServer.platform,
          map_name: featuredServer.map_name,
          kills: numberOrZero(featuredServer.kills),
          deaths: numberOrZero(featuredServer.deaths),
          longest_kill_distance: numberOrZero(featuredServer.longest_kill_distance),
          last_seen_at: featuredServer.last_seen_at,
        } : null,
      },
      xp_progress: futureEarnedSection(preferences.show_xp_progress, "XP progress is not published until trusted award sources exist."),
      challenge_progress: futureEarnedSection(preferences.show_challenge_progress, "Challenge progress is not published until challenge participation exists."),
      calling_cards: {
        visible: preferences.show_calling_cards,
        status: !preferences.show_calling_cards ? "hidden" : supporterCards.length ? "available" : "not_available_yet",
        message: !preferences.show_calling_cards
          ? "This section is hidden by the player's saved profile preferences."
          : supporterCards.length ? "Account-bound DZN supporter cards." : "No supporter cards are available yet.",
        items: supporterCards.map((card) => ({ product_key: card.product_key, name: card.product_name, granted_at: card.granted_at })),
      },
      award_dates: futureEarnedSection(preferences.show_award_dates, "Award dates are not published until public-safe award records exist."),
    },
    privacy: {
      public_profile_enabled: true,
      visible_sections: visibleSections,
    },
    safety: {
      public_safe: true,
      read_only: true,
      presentation_only: true,
      private_identifiers_exposed: false,
      raw_award_evidence_exposed: false,
    },
    fairness_boundary: [
      "Public player profiles are opt-in display surfaces only.",
      "Hidden profile sections are omitted from this response.",
      "No Discord IDs, DZN user IDs, raw player IDs, raw award evidence, payment state, or owner state is returned.",
      "Profile visibility cannot alter billing, rankings, discovery, reviews, badges, seasons, events, Server Wars, CTF, XP awards, calling-card awards, or competitive eligibility.",
    ],
  };
}

export async function readPublicDiscordAvatarSource(env: Env, rawHandle: unknown): Promise<PublicDiscordAvatarSource | null> {
  const handle = normalizeLookupHandle(rawHandle);
  if (!handle) return null;
  const row = await requireDb(env)
    .prepare(
      `SELECT users.discord_id, users.avatar
       FROM player_public_profiles
       INNER JOIN users ON users.id = player_public_profiles.user_id
       INNER JOIN player_profile_privacy_preferences
         ON player_profile_privacy_preferences.user_id = player_public_profiles.user_id
       INNER JOIN player_public_discord_identity_preferences
         ON player_public_discord_identity_preferences.user_id = player_public_profiles.user_id
       WHERE player_public_profiles.handle = ?
         AND player_public_profiles.status = 'active'
         AND player_profile_privacy_preferences.public_profile_enabled = 1
         AND player_public_discord_identity_preferences.enabled = 1
       LIMIT 1`,
    )
    .bind(handle)
    .first<{ discord_id: string | null; avatar: string | null }>()
    .catch(() => null);
  if (!row?.discord_id || !validDiscordAvatar(row.discord_id, row.avatar)) return null;
  return { discord_id: row.discord_id, avatar_hash: row.avatar! };
}

function validDiscordAvatar(discordId: string, avatarHash: string | null) {
  return /^\d{16,22}$/.test(discordId)
    && typeof avatarHash === "string"
    && /^[a-zA-Z0-9_]{8,128}$/.test(avatarHash);
}

function normalizeLookupHandle(value: unknown) {
  if (typeof value !== "string") return null;
  const handle = value.trim().toLowerCase();
  if (handle.length < 3 || handle.length > 48) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(handle)) return null;
  if (handle.includes("--")) return null;
  return handle;
}

function rowToPreferences(row: PublicPlayerProfileOwnerRow): PlayerPublicProfilePreferences {
  return {
    public_profile_enabled: row.public_profile_enabled === 1,
    show_discord_identity: false,
    show_display_name: row.show_display_name !== 0,
    show_gameplay_summary: row.show_gameplay_summary !== 0,
    show_featured_server: row.show_featured_server !== 0,
    show_xp_progress: row.show_xp_progress !== 0,
    show_challenge_progress: row.show_challenge_progress !== 0,
    show_calling_cards: row.show_calling_cards !== 0,
    show_award_dates: row.show_award_dates === 1,
  };
}

async function readDiscordIdentityConsent(db: D1Database, userId: string) {
  const row = await db.prepare(
    "SELECT enabled FROM player_public_discord_identity_preferences WHERE user_id = ? LIMIT 1",
  ).bind(userId).first<{ enabled: number | null }>().catch(() => null);
  return row?.enabled === 1;
}

async function readPublicPlayerAggregate(db: D1Database, discordId: string) {
  const result = await readTrustedPlayerGameplayAggregate(db, discordId);
  if (!result) return null;
  return {
    linked_public_servers: result.linked_public_servers,
    kills: result.total_kills,
    deaths: result.total_deaths,
    ranked_deaths: result.ranked_deaths ?? 0,
    suicides: result.total_suicides,
    longest_kill_distance: result.longest_kill_distance,
    last_seen_at: result.last_seen_at,
  } satisfies PublicPlayerAggregateRow;
}

async function readPublicPlayerFeaturedServer(db: D1Database, discordId: string) {
  return await readTrustedPlayerFeaturedServer(db, discordId);
}

function futureEarnedSection(visible: boolean, visibleMessage: string) {
  return {
    visible,
    status: visible ? "not_available_yet" as const : "hidden" as const,
    message: visible ? visibleMessage : "This section is hidden by the player's saved profile preferences.",
  };
}

function visiblePublicProfileSections(preferences: PlayerPublicProfilePreferences) {
  const sections: string[] = [];
  if (preferences.show_display_name) sections.push("display_name");
  if (preferences.show_discord_identity) sections.push("discord_identity");
  if (preferences.show_gameplay_summary) sections.push("gameplay_summary");
  if (preferences.show_featured_server) sections.push("featured_server");
  if (preferences.show_xp_progress) sections.push("xp_progress");
  if (preferences.show_challenge_progress) sections.push("challenge_progress");
  if (preferences.show_calling_cards) sections.push("calling_cards");
  if (preferences.show_award_dates) sections.push("award_dates");
  return sections;
}

function safeDisplayName(value: string | null) {
  const trimmed = (value ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  return trimmed || "DZN Player";
}

function latestDateString(left: string | null, right: string | null) {
  if (!left) return right;
  if (!right) return left;
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  if (!Number.isFinite(leftTime)) return right;
  if (!Number.isFinite(rightTime)) return left;
  return rightTime > leftTime ? right : left;
}

function numberOrZero(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : Number(value ?? 0) || 0;
}
