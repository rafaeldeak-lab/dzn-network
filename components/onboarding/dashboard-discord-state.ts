import type { DiscordChannelsResponse, DiscordPostingChannel, PostingChannelSetup } from "./types";

export type DiscordChannelCache = {
  server_id: string;
  guild_id: string;
  channels: DiscordPostingChannel[];
  last_channel_fetch_success_at: string;
  verification_received_at: number;
  last_channel_count: number;
  last_postable_channel_count: number;
  last_bot_connected_state: boolean | null;
  guild_name: string | null;
};

const VERIFICATION_MAX_AGE_MS = 5 * 60 * 1000;

export function isCurrentDiscordCache(cache: DiscordChannelCache | null, serverId: string, guildId: string, now = Date.now()) {
  if (!cache || cache.server_id !== serverId || cache.guild_id !== guildId || !guildId || !Array.isArray(cache.channels)) return false;
  const age = now - cache.verification_received_at;
  return Number.isFinite(age) && age >= 0 && age < VERIFICATION_MAX_AGE_MS && cache.last_bot_connected_state === true;
}

export function verifiedDiscordCache(response: DiscordChannelsResponse, serverId: string, guildId: string, receivedAt = Date.now()): DiscordChannelCache | null {
  if (response.selected_server_id !== serverId || response.selected_guild_id !== guildId ||
      response.ok !== true || response.bot_connected !== true || response.error_code || response.errorCode ||
      response.diagnostics?.using_cached_channel_state === true || !Array.isArray(response.channels)) return null;
  return {
    server_id: serverId,
    guild_id: guildId,
    channels: response.channels,
    last_channel_fetch_success_at: response.diagnostics?.last_fetch_success_at ?? response.fetched_at,
    // Expire against the same browser clock that recorded receipt, not the API clock.
    verification_received_at: receivedAt,
    last_channel_count: response.channels.length,
    last_postable_channel_count: response.channels.filter(channel => channel.can_post).length,
    last_bot_connected_state: true,
    guild_name: response.guild_name ?? null,
  };
}

export function discordSetupEvidence(response: DiscordChannelsResponse | null, cache: DiscordChannelCache | null, serverId: string, guildId: string, failed = false, now = Date.now()) {
  const scoped = response?.selected_server_id === serverId && response.selected_guild_id === guildId ? response : null;
  const error = scoped?.error_code ?? scoped?.errorCode;
  const unavailable = failed || scoped?.ok === false || Boolean(error);
  // A failed live check must outrank a previously successful browser cache.
  const connected = !unavailable && scoped?.bot_connected !== false && isCurrentDiscordCache(cache, serverId, guildId, now);
  const count = connected ? cache!.channels.length : 0;
  const botLabel = error === "missing_bot_token" ? "Not configured"
    : scoped?.bot_connected === false ? "Not installed"
      : unavailable ? "Check unavailable"
        : connected ? "Verified" : "Not checked yet";
  return { connected, channelsDiscovered: connected && count > 0, count, botLabel,
    channelLabel: connected ? `${count} found` : unavailable ? "Check unavailable" : "Not checked yet" };
}

export type DiscordPostingSetupRead = "loading" | "ready" | "unavailable";

export function discordVerificationExpiresAt(cache: DiscordChannelCache | null, serverId: string, guildId: string, now = Date.now()) {
  return cache && isCurrentDiscordCache(cache, serverId, guildId, now)
    ? cache.verification_received_at + VERIFICATION_MAX_AGE_MS
    : null;
}

type DiscordAutoPostsSummaryInput = {
  serverId: string;
  guildId: string;
  response: DiscordChannelsResponse | null;
  cache: DiscordChannelCache | null;
  verificationFailed: boolean;
  verifying: boolean;
  setups: readonly PostingChannelSetup[];
  setupRead: DiscordPostingSetupRead;
  now?: number;
};

type SummaryStep = { label: string; detail: string; tone: "neutral" | "good" | "attention" };
type SummaryNextStep = { detail: string; target?: "verify" | "choose" | "saved" | "test" | "link"; channelId?: string };

const CONFIRMED_DISPATCH = new Set(["success", "sent", "edited"]);
const FAILED_DISPATCH = new Set(["failed", "no_message_id"]);
const UNCONFIRMED_DISPATCH = new Set(["bot_delivery_retry_pending", "bot_delivery_ambiguous", "webhook_delivery_ambiguous"]);

