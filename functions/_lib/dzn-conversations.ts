import { DZN_OFFICIAL_UPDATES } from "../../lib/dzn-updates";
import { hmacSha256 } from "./crypto";
import { isPlatformOwnerDiscordId } from "./platform-owner";
import { getSessionUser, requireDb } from "./db";
import { json, methodNotAllowed, readBoundedJson } from "./http";
import { privateNoStoreHeaders } from "./performance";
import { readDznCommsReadHistoryFlags } from "./dzn-comms-read-history";
import { moderateDznCommsBody, readDznCommsPrivateGroupFlags, readDznCommsOwnerArchiveFlags } from "./dzn-comms-live";
import type { Env, SessionUser } from "./types";

function reply(data: object, status = 200) {
  return json({ok:status === 200, ...data}, {status, headers:privateNoStoreHeaders()});
}
const unavailable = () => reply({message:"Conversation unavailable."}, 404);
const full = () => reply({message:"Leave an existing chat before joining another. You can have 20 private conversations."}, 409);

export async function handleConversations(request: Request, env: Env) {
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed();
  if (!readDznCommsPrivateGroupFlags(env, request).enabled || !readDznCommsReadHistoryFlags(env, request).enabled
      || !readDznCommsOwnerArchiveFlags(env, request).enabled) return unavailable();
  const url = new URL(request.url);
  if (request.method === "POST" && request.headers.get("origin") !== url.origin) return reply({message:"Invalid origin."}, 403);
  const user = await getSessionUser(env, request);
  if (!user) return reply({message:"Sign in with Discord first."}, 401);
  const db = requireDb(env);
  if (request.method === "GET") {
    if (url.searchParams.get("contacts") === "1") {
      const {results} = await db.prepare(`SELECT m.id AS id, m.author_display_name AS name, MAX(m.created_at) AS latest
        FROM dzn_comms_messages m JOIN dzn_comms_channels c ON c.id=m.channel_id
        WHERE c.slug='global-chat' AND c.visibility='public' AND c.kind='public' AND c.is_readable=1
          AND m.visibility_state='visible' AND m.author_user_id<>? AND julianday(m.expires_at)>julianday('now')
        GROUP BY m.author_user_id ORDER BY latest DESC LIMIT 30`).bind(user.id).all();
      return reply({contacts:results});
    }
    const channel = url.searchParams.get("members");
    if (channel !== null) {
      if (!/^group-[a-f0-9-]{36}$/.test(channel) || !env.SESSION_SECRET) return unavailable();
      const roster = await members(db, channel, user.id, env.SESSION_SECRET);
      if (!roster.length) return unavailable();
      return reply({ roster:roster.map(({key,name,role,self})=>({key,name,role,self})) });
    }
    return inbox(db,user,isPlatformOwnerDiscordId(env,user.discord_id));
  }
  const parsed = await readBoundedJson<Record<string, unknown>>(request,4096);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") return reply({message:"Invalid request."},400);
  const {action, slug, recipients, name} = parsed.value;
  if (action === "read-mentions") {
    const ids = parsed.value.messageIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 30 ||
        ids.some(id => typeof id !== "string" || !/^[\w-]{1,120}$/.test(id))) {
      return reply({message:"Choose valid mentions."},400);
    }
    // Never accept a recipient from the client. A stale or foreign ID has the
    // same response as an already read ID. No read receipts go to the sender.
    await db.prepare(`UPDATE dzn_comms_mentions SET is_read=1
      WHERE recipient_user_id=? AND is_read=0 AND message_id IN (SELECT value FROM json_each(?))
        AND EXISTS (SELECT 1 FROM dzn_comms_messages m JOIN dzn_comms_channels c ON c.id=m.channel_id
          WHERE m.id=dzn_comms_mentions.message_id AND ${readableMention})`)
      .bind(user.id,JSON.stringify(ids),user.id).run();
    return reply({});
  }
  if (action === "create") return create(db,user,recipients,name);
  if (typeof slug !== "string" || !/^(dm|group)-[a-f0-9-]{36}$/.test(slug)) return unavailable();
  const room = await db.prepare(`SELECT id FROM dzn_comms_channels WHERE slug=? AND is_readable=1
    AND kind='private_group' AND visibility='private_group'`).bind(slug).first<{id:string}>();
  if (!room) return unavailable();
  if (slug.startsWith("group-") && ["rename","invite","remove","promote","demote","transfer","cancel"].includes(String(action))) {
    if (!env.SESSION_SECRET) return unavailable();
    return manage(db,user,slug,room.id,parsed.value,env.SESSION_SECRET);
  }
  if (action === "leave") {
    // An active group must always have an owner. A sole owner can leave and cancel outstanding invitations.
    const group = slug.startsWith("group-");
    const [left] = await db.batch([
      db.prepare(`UPDATE dzn_comms_private_group_members SET membership_state='removed', updated_at=CURRENT_TIMESTAMP
        WHERE user_id=? AND channel_id=? AND membership_state='active'
          AND (?=0 OR role<>'owner' OR NOT EXISTS (SELECT 1 FROM dzn_comms_private_group_members
            WHERE channel_id=? AND user_id<>? AND membership_state='active'))`).bind(user.id,room.id,Number(group),room.id,user.id),
      db.prepare("UPDATE dzn_comms_invitations SET state='declined' WHERE channel_id=? AND inviter_id=? AND state='pending' AND changes()=1").bind(room.id,user.id),
    ]);
    return left.meta?.changes ? reply({}) : reply({message:"Transfer ownership before leaving a group with other members."},409);
  }
  if (action === "decline") {
    const changed = await db.prepare("UPDATE dzn_comms_invitations SET state='declined' WHERE user_id=? AND channel_id=? AND state='pending'")
      .bind(user.id,room.id).run();
    return changed.meta?.changes ? reply({}) : unavailable();
  }
  if (action !== "accept") return unavailable();
  if (await atCapacity(db,user.id)) return full();
  // Check the invitation and absence of any previous/blocked membership in the insert itself.
  const [joined] = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO dzn_comms_private_group_members (channel_id,user_id,role)
      SELECT i.channel_id,i.user_id,'member' FROM dzn_comms_invitations i
      JOIN dzn_comms_private_group_members sender ON sender.channel_id=i.channel_id AND sender.user_id=i.inviter_id
      WHERE i.channel_id=? AND i.user_id=? AND i.state='pending' AND i.created_at>datetime('now','-7 days')
        AND sender.membership_state='active' AND (SELECT count(*) FROM dzn_comms_private_group_members
          WHERE user_id=i.user_id AND membership_state='active')<20`).bind(room.id,user.id),
    db.prepare("UPDATE dzn_comms_invitations SET state='accepted' WHERE channel_id=? AND user_id=? AND changes()=1").bind(room.id,user.id),
  ]);
  return joined.meta?.changes ? reply({slug}) : unavailable();
}

async function atCapacity(db:D1Database, id:string) {
  return Boolean(await db.prepare("SELECT 1 FROM dzn_comms_private_group_members WHERE user_id=? AND membership_state='active' LIMIT 1 OFFSET 19").bind(id).first());
}

async function create(db:D1Database, user:SessionUser, recipients:unknown, name:unknown) {
  if (!Array.isArray(recipients) || !recipients.length || recipients.length>9 || typeof name!=="string" || name.length>40
    || recipients.some(key=>typeof key!=="string" || !/^(@[a-z0-9_.-]{2,60}|[\w-]{1,120})$/i.test(key))) {
    return reply({message:"Select 1–9 other players or enter a public DZN handle."},400);
  }
  if (await atCapacity(db,user.id)) return full();
  if (await db.prepare("SELECT 1 FROM dzn_comms_timeouts WHERE actor_user_id=? AND julianday(expires_at)>julianday('now')").bind(user.id).first()) return unavailable();
  const players = await resolveRecipients(db,recipients);
  const ids = players.map(p=>p?.id);
  if (players.some(p=>!p?.id || p.id===user.id) || new Set(ids).size!==ids.length) {
    return reply({message:"Choose different players with a public DZN handle or a recent Global Chat message."},400);
  }
  const direct = players.length===1;
  // Generated identity labels are not free-form messages. Strip controls, including bidi overrides.
  const identity=(value:string)=>[...value.normalize("NFC").replace(/[\p{Cc}\p{Cf}]/gu,"").trim()].slice(0,18).join("") || "Player";
  const checked = direct
    ? {decision:"allow",body:[identity(user.username),identity(players[0]!.name)].join(" & ")}
    : moderateDznCommsBody(name.trim() || "Squad chat");
  if (checked.decision!=="allow" || /[\r\n]/.test(checked.body) || checked.body.length>80) return reply({message:"Choose an appropriate group name."},400);
  if (direct) {
    const existing = await db.prepare(`SELECT c.slug FROM dzn_comms_channels c JOIN dzn_comms_private_group_members a ON a.channel_id=c.id
      JOIN dzn_comms_private_group_members b ON b.channel_id=c.id WHERE a.user_id=? AND b.user_id=? AND a.membership_state='active'
      AND b.membership_state='active' AND c.slug LIKE 'dm-%' AND c.is_readable=1`).bind(user.id,ids[0]).first<{slug:string}>();
    if (existing) return reply({slug:existing.slug});
  }
  const id=crypto.randomUUID(), slug=(direct?"dm-":"group-")+id;
  // A failed quota check inserts no room. The dependent inserts only select that room.
  const [created] = await db.batch([
    db.prepare(`INSERT INTO dzn_comms_channels(id,slug,kind,name,description,visibility)
      SELECT ?,?,'private_group',?,?,'private_group'
      WHERE (SELECT count(*) FROM dzn_comms_invitations WHERE inviter_id=? AND created_at>datetime('now','-1 day'))+?<=30
        AND (SELECT count(*) FROM dzn_comms_private_group_members WHERE user_id=? AND membership_state='active')<20
        AND NOT EXISTS (SELECT 1 FROM dzn_comms_invitations WHERE inviter_id=? AND user_id IN (${ids.map(()=>"?").join(",")})
          AND created_at>datetime('now','-7 days') AND state IN ('pending','declined'))`)
      .bind(id,slug,checked.body,direct?"Direct message":"Private group",user.id,ids.length,user.id,user.id,...ids),
    db.prepare("INSERT INTO dzn_comms_private_group_members(channel_id,user_id,role) SELECT id,?,'owner' FROM dzn_comms_channels WHERE id=?").bind(user.id,id),
    ...ids.map(target=>db.prepare("INSERT INTO dzn_comms_invitations(channel_id,inviter_id,user_id) SELECT id,?,? FROM dzn_comms_channels WHERE id=?").bind(user.id,target,id)),
  ]);
  return created.meta?.changes ? reply({slug}) : reply({message:"An invitation is already outstanding or the invitation limit was reached. Try again later."},429);
}

async function resolveRecipients(db:D1Database,recipients:string[]) {
  const targets = await db.batch(recipients.map(key => key.startsWith("@")
    ? db.prepare(`SELECT p.user_id AS id, p.handle AS name FROM player_public_profiles p
       JOIN player_profile_privacy_preferences prefs ON prefs.user_id=p.user_id AND prefs.public_profile_enabled=1
       WHERE lower(p.handle)=lower(?) AND p.status='active' LIMIT 1`).bind(key.slice(1))
    : db.prepare(`SELECT m.author_user_id AS id, m.author_display_name AS name FROM dzn_comms_messages m
       JOIN dzn_comms_channels c ON c.id=m.channel_id AND c.slug='global-chat' AND c.is_readable=1 AND c.kind='public' AND c.visibility='public'
       WHERE m.id=? AND m.visibility_state='visible' AND julianday(m.expires_at)>julianday('now')`).bind(key)));
  const players = targets.map(t=>t.results?.[0] as {id:string;name:string}|undefined);
  return players;
}

async function members(db:D1Database,slug:string,viewer:string,secret:string) {
  // Member handles are only meaningful in this room. Pending recipients are visible to the owner only.
  const {results}=await db.prepare(`SELECT u.id,substr(u.username,1,60) AS name,m.role FROM dzn_comms_channels c
    JOIN dzn_comms_private_group_members a ON a.channel_id=c.id AND a.user_id=? AND a.membership_state='active'
    JOIN dzn_comms_private_group_members m ON m.channel_id=c.id AND m.membership_state='active'
    JOIN users u ON u.id=m.user_id
    WHERE c.slug=? AND c.kind='private_group' AND c.visibility='private_group' AND c.is_readable=1
    UNION ALL SELECT u.id,substr(u.username,1,60),'pending' FROM dzn_comms_channels c
    JOIN dzn_comms_private_group_members a ON a.channel_id=c.id AND a.user_id=? AND a.membership_state='active' AND a.role='owner'
    JOIN dzn_comms_invitations i ON i.channel_id=c.id AND i.state='pending' AND i.created_at>datetime('now','-7 days')
    JOIN users u ON u.id=i.user_id
    WHERE c.slug=? AND c.kind='private_group' AND c.visibility='private_group' AND c.is_readable=1 LIMIT 10`)
    .bind(viewer,slug,viewer,slug).all<{id:string;name:string;role:string}>();
  return Promise.all((results??[]).map(async m=>({...m,self:m.id===viewer,
    key:await hmacSha256("comms-member:"+slug+":"+m.id,secret)})));
}

async function manage(db:D1Database,user:SessionUser,slug:string,id:string,input:Record<string,unknown>,secret:string) {
  const {action,name,recipients,target}=input;
  const list=await members(db,slug,user.id,secret);
  const actor=list.find(m=>m.self);
  if (!actor || (actor.role!=="owner" && !(actor.role==="moderator" && action==="remove"))) return unavailable();
  // Repeat authority checks inside every write so a stale details panel confers no privileges.
  const allowed=`EXISTS (SELECT 1 FROM dzn_comms_private_group_members a JOIN dzn_comms_channels c ON c.id=a.channel_id
    WHERE a.channel_id=? AND a.user_id=? AND a.membership_state='active' AND a.role=? AND c.slug=?
      AND c.is_readable=1 AND c.kind='private_group' AND c.visibility='private_group'
      AND NOT EXISTS(SELECT 1 FROM dzn_comms_timeouts WHERE actor_user_id=a.user_id AND julianday(expires_at)>julianday('now')))`;
  const auth=[id,user.id,actor.role,slug];
  if (action==="rename") {
    if (typeof name!=="string" || !name.trim() || name.length>40 || /[\r\n]/.test(name)) return reply({message:"Enter a group name of up to 40 characters."},400);
    const checked=moderateDznCommsBody(name);
    if (checked.decision!=="allow") return reply({message:"Choose an appropriate group name."},400);
    const saved=await db.prepare(`UPDATE dzn_comms_channels SET name=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND ${allowed}`)
      .bind(checked.body,id,...auth).run();
    return saved.meta?.changes?reply({}):unavailable();
  }
  if (action==="invite") {
    if (!Array.isArray(recipients) || recipients.length!==1 || typeof recipients[0]!=="string"
      || !/^(@[a-z0-9_.-]{2,60}|[\w-]{1,120})$/i.test(recipients[0])) return reply({message:"Select one player."},400);
    const [person]=await resolveRecipients(db,recipients);
    if (!person || person.id===user.id) return reply({message:"Choose a different player with a public handle or Global Chat message."},400);
    const sent=await db.prepare(`INSERT INTO dzn_comms_invitations(channel_id,inviter_id,user_id)
      SELECT ?,?,? WHERE ${allowed}
        AND NOT EXISTS (SELECT 1 FROM dzn_comms_private_group_members WHERE channel_id=? AND user_id=?)
        AND (SELECT count(*) FROM dzn_comms_private_group_members WHERE channel_id=? AND membership_state='active')
          + (SELECT count(*) FROM dzn_comms_invitations WHERE channel_id=? AND state='pending' AND created_at>datetime('now','-7 days')) < 10
        AND (SELECT count(*) FROM dzn_comms_invitations WHERE inviter_id=? AND created_at>datetime('now','-1 day'))<30
        AND NOT EXISTS (SELECT 1 FROM dzn_comms_invitations WHERE inviter_id=? AND user_id=? AND created_at>datetime('now','-7 days') AND state IN ('pending','declined'))
      ON CONFLICT(channel_id,user_id) DO UPDATE SET inviter_id=excluded.inviter_id,created_at=CURRENT_TIMESTAMP,state='pending'
        WHERE created_at<=datetime('now','-7 days')`).bind(id,user.id,person.id,...auth,id,person.id,id,id,user.id,user.id,person.id).run();
    return sent.meta?.changes?reply({slug}):reply({message:"Check the group limit, existing members and recent invitations."},409);
  }
  const person=list.find(m=>m.key===target);
  if (!person || person.self || person.role==="owner") return unavailable();
  if (action==="cancel" && person.role==="pending") {
    const result=await db.prepare(`UPDATE dzn_comms_invitations SET state='declined' WHERE channel_id=? AND user_id=? AND state='pending' AND ${allowed}`)
      .bind(id,person.id,...auth).run();
    return result.meta?.changes?reply({}):unavailable();
  }
  if (person.role==="pending" || (actor.role==="moderator" && person.role!=="member")) return unavailable();
  if (action==="transfer") {
    const [promoted]=await db.batch([
      db.prepare(`UPDATE dzn_comms_private_group_members SET role='owner',updated_at=CURRENT_TIMESTAMP
        WHERE channel_id=? AND user_id=? AND membership_state='active' AND role=? AND ${allowed}`)
        .bind(id,person.id,person.role,...auth),
      db.prepare(`UPDATE dzn_comms_private_group_members SET role='member',updated_at=CURRENT_TIMESTAMP
        WHERE channel_id=? AND user_id=? AND role='owner' AND changes()=1`).bind(id,user.id),
      db.prepare(`UPDATE dzn_comms_invitations SET state='declined' WHERE channel_id=? AND state='pending' AND changes()=1`).bind(id)
    ]);
    return promoted.meta?.changes?reply({}):unavailable();
  }
  if (action!=="promote" && action!=="demote" && action!=="remove") return unavailable();
  const result=await db.prepare(`UPDATE dzn_comms_private_group_members SET role=?,membership_state=?,updated_at=CURRENT_TIMESTAMP
    WHERE channel_id=? AND user_id=? AND role=? AND membership_state='active' AND ${allowed}`)
    .bind(action==="promote"?"moderator":"member",action==="remove"?"removed":"active",id,person.id,person.role,...auth).run();
  return result.meta?.changes?reply({}):unavailable();
}

const readableMention = `m.visibility_state='visible' AND julianday(m.expires_at)>julianday('now')
  AND c.is_readable=1 AND (
    (c.slug='global-chat' AND c.visibility='public' AND c.kind='public') OR
    (c.visibility='private_group' AND c.kind='private_group' AND EXISTS (
      SELECT 1 FROM dzn_comms_private_group_members g
      WHERE g.channel_id=c.id AND g.user_id=? AND g.membership_state='active')))`;

async function inbox(db:D1Database,user:SessionUser,platformOwner:boolean) {
  // Only routing metadata is returned. Message text and internal identity keys never enter a notification.
  const [requests, rooms, mentions] = await db.batch([
    db.prepare(`SELECT c.slug,c.name,substr(u.username,1,60) AS sender FROM dzn_comms_invitations i
      JOIN dzn_comms_channels c ON c.id=i.channel_id JOIN users u ON u.id=i.inviter_id
      WHERE i.user_id=? AND i.state='pending' AND i.created_at>datetime('now','-7 days')
      AND c.is_readable=1 AND c.kind='private_group' AND c.visibility='private_group' ORDER BY i.created_at DESC LIMIT 30`).bind(user.id),
    db.prepare(`SELECT c.slug, c.name,
        (SELECT max(created_at) FROM dzn_comms_messages WHERE channel_id=c.id AND visibility_state='visible'
          AND julianday(expires_at)>julianday('now')) AS activity, m.id AS latest,m.created_at,
        CASE WHEN parent.author_user_id=? OR EXISTS (SELECT 1 FROM dzn_comms_mentions t
          WHERE t.message_id=m.id AND t.recipient_user_id=?) THEN 1 ELSE 0 END AS mention,
        tag.id AS latest_tag, tag.created_at AS tag_at,
        (SELECT group_concat(substr(u.username,1,60),', ') FROM dzn_comms_private_group_members a
          JOIN users u ON u.id=a.user_id WHERE a.channel_id=c.id AND a.membership_state='active') AS members,
        (SELECT count(*) FROM dzn_comms_invitations WHERE channel_id=c.id AND state='pending' AND created_at>datetime('now','-7 days')) AS pending
      FROM dzn_comms_channels c LEFT JOIN dzn_comms_messages m ON m.id=(
        SELECT id FROM dzn_comms_messages WHERE channel_id=c.id AND visibility_state='visible' AND author_user_id<>?
        AND julianday(expires_at)>julianday('now') ORDER BY created_at DESC,id DESC LIMIT 1)
      LEFT JOIN dzn_comms_messages parent ON parent.id=substr(m.source_label,7) AND m.source_label LIKE 'reply:%' AND parent.channel_id=c.id AND parent.visibility_state='visible'
      LEFT JOIN dzn_comms_messages tag ON tag.id=(
        SELECT tagged.id FROM dzn_comms_mentions t JOIN dzn_comms_messages tagged ON tagged.id=t.message_id
        WHERE c.slug='global-chat' AND t.recipient_user_id=? AND tagged.channel_id=c.id
          AND tagged.visibility_state='visible' AND julianday(tagged.expires_at)>julianday('now')
        ORDER BY tagged.created_at DESC,tagged.id DESC LIMIT 1)
      WHERE c.is_readable=1 AND (c.slug='global-chat' OR c.id IN
        (SELECT channel_id FROM dzn_comms_private_group_members WHERE user_id=? AND membership_state='active'))
      AND ((c.slug='global-chat' AND c.visibility='public' AND c.kind='public') OR (c.kind='private_group' AND c.visibility='private_group')) LIMIT 21`)
      .bind(user.id,user.id,user.id,user.id,user.id),
    db.prepare(`SELECT m.id, c.slug, m.created_at FROM dzn_comms_mentions t
      JOIN dzn_comms_messages m ON m.id=t.message_id
      JOIN dzn_comms_channels c ON c.id=m.channel_id
      WHERE t.recipient_user_id=? AND t.is_read=0 AND ${readableMention}
      ORDER BY julianday(m.created_at) DESC, m.id DESC LIMIT 30`).bind(user.id,user.id),
  ]);
  return reply({requests:requests.results, rooms:rooms.results, mentions:mentions.results,me:user.username,platformOwner,release:DZN_OFFICIAL_UPDATES[0].id});
}
