import {
  normalizeAutomationCronSource,
  recordAutomationCronRun,
  type AutomationCronJobType,
  type AutomationCronStatus,
} from "../functions/_lib/automation";
import { runServerWarAutomationTick } from "../functions/_lib/server-war-automation";
import type { Env } from "../functions/_lib/types";

type WorkerScheduledController = {
  cron?: string;
  scheduledTime?: number;
};

type WorkerExecutionContext = {
  waitUntil(promise: Promise<unknown>): void;
};

type SchedulerTask = {
  label: AutomationCronJobType;
  path: string;
  cadence: "every-minute" | "every-five-minutes" | "weekly-central-stats";
  timeoutMs: number;
  body: Record<string, unknown>;
};

const WORKER_NAME = "dzn-auto-update-worker";
const DEFAULT_APP_URL = "https://dzn-network.pages.dev";
const CRON_SECRET_HEADERS = ["x-dzn-cron-secret", "x-sync-cron-secret", "x-cron-secret"] as const;
const COMPLETED_TASK_STATUSES = new Set([
  "success",
  "warning",
  "no_op",
]);

const TASKS: SchedulerTask[] = [
  {
    label: "metadata",
    path: "/api/sync/metadata/run",
    cadence: "every-minute",
    timeoutMs: 25_000,
    body: {
      source: "cloudflare-live-metadata",
      cron: "dzn-auto-update-worker",
      max_servers: 1,
      deadline_ms: 2_500,
      player_count_stale_ms: 60_000,
    },
  },
  {
    label: "player-link-notifications",
    path: "/api/sync/player-link-notifications/run",
    cadence: "every-minute",
    timeoutMs: 10_000,
    body: {
      source: "cloudflare-scheduled",
      cron: "dzn-auto-update-worker",
      max_jobs: 20,
    },
  },
  {
    label: "server-wars",
    path: "/api/cron/server-wars/refresh",
    cadence: "every-five-minutes",
    timeoutMs: 10_000,
    body: {
      source: "cloudflare-scheduled",
      max_events: 1,
      max_finalizations: 1,
      max_challenge_expirations: 10,
      deadline_ms: 2_500,
    },
  },
  {
    label: "discord-posts",
    path: "/api/sync/discord-posts/run",
    cadence: "every-five-minutes",
    timeoutMs: 10_000,
    body: {
      source: "cloudflare-scheduled",
      cron: "dzn-auto-update-worker",
      max_posts: 1,
      deadline_ms: 2_500,
      mode: "single_bounded",
    },
  },
  {
    label: "central-discord-stats",
    path: "/api/sync/central-discord-stats/run",
    cadence: "weekly-central-stats",
    timeoutMs: 16_000,
    body: { source: "cloudflare-scheduled" },
  },
];

export async function scheduled(
  event: WorkerScheduledController,
  env: Env,
  ctx: WorkerExecutionContext,
) {
  ctx.waitUntil(runAutoUpdateTick(env, {
    cron: event.cron ?? "* * * * *",
    scheduledTime: event.scheduledTime ?? Date.now(),
  }));
}

export async function fetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return json({
      ok: true,
      worker: WORKER_NAME,
      cron: "* * * * *",
      tasks: TASKS.map((task) => task.label),
      task_cadence: TASKS.map((task) => ({ label: task.label, cadence: task.cadence })),
    });
  }

  if (request.method === "POST" && url.pathname === "/run-now") {
    if (typeof env.SYNC_WORKER_HEALTH_TOKEN !== "string" || !env.SYNC_WORKER_HEALTH_TOKEN.trim() || !isHealthAuthorized(request, env)) {
      return json({ ok: false, error: "Unauthorized" }, 401);
    }
    return json(await runAutoUpdateTick(env, {
      cron: "manual-auto-update-test",
      scheduledTime: Date.now(),
    }));
  }

  return json({ ok: false, error: "Not found" }, 404);
}

