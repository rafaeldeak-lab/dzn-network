import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { assessDispatchCandidate, assessOwnerPublishCandidate, makeTaskDeduplicationKey } from "./standing-authority";
import { isCleanupProtocolReady, isNamedJobReady } from "./named-job-readiness";
import { consumeOwnerAuthorization, isConsumedOwnerAuthorization } from "./host-owner-authorization";
import { initialiseCloudflareReservations } from "./cloudflare-capacity-reservations";
import { hasCurrentOfflineDispatch, initialiseFixedRequestBudget, reserveFixedRequest, reserveOfflineDispatch, type FixedRequestKind } from "./fixed-request-budget";
import { isProtectedAuthorityStore } from "./protected-authority-store";
import { isPublisherConfirmation, type PublisherConfirmation } from "./protected-github-publisher";
import type { WatchdogLaunchRecord } from "./windows-watchdog-launcher";
import type {
  AuthorityControllerRecords, AuthorityDecision, AuthorityState, AuthorityTask,
  AuthorityTaskState, ControllerTaskWriteGuard, StandingAuthority,
  TrustedAuthorityTaskRecord, TrustedStandingAuthorityRecord, TrustedMergedPullRequestReceipt,
} from "./standing-authority";

// node:sqlite is supplied by the host runtime (Node 24), not the candidate.
// This adapter is a storage component, not a security sandbox: the host must
// keep its database, process and credentials inaccessible to task code.
type Statement = { run(...params: string[]): unknown; get(...params: string[]): Record<string, unknown> | undefined; all(...params: string[]): Record<string, unknown>[] };
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };
const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)("node:sqlite") as { DatabaseSync: new (file: string) => Database };

const transitions: Record<AuthorityTaskState, AuthorityTaskState[]> = {
  proposed: ["authorised", "blocked"], authorised: ["implementing", "blocked"],
  implementing: ["validating", "blocked"], validating: ["ready-to-release", "blocked"],
  "ready-to-release": ["blocked"], released: ["reverted"], blocked: ["authorised"], reverted: [],
};
const HOST_RUNNER = /^host-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LAUNCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PUBLISH_INTENTS_SCHEMA = `CREATE TABLE IF NOT EXISTS owner_publish_intents (authorization_id TEXT PRIMARY KEY,
      authority_id TEXT NOT NULL, task_id TEXT NOT NULL, pull_request_number INTEGER NOT NULL,
      base_sha TEXT NOT NULL, head_sha TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('reserved', 'uncertain')), started_at TEXT NOT NULL, completed_at TEXT,
      UNIQUE(authority_id, task_id, base_sha, head_sha),
      FOREIGN KEY (authorization_id) REFERENCES owner_authorization_attempts(authorization_id),
      FOREIGN KEY (authority_id, task_id) REFERENCES tasks(authority_id, id))`;
const PUBLISH_CONFIRMATIONS_SCHEMA = `CREATE TABLE IF NOT EXISTS owner_publish_confirmations (authorization_id TEXT PRIMARY KEY,
      pull_request_number INTEGER NOT NULL, base_sha TEXT NOT NULL, head_sha TEXT NOT NULL, merge_commit_sha TEXT NOT NULL,
      confirmed_at TEXT NOT NULL, FOREIGN KEY (authorization_id) REFERENCES owner_publish_intents(authorization_id))`;
const OWNER_PROBE_SCHEMA = `CREATE TABLE IF NOT EXISTS owner_decision_probes (authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      base_sha TEXT NOT NULL, head_sha TEXT NOT NULL, probed_at INTEGER NOT NULL, available INTEGER NOT NULL CHECK(available IN (0, 1)),
      PRIMARY KEY(authority_id, task_id, base_sha, head_sha))`;
const UNRESOLVED_PUBLISH_INTENTS = `SELECT p.authorization_id FROM owner_publish_intents p
  WHERE p.state IN ('reserved', 'uncertain') AND NOT EXISTS
  (SELECT 1 FROM owner_publish_confirmations c WHERE c.authorization_id = p.authorization_id)`;
const storeCheckpoints = new WeakSet<object>();
const checkpointBindings = new WeakMap<object, Readonly<{ store: object; authorityId: string; taskId?: string }>>();
const cleanupConfirmers = new WeakMap<object, (launch: WatchdogLaunchRecord, outcome: number) => boolean>();

/** Process-local provenance only; host storage and ACLs still need validation. */
export function isAuthorityStoreCheckpoint(value: unknown): boolean {
  return typeof value === "function" && storeCheckpoints.has(value);
}

/** Bind launch checkpoints to the exact journal instance and authority. */
export function isAuthorityStoreCheckpointBoundTo(value: unknown, store: unknown, authorityId: unknown, taskId?: string): boolean {
  if (typeof value !== "function" || typeof store !== "object" || store === null || typeof authorityId !== "string") return false;
  const binding = checkpointBindings.get(value);
  return binding?.store === store && binding.authorityId === authorityId && (taskId === undefined || binding.taskId === taskId);
}

/** Host-only acknowledgement, bound to the exact launch object accepted by this store.
 * This is not a boundary against compromised host code or an untrusted watchdog. */
export function confirmAuthorityWatchdogCleanup(checkpoint: unknown, launch: WatchdogLaunchRecord, outcome: number): boolean {
  if (typeof checkpoint !== "function" || !Number.isInteger(outcome) || outcome < 0 || outcome > 4) return false;
  try { return cleanupConfirmers.get(checkpoint)?.(launch, outcome) === true; } catch { return false; }
}

function denied(code: AuthorityDecision["code"], message: string): AuthorityDecision {
  return { ok: false, code, message };
}

