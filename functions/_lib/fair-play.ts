import { autoCase, clearForVerification, fresh, psServer, uniqueConsoleProfile } from "./fair-binding";
import { supplies } from "../../lib/vault-supplies";

const active = `FROM player_game_identity_links l
 JOIN users u ON u.id=l.user_id AND u.discord_id=l.discord_id
 JOIN linked_servers s ON s.id=l.linked_server_id AND lower(s.status) IN ('live','active')
 JOIN player_profiles p ON p.id=l.player_profile_id AND p.linked_server_id=l.linked_server_id AND p.player_id=l.player_id
 JOIN player_game_identity_claims c ON c.user_id=l.user_id AND c.discord_id=l.discord_id AND c.player_id=l.player_id
    AND c.linked_server_id=l.linked_server_id AND c.status='approved' AND c.player_profile_id=l.player_profile_id
 WHERE l.user_id=a.user_id AND l.player_id=a.game_id AND l.status='active' AND l.revoked_at IS NULL
 AND (p.discord_id IS NULL OR trim(p.discord_id)='' OR p.discord_id=l.discord_id)
 AND lower(trim(p.player_name))=lower(a.handle) AND ${psServer}`;
const exactMatch = `${uniqueConsoleProfile}
 AND lower(trim(c.player_name))=lower(a.handle) AND lower(trim(l.player_name))=lower(a.handle)
 AND NOT EXISTS (SELECT 1 FROM player_game_identity_links x
   WHERE x.status='active' AND x.revoked_at IS NULL AND (
     (x.player_id=p.player_id AND (x.user_id<>l.user_id OR x.discord_id<>l.discord_id))
     OR (x.discord_id=l.discord_id AND x.player_id<>p.player_id)))
 AND NOT EXISTS (SELECT 1 FROM player_profiles x WHERE
   (x.player_id=p.player_id AND trim(x.discord_id)<>'' AND x.discord_id<>l.discord_id)
   OR (x.discord_id=l.discord_id AND trim(x.player_id)<>'' AND x.player_id<>p.player_id))`;
const validLink = active + ` AND ((${exactMatch}) OR EXISTS (SELECT 1 FROM player_game_identity_proof_codes pc
 WHERE pc.claim_id=c.id AND pc.linked_server_id=l.linked_server_id AND pc.status='consumed'
 AND pc.issued_by_user_id<>l.user_id AND pc.consumed_by_user_id=l.user_id))`;
const eligible = `${fresh} AND ${clearForVerification} AND EXISTS (SELECT 1 ${validLink})`;

// Same verification rule as standing(), without a play-time scan or any writes.
export async function verificationSummary(db: D1Database, userId: string, declared: string | null) {
  const row = await db.prepare(`SELECT CASE WHEN NOT (${clearForVerification}) THEN 'review'
      WHEN ${eligible} THEN 'verified' WHEN ${fresh} THEN 'confirmed'
      WHEN a.handle IS NOT NULL THEN 'expired' ELSE 'missing' END AS verification,
      CASE WHEN ${fresh} AND lower(trim(a.handle)) <> lower(trim(?)) THEN 1 ELSE 0 END AS mismatch
    FROM dzn_fair_accounts a WHERE a.user_id=?`).bind(declared, userId)
    .first<{verification: string; mismatch: number}>();
  return { verification: row?.verification ?? "missing", mismatch: row?.mismatch === 1 };
}

// Count only continuous intervals observed on a verified server.
// Adjacent samples across servers never count twice. Disconnections break an interval.
const playSeconds = `(SELECT coalesce(sum(CASE WHEN lagServer=sid AND prevType='playerlist_entry'
 AND typ='playerlist_entry' AND t-prev BETWEEN 1 AND 360 THEN t-prev ELSE 0 END),0)
 FROM (SELECT *, lag(t) OVER w prev,lag(sid) OVER w lagServer,lag(typ) OVER w prevType
 FROM (SELECT DISTINCT unixepoch(e.occurred_at) t, e.linked_server_id sid,e.event_type typ
 FROM player_events e WHERE e.player_id=a.game_id AND e.event_type IN ('playerlist_entry','player_disconnected','player_connected')
 AND unixepoch(e.occurred_at)<=unixepoch() AND e.linked_server_id IN (SELECT l.linked_server_id ${validLink})
 ORDER BY t DESC LIMIT 20000) WINDOW w AS (ORDER BY t,sid,typ)))`;
