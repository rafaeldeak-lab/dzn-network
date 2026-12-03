import type { OwnerPaymentEvidence } from "./owner-console";
import type { Env } from "./types";

export type OwnerPeopleBillingSummary = {
  accountState: "recorded" | "not_found" | "unavailable";
  planKey: string | null;
  accessStatus: string | null;
  paymentEvidence: OwnerPaymentEvidence;
};

type AccountRow = {
  discord_user_id: string;
  plan_key: string | null;
  plan_status: string | null;
  has_customer_reference: number;
  has_subscription_reference: number;
  notice_kind?: "invoice_recorded" | "payment_failure_recorded" | null;
  committed_at?: string | null;
  distinct_kinds?: number | null;
};

const PLAN_KEYS = new Set(["free", "starter", "pro", "premium", "network", "partner"]);
const ACCESS_STATUSES = new Set(["free", "active", "trialing", "past_due", "unpaid", "paused", "incomplete", "incomplete_expired", "canceled"]);
const ACCOUNT_PROJECTION = `account.discord_user_id, account.plan_key, account.plan_status,
  COALESCE(account.stripe_customer_id, '') <> '' AS has_customer_reference,
  COALESCE(account.stripe_subscription_id, '') <> '' AS has_subscription_reference`;

function allowlistedValue(value: string | null, valid: ReadonlySet<string>) {
  const clean = typeof value === "string" ? value.trim().toLowerCase() : "";
  return valid.has(clean) ? clean : null;
}

function noEvidence(status: "no_receipt" | "unavailable"): OwnerPaymentEvidence {
  return { status, recordedAt: null };
}

export function unavailableOwnerPeopleBilling(): OwnerPeopleBillingSummary {
  return { accountState: "unavailable", planKey: null, accessStatus: null, paymentEvidence: noEvidence("unavailable") };
}

export async function getOwnerPeopleBillingSummaries(env: Env, matchedDiscordIds: readonly string[]) {
  const ids = [...new Set(matchedDiscordIds)].slice(0, 10);
  const summaries = new Map<string, OwnerPeopleBillingSummary>();
  if (ids.length === 0) return summaries;
  const placeholders = ids.map(() => "?").join(", ");
  let accounts: AccountRow[];
  let invoiceHistoryAvailable = true;
  try {
    // Stripe identifiers stay inside D1. Access and its exact current subscription's live
    // notice come from one snapshot, not from lookups that can race an account change.
    const result = await env.DB.prepare(
      `WITH selected AS (SELECT discord_user_id, plan_key, plan_status, stripe_customer_id, stripe_subscription_id
        FROM owner_billing_accounts WHERE discord_user_id IN (${placeholders})),
      ranked AS (
        SELECT account.discord_user_id, receipt.committed_at,
          CASE receipt.event_type WHEN 'invoice.payment_failed' THEN 'payment_failure_recorded' ELSE 'invoice_recorded' END AS notice_kind,
          DENSE_RANK() OVER (PARTITION BY account.discord_user_id ORDER BY receipt.committed_at DESC) AS notice_rank
        FROM selected AS account
        JOIN billing_webhook_receipts AS receipt
          ON receipt.discord_user_id = account.discord_user_id
          AND receipt.stripe_customer_id = account.stripe_customer_id
          AND receipt.stripe_subscription_id = account.stripe_subscription_id
        WHERE COALESCE(account.stripe_customer_id, '') <> '' AND COALESCE(account.stripe_subscription_id, '') <> ''
          AND receipt.stripe_mode = 'live' AND receipt.outcome = 'applied'
          AND receipt.event_type IN ('invoice.payment_succeeded', 'invoice.paid', 'invoice.payment_failed')
      ), latest AS (
        SELECT discord_user_id, committed_at, MIN(notice_kind) AS notice_kind, COUNT(DISTINCT notice_kind) AS distinct_kinds
        FROM ranked WHERE notice_rank = 1 GROUP BY discord_user_id, committed_at
      )
      SELECT ${ACCOUNT_PROJECTION}, latest.notice_kind, latest.committed_at, latest.distinct_kinds
      FROM selected AS account LEFT JOIN latest ON latest.discord_user_id = account.discord_user_id`,
    ).bind(...ids).all<AccountRow>();
    if (!result.success) throw new Error("owner_people_invoice_evidence_unavailable");
    accounts = result.results ?? [];
  } catch {
    // A missing/unavailable invoice ledger does not hide an unlinked account's known plan or setup.
    invoiceHistoryAvailable = false;
    try {
      const result = await env.DB.prepare(
        `SELECT ${ACCOUNT_PROJECTION} FROM owner_billing_accounts AS account WHERE discord_user_id IN (${placeholders})`,
      ).bind(...ids).all<AccountRow>();
      if (!result.success) throw new Error("owner_people_billing_unavailable");
      accounts = result.results ?? [];
    } catch {
      return summaries;
    }
  }

  for (const id of ids) {
    summaries.set(id, { accountState: "not_found", planKey: null, accessStatus: null, paymentEvidence: noEvidence("no_receipt") });
  }
  for (const account of accounts) {
    const planKey = allowlistedValue(account.plan_key, PLAN_KEYS);
    const accessStatus = allowlistedValue(account.plan_status, ACCESS_STATUSES);
    const exactAccount = Boolean(account.has_customer_reference && account.has_subscription_reference);
    const freeWithoutReferences = !account.has_customer_reference && !account.has_subscription_reference
      && planKey === "free" && accessStatus === "free";
    const paymentEvidence = exactAccount && invoiceHistoryAvailable
      ? normalizeNotice(account)
      : noEvidence(freeWithoutReferences ? "no_receipt" : "unavailable");
    summaries.set(account.discord_user_id, { accountState: "recorded", planKey, accessStatus, paymentEvidence });
  }
  return summaries;
}

function normalizeNotice(account: AccountRow): OwnerPaymentEvidence {
  if (!account.notice_kind) return noEvidence("no_receipt");
  const recordedAt = account.committed_at;
  if (account.distinct_kinds !== 1 || !recordedAt || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(recordedAt)
    || !Number.isFinite(Date.parse(recordedAt))) return noEvidence("unavailable");
  return { status: account.notice_kind, recordedAt };
}