/** Host-owned durable records. Not wired to a worker or production release. */
export function openAuthorityRecordStore(path: string, options?: {
  /** Host-provisioned read-only observer; never accept this object from a runner. */
  mergeObserver?: { readMergedPullRequest(pullRequestNumber: number, expectedHeadSha: string, expectedBaseSha: string): Promise<TrustedMergedPullRequestReceipt | undefined> };
}) {
  const observeMerge = options?.mergeObserver?.readMergedPullRequest.bind(options.mergeObserver);
  // An in-memory or relative database cannot serve as a restart checkpoint.
  // Absolute local storage and its access controls still require host validation.
  const checkpointFileBacked = typeof path === "string" && isAbsolute(path);
  const db = new DatabaseSync(path);
  try { db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=EXTRA;
    CREATE TABLE IF NOT EXISTS authorities (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (authority_id TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (authority_id, id), FOREIGN KEY (authority_id) REFERENCES authorities(id));
    CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, authority_id TEXT NOT NULL,
      task_id TEXT, event TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS watchdog_launches (launch_id TEXT PRIMARY KEY, authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      runner_id TEXT NOT NULL, watchdog_pid INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, recorded_at TEXT NOT NULL,
      job_protocol TEXT NOT NULL DEFAULT 'legacy' CHECK(job_protocol IN ('legacy', 'named-job-v1')),
      cleanup_protocol TEXT NOT NULL DEFAULT 'unknown' CHECK(cleanup_protocol IN ('unknown', 'cleanup-v2')),
      cleanup_confirmed_at TEXT, cleanup_outcome INTEGER,
      FOREIGN KEY (authority_id, task_id) REFERENCES tasks(authority_id, id));
    CREATE UNIQUE INDEX IF NOT EXISTS watchdog_one_launch_per_task ON watchdog_launches(authority_id, task_id);
    CREATE TABLE IF NOT EXISTS merge_observations (id INTEGER PRIMARY KEY, authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      pull_request_number INTEGER NOT NULL, candidate_base_sha TEXT NOT NULL, candidate_head_sha TEXT NOT NULL, merge_commit_sha TEXT NOT NULL,
      repository_remote TEXT NOT NULL, target_branch TEXT NOT NULL, merged_at TEXT NOT NULL, observed_at TEXT NOT NULL,
      UNIQUE (authority_id, task_id, repository_remote, target_branch, pull_request_number));
    CREATE TABLE IF NOT EXISTS merge_observation_conflicts (id INTEGER PRIMARY KEY, observation_id INTEGER NOT NULL,
      conflicting_candidate_base_sha TEXT NOT NULL, conflicting_candidate_head_sha TEXT NOT NULL,
      conflicting_merge_commit_sha TEXT NOT NULL, conflicting_merged_at TEXT NOT NULL, observed_at TEXT NOT NULL,
      FOREIGN KEY (observation_id) REFERENCES merge_observations(id),
      UNIQUE (observation_id, conflicting_candidate_base_sha, conflicting_candidate_head_sha, conflicting_merge_commit_sha, conflicting_merged_at));
    CREATE TABLE IF NOT EXISTS owner_authorization_attempts (authorization_id TEXT PRIMARY KEY,
      authority_id TEXT NOT NULL, task_id TEXT NOT NULL, pull_request_number INTEGER NOT NULL,
      owner_discord_id TEXT NOT NULL, base_sha TEXT NOT NULL, head_sha TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending', 'consumed', 'uncertain')), started_at TEXT NOT NULL,
      completed_at TEXT, authorized_at TEXT, expires_at TEXT, consumed_at TEXT,
      UNIQUE(authority_id, task_id, base_sha, head_sha),
      FOREIGN KEY (authority_id, task_id) REFERENCES tasks(authority_id, id));
    ${PUBLISH_INTENTS_SCHEMA}; ${PUBLISH_CONFIRMATIONS_SCHEMA}; ${OWNER_PROBE_SCHEMA};`);
    initialiseCloudflareReservations(db);
    initialiseFixedRequestBudget(db);
    // Older checkpoints are never assumed to have used the named-job protocol.
    // Serialize the local host-store schema upgrade across concurrent openers.
    db.exec("BEGIN IMMEDIATE");
    try {
      const publishedSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get("owner_publish_intents");
      const normalizeSchema = (value: string) => value.replace(/\bIF NOT EXISTS\b/i, "").replace(/\s+/g, " ").trim().toLowerCase();
      const probeSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get("owner_decision_probes");
      if (typeof probeSchema?.sql !== "string" || normalizeSchema(probeSchema.sql) !== normalizeSchema(OWNER_PROBE_SCHEMA)) throw new Error("Unexpected owner probe schema.");
      if (typeof publishedSchema?.sql !== "string" || normalizeSchema(publishedSchema.sql) !== normalizeSchema(PUBLISH_INTENTS_SCHEMA)) {
        throw new Error("Unexpected owner publish intent schema.");
      }
      const confirmationsSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get("owner_publish_confirmations");
      if (typeof confirmationsSchema?.sql !== "string" || normalizeSchema(confirmationsSchema.sql) !== normalizeSchema(PUBLISH_CONFIRMATIONS_SCHEMA)) {
        throw new Error("Unexpected owner publish confirmation schema.");
      }
      const invalidConfirmation = db.prepare(`SELECT c.authorization_id FROM owner_publish_confirmations c
        LEFT JOIN owner_publish_intents p ON p.authorization_id = c.authorization_id
        WHERE p.authorization_id IS NULL OR p.state IS NOT 'uncertain' OR c.pull_request_number IS NOT p.pull_request_number
        OR c.base_sha IS NOT p.base_sha OR c.head_sha IS NOT p.head_sha
        OR typeof(c.merge_commit_sha) <> 'text' OR length(c.merge_commit_sha) <> 40 OR c.merge_commit_sha GLOB '*[^0-9a-f]*'
        OR c.merge_commit_sha IN (c.base_sha, c.head_sha) OR typeof(c.confirmed_at) <> 'text' OR length(c.confirmed_at) <> 24
        OR strftime('%Y-%m-%dT%H:%M:%fZ', c.confirmed_at) IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', c.confirmed_at) <> c.confirmed_at
        OR c.confirmed_at < p.completed_at LIMIT 1`).get();
      if (invalidConfirmation) throw new Error("Invalid owner publish confirmation.");
      const invalidPublishIntent = db.prepare(`SELECT p.authorization_id FROM owner_publish_intents p
        LEFT JOIN owner_authorization_attempts a ON a.authorization_id = p.authorization_id
        WHERE typeof(p.authorization_id) <> 'text' OR length(p.authorization_id) <> 36
          OR typeof(p.pull_request_number) <> 'integer' OR p.pull_request_number < 1
          OR typeof(p.base_sha) <> 'text' OR length(p.base_sha) <> 40 OR p.base_sha GLOB '*[^0-9a-f]*'
          OR typeof(p.head_sha) <> 'text' OR length(p.head_sha) <> 40 OR p.head_sha GLOB '*[^0-9a-f]*' OR p.base_sha = p.head_sha
          OR typeof(p.state) <> 'text' OR p.state NOT IN ('reserved', 'uncertain')
          OR typeof(p.started_at) <> 'text' OR length(p.started_at) <> 24
          OR strftime('%Y-%m-%dT%H:%M:%fZ', p.started_at) IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', p.started_at) <> p.started_at
          OR (p.state = 'reserved' AND p.completed_at IS NOT NULL)
          OR (p.state = 'uncertain' AND (typeof(p.completed_at) <> 'text' OR length(p.completed_at) <> 24
            OR strftime('%Y-%m-%dT%H:%M:%fZ', p.completed_at) IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', p.completed_at) <> p.completed_at))
          OR a.authorization_id IS NULL OR a.state IS NOT 'consumed' OR a.authority_id IS NOT p.authority_id OR a.task_id IS NOT p.task_id
          OR a.pull_request_number IS NOT p.pull_request_number OR a.base_sha IS NOT p.base_sha OR a.head_sha IS NOT p.head_sha LIMIT 1`).get();
      if (invalidPublishIntent) throw new Error("Invalid owner publish intent.");
      const columns = db.prepare("PRAGMA table_info(watchdog_launches)").all();
      if (!columns.some((column) => column.name === "job_protocol")) {
        db.exec("ALTER TABLE watchdog_launches ADD COLUMN job_protocol TEXT NOT NULL DEFAULT 'legacy' CHECK(job_protocol IN ('legacy', 'named-job-v1'))");
      }
      if (!columns.some((column) => column.name === "cleanup_protocol")) {
        db.exec("ALTER TABLE watchdog_launches ADD COLUMN cleanup_protocol TEXT NOT NULL DEFAULT 'unknown' CHECK(cleanup_protocol IN ('unknown', 'cleanup-v2'))");
      }
      if (!columns.some((column) => column.name === "cleanup_confirmed_at")) db.exec("ALTER TABLE watchdog_launches ADD COLUMN cleanup_confirmed_at TEXT");
      if (!columns.some((column) => column.name === "cleanup_outcome")) db.exec("ALTER TABLE watchdog_launches ADD COLUMN cleanup_outcome INTEGER");
      const protocol = db.prepare("PRAGMA table_info(watchdog_launches)").all().find((column) => column.name === "job_protocol");
      if (!protocol || protocol.type !== "TEXT" || Number(protocol.notnull) !== 1 || protocol.dflt_value !== "'legacy'") {
        throw new Error("Unexpected watchdog protocol schema.");
      }
      const cleanup = db.prepare("PRAGMA table_info(watchdog_launches)").all().find((column) => column.name === "cleanup_protocol");
      if (!cleanup || cleanup.type !== "TEXT" || Number(cleanup.notnull) !== 1 || cleanup.dflt_value !== "'unknown'") {
        throw new Error("Unexpected watchdog cleanup protocol schema.");
      }
      const upgraded = db.prepare("PRAGMA table_info(watchdog_launches)").all();
      for (const [name, type] of [["cleanup_confirmed_at", "TEXT"], ["cleanup_outcome", "INTEGER"]]) {
        const column = upgraded.find((item) => item.name === name);
        if (!column || column.type !== type || Number(column.notnull) !== 0 || column.dflt_value !== null) throw new Error("Unexpected watchdog cleanup receipt schema.");
      }
      const invalidReceipt = db.prepare(`SELECT launch_id FROM watchdog_launches WHERE
        (cleanup_confirmed_at IS NULL AND cleanup_outcome IS NOT NULL) OR
        (cleanup_confirmed_at IS NOT NULL AND (typeof(cleanup_confirmed_at) <> 'text' OR length(cleanup_confirmed_at) <> 24
          OR strftime('%Y-%m-%dT%H:%M:%fZ', cleanup_confirmed_at) IS NULL
          OR strftime('%Y-%m-%dT%H:%M:%fZ', cleanup_confirmed_at) <> cleanup_confirmed_at
          OR job_protocol <> 'named-job-v1' OR cleanup_protocol <> 'cleanup-v2'
          OR cleanup_outcome IS NULL OR typeof(cleanup_outcome) <> 'integer' OR cleanup_outcome NOT IN (0, 1, 2, 3, 4))) LIMIT 1`).get();
      if (invalidReceipt) throw new Error("Invalid watchdog cleanup receipt.");
      // Preserve every historical launch. Only unconfirmed launches exclude a
      // second launch for this task. Older hosts still conservatively block.
      const indexInfo = db.prepare("SELECT tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name = ?");
      const legacyIndex = indexInfo.get("watchdog_one_launch_per_runner");
      const taskIndex = indexInfo.get("watchdog_one_launch_per_task");
      if ([legacyIndex, taskIndex].some((item) => item && item.tbl_name !== "watchdog_launches")) throw new Error("Unexpected watchdog index.");
      if (legacyIndex) db.exec("DROP INDEX watchdog_one_launch_per_runner");
      const expectedIndex = "CREATE UNIQUE INDEX watchdog_one_launch_per_task ON watchdog_launches(authority_id, task_id) WHERE cleanup_confirmed_at IS NULL";
      if (typeof taskIndex?.sql !== "string" || taskIndex.sql.replace(/\s+/g, " ").trim().toLowerCase() !== expectedIndex.toLowerCase()) {
        db.exec(`DROP INDEX IF EXISTS watchdog_one_launch_per_task; ${expectedIndex}`);
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  catch (error) { db.close(); throw error; }

  function transaction<T>(work: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try { const result = work(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  function authority(id: string): StandingAuthority | undefined {
    const row = db.prepare("SELECT value FROM authorities WHERE id = ?").get(id);
    return row ? JSON.parse(String(row.value)) as StandingAuthority : undefined;
  }
  function task(authorityId: string, taskId: string): AuthorityTask | undefined {
    const row = db.prepare("SELECT value FROM tasks WHERE authority_id = ? AND id = ?").get(authorityId, taskId);
    return row ? JSON.parse(String(row.value)) as AuthorityTask : undefined;
  }
  function audit(authorityId: string, taskId: string | null, event: string, at: string) {
    db.prepare("INSERT INTO audit (at, authority_id, task_id, event) VALUES (?, ?, ?, ?)").run(at, authorityId, taskId ?? "", event);
  }
  function saveTask(value: AuthorityTask) {
    db.prepare("UPDATE tasks SET value = ? WHERE authority_id = ? AND id = ?").run(JSON.stringify(value), value.authorityId, value.id);
  }
  function record(value: AuthorityTask): TrustedAuthorityTaskRecord {
    return { source: "authority-controller", recordedAt: value.updatedAt, task: value };
  }
  function claim(authorityId: string, taskId: string, runnerId: string, guard: ControllerTaskWriteGuard): TrustedAuthorityTaskRecord | AuthorityDecision {
    return transaction(() => {
      const currentAuthority = authority(authorityId), current = task(authorityId, taskId);
      if (!currentAuthority || !current) return denied("lease_inactive", "Authority or task record is missing.");
      const decision = guard(currentAuthority, current);
      if (!decision.ok) return decision;
      if (!Number.isSafeInteger(currentAuthority.maxConcurrentTasks) || currentAuthority.maxConcurrentTasks < 1
        || !Number.isSafeInteger(currentAuthority.maxRuntimeMinutes) || currentAuthority.maxRuntimeMinutes < 1) {
        return denied("resource_limit_exceeded", "Authority has invalid concurrency or runtime limits.");
      }
      const now = Date.now(), timestamp = new Date(now).toISOString();
      if (!runnerId.trim() || (current.implementerId && current.implementerId !== runnerId)) return denied("task_locked", "Task needs a valid runner and cannot belong to another runner.");
      if (current.lease) {
        const expiry = Date.parse(current.lease.expiresAt), deadline = Date.parse(current.lease.runtimeDeadline ?? current.lease.expiresAt);
        if (!Number.isFinite(expiry) || !Number.isFinite(deadline) || expiry <= now || deadline <= now) return denied("lease_inactive", "Persisted lease is no longer live.");
        if (current.lease.runnerId !== runnerId) return denied("task_locked", "Task is leased by another runner.");
      }
      const others = db.prepare("SELECT id, value FROM tasks WHERE authority_id = ? AND id <> ?").all(authorityId, taskId);
      // A lease deadline does not prove its watchdog or worker stopped. An
      // unconfirmed launch continues to occupy a slot after a host restart.
      const unconfirmed = new Set(db.prepare("SELECT task_id FROM watchdog_launches WHERE authority_id = ? AND task_id <> ? AND cleanup_confirmed_at IS NULL")
        .all(authorityId, taskId).map((row) => String(row.task_id)));
      const occupied = others.filter((row) => {
        const id = String(row.id);
        if (unconfirmed.delete(id)) return true;
        const other = JSON.parse(String(row.value)) as AuthorityTask;
        if (other.id !== id || other.authorityId !== authorityId) return true;
        if (!other.lease) return false;
        const expiry = Date.parse(other.lease.expiresAt), deadline = Date.parse(other.lease.runtimeDeadline ?? other.lease.expiresAt);
        return !Number.isFinite(expiry) || !Number.isFinite(deadline) || (expiry > now && deadline > now);
      }).length;
      if (unconfirmed.size) return denied("resource_limit_exceeded", "An unmatched watchdog launch requires reconciliation.");
      if (occupied >= currentAuthority.maxConcurrentTasks) return denied("resource_limit_exceeded", "Authority concurrency limit reached.");
      const acquiredAt = current.lease ? Date.parse(current.lease.acquiredAt) : now;
      const maximumDeadline = acquiredAt + currentAuthority.maxRuntimeMinutes * 60_000;
      const recordedDeadline = current.lease?.runtimeDeadline ? Date.parse(current.lease.runtimeDeadline) : maximumDeadline;
      if (!Number.isFinite(acquiredAt) || !Number.isFinite(maximumDeadline) || !Number.isFinite(recordedDeadline)
        || acquiredAt > now || Math.min(maximumDeadline, recordedDeadline) <= now) {
        return denied("lease_inactive", "Lease runtime budget has expired or is invalid.");
      }
      const deadline = new Date(Math.min(maximumDeadline, recordedDeadline)).toISOString();
      const next: AuthorityTask = { ...current, implementerId: current.implementerId || runnerId, updatedAt: timestamp,
        lease: { runnerId, acquiredAt: current.lease?.acquiredAt ?? timestamp, expiresAt: deadline, runtimeDeadline: deadline } };
      saveTask(next); audit(authorityId, taskId, "lease_claimed", timestamp); return record(next);
    });
  }
  function transition(authorityId: string, taskId: string, nextState: AuthorityTaskState, runnerId: string, guard: ControllerTaskWriteGuard): TrustedAuthorityTaskRecord | AuthorityDecision {
    return transaction(() => {
      const currentAuthority = authority(authorityId), current = task(authorityId, taskId);
      if (!currentAuthority || !current) return denied("invalid_transition", "Authority or task record is missing.");
      const decision = guard(currentAuthority, current);
      if (!decision.ok) return decision;
      if (nextState === "ready-to-release") return denied("release_denied", "Release evidence and provider integration are not configured.");
      if (!transitions[current.state]?.includes(nextState)) return denied("invalid_transition", "Task transition is not allowed.");
      const now = Date.now(), lease = current.lease;
      // A runner must not interrupt another runner's leased task. The host is
      // still responsible for authenticating runner identities at its boundary.
      if (lease && lease.runnerId !== runnerId) return denied("task_locked", "Only the lease holder may change a leased task.");
      if (["implementing", "validating", "ready-to-release"].includes(nextState)) {
        const expiry = Date.parse(lease?.expiresAt ?? ""), acquired = Date.parse(lease?.acquiredAt ?? "");
        const maximum = acquired + currentAuthority.maxRuntimeMinutes * 60_000;
        const deadline = lease?.runtimeDeadline ? Date.parse(lease.runtimeDeadline) : maximum;
        if (!lease || !Number.isFinite(expiry) || !Number.isFinite(acquired) || !Number.isFinite(maximum) || !Number.isFinite(deadline)
          || acquired > now || expiry <= now || Math.min(maximum, deadline) <= now) return denied("lease_inactive", "Task needs a live lease within its original runtime budget.");
        if (lease.runnerId !== runnerId) return denied("task_locked", "Only the lease holder may continue.");
      }
      const action = current.state === "blocked" && nextState === "authorised" ? "retry-branch-failure"
        : nextState === "implementing" ? "implement-in-branch" : nextState === "validating" ? "validate" : undefined;
      if (action && !current.requestedActions.includes(action)) return denied("action_denied", "Task did not request this action.");
      const attempts = current.attempts + (current.state === "blocked" && nextState === "authorised" ? 1 : 0);
      if (attempts >= currentAuthority.maxAttemptsPerTask) return denied("resource_limit_exceeded", "Retry limit reached.");
      const next = { ...current, state: nextState, attempts, updatedAt: new Date(now).toISOString() };
      saveTask(next); audit(authorityId, taskId, `state:${nextState}`, next.updatedAt); return record(next);
    });
  }

  const records: AuthorityControllerRecords = {
    getAuthorityRecord: (id): TrustedStandingAuthorityRecord | undefined => {
      const value = authority(id); return value ? { source: "authority-controller", recordedAt: value.approvedAt, authority: value } : undefined;
    },
    getTaskRecord: (authorityId, taskId) => { const value = task(authorityId, taskId); return value ? record(value) : undefined; },
    // Provider integration and evidence collection are intentionally fail-closed.
    getPullRequestTarget: () => undefined,
    getEvidenceReceipts: () => [],
    tryClaimTaskLease: claim,
    tryTransitionTask: transition,
    tryRecordMergedPullRequest: () => denied("release_denied", "No trusted merge provider is configured."),
  };

  // A durable reserved row alone is not permission to issue a write after a
  // crash. Only the process that made the reservation can take it once.
  const freshOwnerPublishIntents = new Set<string>();
  const takenOwnerPublishIntents = new Set<string>();
  function currentPublishIntent(authorityId: string, taskId: string, authorizationId: string): Readonly<{
    pullRequestNumber: number; baseSha: string; headSha: string; expiresAt: string;
  }> | undefined {
    const a = authority(authorityId), t = task(authorityId, taskId);
    const intent = db.prepare(`SELECT authority_id, task_id, pull_request_number, base_sha, head_sha, state
      FROM owner_publish_intents WHERE authorization_id = ?`).get(authorizationId);
    const decision = db.prepare(`SELECT authority_id, task_id, pull_request_number, base_sha, head_sha, state,
      authorized_at, expires_at, consumed_at FROM owner_authorization_attempts WHERE authorization_id = ?`).get(authorizationId);
    const outstanding = db.prepare(`${UNRESOLVED_PUBLISH_INTENTS} LIMIT 2`).all();
    const now = Date.now(), authorised = Date.parse(String(decision?.authorized_at ?? ""));
    const expires = Date.parse(String(decision?.expires_at ?? "")), consumed = Date.parse(String(decision?.consumed_at ?? ""));
    const number = Number(intent?.pull_request_number), base = intent?.base_sha, head = intent?.head_sha;
    if (!a || a.id !== authorityId || a.state !== "active" || a.revokedAt || a.publishMode !== "owner-exact-head"
      || a.repositoryRemote !== "https://github.com/rafaeldeak-lab/dzn-network.git" || a.targetBranch !== "main"
      || a.subscriptionOnly !== true || a.maxExtraMonthlySpendUsd !== 0 || !t || t.id !== taskId || t.authorityId !== authorityId
      || !assessOwnerPublishCandidate(a, t).ok || t.state !== "ready-to-release" || t.candidate?.repositoryRemote !== a.repositoryRemote
      || !intent || intent.authority_id !== authorityId || intent.task_id !== taskId || intent.state !== "reserved"
      || !Number.isSafeInteger(number) || number < 1 || typeof base !== "string" || !/^[a-f0-9]{40}$/.test(base)
      || typeof head !== "string" || !/^[a-f0-9]{40}$/.test(head) || base === head
      || t.candidate.baseSha !== base || t.candidate.headSha !== head || !decision || decision.state !== "consumed"
      || decision.authority_id !== authorityId || decision.task_id !== taskId || Number(decision.pull_request_number) !== number
      || decision.base_sha !== base || decision.head_sha !== head || typeof decision.expires_at !== "string"
      || !Number.isSafeInteger(now) || !Number.isFinite(authorised) || !Number.isFinite(expires) || !Number.isFinite(consumed)
      || authorised > consumed || consumed >= expires || consumed > now + 5_000 || expires <= now || expires - authorised !== 15 * 60_000
      || outstanding.length !== 1 || outstanding[0]?.authorization_id !== authorizationId
      || db.prepare("SELECT launch_id FROM watchdog_launches WHERE authority_id = ? AND cleanup_confirmed_at IS NULL LIMIT 1").get(authorityId)) return undefined;
    return Object.freeze({ pullRequestNumber: number, baseSha: base, headSha: head, expiresAt: decision.expires_at });
  }
  const store = {
    records,
    // Only the protected service store may schedule or record a probe. A probe
    // is marked unavailable before the request so a crash cannot reuse it.
    reserveOwnerDecisionProbe(authorityId: string, taskId: string, baseSha: string, headSha: string): boolean {
      if (!isProtectedAuthorityStore(store)) return false;
      try {
        const selected = store.nextOwnerPublishCandidate(authorityId), now = Date.now();
        if (!selected || selected.taskId !== taskId || selected.baseSha !== baseSha || selected.headSha !== headSha
          || !Number.isSafeInteger(now) || now < 0) return false;
        return transaction(() => {
          const row = db.prepare("SELECT MAX(probed_at) AS last FROM owner_decision_probes").get();
          const last = row?.last;
          if (last !== null && (typeof last !== "number" || !Number.isSafeInteger(last) || last < 0 || now - last < 300_000)) return false;
          db.prepare(`INSERT INTO owner_decision_probes (authority_id, task_id, base_sha, head_sha, probed_at, available)
            VALUES (?, ?, ?, ?, ?, '0') ON CONFLICT(authority_id, task_id, base_sha, head_sha)
            DO UPDATE SET probed_at = excluded.probed_at, available = 0`).run(authorityId, taskId, baseSha, headSha, String(now));
          return true;
        });
      } catch { return false; }
    },
    recordOwnerDecisionProbe(authorityId: string, taskId: string, baseSha: string, headSha: string, available: boolean): void {
      if (!isProtectedAuthorityStore(store) || typeof available !== "boolean") return;
      try {
        const selected = store.nextOwnerPublishCandidate(authorityId), now = Date.now();
        if (!selected || selected.taskId !== taskId || selected.baseSha !== baseSha || selected.headSha !== headSha) return;
        db.prepare(`UPDATE owner_decision_probes SET available = ? WHERE authority_id = ? AND task_id = ? AND base_sha = ? AND head_sha = ?
          AND probed_at <= ? AND probed_at >= ?`).run(available ? "1" : "0", authorityId, taskId, baseSha, headSha, String(now), String(now - 60_000));
      } catch { /* A missing signal must never enable a lookup. */ }
    },
    hasFreshOwnerDecisionProbe(authorityId: string, taskId: string, baseSha: string, headSha: string): boolean {
      if (!isProtectedAuthorityStore(store)) return false;
      try {
        const now = Date.now();
        return !!db.prepare(`SELECT 1 FROM owner_decision_probes WHERE authority_id = ? AND task_id = ? AND base_sha = ? AND head_sha = ?
          AND available = 1 AND probed_at <= ? AND probed_at >= ?`).get(authorityId, taskId, baseSha, headSha, String(now), String(now - 300_000));
      } catch { return false; }
    },
    /** Select only an unambiguous host-owned authority; never accept it from a task. */
    singleDispatchAuthority(): string | undefined {
      if (!checkpointFileBacked) return undefined;
      try {
        return transaction(() => {
          const rows = db.prepare("SELECT id, value FROM authorities LIMIT 2").all();
          if (rows.length !== 1 || typeof rows[0]?.id !== "string" || typeof rows[0]?.value !== "string") return undefined;
          const id = rows[0].id;
          const value = JSON.parse(rows[0].value) as StandingAuthority;
          if (!id.trim() || id.length > 200 || /[\x00-\x1f]/.test(id) || !value || value.id !== id
            || value.state !== "active" || value.revokedAt || value.subscriptionOnly !== true || value.maxExtraMonthlySpendUsd !== 0
            || value.repositoryRemote !== "https://github.com/rafaeldeak-lab/dzn-network.git" || value.targetBranch !== "main") return undefined;
          return id;
        });
      } catch { return undefined; }
    },
    /** Select one unambiguous candidate without authorizing a provider write. */
    nextOwnerPublishCandidate(authorityId: string): Readonly<{ taskId: string; baseSha: string; headSha: string }> | undefined {
      if (!checkpointFileBacked || typeof authorityId !== "string" || !authorityId || authorityId.length > 200) return undefined;
      try {
        return transaction(() => {
          const a = authority(authorityId);
          if (!a || a.id !== authorityId || a.repositoryRemote !== "https://github.com/rafaeldeak-lab/dzn-network.git" || a.targetBranch !== "main"
            || db.prepare(`${UNRESOLVED_PUBLISH_INTENTS} LIMIT 1`).get()
            || db.prepare("SELECT launch_id FROM watchdog_launches WHERE authority_id = ? AND cleanup_confirmed_at IS NULL LIMIT 1").get(authorityId)) return undefined;
          const rows = db.prepare("SELECT id, value FROM tasks WHERE authority_id = ? ORDER BY rowid LIMIT 1001").all(authorityId);
          if (rows.length > 1000) return undefined;
          const candidates: AuthorityTask[] = [];
          for (const row of rows) {
            if (typeof row.id !== "string" || typeof row.value !== "string") return undefined;
            const t = JSON.parse(row.value) as AuthorityTask;
            if (!t || t.id !== row.id || t.authorityId !== authorityId) return undefined;
            if (t.state === "ready-to-release") {
              if (!assessOwnerPublishCandidate(a, t).ok || !t.candidate) return undefined;
              if (db.prepare("SELECT authorization_id FROM owner_authorization_attempts WHERE authority_id = ? AND task_id = ? AND base_sha = ? AND head_sha = ?")
                .get(authorityId, t.id, t.candidate.baseSha, t.candidate.headSha)) continue;
              candidates.push(t);
            }
          }
          if (candidates.length !== 1 || !candidates[0].candidate) return undefined;
          return Object.freeze({ taskId: candidates[0].id, baseSha: candidates[0].candidate.baseSha, headSha: candidates[0].candidate.headSha });
        });
      } catch { return undefined; }
    },
    /**
     * Inspect the durable DZN queue in creation order. This never claims a
     * lease, starts a process, or provides spend or publish authorization.
     * The eventual dispatcher must recheck through the controller transaction.
     */
    nextDispatchableTask(authorityId: string): Readonly<{ status: "ready"; taskId: string }> | Readonly<{ status: "empty" | "busy" | "unavailable" }> {
      if (!checkpointFileBacked || typeof authorityId !== "string" || !authorityId.trim() || authorityId.length > 200 || /[\x00-\x1f]/.test(authorityId)) {
        return Object.freeze({ status: "unavailable" });
      }
      try {
        return transaction(() => {
          const currentAuthority = authority(authorityId);
          if (!currentAuthority || currentAuthority.id !== authorityId || currentAuthority.state !== "active" || currentAuthority.revokedAt
            || currentAuthority.repositoryRemote !== "https://github.com/rafaeldeak-lab/dzn-network.git" || currentAuthority.targetBranch !== "main"
            || currentAuthority.subscriptionOnly !== true || currentAuthority.maxExtraMonthlySpendUsd !== 0
            || !Number.isSafeInteger(currentAuthority.maxConcurrentTasks) || currentAuthority.maxConcurrentTasks < 1
            || !Number.isSafeInteger(currentAuthority.maxRuntimeMinutes) || currentAuthority.maxRuntimeMinutes < 1
            || db.prepare(`${UNRESOLVED_PUBLISH_INTENTS} LIMIT 1`).get()) {
            return Object.freeze({ status: "unavailable" as const });
          }
          const rows = db.prepare("SELECT id, value FROM tasks WHERE authority_id = ? ORDER BY rowid LIMIT 1001").all(authorityId);
          if (rows.length > 1000) return Object.freeze({ status: "unavailable" as const });
          const pendingRows = db.prepare("SELECT task_id FROM watchdog_launches WHERE authority_id = ? AND cleanup_confirmed_at IS NULL LIMIT 1001").all(authorityId);
          if (pendingRows.length > 1000 || pendingRows.some((row) => typeof row.task_id !== "string")) return Object.freeze({ status: "unavailable" as const });
          const unresolvedTaskIds = new Set(pendingRows.map((row) => String(row.task_id)));
          const pending = new Set(unresolvedTaskIds), tasks: AuthorityTask[] = [], now = Date.now();
          let occupied = 0;
          for (const row of rows) {
            if (typeof row.id !== "string" || typeof row.value !== "string") return Object.freeze({ status: "unavailable" as const });
            const candidate = JSON.parse(row.value) as AuthorityTask;
            if (!candidate || candidate.id !== row.id || candidate.authorityId !== authorityId || typeof candidate.implementerId !== "string"
              || !["proposed", "authorised", "implementing", "validating", "ready-to-release", "released", "blocked", "reverted"].includes(candidate.state)) {
              return Object.freeze({ status: "unavailable" as const });
            }
            const unconfirmed = pending.delete(candidate.id);
            if (unconfirmed) occupied++;
            else if (candidate.lease) {
              const expires = Date.parse(candidate.lease.expiresAt), deadline = Date.parse(candidate.lease.runtimeDeadline ?? candidate.lease.expiresAt);
              if (!Number.isFinite(expires) || !Number.isFinite(deadline) || (expires > now && deadline > now)) occupied++;
            }
            tasks.push(candidate);
          }
          if (pending.size) return Object.freeze({ status: "unavailable" as const });
          if (occupied >= currentAuthority.maxConcurrentTasks) return Object.freeze({ status: "busy" as const });
          for (const candidate of tasks) {
            if (candidate.state !== "authorised" || candidate.lease || candidate.implementerId || unresolvedTaskIds.has(candidate.id)) continue;
            if (!assessDispatchCandidate(currentAuthority, candidate).ok) return Object.freeze({ status: "unavailable" as const });
            return Object.freeze({ status: "ready" as const, taskId: candidate.id });
          }
          return Object.freeze({ status: "empty" as const });
        });
      } catch { return Object.freeze({ status: "unavailable" }); }
    },
    /** Journal before contacting the owner endpoint. A pending or uncertain
     * attempt requires reconciliation; neither this journal nor a consumed
     * decision can initiate or authorize a merge. The host must protect the
     * database and credentials from candidate code. */
    async consumeOwnerDecision(authorityId: string, taskId: string, input: {
      id: string; ownerDiscordId: string; pullRequestNumber: number; baseSha: string; headSha: string; consumerSecret: string;
    }): Promise<"denied" | "uncertain" | "consumed"> {
      if (!checkpointFileBacked || !isProtectedAuthorityStore(store) || !input || !LAUNCH_ID.test(input.id) || !/^\d{1,25}$/.test(input.ownerDiscordId)
        || !Number.isSafeInteger(input.pullRequestNumber) || input.pullRequestNumber < 1
        || !/^[a-f0-9]{40}$/.test(input.baseSha) || !/^[a-f0-9]{40}$/.test(input.headSha) || input.baseSha === input.headSha
        || !/^[A-Za-z0-9_-]{32,256}$/.test(input.consumerSecret)) return "denied";
      const request = { id: input.id, ownerDiscordId: input.ownerDiscordId, pullRequestNumber: input.pullRequestNumber,
        baseSha: input.baseSha, headSha: input.headSha, consumerSecret: input.consumerSecret };
      try {
        const reserved = transaction(() => {
          const a = authority(authorityId), t = task(authorityId, taskId);
          if (!a || a.id !== authorityId || a.state !== "active" || a.revokedAt || a.publishMode !== "owner-exact-head"
            || a.subscriptionOnly !== true || a.maxExtraMonthlySpendUsd !== 0
            || a.repositoryRemote !== "https://github.com/rafaeldeak-lab/dzn-network.git" || a.targetBranch !== "main"
            || !t || t.id !== taskId || t.authorityId !== authorityId || t.state !== "ready-to-release"
            || !assessOwnerPublishCandidate(a, t).ok
            || t.candidate?.repositoryRemote !== a.repositoryRemote || t.candidate.baseSha !== request.baseSha || t.candidate.headSha !== request.headSha
            || db.prepare("SELECT authorization_id FROM owner_authorization_attempts WHERE authorization_id = ? OR (authority_id = ? AND task_id = ? AND base_sha = ? AND head_sha = ?)")
              .get(request.id, authorityId, taskId, request.baseSha, request.headSha)) return false;
          const at = new Date().toISOString();
          db.prepare(`INSERT INTO owner_authorization_attempts (authorization_id, authority_id, task_id, pull_request_number,
            owner_discord_id, base_sha, head_sha, state, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
            .run(request.id, authorityId, taskId, String(request.pullRequestNumber), request.ownerDiscordId, request.baseSha, request.headSha, at);
          audit(authorityId, taskId, `owner_authorization_pending:${request.id}`, at);
          return true;
        });
        if (!reserved) return "denied";
      } catch { return "denied"; }
      // Keep the same per-job key across distinct authorization IDs and retries.
      const jobKey = `owner:${createHash("sha256").update(JSON.stringify([authorityId, taskId])).digest("hex")}`;
      const attempt = await consumeOwnerAuthorization(request, store, jobKey);
      const receipt = attempt.kind === "consumed" && isConsumedOwnerAuthorization(attempt.receipt) ? attempt.receipt : undefined;
      try {
        return transaction(() => {
          const at = new Date().toISOString(), state = receipt ? "consumed" : "uncertain";
          const prior = db.prepare("SELECT state FROM owner_authorization_attempts WHERE authorization_id = ?").get(request.id);
          if (prior?.state !== "pending") return "uncertain" as const;
          db.prepare(`UPDATE owner_authorization_attempts SET state = ?, completed_at = ?, authorized_at = ?, expires_at = ?, consumed_at = ?
            WHERE authorization_id = ? AND state = 'pending'`).run(state, at, receipt?.authorizedAt ?? "", receipt?.expiresAt ?? "", receipt?.consumedAt ?? "", request.id);
          audit(authorityId, taskId, `owner_authorization_${state}:${request.id}`, at);
          return state;
        });
      } catch { return "uncertain"; }
    },
    listOwnerDecisionAttempts(authorityId: string, taskId: string) {
      return db.prepare(`SELECT authorization_id, pull_request_number, owner_discord_id, base_sha, head_sha, state,
        started_at, completed_at, authorized_at, expires_at, consumed_at FROM owner_authorization_attempts
        WHERE authority_id = ? AND task_id = ? ORDER BY rowid`).all(authorityId, taskId);
    },
    // These administrative methods must only be held by the trusted host.
    // A recorded PID may be reused. This is launch intent only: it does not
    // prove that a worker started or stopped, and cannot authorize recovery.
    // A second journaled launch for the same task is denied even if its runner
    // changes until the host records cleanup from its trusted watchdog.
    recordWatchdogLaunch(authorityId: string, launch: WatchdogLaunchRecord): boolean {
      if (!checkpointFileBacked || !launch || typeof authorityId !== "string" || !authorityId || typeof launch.taskId !== "string" || !launch.taskId
        || !HOST_RUNNER.test(launch.runnerId) || !LAUNCH_ID.test(launch.launchId)
        || !Number.isSafeInteger(launch.watchdogPid) || launch.watchdogPid < 1 || launch.watchdogPid > 0xffffffff
        || !Number.isSafeInteger(launch.deadlineMs)) return false;
      try {
        return transaction(() => {
          const currentAuthority = authority(authorityId), current = task(authorityId, launch.taskId), now = Date.now();
          const lease = current?.lease, expiry = Date.parse(lease?.expiresAt ?? ""), acquired = Date.parse(lease?.acquiredAt ?? "");
          const maximum = acquired + (currentAuthority?.maxRuntimeMinutes ?? NaN) * 60_000;
          const runtimeDeadline = lease?.runtimeDeadline ? Date.parse(lease.runtimeDeadline) : maximum;
          if (!currentAuthority || currentAuthority.state !== "active" || currentAuthority.revokedAt
            || !current || current.state !== "implementing" || current.implementerId !== launch.runnerId || lease?.runnerId !== launch.runnerId
            || !Number.isFinite(expiry) || !Number.isFinite(acquired) || !Number.isFinite(maximum) || !Number.isFinite(runtimeDeadline)
            || acquired > now || launch.deadlineMs <= now || launch.deadlineMs > Math.min(expiry, maximum, runtimeDeadline)) return false;
          // These markers describe the observed handshake only. Neither is
          // evidence of executable provenance or successful cleanup.
          db.prepare(`INSERT INTO watchdog_launches (launch_id, authority_id, task_id, runner_id, watchdog_pid, deadline_ms, recorded_at, job_protocol, cleanup_protocol)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(launch.launchId, authorityId, launch.taskId, launch.runnerId,
              String(launch.watchdogPid), String(launch.deadlineMs), new Date(now).toISOString(),
              isNamedJobReady(launch) ? "named-job-v1" : "legacy", isCleanupProtocolReady(launch) ? "cleanup-v2" : "unknown");
          audit(authorityId, launch.taskId, `watchdog_launch_recorded:${launch.launchId}`, new Date(now).toISOString());
          return true;
        });
      } catch { return false; }
    },
    listWatchdogLaunches(authorityId: string, taskId: string) {
      return db.prepare(`SELECT launch_id, runner_id, watchdog_pid, deadline_ms, recorded_at, job_protocol, cleanup_protocol, cleanup_confirmed_at, cleanup_outcome FROM watchdog_launches
        WHERE authority_id = ? AND task_id = ? ORDER BY rowid`).all(authorityId, taskId);
    },
    createWatchdogCheckpoint(authorityId: string, taskId?: string) {
      if (!checkpointFileBacked || typeof authorityId !== "string" || !authorityId || !authority(authorityId)
        || (taskId !== undefined && (typeof taskId !== "string" || !taskId || !task(authorityId, taskId)))) {
        throw new Error("A file-backed store and existing authority are required.");
      }
      const recordLaunch = store.recordWatchdogLaunch;
      const accepted = new WeakSet<object>();
      const checkpoint = (launch: WatchdogLaunchRecord) => {
        if (taskId !== undefined && launch?.taskId !== taskId) return false;
        const recorded = recordLaunch(authorityId, launch);
        if (recorded && isCleanupProtocolReady(launch)) accepted.add(launch);
        return recorded;
      };
      storeCheckpoints.add(checkpoint);
      checkpointBindings.set(checkpoint, Object.freeze({ store, authorityId, taskId }));
      cleanupConfirmers.set(checkpoint, (launch, outcome) => {
        if (!launch || !accepted.has(launch) || !isCleanupProtocolReady(launch)) return false;
        const saved = transaction(() => {
          const row = db.prepare(`SELECT runner_id, watchdog_pid, deadline_ms, job_protocol, cleanup_protocol, cleanup_confirmed_at
            FROM watchdog_launches WHERE authority_id = ? AND task_id = ? AND launch_id = ?`).get(authorityId, launch.taskId, launch.launchId);
          if (!row || row.runner_id !== launch.runnerId || Number(row.watchdog_pid) !== launch.watchdogPid
            || Number(row.deadline_ms) !== launch.deadlineMs || row.job_protocol !== "named-job-v1"
            || row.cleanup_protocol !== "cleanup-v2" || row.cleanup_confirmed_at !== null) return false;
          const at = new Date().toISOString();
          db.prepare(`UPDATE watchdog_launches SET cleanup_confirmed_at = ?, cleanup_outcome = ?
            WHERE authority_id = ? AND task_id = ? AND launch_id = ? AND cleanup_confirmed_at IS NULL`)
            .run(at, String(outcome), authorityId, launch.taskId, launch.launchId);
          audit(authorityId, launch.taskId, `watchdog_cleanup_confirmed:${launch.launchId}:${outcome}`, at);
          return true;
        });
        if (saved) accepted.delete(launch);
        return saved;
      });
      return Object.freeze(checkpoint);
    },
    async observeMergedPullRequest(authorityId: string, taskId: string, pullRequestNumber: number): Promise<AuthorityDecision> {
      const snapshotAuthority = authority(authorityId), snapshotTask = task(authorityId, taskId);
      const unverifiedEvent = Number.isSafeInteger(pullRequestNumber) && pullRequestNumber > 0
        ? `merge_observation_unverified:${pullRequestNumber}` : "merge_observation_unverified";
      const head = snapshotTask?.candidate?.headSha;
      const base = snapshotTask?.candidate?.baseSha;
      if (!observeMerge || !snapshotAuthority || snapshotAuthority.id !== authorityId
        || !snapshotTask || snapshotTask.id !== taskId || snapshotTask.authorityId !== authorityId
        || snapshotTask.candidate?.repositoryRemote !== snapshotAuthority.repositoryRemote
        || !head || !/^[a-f0-9]{40}$/.test(head) || !base || !/^[a-f0-9]{40}$/.test(base) || base === head
        || !Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1) {
        transaction(() => audit(authorityId, taskId, unverifiedEvent, new Date().toISOString()));
        return denied("release_denied", "A host-configured observer and current candidate are required.");
      }
      let observed: TrustedMergedPullRequestReceipt | undefined;
      try { observed = await observeMerge(pullRequestNumber, head, base); } catch { observed = undefined; }
      const mergedTime = observed?.mergedAt;
      const valid = observed?.source === "pull-request-provider"
        && observed.repositoryRemote === snapshotAuthority.repositoryRemote && observed.branch === snapshotAuthority.targetBranch
        && observed.candidateBaseSha === base && observed.candidateHeadSha === head && observed.pullRequestNumber === pullRequestNumber
        && typeof observed.mergeCommitSha === "string" && /^[a-f0-9]{40}$/.test(observed.mergeCommitSha)
        && typeof mergedTime === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(mergedTime)
        && Number.isFinite(Date.parse(mergedTime)) && new Date(mergedTime).toISOString().replace(".000Z", "Z") === mergedTime;
      return transaction(() => {
        const at = new Date().toISOString();
        if (!valid || !observed) {
          audit(authorityId, taskId, unverifiedEvent, at);
          return denied("release_denied", "The provider did not return a verifiable merge observation.");
        }
        // Preserve the observed fact even if authority was paused or the task
        // changed while the provider request was in flight. This journal does
        // not authorise or perform a release.
        const key = [authorityId, taskId, observed.repositoryRemote, observed.branch, String(pullRequestNumber)];
        const findObservation = db.prepare(`SELECT id, candidate_base_sha, candidate_head_sha, merge_commit_sha, merged_at FROM merge_observations
          WHERE authority_id = ? AND task_id = ? AND repository_remote = ? AND target_branch = ? AND pull_request_number = ?`);
        const existing = findObservation.get(...key);
        if (existing) {
          const id = String(existing.id);
          if (!/^\d+$/.test(id)) throw new Error("Invalid observation identifier.");
          if (existing.candidate_base_sha !== observed.candidateBaseSha || existing.candidate_head_sha !== observed.candidateHeadSha
            || existing.merge_commit_sha !== observed.mergeCommitSha || existing.merged_at !== observed.mergedAt) {
            const conflictKey = [id, observed.candidateBaseSha, observed.candidateHeadSha, observed.mergeCommitSha, observed.mergedAt];
            const findConflict = db.prepare(`SELECT id FROM merge_observation_conflicts WHERE observation_id = ? AND conflicting_candidate_base_sha = ?
              AND conflicting_candidate_head_sha = ? AND conflicting_merge_commit_sha = ? AND conflicting_merged_at = ?`);
            let conflict = findConflict.get(...conflictKey);
            const duplicate = Boolean(conflict);
            if (!conflict) {
              db.prepare(`INSERT INTO merge_observation_conflicts (observation_id, conflicting_candidate_base_sha, conflicting_candidate_head_sha,
                conflicting_merge_commit_sha, conflicting_merged_at, observed_at) VALUES (?, ?, ?, ?, ?, ?)`)
                .run(...conflictKey, at);
              conflict = findConflict.get(...conflictKey);
            }
            const conflictId = String(conflict?.id);
            if (!/^\d+$/.test(conflictId)) throw new Error("The merge observation conflict could not be identified.");
            audit(authorityId, taskId, `merge_observation_conflict_${duplicate ? "duplicate" : "recorded"}:${id}:${conflictId}`, at);
            return denied("release_denied", "The provider returned conflicting merge details; the observation was preserved for investigation.");
          }
          if (db.prepare("SELECT observation_id FROM merge_observation_conflicts WHERE observation_id = ? LIMIT 1").get(id)) {
            audit(authorityId, taskId, `merge_observation_conflict_unresolved:${id}`, at);
            return denied("release_denied", "A conflicting merge observation requires investigation.");
          }
          audit(authorityId, taskId, `merge_observation_duplicate:${id}`, at);
          return { ok: true, code: "allowed", message: "The provider merge observation was already recorded; release remains unapproved." };
        }
        db.prepare(`INSERT INTO merge_observations (authority_id, task_id, pull_request_number,
          candidate_base_sha, candidate_head_sha, merge_commit_sha, repository_remote, target_branch, merged_at, observed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(authorityId, taskId, String(pullRequestNumber), observed.candidateBaseSha, observed.candidateHeadSha, observed.mergeCommitSha,
            observed.repositoryRemote, observed.branch, observed.mergedAt, at);
        const inserted = findObservation.get(...key);
        const id = String(inserted?.id);
        if (!/^\d+$/.test(id)) throw new Error("The merge observation could not be identified.");
        audit(authorityId, taskId, `merge_observation_recorded:${id}`, at);
        return { ok: true, code: "allowed", message: "The host recorded a provider merge observation; release remains unapproved." };
      });
    },
    listMergeObservations(authorityId: string, taskId: string) {
      return db.prepare(`SELECT id, pull_request_number, candidate_base_sha, candidate_head_sha, merge_commit_sha, repository_remote,
        target_branch, merged_at, observed_at FROM merge_observations WHERE authority_id = ? AND task_id = ? ORDER BY rowid`)
        .all(authorityId, taskId);
    },
    /**
     * Journal a single exact-candidate publish attempt before any provider
     * write. This is only a durable reservation: it is not CI, review,
     * spending, isolation, provider or merge authorization. A reserved or
     * uncertain attempt must never be retried blindly after a crash.
     */
    reserveOwnerPublishIntent(authorityId: string, taskId: string, authorizationId: string): boolean {
      if (!checkpointFileBacked || typeof authorityId !== "string" || !authorityId || typeof taskId !== "string" || !taskId
        || typeof authorizationId !== "string" || !LAUNCH_ID.test(authorizationId)) return false;
      try {
        const reserved = transaction(() => {
          const currentAuthority = authority(authorityId), currentTask = task(authorityId, taskId);
          const decision = db.prepare(`SELECT authority_id, task_id, pull_request_number, base_sha, head_sha, state,
            authorized_at, expires_at, consumed_at FROM owner_authorization_attempts WHERE authorization_id = ?`).get(authorizationId);
          const base = currentTask?.candidate?.baseSha, head = currentTask?.candidate?.headSha, now = Date.now();
          const authorised = Date.parse(String(decision?.authorized_at ?? ""));
          const expires = Date.parse(String(decision?.expires_at ?? ""));
          const consumed = Date.parse(String(decision?.consumed_at ?? ""));
          if (!currentAuthority || currentAuthority.id !== authorityId || currentAuthority.state !== "active" || currentAuthority.revokedAt
            || currentAuthority.publishMode !== "owner-exact-head" || currentAuthority.repositoryRemote !== "https://github.com/rafaeldeak-lab/dzn-network.git"
            || currentAuthority.targetBranch !== "main" || currentAuthority.subscriptionOnly !== true || currentAuthority.maxExtraMonthlySpendUsd !== 0
            || !currentTask || currentTask.id !== taskId || currentTask.authorityId !== authorityId || currentTask.state !== "ready-to-release"
            || !assessOwnerPublishCandidate(currentAuthority, currentTask).ok
            || currentTask.candidate?.repositoryRemote !== currentAuthority.repositoryRemote || typeof base !== "string" || !/^[a-f0-9]{40}$/.test(base)
            || typeof head !== "string" || !/^[a-f0-9]{40}$/.test(head) || head === base || !decision || decision.state !== "consumed"
            || decision.authority_id !== authorityId || decision.task_id !== taskId || decision.base_sha !== base || decision.head_sha !== head
            || !Number.isSafeInteger(Number(decision.pull_request_number)) || Number(decision.pull_request_number) < 1
            || !Number.isFinite(authorised) || !Number.isFinite(consumed) || !Number.isFinite(expires)
            || authorised > consumed || consumed >= expires || consumed > now + 5_000 || expires <= now || expires - authorised !== 15 * 60_000
            || db.prepare("SELECT launch_id FROM watchdog_launches WHERE authority_id = ? AND cleanup_confirmed_at IS NULL LIMIT 1").get(authorityId)
            // Until provider reconciliation exists, any outstanding attempt
            // blocks all further publication attempts, even across tasks.
            || db.prepare(`${UNRESOLVED_PUBLISH_INTENTS} LIMIT 1`).get()
            || db.prepare("SELECT authorization_id FROM owner_publish_intents WHERE authorization_id = ? OR (authority_id = ? AND task_id = ? AND base_sha = ? AND head_sha = ?)")
              .get(authorizationId, authorityId, taskId, base, head)) return false;
          const at = new Date(now).toISOString();
          db.prepare(`INSERT INTO owner_publish_intents (authorization_id, authority_id, task_id, pull_request_number, base_sha, head_sha, state, started_at)
            VALUES (?, ?, ?, ?, ?, ?, 'reserved', ?)`).run(authorizationId, authorityId, taskId, String(decision.pull_request_number), base, head, at);
          audit(authorityId, taskId, `owner_publish_reserved:${authorizationId}`, at);
          return true;
        });
        if (reserved) freshOwnerPublishIntents.add(authorizationId);
        return reserved;
      } catch { return false; }
    },
    /**
     * Inspect the exact reserved candidate. This local observation never
     * authorizes a provider write, especially after restart; it is not CI
     * evidence, a spending attestation, or an atomic GitHub guarantee.
     */
    readReservedOwnerPublishIntent(authorityId: string, taskId: string, authorizationId: string): Readonly<{
      pullRequestNumber: number; baseSha: string; headSha: string; expiresAt: string;
    }> | undefined {
      if (!checkpointFileBacked || typeof authorityId !== "string" || !authorityId || typeof taskId !== "string" || !taskId
        || typeof authorizationId !== "string" || !LAUNCH_ID.test(authorizationId)) return undefined;
      try {
        return transaction(() => currentPublishIntent(authorityId, taskId, authorizationId));
      } catch { return undefined; }
    },
    /** A single in-process handoff, not sufficient by itself to authorize a merge. */
    takeReservedOwnerPublishIntent(authorityId: string, taskId: string, authorizationId: string): Readonly<{
      pullRequestNumber: number; baseSha: string; headSha: string; expiresAt: string;
    }> | undefined {
      if (typeof authorizationId !== "string" || !freshOwnerPublishIntents.delete(authorizationId)) return undefined;
      const intent = store.readReservedOwnerPublishIntent(authorityId, taskId, authorizationId);
      if (intent) takenOwnerPublishIntents.add(authorizationId);
      return intent;
    },
    /** Recheck the exact owner decision and mark the outcome unknown in one
     * transaction immediately before a provider write. Never recreate a
     * consumed in-process handoff after a failure or restart. */
    claimOwnerPublishWrite(authorityId: string, taskId: string, authorizationId: string,
      expected: Readonly<{ pullRequestNumber: number; baseSha: string; headSha: string; expiresAt: string }>): boolean {
      if (typeof authorizationId !== "string" || !takenOwnerPublishIntents.delete(authorizationId)) return false;
      try {
        return transaction(() => {
          const intent = currentPublishIntent(authorityId, taskId, authorizationId);
          if (!intent || !expected || intent.pullRequestNumber !== expected.pullRequestNumber || intent.baseSha !== expected.baseSha
            || intent.headSha !== expected.headSha || intent.expiresAt !== expected.expiresAt || Date.parse(intent.expiresAt) <= Date.now() + 5_000) return false;
          const at = new Date().toISOString();
          db.prepare("UPDATE owner_publish_intents SET state = 'uncertain', completed_at = ? WHERE authorization_id = ? AND state = 'reserved'")
            .run(at, authorizationId);
          audit(authorityId, taskId, `owner_publish_uncertain:${authorizationId}`, at);
          return true;
        });
      } catch { return false; }
    },
    /** Unknown provider outcomes remain blocked and are never retried here. */
    markOwnerPublishUncertain(authorityId: string, taskId: string, authorizationId: string): boolean {
      if (typeof authorizationId === "string") freshOwnerPublishIntents.delete(authorizationId);
      if (typeof authorizationId === "string") takenOwnerPublishIntents.delete(authorizationId);
      if (!checkpointFileBacked || typeof authorityId !== "string" || !authorityId || typeof taskId !== "string" || !taskId
        || typeof authorizationId !== "string" || !LAUNCH_ID.test(authorizationId)) return false;
      try {
        return transaction(() => {
          const prior = db.prepare("SELECT state FROM owner_publish_intents WHERE authorization_id = ? AND authority_id = ? AND task_id = ?")
            .get(authorizationId, authorityId, taskId);
          if (!prior || prior.state !== "reserved") return false;
          const at = new Date().toISOString();
          db.prepare("UPDATE owner_publish_intents SET state = 'uncertain', completed_at = ? WHERE authorization_id = ? AND state = 'reserved'")
            .run(at, authorizationId);
          audit(authorityId, taskId, `owner_publish_uncertain:${authorizationId}`, at);
          return true;
        });
      } catch { return false; }
    },
    /** Persist only the current protected publisher's verified response.
     * A missing or lost response stays uncertain and blocks further work. */
    confirmOwnerPublish(proof: PublisherConfirmation): boolean {
      if (!checkpointFileBacked || !isProtectedAuthorityStore(store) || !isPublisherConfirmation(proof)) return false;
      try {
        return transaction(() => {
          const prior = db.prepare(`SELECT authority_id, task_id, pull_request_number, base_sha, head_sha, state, completed_at
            FROM owner_publish_intents WHERE authorization_id = ?`).get(proof.authorizationId);
          if (!prior || prior.state !== "uncertain" || prior.authority_id !== proof.authorityId || prior.task_id !== proof.taskId
            || Number(prior.pull_request_number) !== proof.pullRequestNumber || prior.base_sha !== proof.baseSha || prior.head_sha !== proof.headSha
            || !/^[a-f0-9]{40}$/.test(proof.mergeCommitSha) || proof.mergeCommitSha === proof.headSha || proof.mergeCommitSha === proof.baseSha
            || db.prepare("SELECT authorization_id FROM owner_publish_confirmations WHERE authorization_id = ?").get(proof.authorizationId)) return false;
          const at = new Date().toISOString();
          if (typeof prior.completed_at !== "string" || at < prior.completed_at) return false;
          db.prepare(`INSERT INTO owner_publish_confirmations (authorization_id, pull_request_number, base_sha, head_sha, merge_commit_sha, confirmed_at)
            VALUES (?, ?, ?, ?, ?, ?)`).run(proof.authorizationId, String(proof.pullRequestNumber), proof.baseSha, proof.headSha, proof.mergeCommitSha, at);
          audit(proof.authorityId, proof.taskId, `owner_publish_confirmed:${proof.authorizationId}`, at);
          return true;
        });
      } catch { return false; }
    },
    /** Fixed local reservations only. This does not prove account headroom or remote bounds. */
    reserveFixedRequest(kind: FixedRequestKind, jobId: string): boolean {
      return checkpointFileBacked && reserveFixedRequest(db, kind, jobId);
    },
    /** Durable start count only; this is not authorization to incur Cloudflare charges. */
    reserveOfflineDispatch(authorityId: string, taskId: string): boolean {
      return checkpointFileBacked && isProtectedAuthorityStore(store) && reserveOfflineDispatch(db, authorityId, taskId);
    },
    hasCurrentOfflineDispatch(authorityId: string, taskId: string): boolean {
      return checkpointFileBacked && isProtectedAuthorityStore(store) && hasCurrentOfflineDispatch(db, authorityId, taskId);
    },
    listOwnerPublishIntents(authorityId: string, taskId: string) {
      return db.prepare(`SELECT p.authorization_id, p.pull_request_number, p.base_sha, p.head_sha, p.state, p.started_at, p.completed_at,
        c.merge_commit_sha, c.confirmed_at FROM owner_publish_intents p
        LEFT JOIN owner_publish_confirmations c ON c.authorization_id = p.authorization_id
        WHERE p.authority_id = ? AND p.task_id = ? ORDER BY p.rowid`).all(authorityId, taskId);
    },
    listMergeObservationConflicts(authorityId: string, taskId: string) {
      return db.prepare(`SELECT c.id, c.observation_id, c.conflicting_candidate_base_sha, c.conflicting_candidate_head_sha,
        c.conflicting_merge_commit_sha, c.conflicting_merged_at, c.observed_at FROM merge_observation_conflicts c
        JOIN merge_observations o ON o.id = c.observation_id WHERE o.authority_id = ? AND o.task_id = ? ORDER BY c.rowid`)
        .all(authorityId, taskId);
    },
    listAuditEvents(authorityId: string, taskId: string) {
      return db.prepare("SELECT seq, at, event FROM audit WHERE authority_id = ? AND task_id = ? ORDER BY seq")
        .all(authorityId, taskId);
    },
    initialiseAuthority(value: StandingAuthority) {
      transaction(() => { db.prepare("INSERT INTO authorities (id, value) VALUES (?, ?)").run(value.id, JSON.stringify(value)); audit(value.id, null, "authority_initialised", new Date().toISOString()); });
    },
    initialiseTask(value: AuthorityTask) {
      transaction(() => {
        const key = makeTaskDeduplicationKey(value.authorityId, value.title, value.system);
        const existing = db.prepare("SELECT value FROM tasks WHERE authority_id = ?").all(value.authorityId);
        if (existing.some((row) => {
          const saved = JSON.parse(String(row.value)) as AuthorityTask;
          return makeTaskDeduplicationKey(saved.authorityId, saved.title, saved.system) === key;
        })) throw new Error("An equivalent task already exists under this authority");
        db.prepare("INSERT INTO tasks (authority_id, id, value) VALUES (?, ?, ?)").run(value.authorityId, value.id, JSON.stringify(value));
        audit(value.authorityId, value.id, "task_initialised", new Date().toISOString());
      });
    },
    setAuthorityState(id: string, state: Extract<AuthorityState, "paused" | "revoked">) {
      if (state !== "paused" && state !== "revoked") throw new Error("Only pause or revoke is allowed");
      transaction(() => { const current = authority(id); if (!current) throw new Error("Authority not found");
        if (current.state === "revoked") throw new Error("Revoked authority cannot be resumed");
        const at = new Date().toISOString(); const next = { ...current, state, ...(state === "revoked" ? { revokedAt: at } : {}) };
        db.prepare("UPDATE authorities SET value = ? WHERE id = ?").run(JSON.stringify(next), id); audit(id, null, `authority:${state}`, at); });
    },
    close() { freshOwnerPublishIntents.clear(); takenOwnerPublishIntents.clear(); db.close(); },
  };
  return Object.freeze(store);
}