export async function runAutoUpdateTick(env: Env, options: { cron: string | null; scheduledTime: number }) {
  const secret = getCronSecret(env);
  const dueTasks = getDueTasks(env, options);
  if (!secret) {
    console.warn("DZN AUTO UPDATE WORKER SECRET MISSING", { worker: WORKER_NAME });
    return {
      ok: false,
      worker: WORKER_NAME,
      error: "DZN_CRON_SECRET is not configured for auto-update Worker.",
      results: dueTasks.map((task) => ({
        label: task.label,
        ok: false,
        status: 0,
        skipped: true,
        message: "Cron secret is not configured.",
      })),
    };
  }

  const baseUrl = appBaseUrl(env);
  const results = [];
  for (const task of dueTasks) {
    const startedAt = new Date().toISOString();
    const result = await runTask(env, task, baseUrl, secret, options);
    results.push(result);
    await safeRecordTask(env, task.label, cronStatusFromTaskResult(result), startedAt, result).catch((error) => {
      console.warn("DZN AUTO UPDATE WORKER CRON RUN RECORD SKIPPED", {
        task: task.label,
        message: error instanceof Error ? sanitizeMessage(error.message) : "record failed",
      });
    });
  }

  const ok =
    results.length > 0
    && results.every((result) => result.ok);
  console.log("DZN AUTO UPDATE WORKER TICK COMPLETE", {
    ok,
    tasks: results.map((result) => ({
      label: result.label,
      ok: result.ok,
      status: result.status,
      taskStatus: taskStatusForLog(result.body),
      processed: result.processed,
      failed: result.failed,
    })),
  });
  return { ok, worker: WORKER_NAME, results };
}

function getDueTasks(env: Env, options: { cron: string | null; scheduledTime: number }) {
  return TASKS.filter((task) => {
    if (task.cadence === "every-minute") return true;
    if (task.cadence === "every-five-minutes") return isFiveMinuteTick(options);
    if (env.DZN_CENTRAL_STATS_WEEKLY_ENABLED !== "true" || options.cron?.includes("manual")) return false;
    const time = new Date(options.scheduledTime);
    return time.getUTCDay() === 1 && time.getUTCHours() === 18 && isFiveMinuteTick(options);
  });
}

function isFiveMinuteTick(options: { cron: string | null; scheduledTime: number }) {
  const cron = String(options.cron ?? "").trim().toLowerCase();
  if (cron.includes("*/5") || cron.includes("manual")) return true;
  const minute = new Date(options.scheduledTime).getUTCMinutes();
  return Number.isFinite(minute) && minute % 5 === 0;
}

