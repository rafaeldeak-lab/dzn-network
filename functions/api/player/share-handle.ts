import { SERVER_LIFECYCLE_PUBLIC_LIVE_STATUSES, serverLifecycleInSql, serverLifecycleSqlExpression } from "../../../lib/server-lifecycle";
import { hmacSha256 } from "../../_lib/crypto";
import { getSessionUser } from "../../_lib/db";
import { json, methodNotAllowed, readBoundedJson } from "../../_lib/http";
import { privateNoStoreHeaders } from "../../_lib/performance";
import { botToken, isPulseDiscordAvailable } from "../../_lib/pulse-discord-delivery";
import type { Env, PagesFunction } from "../../_lib/types";

type Target = { id: string; name: string; handle: string; owner: string; recipient: string; wait: number };
const profile = `FROM player_public_profiles p
  JOIN player_profile_privacy_preferences privacy ON privacy.user_id=p.user_id AND privacy.public_profile_enabled=1
  JOIN users sender ON sender.id=p.user_id`;
const targets = `${profile}
  JOIN player_discord_community_memberships m ON m.user_id=p.user_id AND m.revoked_at IS NULL
    AND datetime(m.last_seen_at) BETWEEN datetime('now','-7 days') AND CURRENT_TIMESTAMP
  JOIN linked_servers s ON s.guild_id=m.guild_id AND s.user_id<>p.user_id
  JOIN users recipient ON recipient.id=s.user_id AND recipient.discord_id<>sender.discord_id
  JOIN notification_preferences np ON np.user_id=s.user_id AND np.discord_enabled=1
  WHERE p.status='active' AND p.user_id=? AND sender.discord_id=?
    AND lower(s.status)='live' AND trim(s.public_slug)<>'' AND coalesce(s.merged_into_server_id,'')=''
    AND ${serverLifecycleSqlExpression("s")} IN (${serverLifecycleInSql(SERVER_LIFECYCLE_PUBLIC_LIVE_STATUSES)})
    AND NOT EXISTS (SELECT 1 FROM server_community_members cm WHERE cm.linked_server_id=s.id AND cm.user_id=p.user_id)`;

// Reservation and display use the same rolling windows. All attempts count, including uncertain sends.
const waitSeconds = `max(0,
  coalesce((SELECT max(attempted_at)+600 FROM player_handle_shares WHERE sender_id=p.user_id),0)-unixepoch(),
  coalesce((SELECT max(attempted_at)+86400 FROM player_handle_shares WHERE sender_id=p.user_id AND owner_id=s.user_id),0)-unixepoch(),
  coalesce((SELECT attempted_at+86400 FROM player_handle_shares WHERE sender_id=p.user_id ORDER BY attempted_at DESC LIMIT 1 OFFSET 2),0)-unixepoch(),
  coalesce((SELECT attempted_at+3600 FROM player_handle_shares WHERE owner_id=s.user_id ORDER BY attempted_at DESC LIMIT 1 OFFSET 9),0)-unixepoch(),
  coalesce((SELECT attempted_at+86400 FROM player_handle_shares WHERE owner_id=s.user_id ORDER BY attempted_at DESC LIMIT 1 OFFSET 29),0)-unixepoch()
)`;
const name = "coalesce(nullif(trim(s.display_name),''),nullif(trim(s.hostname),''),nullif(trim(s.server_name),''),s.public_slug)";
const fields = `s.id, ${name} AS name, p.handle, s.user_id AS owner, recipient.discord_id AS recipient`;
const validHandle = (handle: string) => /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(handle);
function eligible(row: Target) {
  return /^\d{5,32}$/.test(row.recipient) && validHandle(row.handle);
}

// Bind the preview to both accounts and the visible details without exposing the recipient's identifiers.
function previewKey(secret: string, sender: string, row: Target) {
  return hmacSha256(JSON.stringify(["dzn:share-handle", sender, row.id, row.owner, row.recipient, row.handle, row.name]),secret);
}