const memberDays = "(SELECT max(0,CAST(julianday('now')-julianday(created_at) AS INTEGER)) FROM users WHERE id=a.user_id)";

export async function scanKills(db: D1Database, user?: string) {
  // A rolling window catches bursts across the clock-hour boundary.
  await db.prepare(`INSERT OR IGNORE INTO dzn_fair_cases(id,user_id,kind,detail)
    SELECT lower(hex(randomblob(16))),a.user_id,'kills','Five kills of the same opponent on one server in an hour. Check event context before acting.'
    FROM dzn_fair_accounts a WHERE a.game_id IS NOT NULL ${user ? "AND a.user_id=?" : ""}
    AND EXISTS (SELECT 1 FROM (SELECT count(*) OVER (PARTITION BY k.linked_server_id,k.victim_id
      ORDER BY unixepoch(k.occurred_at) RANGE BETWEEN 3600 PRECEDING AND CURRENT ROW) n
      FROM kill_events k JOIN player_game_identity_links l ON l.linked_server_id=k.linked_server_id
      AND l.player_id=k.killer_id AND l.status='active' AND l.revoked_at IS NULL
      WHERE k.killer_id=a.game_id AND l.user_id=a.user_id AND k.victim_id<>k.killer_id AND trim(k.victim_id)<>''
      AND k.occurred_at>=strftime('%Y-%m-%dT%H:%M:%S','now','-24 hours') AND unixepoch(k.occurred_at)<=unixepoch()
      AND NOT EXISTS (SELECT 1 FROM dzn_fair_cases f WHERE f.user_id=a.user_id AND f.kind='kills'
        AND unixepoch(f.reviewed_at)>=unixepoch(k.occurred_at))) WHERE n>=5)`).bind(...(user?[user]:[])).run();
}

export async function standing(db: D1Database, id: string) {
  const row = await db.prepare(`SELECT a.handle,a.checked_at, (${fresh}) AS connected,
    a.held, EXISTS (SELECT 1 FROM dzn_fair_cases f WHERE f.user_id=a.user_id AND f.kind IN ('switch','kills')
    AND f.decision IS NULL) AS paused, (${eligible}) AS verified, ${memberDays} AS days,
    CASE WHEN a.game_id IS NOT NULL THEN ${playSeconds} ELSE 0 END AS seconds,
    (SELECT c.id ${active} AND NOT coalesce((${exactMatch}),0) AND NOT EXISTS (SELECT 1 FROM player_game_identity_proof_codes pc
      WHERE pc.claim_id=c.id AND pc.status='consumed') ORDER BY c.requested_at DESC LIMIT 1) AS previous,
    EXISTS (SELECT 1 FROM player_game_identity_claims q JOIN users u ON u.id=q.user_id AND u.discord_id=q.discord_id
      WHERE q.user_id=a.user_id AND q.status='pending' AND lower(trim(q.player_name))=lower(a.handle)) AS pending
    FROM dzn_fair_accounts a WHERE a.user_id=?`).bind(id).first<{
      handle:string|null;checked_at:string|null;connected:number;held:number;paused:number;verified:number;days:number;seconds:number;previous:string|null;pending:number;
    }>();
  const days = row?.days ?? (await db.prepare("SELECT CAST(julianday('now')-julianday(created_at) AS INTEGER) days FROM users WHERE id=?").bind(id).first<{days:number}>())?.days ?? 0;
  const proof = row?.previous && row.connected && !row.held && !row.paused && !row.verified
    ? await db.prepare(`SELECT pc.expires_at FROM player_game_identity_proof_codes pc
        JOIN player_game_identity_claims c ON c.id=pc.claim_id AND c.linked_server_id=pc.linked_server_id
        WHERE c.id=? AND c.user_id=? AND pc.status='active' AND pc.issued_by_user_id<>c.user_id
        AND datetime(pc.expires_at)>CURRENT_TIMESTAMP ORDER BY datetime(pc.expires_at) DESC LIMIT 1`)
        .bind(row.previous,id).first<{expires_at:string}>() : null;
  return { ...row, proofExpires:proof?.expires_at ?? null, days, tier:row?.held || row?.paused ? "Review" : !row?.verified ? "Explorer" :
    days>=7 && row.seconds>=18000 ? "Trusted" : "Verified" };
}

