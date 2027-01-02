import { dispatchQueuedDiscordPostUpdates } from "../../../_lib/discord-posting";
import { eventAnnouncementDue, publishReadyDiscordEvent } from "../../../_lib/central-discord-events";
import { publishCentralReleaseUpdates, releaseUpdatesDue } from "../../../_lib/central-discord-release-updates";
import { publishPrivatePaymentNotice } from "../../../_lib/central-discord-payment-notices";
import { publishCentralServerNews } from "../../../_lib/central-discord-server-news";
import { publishCentralServerActivity } from "../../../_lib/central-discord-server-activity";
import { claimDiscordHealthAlertTick, publishDiscordServerHealthAlert } from "../../../_lib/discord-server-health-alerts";
import { normalizeAutomationCronSource, recordAutomationCronRun } from "../../../_lib/automation";
import { isCronSecretAuthorized, requireCronSecret } from "../../../_lib/cron-auth";
import { json, readJson } from "../../../_lib/http";
import type { Env, PagesContext, PagesFunction } from "../../../_lib/types";

type DiscordPostRunBody = {
  async?: boolean;
  max_jobs?: number;
  max_posts?: number;
  deadline_ms?: number;
  mode?: string;
  cron?: string;
  source?: string;
  scheduled_time?: number;
};

type DiscordPostRunHandlers = {
  dispatch: typeof dispatchQueuedDiscordPostUpdates;
  announce?: typeof publishReadyDiscordEvent;
  publishReleases?: typeof publishCentralReleaseUpdates;
  publishPayments?: typeof publishPrivatePaymentNotice;
  publishServerNews?: typeof publishCentralServerNews;
  publishServerActivity?: typeof publishCentralServerActivity;
  publishHealthAlert?: typeof publishDiscordServerHealthAlert;
  claimHealthAlertTick?: typeof claimDiscordHealthAlertTick;
  now?: () => Date;
};

const DEFAULT_HANDLERS: DiscordPostRunHandlers = {
  dispatch: dispatchQueuedDiscordPostUpdates,
};

export const onRequestPost: PagesFunction = (context) => handleDiscordPostRun(context);

export const onRequestOptions: PagesFunction = () => new Response(null, {
  status: 204,
  headers: { Allow: "POST, OPTIONS" },
});

export const onRequestGet: PagesFunction = () => json(
  { error: "Method not allowed", allowed: ["POST"] },
  { status: 405, headers: { Allow: "POST" } },
);

