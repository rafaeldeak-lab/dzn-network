import assert from "node:assert/strict";
import { discordVerificationExpiresAt, summarizeDiscordAutoPosts, verifiedDiscordCache } from "../components/onboarding/dashboard-discord-state";
import type { DiscordChannelsResponse, DiscordPostingChannel, PostingChannelSetup } from "../components/onboarding/types";

const now = Date.parse("2026-12-03T08:30:00Z");
const delivered = "2026-12-03T08:20:00.000Z";
const failed = "2026-12-03T08:25:00.000Z";
const laterSuccess = "2026-12-03T08:27:00.000Z";
const channel = { channel_id: "fixture-channel", can_post: true } as DiscordPostingChannel;
const response: DiscordChannelsResponse = { ok: true, bot_connected: true, channels: [channel], manual_fallback: false,
  fetched_at: new Date(now).toISOString(), selected_server_id: "server", selected_guild_id: "guild" };
const cache = verifiedDiscordCache(response, "server", "guild", now)!;
const state: Parameters<typeof summarizeDiscordAutoPosts>[0] = {
  serverId: "server", guildId: "guild", response, cache, setupRead: "ready", verificationFailed: false,
  verifying: false, setups: [], now,
};
const summarize = (args: Partial<typeof state> = {}) => summarizeDiscordAutoPosts({ ...state, ...args });
const post = { key: "basic_status_embed", label: "Basic Status Embed", allowed_by_plan: true, enabled: true };
const setup: PostingChannelSetup = {
  channel_id: channel.channel_id, channel_name: "test", channel_label: "#test", posting_mode: "bot",
  status: "active", missing_permissions: [], has_webhook_url: false, last_posted_at: null, last_edited_at: null, post_types: [post],
};

assert.equal(discordVerificationExpiresAt(cache, "server", "guild", now), now + 300000);
assert.equal(discordVerificationExpiresAt(cache, "server", "guild", now + 300000), null);
assert.equal(discordVerificationExpiresAt(cache, "server", "other", now), null);
assert.equal(summarize().bot.label, "Bot verified");
assert.equal(summarize().channel.label, "No channel saved");
assert.equal(summarize().next.target, "choose");
assert.equal(summarize({ now: now + 300000 }).bot.label, "Bot not verified");
assert.equal(summarize({ guildId: "another" }).bot.label, "Bot not verified");
assert.equal(summarize({ verifying: true }).bot.label, "Checking bot");
assert.equal(summarize({ verificationFailed: true }).bot.label, "Bot not verified");
assert.equal(summarize({ response: { ...response, bot_connected: true }, cache: null }).bot.label, "Bot not verified");
assert.equal(summarize({ setupRead: "loading" }).channel.label, "Checking saved channels");
assert.equal(summarize({ setupRead: "unavailable" }).channel.label, "Saved channels unavailable");
assert.equal(summarize({ setups: [setup] }).channel.label, "Saved and active");
assert.equal(summarize({ setups: [setup] }).delivery.label, "No post sent yet");
assert.deepEqual(summarize({ setups: [setup] }).next, {
  detail: "Use Test on a saved active setup and check for the message in Discord.", target: "test", channelId: channel.channel_id,
});
const wrongPermissionResponse = { ...response, channels: [{ ...channel, can_post: false }] };
const wrongPermissionCache = verifiedDiscordCache(wrongPermissionResponse, "server", "guild", now)!;
assert.equal(summarize({ response: wrongPermissionResponse, cache: wrongPermissionCache, setups: [setup] }).channel.label, "Saved, missing permissions");
assert.equal(summarize({ response: wrongPermissionResponse, cache: wrongPermissionCache, setups: [{ ...setup, has_webhook_url: true, posting_mode: "webhook" }] }).channel.label, "Saved and active");
assert.equal(summarize({ setups: [{ ...setup, status: "missing_permissions", post_types: [{ ...post, enabled: false }] }] }).channel.label, "Saved, but switched off");
assert.equal(summarize({ setups: [{ ...setup, status: "missing_permissions", missing_permissions: ["Send Messages"] }] }).channel.label, "Saved, missing permissions");
assert.equal(summarize({ setups: [{ ...setup, status: "locked_by_plan", post_types: [{ ...post, allowed_by_plan: false }] }] }).channel.label, "Saved, plan restricted");

const failedAfterSuccess = { ...setup, last_edited_at: delivered, post_types: [{ ...post, last_dispatch_status: "failed", last_dispatch_attempt_at: failed }] };
assert.equal(summarize({ setups: [failedAfterSuccess] }).delivery.label, "Last post failed");
assert.equal(summarize({ setups: [failedAfterSuccess] }).lastConfirmedAt, delivered);
assert.equal(summarize({ setups: [failedAfterSuccess] }).latestProblemAt, failed);
assert.equal(summarize({ setups: [failedAfterSuccess], setupRead: "unavailable" }).lastConfirmedAt, delivered);
assert.equal(summarize({ setups: [failedAfterSuccess], setupRead: "unavailable" }).delivery.label, "Post history unavailable");
assert.equal(summarize({ setups: [{ ...setup, post_types: [{ ...post, last_dispatch_status: "skipped_not_due", last_dispatch_attempt_at: now.toString(), last_posted_at: delivered }] }] }).delivery.label, "Last post confirmed");
const unconfirmed = { ...failedAfterSuccess, post_types: [{ ...post, last_dispatch_status: "webhook_delivery_ambiguous", last_dispatch_attempt_at: failed }] };
assert.equal(summarize({ setups: [unconfirmed] }).delivery.label, "Last delivery not confirmed");
assert.match(summarize({ setups: [unconfirmed] }).next.detail, /before you test again/);
assert.equal(summarize({ setups: [unconfirmed] }).lastConfirmedAt, delivered);
const newer = { ...setup, channel_id: "another", post_types: [{ ...post, last_dispatch_status: "edited", last_dispatch_attempt_at: laterSuccess }] };
assert.equal(summarize({ setups: [failedAfterSuccess, newer] }).delivery.label, "Last post confirmed");
assert.equal(summarize({ setups: [newer, failedAfterSuccess] }).lastConfirmedAt, laterSuccess);
assert.equal(summarize({ setups: [{ ...setup, last_edited_at: "malformed" }] }).delivery.label, "No post sent yet");

console.log("Discord Auto Posts setup summary evidence passed.");