export async function submitCase(db:D1Database, reporter:string, kind:string, detail:string, handle:string) {
  if (!["report","appeal","recovery"].includes(kind) || detail.length<10 || detail.length>1000) return false;
  const target = kind==="report" ? await db.prepare(`SELECT p.user_id FROM player_public_profiles p
    JOIN player_profile_privacy_preferences v ON v.user_id=p.user_id WHERE p.handle=? COLLATE NOCASE
    AND p.status='active' AND v.public_profile_enabled=1 AND p.user_id<>?`)
    .bind(handle.replace(/^@/,""),reporter).first<{user_id:string}>() : {user_id:reporter};
  if (!target) return false;
  const r = await db.prepare(`INSERT OR IGNORE INTO dzn_fair_cases(id,user_id,reporter_id,kind,detail)
    SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM dzn_fair_cases WHERE reporter_id=?
      AND created_at>=datetime('now','-24 hours'))<5 AND NOT EXISTS
    (SELECT 1 FROM dzn_fair_cases WHERE user_id=? AND reporter_id=? AND kind=? AND decision IS NULL)`)
    .bind(crypto.randomUUID(),target.user_id,reporter,kind,detail,reporter,target.user_id,reporter,kind).run();
  return r.meta.changes===1;
}

export async function decide(db:D1Database, reviewer:string, id:string, subject:string, action:string, note:string) {
  if (!["hold","release","dismiss","reset"].includes(action) || note.length<5 || note.length>500 || reviewer===subject) return false;
  const reset = action==="reset";
  const personal = !id;
  if (personal && action!=="hold" && action!=="release") return false;
  const key = id || crypto.randomUUID();
  const decision = personal ? db.prepare(`INSERT INTO dzn_fair_cases(id,user_id,kind,detail,decision,response,reviewer,reviewed_at)
    SELECT ?,id,'review','Account review',?,?,?,CURRENT_TIMESTAMP FROM users WHERE id=?`).bind(key,action,note,reviewer,subject)
    : db.prepare(`UPDATE dzn_fair_cases SET decision=?,response=?,reviewer=?,reviewed_at=CURRENT_TIMESTAMP
     WHERE id=? AND user_id=? AND decision IS NULL AND (reporter_id IS NULL OR reporter_id<>?)
     AND (?!='reset' OR (kind='recovery' AND reporter_id=user_id
      AND NOT EXISTS (SELECT 1 FROM player_game_identity_links WHERE user_id=? AND status='active')
      AND NOT EXISTS (SELECT 1 FROM player_game_identity_claims WHERE user_id=? AND status='pending')
      AND NOT EXISTS (SELECT 1 FROM player_profiles p JOIN users u ON p.discord_id=u.discord_id WHERE u.id=?)))`)
      .bind(action,note,reviewer,key,subject,reviewer,action,subject,subject,subject);
  const batch = [decision];
  if (action!=="dismiss") {
    batch.push(db.prepare(`INSERT INTO dzn_fair_accounts(user_id,held)
      SELECT ?,? WHERE changes()=1 ON CONFLICT(user_id) DO UPDATE SET
      revision=revision+1${reset ? ",game_id=NULL,handle=NULL,checked_at=NULL,provider_key=NULL":",held=excluded.held"}`)
      .bind(subject,action==="hold"?1:0));
    if (reset) batch.push(db.prepare("DELETE FROM player_main_accounts WHERE user_id=? AND changes()=1").bind(subject));
    if (action==="release") batch.push(db.prepare(`UPDATE dzn_fair_cases SET decision='release',reviewer=?,response=?,reviewed_at=CURRENT_TIMESTAMP
      WHERE user_id=? AND kind IN ('switch','kills') AND decision IS NULL AND changes()=1`).bind(reviewer,note,subject));
  }
  return (await db.batch(batch))[0].meta.changes===1;
}