function validIsoDate(value: string | null | undefined) {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? { value: value!, ms } : null;
}

export function summarizeDiscordAutoPosts(input: DiscordAutoPostsSummaryInput) {
  const now = input.now ?? Date.now();
  const verification = discordSetupEvidence(input.response, input.cache, input.serverId, input.guildId, input.verificationFailed, now);
  const recentChannels = verification.connected ? input.cache?.channels ?? [] : [];
  const channelById = new Map(recentChannels.map((channel) => [channel.channel_id, channel]));
  const postableCount = recentChannels.filter((channel) => channel.can_post).length;
  const blocked = input.setups.filter((setup) => {
    if (!setup.post_types.some((post) => post.enabled && post.allowed_by_plan)) return false;
    const channel = channelById.get(setup.channel_id);
    const freshPermissionDenied = channel?.can_post === false && channel.permission_source !== "administrator" &&
      channel.permission_diagnostics?.bot_has_administrator !== true;
    return setup.status === "missing_permissions" ||
      (freshPermissionDenied && !setup.has_webhook_url && setup.posting_mode !== "webhook");
  });
  const blockedIds = new Set(blocked.map((setup) => setup.channel_id));
  const active = input.setups.filter((setup) => setup.status === "active" && !blockedIds.has(setup.channel_id) &&
    setup.post_types.some((post) => post.enabled && post.allowed_by_plan));
  const ownerDisabled = input.setups.length > 0 && input.setups.every((setup) => setup.post_types.length > 0 &&
    setup.post_types.every((post) => !post.enabled));
  const planLocked = input.setups.some((setup) => setup.post_types.some((post) => post.enabled && !post.allowed_by_plan));

  const bot: SummaryStep = input.verifying
    ? { label: "Checking bot", detail: "Waiting for Discord to respond.", tone: "neutral" }
    : verification.connected
      ? { label: "Bot verified", detail: `${postableCount} ${postableCount === 1 ? "channel can" : "channels can"} accept posts from the bot.`, tone: "good" }
      : !input.guildId
        ? { label: "Bot not verified", detail: "No Discord server is linked to this DayZ server.", tone: "attention" }
        : { label: "Bot not verified", detail: verification.botLabel === "Not checked yet"
            ? "Run a fresh check to confirm the bot is connected."
            : `${verification.botLabel}. This does not confirm delivery.`, tone: "attention" };

  let channel: SummaryStep;
  if (input.setupRead === "loading") {
    channel = { label: "Checking saved channels", detail: "Loading your current auto-post setup.", tone: "neutral" };
  } else if (input.setupRead === "unavailable") {
    channel = { label: "Saved channels unavailable", detail: "DZN could not check the current setup.", tone: "attention" };
  } else if (!input.setups.length) {
    channel = { label: "No channel saved", detail: "Choosing a channel alone does not save it.", tone: "attention" };
  } else if (active.length) {
    channel = {
      label: "Saved and active",
      detail: `${active.length} ${active.length === 1 ? "channel is" : "channels are"} configured for auto-posting.${blocked.length ? ` ${blocked.length} also need channel permissions.` : ""}`,
      tone: "good",
    };
  } else if (ownerDisabled) {
    channel = { label: "Saved, but switched off", detail: "Auto-posting was disabled for the saved setups.", tone: "neutral" };
  } else if (blocked.length) {
    channel = { label: "Saved, missing permissions", detail: "Discord does not allow the bot to post in the saved channel.", tone: "attention" };
  } else if (planLocked) {
    channel = { label: "Saved, plan restricted", detail: "At least one enabled post type is not available on the current plan.", tone: "attention" };
  } else {
    channel = { label: "Saved, not active", detail: "Review the saved channel or update its configuration.", tone: "attention" };
  }

  const history: { lastConfirmed: ReturnType<typeof validIsoDate> } = { lastConfirmed: null };
  let latestProblem: { at: NonNullable<ReturnType<typeof validIsoDate>>; unconfirmed: boolean } | null = null;
  function recordConfirmation(value: string | null | undefined) {
    const at = validIsoDate(value);
    if (at && (!history.lastConfirmed || at.ms > history.lastConfirmed.ms)) history.lastConfirmed = at;
  }
  for (const setup of input.setups) {
    recordConfirmation(setup.last_posted_at);
    recordConfirmation(setup.last_edited_at);
    for (const post of setup.post_types) {
      recordConfirmation(post.last_posted_at);
      recordConfirmation(post.last_edited_at);
      const status = post.last_dispatch_status ?? "";
      if (CONFIRMED_DISPATCH.has(status)) recordConfirmation(post.last_dispatch_attempt_at);
      const unconfirmed = UNCONFIRMED_DISPATCH.has(status);
      if (!unconfirmed && !FAILED_DISPATCH.has(status)) continue;
      const at = validIsoDate(post.last_dispatch_attempt_at);
      if (at && (!latestProblem || at.ms > latestProblem.at.ms)) latestProblem = { at, unconfirmed };
    }
  }
  const confirmedAt = history.lastConfirmed;
  const outstandingProblem = latestProblem && (!confirmedAt || latestProblem.at.ms >= confirmedAt.ms) ? latestProblem : null;
  let delivery: SummaryStep;
  if (input.setupRead !== "ready") {
    delivery = { label: input.setupRead === "loading" ? "Checking post history" : "Post history unavailable",
      detail: "DZN has not confirmed the latest delivery status.", tone: input.setupRead === "loading" ? "neutral" : "attention" };
  } else if (outstandingProblem) {
    delivery = outstandingProblem.unconfirmed
      ? { label: "Last delivery not confirmed", detail: "Check Discord before retrying so you don’t create a duplicate.", tone: "attention" }
      : { label: "Last post failed", detail: confirmedAt ? "The latest attempt failed after a successful delivery." : "The latest attempt failed and no earlier delivery was confirmed.", tone: "attention" };
  } else if (confirmedAt) {
    delivery = { label: "Last post confirmed", detail: "DZN recorded a successful post or update.", tone: "good" };
  } else {
    delivery = { label: "No post sent yet", detail: "No successful delivery is recorded for the saved channels.", tone: "neutral" };
  }

  let next: SummaryNextStep;
  const activeWebhook = active.some((setup) => setup.posting_mode === "webhook");
  if (input.setupRead === "loading") next = { detail: "Wait for the saved setup to load." };
  else if (input.setupRead === "unavailable") next = { detail: "Reload the dashboard to check the saved setup again." };
  else if (ownerDisabled) next = { detail: "Leave postings off, or use Edit and save the setup if you want to restart them.", target: "saved" };
  else if (outstandingProblem?.unconfirmed) next = { detail: "Check the Discord channel for the message before you test again.", target: "saved" };
  else if (!input.guildId) next = { detail: "Link the Discord server before setting up posts.", target: "link" };
  else if (input.verifying) next = { detail: "Wait for the verification result." };
  else if (!verification.connected && !activeWebhook) next = { detail: "Use Recheck Channels to verify the bot connection.", target: "verify" };
  else if (blocked.length && !active.length) next = { detail: "Allow the DZN Bot role to send messages and embed links in Discord, or choose another channel.", target: "choose" };
  else if (planLocked && !active.length) next = { detail: "Use Edit to pick a post type included in your current plan.", target: "saved" };
  else if (!input.setups.length && !postableCount) next = { detail: "Give the DZN Bot access to a Discord channel, then use Recheck Channels.", target: "verify" };
  else if (!input.setups.length) next = { detail: "Choose a channel and post type, then select Save Auto Post Setup.", target: "choose" };
  else if (!active.length) next = { detail: "Use Edit to review the saved channel and post settings.", target: "saved" };
  else if (outstandingProblem) next = { detail: "Review the error on its saved setup before using Test again.", target: "saved" };
  else if (!confirmedAt) next = { detail: "Use Test on a saved active setup and check for the message in Discord.", target: "test", channelId: active[0].channel_id };
  else if (blocked.length) next = { detail: "One setup delivered successfully. Review permissions for the other saved channels.", target: "saved" };
  else next = { detail: "A delivery is confirmed. No test is needed unless you change the setup." };

  return { bot, channel, delivery, next, activeSetupCount: active.length, lastConfirmedAt: confirmedAt?.value ?? null,
    latestProblemAt: outstandingProblem?.at.value ?? null };
}
