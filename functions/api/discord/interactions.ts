import { DZN_PUBLIC_DISCORD_INVITE_URL } from "../../../lib/public-discord";
import { findPublicDiscordServers, parseServerFinderOptions } from "../../_lib/discord-server-finder";
import { getDiscordNetworkStats } from "../../_lib/discord-network-stats";
import { getDiscordPlayerProfile } from "../../_lib/discord-player-profile";
import { getDiscordPublicEvents } from "../../_lib/discord-public-events";
import { getDiscordMemberAccess } from "../../_lib/discord-member-access";
import { getDiscordProServers } from "../../_lib/discord-pro-servers";
import { syncCentralMemberRoles } from "../../_lib/central-member-role-sync";
import type { PagesFunction } from "../../_lib/types";

const MAX_BODY = 64 * 1024;
const CENTRAL_GUILD = "1504922257481531402";
const encoder = new TextEncoder();
const headers = { "cache-control": "no-store" };
const guideText = {
  home: [
    "**DZN Network help**",
    "Player Hub (free): <https://dayz-network.com/player>",
    "Set up a DayZ server: <https://dayz-network.com/setup>",
    "Browse servers: <https://dayz-network.com/servers>",
    `Get help in the DZN community: <${DZN_PUBLIC_DISCORD_INVITE_URL}>`,
    "Choose a guide below for commands and next steps.",
  ].join("\n"),
  players: [
    "**Player guide**",
    "1. Sign in to the free Player Hub: <https://dayz-network.com/player>",
    "2. Use `/dzn-find` to explore public servers, or visit <https://dayz-network.com/servers>.",
    "3. Use `/dzn-profile` for your published profile and privacy settings.",
    "4. Use `/dzn-stats` for public network totals and `/dzn-events` for competitions.",
    "These commands reply privately. Profile visibility is controlled on the website.",
  ].join("\n"),
  owners: [
    "**Server owner guide**",
    "1. Sign in with Discord and review owner plans: <https://dayz-network.com/pricing>",
    "2. Start server setup: <https://dayz-network.com/setup>",
    "3. Follow the website's connection and permission checks, then manage your server in <https://dayz-network.com/dashboard>.",
    "4. Use `/dzn-find` to check public listings and `/dzn-events` to find public events.",
    "Need a hand? Visit <https://dayz-network.com/community>.",
  ].join("\n"),
  events: [
    "**Events and support**",
    "Use `/dzn-events` to see public live and upcoming events, then visit <https://dayz-network.com/events> for details.",
    "Owners can manage available events from <https://dayz-network.com/dashboard/events>.",
    "For help with your account or server, visit <https://dayz-network.com/community> or the DZN Discord.",
    "Never post passwords, payment details or access tokens in Discord.",
  ].join("\n"),
  faq: [
    "**Common questions**",
    "**Do players pay to use the Player Hub?** No. Player access is free: <https://dayz-network.com/player>.",
    "**How do I advertise my server?** Sign in and manage your listing and available promotions in the DZN dashboard: <https://dayz-network.com/dashboard>. Compare owner plans at <https://dayz-network.com/pricing>.",
    "**Why is a server or result missing?** It may be private, unavailable or not yet updated. Check <https://dayz-network.com/servers>.",
    "**Why is an event missing?** Only public live and upcoming events appear in `/dzn-events`.",
    "**Need account or payment help?** Ask the DZN support team via <https://dayz-network.com/community>. Keep payment details, passwords and tokens private.",
  ].join("\n"),
} as const;
type GuidePage = keyof typeof guideText;
const guideButtons = { home: "Help", players: "Players", owners: "Server owners", events: "Events", faq: "Common questions" } as const;
function guideComponents(selected: GuidePage) {
  return [{ type: 1, components: (Object.keys(guideButtons) as GuidePage[]).map((page) => ({
    type: 2, style: page === selected ? 1 : 2, label: guideButtons[page], custom_id: `dzn-guide:${page}`,
  })) }, { type: 1, components: [
    { type: 2, style: 2, label: "My account", custom_id: "dzn-account:status" },
    { type: 2, style: 2, label: "Pro server tools", custom_id: "dzn-pro:servers" },
  ] }];
}