export async function handleDiscordPostRun(
  { request, env, waitUntil }: PagesContext,
  handlers: DiscordPostRunHandlers = DEFAULT_HANDLERS,
) {
  const unauthorized = requireCronSecret(request, env);
  if (unauthorized) return unauthorized;
  const body = await readJson<DiscordPostRunBody>(request);
  const source = normalizeAutomationCronSource(body.source, body.cron);
  const startedAt = new Date().toISOString();
  const runOptions = {
    maxJobs: sanitizePositiveInteger(body.max_posts ?? body.max_jobs, 1, 10),
    deadlineMs: sanitizePositiveInteger(body.deadline_ms, 2500, 5000),
    ensureSchema: false as const,
  };

  const result = await runDiscordPostDispatch(env, source, startedAt, runOptions, handlers);
  const releaseTime = scheduledReleaseTime(body.scheduled_time, handlers.now?.() ?? new Date());
  // Piggyback on the existing five-minute worker; no new schedule or paid service.
  // Failures in announcements cannot affect existing post dispatch.
  if (body.source === "cloudflare-scheduled" && body.cron === "* * * * *"
    && eventAnnouncementDue(handlers.now?.() ?? new Date()) && typeof waitUntil === "function") {
    waitUntil((handlers.announce ?? publishReadyDiscordEvent)(env, { now: handlers.now?.() ?? new Date(), allowReminders: Boolean(releaseTime) }).then((outcome) => {
      if (outcome.status === "failed") console.warn("DZN EVENT ANNOUNCEMENT SKIPPED", { reason: outcome.reason });
    }).catch(() => { console.warn("DZN EVENT ANNOUNCEMENT SKIPPED", { reason: "unexpected_failure" }); }));
  }
  if ((env as Env & { DZN_DISCORD_RELEASE_UPDATES_ENABLED?: string }).DZN_DISCORD_RELEASE_UPDATES_ENABLED === "true"
    && body.source === "cloudflare-scheduled" && body.cron === "* * * * *"
    && releaseTime && releaseUpdatesDue(releaseTime) && typeof waitUntil === "function") {
    waitUntil((handlers.publishReleases ?? publishCentralReleaseUpdates)(env, { now: releaseTime }).then((outcome) => {
      if (outcome.status === "failed") console.warn("DZN RELEASE ANNOUNCEMENT SKIPPED", { reason: outcome.reason });
    }).catch(() => { console.warn("DZN RELEASE ANNOUNCEMENT SKIPPED", { reason: "unexpected_failure" }); }));
  }
  if ((env as Env & { DZN_PRIVATE_PAYMENT_NOTICES_ENABLED?: string }).DZN_PRIVATE_PAYMENT_NOTICES_ENABLED === "true"
    && body.source === "cloudflare-scheduled" && body.cron === "* * * * *"
    && releaseTime && releaseUpdatesDue(releaseTime) && typeof waitUntil === "function") {
    waitUntil((handlers.publishPayments ?? publishPrivatePaymentNotice)(env).then((outcome) => {
      if (outcome.status === "failed") console.warn("DZN PRIVATE PAYMENT NOTICE SKIPPED", { reason: outcome.reason });
    }).catch(() => { console.warn("DZN PRIVATE PAYMENT NOTICE SKIPPED", { reason: "unexpected_failure" }); }));
  }
  if ((env as Env & { DZN_SERVER_NEWS_ENABLED?: string }).DZN_SERVER_NEWS_ENABLED === "true"
    && body.source === "cloudflare-scheduled" && body.cron === "* * * * *"
    && releaseTime && releaseUpdatesDue(releaseTime) && typeof waitUntil === "function") {
    waitUntil((handlers.publishServerNews ?? publishCentralServerNews)(env, { now: releaseTime }).then((outcome) => {
      if (outcome.status === "failed") console.warn("DZN SERVER NEWS SKIPPED", { reason: outcome.reason });
    }).catch(() => { console.warn("DZN SERVER NEWS SKIPPED", { reason: "unexpected_failure" }); }));
    if ((env as Env & { DZN_SERVER_ACTIVITY_FROM?: string }).DZN_SERVER_ACTIVITY_FROM) {
      waitUntil((handlers.publishServerActivity ?? publishCentralServerActivity)(env, { now: releaseTime }).then((outcome) => {
        if (outcome.status === "failed") console.warn("DZN SERVER ACTIVITY SKIPPED", { reason: outcome.reason });
      }).catch(() => { console.warn("DZN SERVER ACTIVITY SKIPPED", { reason: "unexpected_failure" }); }));
    }
  }
  if ((env as Env & { DZN_DISCORD_HEALTH_ALERTS_ENABLED?: string }).DZN_DISCORD_HEALTH_ALERTS_ENABLED === "true"
    && body.source === "cloudflare-scheduled" && body.cron === "* * * * *"
    && releaseTime && releaseTime.getUTCMinutes() % 15 === 0 && typeof waitUntil === "function") {
    waitUntil((async () => {
      if (!await (handlers.claimHealthAlertTick ?? claimDiscordHealthAlertTick)(env, releaseTime)) return;
      const outcome = await (handlers.publishHealthAlert ?? publishDiscordServerHealthAlert)(env, { now: releaseTime });
      if (outcome.status === "failed") console.warn("DZN HEALTH ALERT SKIPPED", { reason: outcome.reason });
    })().catch(() => { console.warn("DZN HEALTH ALERT SKIPPED", { reason: "unexpected_failure" }); }));
  }
  return json({
    ...result,
    ok: result.task_status !== "failed" && result.task_status !== "timed_out",
    no_op_reason: result.task_status === "no_op" ? result.error : null,
    source,
    cron: typeof body.cron === "string" && body.cron.trim() ? body.cron.trim().slice(0, 80) : null,
    mode: typeof body.mode === "string" && body.mode.trim() ? body.mode.trim().slice(0, 80) : "single_bounded",
  });
}