async function runTask(
  env: Env,
  task: SchedulerTask,
  baseUrl: string,
  secret: string,
  options: { cron: string | null; scheduledTime: number },
) {
  if (task.label === "server-wars") {
    return runServerWarsTask(env, task);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), task.timeoutMs);
  try {
    const headers = new Headers({
      "content-type": "application/json",
      authorization: `Bearer ${secret}`,
    });
    for (const header of CRON_SECRET_HEADERS) headers.set(header, secret);

    const isCentralStats = task.label === "central-discord-stats";
    const response = await globalThis.fetch(new URL(task.path, baseUrl).toString(), {
      method: "POST",
      headers,
      // This compatibility date does not support redirect: "error". Never follow a redirect with the cron secret.
      ...(isCentralStats ? { redirect: "manual" as const } : {}),
      body: JSON.stringify({
        ...task.body,
        scheduled_time: options.scheduledTime,
        cron: options.cron ?? "dzn-auto-update-worker",
      }),
      signal: controller.signal,
    });
    if (isCentralStats && response.status >= 300 && response.status < 400) {
      return {
        label: task.label,
        ok: false,
        status: response.status,
        processed: 0,
        skipped: 0,
        failed: 1,
        body: { ok: false, task_status: "failed", error: "central_stats_endpoint_redirect" },
      };
    }
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    const taskStatus = taskStatusFromBody(response, body);
    const processed = numberMetric(body?.processed ?? body?.processedCount ?? body?.processed_count);
    const skipped = numberMetric(body?.skipped ?? body?.skippedCount ?? body?.skipped_count);
    const failed = numberMetric(body?.failed ?? body?.failedCount ?? body?.failed_count);
    const completed = COMPLETED_TASK_STATUSES.has(taskStatus);
    return {
      label: task.label,
      ok:
        response.ok
        && body?.ok !== false
        && completed,
      status: response.status,
      processed,
      skipped,
      failed,
      body: sanitizeTaskBody({
        ...(body ?? {}),
        task_status: taskStatus,
        error: taskErrorMessage(response, body, taskStatus),
      }),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "request failed";
    console.warn("DZN AUTO UPDATE WORKER TASK FAILED", {
      task: task.label,
      message: sanitizeMessage(message),
    });
    return {
      label: task.label,
      ok: false,
      status: 0,
      processed: 0,
      skipped: 0,
      failed: 1,
      body: { ok: false, error: sanitizeMessage(message) },
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function runServerWarsTask(env: Env, task: SchedulerTask) {
  try {
    const result = await runServerWarAutomationTick(env, {
      source: "cloudflare-scheduled",
      maxEvents: numberMetric(task.body.max_events) || 1,
      maxFinalizations: numberMetric(task.body.max_finalizations) || 1,
      maxChallengeExpirations: numberMetric(task.body.max_challenge_expirations) || 10,
      deadlineMs: numberMetric(task.body.deadline_ms) || 2500,
    });
    const contract = toServerWarsTaskContract(result);
    return {
      label: task.label,
      ok: contract.ok,
      status: 200,
      processed: contract.processed,
      skipped: contract.skipped,
      failed: contract.failed,
      body: sanitizeTaskBody(contract as unknown as Record<string, unknown>),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "server wars automation failed";
    console.warn("DZN AUTO UPDATE WORKER DIRECT SERVER WARS TASK FAILED", {
      message: sanitizeMessage(message),
    });
    return {
      label: task.label,
      ok: false,
      status: 0,
      processed: 0,
      skipped: 0,
      failed: 1,
      body: { ok: false, error: sanitizeMessage(message) },
    };
  }
}

function toServerWarsTaskContract(result: Awaited<ReturnType<typeof runServerWarAutomationTick>>) {
  const snapshots = result.snapshots.length;
  const finalized = result.finalized.length;
  const expiredChallenges = result.transitions.expiredChallenges;
  const processed = snapshots + finalized + expiredChallenges + result.transitions.scheduledToLive + result.transitions.liveToFinalizing;
  const failed = [...result.snapshots, ...result.finalized].filter((item) => !item.ok).length;
  const warning = result.warnings[0] ?? null;
  const taskStatus = failed > 0
    ? "failed"
    : warning || result.budgetExhausted
      ? "warning"
      : processed === 0
        ? "no_op"
        : "success";
  const noOpReason = taskStatus === "no_op" ? "no_due_server_war_work" : null;
  const warningCode = taskStatus === "warning"
    ? result.budgetExhausted ? "server_wars_budget_exhausted" : "server_wars_warning"
    : null;
  const errorCode = taskStatus === "failed" ? "server_wars_item_failed" : null;
  const error = taskStatus === "failed"
    ? [...result.snapshots, ...result.finalized].find((item) => !item.ok)?.error ?? "Server Wars automation item failed"
    : null;
  return {
    ok: taskStatus !== "failed",
    task_status: taskStatus,
    taskStatus,
    no_op_reason: noOpReason,
    noOpReason,
    processed,
    skipped: result.budgetExhausted ? 1 : 0,
    failed: taskStatus === "failed" ? Math.max(1, failed) : 0,
    snapshots,
    finalized,
    expiredChallenges,
    budgetExhausted: result.budgetExhausted,
    budget_exhausted: result.budgetExhausted,
    warningCode,
    warning,
    errorCode,
    error,
  };
}

async function safeRecordTask(
  env: Env,
  jobType: AutomationCronJobType,
  status: AutomationCronStatus,
  startedAt: string,
  result: { processed: number; skipped: number; failed: number; body: unknown },
) {
  const finishedAt = new Date().toISOString();
  const failed = status === "failed" || status === "timed_out";
  await recordAutomationCronRun(env, {
    source: normalizeAutomationCronSource("cloudflare-scheduled", "dzn-auto-update-worker"),
    jobType,
    status,
    startedAt,
    finishedAt,
    errorMessage: ["failed", "timed_out", "accepted", "warning", "no_op"].includes(status) ? errorMessageFromBody(result.body) : null,
    durationMs: Date.parse(finishedAt) - Date.parse(startedAt),
    processedCount: result.processed,
    skippedCount: result.skipped,
    failedCount: failed && result.failed === 0 ? 1 : result.failed,
  });
}

function appBaseUrl(env: Env) {
  const configured = env.DZN_APP_URL?.trim() || env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) return DEFAULT_APP_URL;
  try {
    return new URL(configured).origin;
  } catch {
    return DEFAULT_APP_URL;
  }
}

function getCronSecret(env: Env) {
  return env.DZN_CRON_SECRET || env.SYNC_CRON_SECRET || null;
}

function isHealthAuthorized(request: Request, env: Env) {
  const expected = env.SYNC_WORKER_HEALTH_TOKEN;
  if (!expected) return true;
  return request.headers.get("authorization") === `Bearer ${expected}`;
}

function numberMetric(value: unknown) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0;
}

function sanitizeTaskBody(value: Record<string, unknown> | null) {
  if (!value) return null;
  return {
    ok: value.ok,
    task_status: sanitizeMessage(value.task_status ?? value.taskStatus),
    accepted: value.accepted,
    processed: value.processed ?? value.processedCount ?? value.processed_count,
    succeeded: value.succeeded,
    skipped: value.skipped ?? value.skippedCount ?? value.skipped_count,
    failed: value.failed ?? value.failedCount ?? value.failed_count,
    updated_player_counts: value.updated_player_counts,
    timed_out: value.timed_out,
    budget_exhausted: value.budget_exhausted ?? value.budgetExhausted,
    no_op_reason: sanitizeMessage(value.no_op_reason ?? value.noOpReason),
    warning_code: sanitizeMessage(value.warning_code ?? value.warningCode),
    error_code: sanitizeMessage(value.error_code ?? value.errorCode),
    snapshots: Array.isArray(value.snapshots) ? value.snapshots.length : value.snapshots,
    finalized: Array.isArray(value.finalized) ? value.finalized.length : value.finalized,
    expiredChallenges: value.expiredChallenges ?? value.expired_challenges ?? (isRecord(value.transitions) ? value.transitions.expiredChallenges : undefined),
    error: sanitizeMessage(value.error),
    warning: sanitizeMessage(value.warning),
    message: sanitizeMessage(value.message),
  };
}

function taskStatusFromBody(response: Response, body: Record<string, unknown> | null) {
  const explicit = String(body?.taskStatus ?? body?.task_status ?? body?.status ?? "").trim().toLowerCase();
  if (explicit) return explicit;
  if (response.status === 202 || body?.accepted === true) return "accepted";
  if (!response.ok) return "trigger_failed";
  if (body?.ok === false) return "failed";
  return "invalid_contract";
}

function taskErrorMessage(response: Response, body: Record<string, unknown> | null, taskStatus: string) {
  const bodyError = sanitizeMessage(body?.error ?? body?.message);
  if (bodyError) return bodyError;
  if (taskStatus === "trigger_failed") return `route_http_${response.status}`;
  if (taskStatus === "accepted") return "task_accepted_without_completion";
  if (taskStatus === "invalid_contract") return "task_missing_completion_status";
  if (taskStatus === "timed_out") return "task_timed_out";
  if (taskStatus === "failed") return "task_failed_without_message";
  return null;
}

function cronStatusFromTaskResult(result: { ok: boolean; body: unknown }): AutomationCronStatus {
  const body = isRecord(result.body) ? result.body : {};
  const status = String(body.task_status ?? body.taskStatus ?? "").trim().toLowerCase();
  if (status === "no_op") return "no_op";
  if (status === "partial") return "partial";
  if (status === "warning") return "warning";
  if (status === "timed_out") return "timed_out";
  if (status === "accepted") return "accepted";
  return result.ok ? "success" : "failed";
}

function errorMessageFromBody(value: unknown) {
  if (!isRecord(value)) return null;
  return sanitizeMessage(value.error ?? value.message ?? value.warning ?? value.no_op_reason ?? value.noOpReason);
}

function taskStatusForLog(value: unknown) {
  if (!isRecord(value)) return null;
  return sanitizeMessage(value.task_status ?? value.taskStatus);
}

function sanitizeMessage(value: unknown) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .replace(/(token|access_token|signature|sig|secret|key)=([^&\s]+)/gi, "$1=[redacted]")
    .slice(0, 240);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

const worker = {
  scheduled,
  fetch,
};

export default worker;