export const onRequest: PagesFunction = ({ request, env, waitUntil }) =>
  handleDiscordHelp(request, env.DZN_DISCORD_INTERACTIONS_APP_ID, env.DZN_DISCORD_INTERACTIONS_PUBLIC_KEY, env.DB,
    (env as typeof env & { DZN_MEMBER_ROLE_SYNC_ENABLED?: string }).DZN_MEMBER_ROLE_SYNC_ENABLED === "true" && typeof waitUntil === "function"
      ? (id) => { waitUntil(syncCentralMemberRoles(env, id)); } : undefined);

export async function handleDiscordHelp(request: Request, appId?: string, publicKey?: string, db?: D1Database,
  onVerifiedHelpMember?: (discordId: string) => void) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...headers, allow: "POST" } });
  }
  if (!appId || !/^\d{17,20}$/.test(appId) || !publicKey || !/^[0-9a-f]{64}$/i.test(publicKey)) {
    return new Response(null, { status: 503, headers });
  }
  const signature = request.headers.get("x-signature-ed25519") ?? "";
  const timestamp = request.headers.get("x-signature-timestamp") ?? "";
  if (!/^[0-9a-f]{128}$/i.test(signature) || !/^\d{1,12}$/.test(timestamp) ||
      Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
    return new Response(null, { status: 401, headers });
  }

  let bytes: Uint8Array<ArrayBuffer> | null;
  try {
    bytes = await readBoundedBody(request);
  } catch {
    return new Response(null, { status: 400, headers });
  }
  if (!bytes) return new Response(null, { status: 413, headers });

  const prefix = encoder.encode(timestamp);
  const signed = new Uint8Array(prefix.length + bytes.length);
  signed.set(prefix);
  signed.set(bytes, prefix.length);
  try {
    const key = await crypto.subtle.importKey("raw", decodeHex(publicKey), "Ed25519", false, ["verify"]);
    if (!await crypto.subtle.verify("Ed25519", key, decodeHex(signature), signed)) {
      return new Response(null, { status: 401, headers });
    }
  } catch {
    return new Response(null, { status: 401, headers });
  }

  let interaction;
  try {
    interaction = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return new Response(null, { status: 400, headers });
  }
  if (interaction?.type === 1 && (interaction.application_id === undefined || interaction.application_id === appId)) {
    return Response.json({ type: 1 }, { headers });
  }
  if (interaction?.application_id !== appId) return new Response(null, { status: 401, headers });
  if (interaction.type === 3) {
    const id = interaction.data?.custom_id;
    if (interaction.data?.component_type === 2 && id === "dzn-pro:servers") {
      const discordId = interaction.member?.user?.id, guildId = interaction.guild_id;
      if (typeof discordId !== "string" || !/^\d{17,20}$/.test(discordId) || typeof guildId !== "string" || !/^\d{17,20}$/.test(guildId)) return new Response(null, { status: 400, headers });
      const content = await getDiscordProServers(discordId, guildId, interaction.member?.permissions, db);
      return Response.json({ type: 4, data: { flags: 64 | 4, allowed_mentions: { parse: [] }, content } }, { headers });
    }
    if (interaction.data?.component_type === 2 && id === "dzn-account:status") {
      const discordId = interaction.member?.user?.id;
      if (typeof discordId !== "string" || !/^\d{17,20}$/.test(discordId)) return new Response(null, { status: 400, headers });
      const content = await getDiscordMemberAccess(discordId, db);
      // Always create a new private response, even if the button was on a public message.
      return Response.json({ type: 4, data: { flags: 64 | 4, allowed_mentions: { parse: [] }, content } }, { headers });
    }
    if (interaction.data?.component_type !== 2 || typeof id !== "string" || !id.startsWith("dzn-guide:")) {
      return new Response(null, { status: 400, headers });
    }
    const page = id.slice("dzn-guide:".length);
    if (!Object.hasOwn(guideText, page)) return new Response(null, { status: 400, headers });
    const selected = page as GuidePage;
    // Discord retains the original ephemeral visibility for message updates.
    return Response.json({ type: 7, data: { content: guideText[selected], components: guideComponents(selected),
      allowed_mentions: { parse: [] } } }, { headers });
  }
  if (interaction.type !== 2 || interaction.data?.type !== 1 || !["dzn-help", "dzn-find", "dzn-stats", "dzn-profile", "dzn-events", "dzn-pro"].includes(interaction.data?.name)) {
    return new Response(null, { status: 400, headers });
  }
  let content: string;
  if (interaction.data.name === "dzn-find") {
    const filters = parseServerFinderOptions(interaction.data.options);
    if (!filters) return new Response(null, { status: 400, headers });
    content = await findPublicDiscordServers(filters, db);
  } else if (interaction.data.name === "dzn-stats") {
    if (interaction.data.options !== undefined && (!Array.isArray(interaction.data.options) || interaction.data.options.length !== 0)) return new Response(null, { status: 400, headers });
    content = await getDiscordNetworkStats(db);
  } else if (interaction.data.name === "dzn-profile") {
    if (interaction.data.options !== undefined && (!Array.isArray(interaction.data.options) || interaction.data.options.length !== 0)) return new Response(null, { status: 400, headers });
    const discordId = interaction.member?.user?.id;
    if (!/^\d{17,20}$/.test(typeof discordId === "string" ? discordId : "")) return new Response(null, { status: 400, headers });
    content = await getDiscordPlayerProfile(discordId, db);
  } else if (interaction.data.name === "dzn-pro") {
    if (interaction.data.options !== undefined && (!Array.isArray(interaction.data.options) || interaction.data.options.length !== 0)) return new Response(null, { status: 400, headers });
    const discordId = interaction.member?.user?.id, guildId = interaction.guild_id;
    if (typeof discordId !== "string" || !/^\d{17,20}$/.test(discordId) || typeof guildId !== "string" || !/^\d{17,20}$/.test(guildId)) return new Response(null, { status: 400, headers });
    content = await getDiscordProServers(discordId, guildId, interaction.member?.permissions, db);
  } else if (interaction.data.name === "dzn-events") {
    if (interaction.data.options !== undefined && (!Array.isArray(interaction.data.options) || interaction.data.options.length !== 0)) return new Response(null, { status: 400, headers });
    content = await getDiscordPublicEvents(db);
  } else {
    content = guideText.home;
  }
  // A signed /dzn-help interaction in the official guild gives linked users
  // another opportunity to synchronize after joining. This does not accept
  // an ID from command options, and the role service retains all its gates.
  if (interaction.data.name === "dzn-help" && interaction.guild_id === CENTRAL_GUILD &&
      typeof interaction.member?.user?.id === "string" && /^[1-9]\d{16,19}$/.test(interaction.member.user.id)) {
    try { onVerifiedHelpMember?.(interaction.member.user.id); } catch { /* Never break the private help response. */ }
  }
  return Response.json({
    type: 4,
    data: {
      // EPHEMERAL (64) and SUPPRESS_EMBEDS (4). No mentions or user-supplied copy.
      flags: 64 | 4,
      allowed_mentions: { parse: [] },
      content,
      ...(interaction.data.name === "dzn-help" ? { components: guideComponents("home") } : {}),
    },
  }, { headers });
}

function decodeHex(hex: string) {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

async function readBoundedBody(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      length += item.value.length;
      if (length > MAX_BODY) {
        await reader.cancel();
        return null;
      }
      chunks.push(item.value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body;
}
