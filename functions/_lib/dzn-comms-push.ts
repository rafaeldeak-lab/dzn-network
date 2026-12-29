import { hmacSha256, sha256 } from "./crypto";
import { requireDb, SESSION_COOKIE } from "./db";
import { readDznCommsOwnerArchiveFlags, readDznCommsPrivateGroupFlags } from "./dzn-comms-live";
import { readDznCommsReadHistoryFlags } from "./dzn-comms-read-history";
import { json, methodNotAllowed, readBoundedJson, readCookie } from "./http";
import { privateNoStoreHeaders } from "./performance";
import type { Env } from "./types";
import { openDevice, parseSubscription, postPush, pushConfig, sealDevice } from "./web-push";

function available(request: Request, env: Env) {
  return readDznCommsPrivateGroupFlags(env, request).enabled && readDznCommsReadHistoryFlags(env, request).enabled
    && readDznCommsOwnerArchiveFlags(env, request).enabled && !!env.DZN_COMMS_PUSH_SECRET;
}

function reply(data: object, status = 200) {
  return json(data, { status, headers: privateNoStoreHeaders() });
}

type Settings = { action?: string; subscription?: unknown; muted?: boolean; quiet?: string[] };
export async function handlePushDevice(request: Request, env: Env) {
  if (!["GET", "POST"].includes(request.method)) return methodNotAllowed();
  if (!available(request, env)) return reply({ ok: false }, 404);
  if (request.method === "POST" && request.headers.get("origin") !== new URL(request.url).origin) {
    return reply({ ok: false }, 403);
  }
  try {
    const db = requireDb(env);
    const cookie = readCookie(request, SESSION_COOKIE);
    const session = cookie && await db.prepare(`SELECT id,user_id FROM sessions
      WHERE session_token_hash=? AND julianday(expires_at)>julianday('now') LIMIT 1`)
      .bind(await hmacSha256(cookie, env.SESSION_SECRET!)).first<{ id: string; user_id: string }>();
    if (!session) return reply({ ok: false }, 401);
    if (request.method === "GET") {
      const device = await db.prepare("SELECT endpoint_hash FROM dzn_comms_push_devices WHERE session_id=?")
        .bind(session.id).first<{ endpoint_hash: string }>();
      return reply({ publicKey: pushConfig(env.DZN_COMMS_PUSH_SECRET!).publicKey, device: device?.endpoint_hash ?? null });
    }
    const parsed = await readBoundedJson<Settings>(request, 8192);
    if (!parsed.ok) return reply({ ok: false }, parsed.status);
    const input = parsed.value;
    if (input?.action === "disable") {
      await db.prepare("DELETE FROM dzn_comms_push_devices WHERE session_id=?").bind(session.id).run();
      return reply({ ok: true });
    }
    if (typeof input?.muted !== "boolean" || !Array.isArray(input.quiet) || input.quiet.length > 50 ||
      input.quiet.some(slug => typeof slug !== "string" || !/^(global-chat|(?:dm|group)-[a-f0-9-]{36})$/.test(slug))) {
      return reply({ ok: false }, 400);
    }
    const quiet = JSON.stringify([...new Set(input.quiet)]);
    if (input.action === "preferences") {
      await db.prepare("UPDATE dzn_comms_push_devices SET muted=?,quiet_rooms=? WHERE session_id=?")
        .bind(Number(input.muted), quiet, session.id).run();
      return reply({ ok: true });
    }
    if (input.action !== "enable") return reply({ ok: false }, 400);
    const subscription = await parseSubscription(input.subscription);
    if (!subscription) return reply({ ok: false }, 400);
    const config = pushConfig(env.DZN_COMMS_PUSH_SECRET!);
    const endpointHash = await sha256(subscription.endpoint);
    const sealed = await sealDevice(config, session.id, subscription);
    // One device per session, one account per endpoint, at most five active devices per account.
    // The bound session is checked again during registration, including simultaneous logouts.
    const result = await db.prepare(`INSERT OR REPLACE INTO dzn_comms_push_devices
      (session_id,user_id,endpoint_hash,subscription_ciphertext,muted,quiet_rooms)
      SELECT id,user_id,?,?,?,? FROM sessions WHERE id=? AND user_id=? AND julianday(expires_at)>julianday('now')
      AND (SELECT COUNT(*) FROM dzn_comms_push_devices p JOIN sessions s ON s.id=p.session_id
        WHERE p.user_id=? AND p.session_id<>? AND p.endpoint_hash<>? AND julianday(s.expires_at)>julianday('now'))<5`)
      .bind(endpointHash, sealed, Number(input.muted), quiet, session.id, session.user_id,
        session.user_id, session.id, endpointHash).run();
    return Number(result.meta.changes) === 1 ? reply({ ok: true }) : reply({ ok: false }, 409);
  } catch {
    return reply({ ok: false }, 503);
  }
}

type Destination = { slug: string; session_id: string; subscription_ciphertext: string };

// Recheck the persisted mention, access and device settings at delivery time.
// Never trust recipients from the client or include chat text in the payload.
export async function deliverMentions(request: Request, env: Env, id: string) {
  if (!available(request, env)) return;
  const db = requireDb(env);
  const config = pushConfig(env.DZN_COMMS_PUSH_SECRET!);
  const { results } = await db.prepare(`SELECT c.slug,p.session_id,p.subscription_ciphertext
    FROM dzn_comms_mentions t JOIN dzn_comms_messages m ON m.id=t.message_id
    JOIN dzn_comms_channels c ON c.id=m.channel_id
    JOIN dzn_comms_push_devices p ON p.user_id=t.recipient_user_id AND p.muted=0
    JOIN sessions s ON s.id=p.session_id AND s.user_id=p.user_id
    WHERE t.message_id=? AND t.is_read=0 AND julianday(s.expires_at)>julianday('now')
      AND m.visibility_state='visible' AND julianday(m.expires_at)>julianday('now')
      AND c.is_readable=1 AND NOT EXISTS (SELECT 1 FROM json_each(p.quiet_rooms) WHERE value=c.slug)
      AND ((c.kind='public' AND c.slug='global-chat' AND c.visibility='public') OR
        (c.kind='private_group' AND c.visibility='private_group' AND EXISTS (
          SELECT 1 FROM dzn_comms_private_group_members g WHERE g.channel_id=c.id
          AND g.user_id=p.user_id AND g.membership_state='active'))) LIMIT 10`).bind(id).all<Destination>();

  await Promise.all((results ?? []).map(async device => {
    try {
      const subscription = await openDevice(config, device.session_id, device.subscription_ciphertext);
      const status = await postPush(config, subscription, JSON.stringify({ slug: device.slug, id }));
      if (status === 404 || status === 410) {
        // Don't revoke a replacement which registered during this request.
        await db.prepare("DELETE FROM dzn_comms_push_devices WHERE session_id=? AND subscription_ciphertext=?")
          .bind(device.session_id, device.subscription_ciphertext).run();
      } else if (status < 200 || status >= 300) console.warn("Comms push declined", status);
    } catch {
      // Provider errors may include a capability URL. Never log their text or retry the chat send.
      console.warn("Comms push delivery unavailable");
    }
  }));
}
