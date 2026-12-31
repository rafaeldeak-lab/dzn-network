import { DZN_PUBLIC_DISCORD_INVITE_URL } from "../../../lib/public-discord";
import { findPublicDiscordServers, parseServerFinderOptions } from "../../_lib/discord-server-finder";
import { getDiscordNetworkStats } from "../../_lib/discord-network-stats";
import { getDiscordPlayerProfile } from "../../_lib/discord-player-profile";
import { getDiscordPublicEvents } from "../../_lib/discord-public-events";
import type { PagesFunction } from "../../_lib/types";

const MAX_BODY = 64 * 1024;
const encoder = new TextEncoder();
const headers = { "cache-control": "no-store" };

export const onRequest: PagesFunction = ({ request, env }) =>
  handleDiscordHelp(request, env.DZN_DISCORD_INTERACTIONS_APP_ID, env.DZN_DISCORD_INTERACTIONS_PUBLIC_KEY, env.DB);

export async function handleDiscordHelp(request: Request, appId?: string, publicKey?: string, db?: D1Database) {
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
  if (interaction.type !== 2 || interaction.data?.type !== 1 || !["dzn-help", "dzn-find", "dzn-stats", "dzn-profile", "dzn-events"].includes(interaction.data?.name)) {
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
  } else if (interaction.data.name === "dzn-events") {
    if (interaction.data.options !== undefined && (!Array.isArray(interaction.data.options) || interaction.data.options.length !== 0)) return new Response(null, { status: 400, headers });
    content = await getDiscordPublicEvents(db);
  } else {
    content = [
      "**DZN Network help**",
      "Player Hub (free): <https://dayz-network.com/player>",
      "Set up a DayZ server: <https://dayz-network.com/setup>",
      "Browse servers: <https://dayz-network.com/servers>",
      `Get help in the DZN community: <${DZN_PUBLIC_DISCORD_INVITE_URL}>`,
    ].join("\n");
  }
  return Response.json({
    type: 4,
    data: {
      // EPHEMERAL (64) and SUPPRESS_EMBEDS (4). No mentions or user-supplied copy.
      flags: 64 | 4,
      allowed_mentions: { parse: [] },
      content,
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