export async function award(db:D1Database, reviewer:string, user:string, campaign:string, kind:string, item:string) {
  if (!/^[a-z0-9][a-z0-9_-]{2,47}$/.test(campaign) || !["reward","crate","prize"].includes(kind)) return null;
  if (kind!=="crate" && !supplies.some(s=>s.id===item)) return null;
  if (reviewer===user && (kind!=="crate" || campaign!=="trusted-welcome")) return null;
  if (reviewer!==user && campaign==="trusted-welcome") return null;
  await scanKills(db,user);
  const id = crypto.randomUUID();
  // Reserve and deliver in one transaction. Re-evaluate the tier, proof, active
  // link and hold here instead of trusting an earlier screen or a client flag.
  const candidates = kind==="crate" ? supplies : supplies.filter(s=>s.id===item);
  const pool = candidates.map(()=>"(?)").join(",");
  const results = await db.batch([
    db.prepare(`WITH pool(item) AS (VALUES ${pool})
      INSERT OR IGNORE INTO dzn_fair_awards(id,user_id,provider_key,game_id,campaign,kind,item,reviewer)
      SELECT ?,a.user_id,a.provider_key,a.game_id,?,?,pool.item,?
       FROM dzn_fair_accounts a CROSS JOIN pool WHERE a.user_id=? AND ${eligible}
       ${kind==="reward"?"":" AND "+memberDays+">=7 AND "+playSeconds+">=18000"}
       AND NOT EXISTS (SELECT 1 FROM dzn_vault_grants g WHERE g.scope_type='player' AND g.scope_id=a.user_id AND g.item_id=pool.item)
       ORDER BY random() LIMIT 1`).bind(...candidates.map(s=>s.id),id,campaign,kind,reviewer,user),
    db.prepare(`INSERT INTO dzn_vault_grants(id,scope_type,scope_id,item_id,source_type,source_key)
      SELECT id,'player',user_id,item,'earned','fair-v1:'||campaign FROM dzn_fair_awards WHERE id=?`).bind(id),
    db.prepare(`INSERT INTO dzn_fair_signals(user_id,kind,stamp)
      SELECT user_id,'reward',stamp FROM dzn_fair_signals WHERE user_id=? AND kind='network'
        AND seen_at>=datetime('now','-24 hours') AND EXISTS (SELECT 1 FROM dzn_fair_awards WHERE id=?)
      ON CONFLICT(user_id,kind) DO UPDATE SET stamp=excluded.stamp,seen_at=CURRENT_TIMESTAMP`).bind(user,id),
    autoCase(db,user,"rewards","Multiple accounts received awards on a shared network today. Inspect round history before acting.",
      `EXISTS (SELECT 1 FROM dzn_fair_awards WHERE id=?) AND EXISTS
      (SELECT 1 FROM dzn_fair_signals a JOIN dzn_fair_signals b ON a.stamp=b.stamp
       AND a.user_id<>b.user_id AND a.kind=b.kind WHERE a.user_id=? AND a.kind='reward'
       AND b.seen_at>=datetime('now','-24 hours'))`,[id,user]),
    db.prepare("SELECT item FROM dzn_fair_awards WHERE id=?").bind(id),
  ]);
  const drop = results[4].results?.[0] as {item:string}|undefined;
  return supplies.find(s=>s.id===drop?.item)?.name ?? null;
}