async function deliver(env: Env, sender: string, discord: string, row: Target) {
  const token = botToken(env);
  if (!token || !isPulseDiscordAvailable(env)) return "failed";
  const post = (path: string, body: object) => fetch("https://discord.com/api/v10/" + path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(4000),
    headers: { authorization: "Bot " + token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  try {
    const dm = await post("users/@me/channels", {recipient_id:row.recipient});
    if (!dm.ok) return "failed";
    const channel = await dm.json() as { id?: string; type?: number; recipients?: {id:string}[] };
    if (channel.type !== 1 || !channel.id || !/^\d{5,32}$/.test(channel.id) ||
      channel.recipients?.length !== 1 || channel.recipients[0].id !== row.recipient) return "failed";
    // A change during the Discord round trip must cancel the send.
    const current = await env.DB.prepare(`SELECT 1 ${targets} AND s.id=? AND s.user_id=? AND recipient.discord_id=?
      AND p.handle=? AND ${name}=?`).bind(sender,discord,row.id,row.owner,row.recipient,row.handle,row.name).first();
    if (!current) return "failed";
    const server = row.name.replace(/[^\p{L}\p{N} ()-]/gu," ").replace(/\s+/g," ").trim().slice(0,90) || "your server";
    const response = await post("channels/" + channel.id + "/messages", {
      content: "DZN directory request for " + server + "\n@" + row.handle + " shared their public handle. You can add them privately from your Community Directory. They still need to approve publication.\nhttps://dayz-network.com/dashboard/community",
      allowed_mentions: { parse: [] }, flags: 4,
    });
    return response.ok ? "sent" : response.status >= 500 ? "unknown" : "failed";
  } catch { return "unknown"; } // Never retry an ambiguous POST.
}

export const onRequest: PagesFunction = async ({request,env}) => {
  if (!["GET","POST"].includes(request.method)) return methodNotAllowed();
  const reply = (body: object, status = 200, wait = 0) => {
    const headers = new Headers(privateNoStoreHeaders());
    if (wait) headers.set("retry-after",String(wait));
    return json(body,{status,headers});
  };
  const fail = (message: string,status: number) => reply({ok:false,message},status);
  const user = await getSessionUser(env,request);
  if (!user) return fail("Sign in with Discord first.",401);
  const db = env.DB;
  const secret = env.SESSION_SECRET;
  const unavailable = () => fail("Direct sharing is unavailable. You can still copy your handle.",503);
  if (request.method === "POST" && request.headers.get("origin") !== new URL(request.url).origin) return fail("Open Player Hub to share.",403);
  if (!secret || !isPulseDiscordAvailable(env)) return unavailable();
  const args = [user.id,user.discord_id];
  try {
    if (request.method === "GET") {
      const current = await db.prepare(`SELECT p.handle ${profile} WHERE p.status='active' AND p.user_id=? AND sender.discord_id=?`)
        .bind(...args).first<{handle:string}>();
      if (!current || !validHandle(current.handle)) return reply({ok:true,handle:null,servers:[]});
      const options = await db.prepare(`SELECT ${fields},${waitSeconds} AS wait ${targets} ORDER BY name,s.id`)
        .bind(...args).all<Target>();
      if (!options.results) return unavailable();
      const servers = await Promise.all(options.results.filter(row=>eligible(row) && row.handle===current.handle)
        .map(async row=>({id:row.id,name:row.name,wait:row.wait,preview:await previewKey(secret,user.id,row)})));
      return reply({ok:true,handle:current.handle,servers});
    }
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return fail("Use the share form.",415);
    const input = await readBoundedJson<{ server?:unknown; preview?:unknown }>(request,1024);
    if (!input.ok) return fail("Check the selected server.",input.status);
    const data = input.value;
    if (!data || typeof data.server!=="string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(data.server)
      || typeof data.preview!=="string" || Object.keys(data).length!==2) return fail("Choose a server from the list.",400);
    const stale = () => fail("Your handle or server options changed. Refresh the list before sharing.",409);
    const row = await db.prepare(`SELECT ${fields},${waitSeconds} AS wait ${targets} AND s.id=?`)
      .bind(...args,data.server).first<Target>();
    if (!row || !eligible(row) || data.preview !== await previewKey(secret,user.id,row)) return stale();
    const limited = (wait: number) => reply({ok:false,wait,message:"Please wait before sharing again."},429,wait);
    if (row.wait > 0) return limited(row.wait);
    // One conditional write serialises competing devices before either can contact Discord.
    const id = crypto.randomUUID();
    const reserve = await db.prepare(`INSERT INTO player_handle_shares(id,sender_id,owner_id,server_id)
      SELECT ?,p.user_id,s.user_id,s.id ${targets} AND s.id=? AND s.user_id=? AND recipient.discord_id=?
        AND p.handle=? AND ${name}=? AND ${waitSeconds}=0 LIMIT 1`)
      .bind(id,...args,row.id,row.owner,row.recipient,row.handle,row.name).run();
    if (reserve.meta.changes !== 1) {
      const current = await db.prepare(`SELECT ${waitSeconds} AS wait ${targets} AND s.id=?`).bind(...args,row.id).first<{wait:number}>();
      return current?.wait ? limited(current.wait) : stale();
    }
    const outcome = await deliver(env,user.id,user.discord_id,row);
    await db.prepare("UPDATE player_handle_shares SET outcome=? WHERE id=?").bind(outcome,id).run().catch(()=>{});
    await db.prepare("DELETE FROM player_handle_shares WHERE id IN (SELECT id FROM player_handle_shares WHERE attempted_at<unixepoch()-86400 LIMIT 50)").run().catch(()=>{});
    return reply({ok:outcome==="sent",outcome,wait:86400,message:outcome==="sent"
      ? "Discord accepted your handle for the server owner. Directory approval is still separate."
      : outcome==="failed" ? "Discord delivery failed. Copy your handle instead. The cooldown still applies."
      : "Delivery unconfirmed. DZN won’t resend automatically. The cooldown still applies."},outcome==="sent"?200:502);
  } catch { return unavailable(); }
};