// Use the Worker's scheduled tick, not the time the network request happens
// to arrive. Refuse old or future requests so replay cannot initiate a digest.
function scheduledReleaseTime(value: unknown, now: Date): Date | null {
  const current = now.getTime();
  if (typeof value !== "number" || !Number.isSafeInteger(value) || !Number.isFinite(current) ||
      value > current + 60_000 || current - value > 120_000) return null;
  const scheduled = new Date(value);
  return Number.isFinite(scheduled.getTime()) ? scheduled : null;
}

async function runDiscordPostDispatch(
  env: Env,
  source: ReturnType<typeof normalizeAutomationCronSource>,
  startedAt: string,
  options: { maxJobs: number; deadlineMs: number; ensureSchema: false },
  handlers: DiscordPostRunHandlers,
) {
  try {
    const result = await handlers.dispatch(env, options);
    const taskStatus = classifyDiscordResult(result);
    const taskError = discordResultMessage(result, taskStatus);
    await safeRecordCronRun(env, source, taskStatus, startedAt, taskError, {
      processedCount: result.processed,
      skippedCount: result.skipped,
      failedCount: result.failed,
    });
    return {
      ...result,
      task_status: taskStatus,
      error: taskError,
    };
  } catch (error) {
    await safeRecordCronRun(env, source, "failed", startedAt, error);
    throw error;
  }
}

function classifyDiscordResult(result: Awaited<ReturnType<DiscordPostRunHandlers["dispatch"]>>) {
  if (result.budgetExhausted && result.processed === 0) return "timed_out" as const;
  if (result.processed === 0 && result.skipped === 0 && result.failed === 0) return "no_op" as const;
  if (result.failed > 0 && (result.posted > 0 || result.skipped > 0)) return "partial" as const;
  if (result.failed > 0) return "failed" as const;
  return "success" as const;
}

function discordResultMessage(result: Awaited<ReturnType<DiscordPostRunHandlers["dispatch"]>>, status: ReturnType<typeof classifyDiscordResult>) {
  if (status === "success") return undefined;
  if (status === "no_op") return "discord_no_due_post";
  if (status === "timed_out") return "discord_budget_exhausted_before_work";
  const failed = result.results?.find((item) => item.status === "failed") ?? result.results?.[0];
  return failed?.reason || `discord_${status}`;
}

export function isDiscordPostCronAuthorized(request: Request, env: Env) {
  return isCronSecretAuthorized(request, env);
}

function sanitizePositiveInteger(value: unknown, fallback: number, max = 100000) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(Math.trunc(number), max) : fallback;
}

async function safeRecordCronRun(
  env: Env,
  source: ReturnType<typeof normalizeAutomationCronSource>,
  status: "success" | "failed" | "partial" | "warning" | "no_op" | "timed_out" | "accepted",
  startedAt: string,
  error?: unknown,
  metrics: { processedCount?: number; skippedCount?: number; failedCount?: number } = {},
) {
  const finishedAt = new Date().toISOString();
  try {
    await recordAutomationCronRun(env, {
      source,
      jobType: "discord-posts",
      status,
      startedAt,
      finishedAt,
      errorMessage: error instanceof Error ? error.message : typeof error === "string" ? error : null,
      durationMs: Date.parse(finishedAt) - Date.parse(startedAt),
      ...metrics,
    });
  } catch (error) {
    console.warn("DZN AUTOMATION CRON RUN RECORD SKIPPED", {
      endpoint: "discord-posts",
      message: error instanceof Error ? error.message : "record failed",
    });
  }
}
