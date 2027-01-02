import { stripeGetRequest, stripeId } from "./stripe";
import type { Env } from "./types";

// Private financial notifications are independently disabled until the owner
// channel and the complete delivery path have been verified in production.
const GUILD = "1504922257481531402";
const CHANNEL = "1505519896249765990";
const OWNER_ROLE = "1505514618586402876";
const BOT_APP = "1504270029795885178";
const VIEW = BigInt(1) << BigInt(10);
const ADMIN = BigInt(1) << BigInt(3);
type NoticeEnv = Env & { DZN_PRIVATE_PAYMENT_NOTICES_ENABLED?: string; DZN_PRIVATE_PAYMENT_NOTICES_FROM?: string };
type Payment = { key: string; kind: "store" | "subscription"; reference: string; item: string; discordId: string; amount: number; currency: string; occurred: string };
type InvoiceRow = { event_id: string; event_type: string; stripe_customer_id: string; stripe_subscription_id: string; discord_user_id: string; committed_at: string };
type StoreRow = { id: string; receipt_number: string; total_amount_minor: number; currency: string; issued_at: string;
  order_total_amount_minor: number; order_currency: string; order_number: string; product_name: string; discord_user_id: string;
  receipt_user_id: string; order_user_id: string };
type Candidate = (StoreRow & { kind: "store" }) | (InvoiceRow & { kind: "subscription" });
type Options = { now?: Date; request?: typeof fetch; stripeEvent?: (id: string) => Promise<unknown> };

/** Safe owner-facing configuration indicators; never return credentials or dates. */
export function privatePaymentNoticeConfiguration(env: NoticeEnv, now = new Date()) {
  return {
    enabled: env.DZN_PRIVATE_PAYMENT_NOTICES_ENABLED === "true",
    start_valid: validStart(env.DZN_PRIVATE_PAYMENT_NOTICES_FROM, now),
    database_configured: Boolean(env.DB),
    bot_credential_configured: Boolean(env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim()),
  };
}

/** Read only verified, committed payment records. Never alter checkout or billing. */
export async function publishPrivatePaymentNotice(env: NoticeEnv, options: Options = {}) {
  if (env.DZN_PRIVATE_PAYMENT_NOTICES_ENABLED !== "true") return { status: "no_op", reason: "disabled" } as const;
  const now = options.now ?? new Date(), start = env.DZN_PRIVATE_PAYMENT_NOTICES_FROM;
  const token = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  if (!env.DB || !token || !validStart(start, now)) return { status: "failed", reason: "not_configured" } as const;
  const db = env.DB;
  try {
    // An ambiguous or failed delivery needs reconciliation before any later
    // notice is sent. Otherwise a busy queue can hide a missing receipt
    // indefinitely. The atomic claim below also checks this condition.
    const unresolved = await db.prepare(`SELECT status FROM discord_announcement_posts
      WHERE event_type = ? AND status != 'sent'
      ORDER BY created_at LIMIT 1`).bind("private_payment_notice").first<{ status: string }>();
    if (unresolved) return { status: "failed", reason: "previous_delivery_unconfirmed" } as const;
    // Choose the oldest committed item across both sources. Giving the Store
    // permanent priority can otherwise starve subscription receipts forever.
    // One query returns at most one candidate; database rows read are not capped.
    const candidate = await db.prepare(`WITH store_candidate AS (
      SELECT 'store' AS kind, r.id AS source_id, julianday(r.issued_at) AS sort_time,
        r.id, r.receipt_number, r.total_amount_minor, r.currency, r.issued_at,
        o.total_amount_minor AS order_total_amount_minor, o.currency AS order_currency, o.order_number, i.product_name,
        u.discord_id AS discord_user_id, r.purchasing_user_id AS receipt_user_id, o.purchasing_user_id AS order_user_id,
        NULL AS event_id, NULL AS event_type, NULL AS stripe_customer_id, NULL AS stripe_subscription_id, NULL AS committed_at
      FROM store_commerce_receipts r JOIN store_commerce_orders o ON o.id = r.order_id
      LEFT JOIN store_commerce_order_items i ON i.order_id = o.id LEFT JOIN users u ON u.id = o.purchasing_user_id
      WHERE o.stripe_mode = 'live' AND o.livemode = 1 AND r.status = 'issued' AND o.status = 'fulfilled'
        AND julianday(r.issued_at) >= julianday(?) AND julianday(r.issued_at) <= julianday(?)
        AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p WHERE p.dedupe_key = 'private-payment:store:' || r.id)
      ORDER BY julianday(r.issued_at), r.id LIMIT 1
    ), invoice_candidate AS (
      SELECT 'subscription' AS kind, b.event_id AS source_id, julianday(b.committed_at) AS sort_time,
        NULL AS id, NULL AS receipt_number, NULL AS total_amount_minor, NULL AS currency, NULL AS issued_at,
        NULL AS order_total_amount_minor, NULL AS order_currency, NULL AS order_number, NULL AS product_name, b.discord_user_id,
        NULL AS receipt_user_id, NULL AS order_user_id,
        b.event_id, b.event_type, b.stripe_customer_id, b.stripe_subscription_id, b.committed_at
      FROM billing_webhook_receipts b WHERE b.stripe_mode = 'live' AND b.outcome = 'applied'
        AND b.event_type IN ('invoice.paid','invoice.payment_succeeded')
        AND julianday(b.committed_at) >= julianday(?) AND julianday(b.committed_at) <= julianday(?)
        AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p WHERE p.dedupe_key = 'private-payment:event:' || b.event_id)
      ORDER BY julianday(b.committed_at), b.event_id LIMIT 1
    ) SELECT * FROM (SELECT * FROM store_candidate UNION ALL SELECT * FROM invoice_candidate)
      ORDER BY sort_time, kind, source_id LIMIT 1`).bind(start, now.toISOString(), start, now.toISOString()).first<Candidate>();
    const row = candidate?.kind === "store" ? candidate : null;
    let payment: Payment | null = null;
    let invoiceEventId: string | null = null;
    let invoiceProof: InvoiceRow | null = null;
    if (row) {
      if (!/^store_receipt_[a-zA-Z0-9-]{1,80}$/.test(row.id) || !/^DZN-R-[A-Z0-9-]{1,40}$/.test(row.receipt_number)) return { status: "failed", reason: "invalid_store_receipt" } as const;
      if (row.total_amount_minor !== row.order_total_amount_minor || row.currency !== row.order_currency ||
          typeof row.receipt_user_id !== "string" || !row.receipt_user_id || row.receipt_user_id !== row.order_user_id)
        return { status: "failed", reason: "store_receipt_order_mismatch" } as const;
      payment = { key: `private-payment:store:${row.id}`, kind: "store", reference: row.order_number,
        item: safeItem(row.product_name), discordId: row.discord_user_id,
        amount: row.total_amount_minor, currency: row.currency, occurred: row.issued_at };
    } else {
      const invoice = candidate?.kind === "subscription" ? candidate : null;
      if (!invoice) {
        return { status: "no_op", reason: "no_payment" } as const;
      }
      if (!/^evt_[A-Za-z0-9_]{1,120}$/.test(invoice.event_id)) return { status: "failed", reason: "invalid_event" } as const;
      const raw = await (options.stripeEvent ?? ((id: string) => stripeGetRequest<unknown>(env, `/events/${encodeURIComponent(id)}`)))(invoice.event_id);
      payment = invoicePayment(raw, invoice, env);
      if (!payment) return { status: "failed", reason: "unverified_invoice" } as const;
      invoiceEventId = invoice.event_id;
      invoiceProof = invoice;
      if (payment.amount === 0 && payment.currency === "gbp") {
        const key = `private-payment:event:${invoice.event_id}`, time = now.toISOString();
        const skipped = await db.prepare(`INSERT OR IGNORE INTO discord_announcement_posts
          (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
          VALUES (?, 'private_payment_event', ?, ?, 'zero_amount', ?, ?)`).bind(key, CHANNEL, key, time, time).run();
        return skipped.success ? { status: "no_op", reason: "no_payment_taken" } as const : { status: "failed", reason: "event_marker_failed" } as const;
      }
    }
    if (!validPayment(payment)) return { status: "failed", reason: "invalid_payment" } as const;
    if (!await safeDestination(token, options.request ?? fetch)) return { status: "failed", reason: "private_channel_not_verified" } as const;

    // A durable claim prevents duplicate messages, including after a timeout.
    const time = now.toISOString();
    // Re-check the underlying record in the same write as the claim. A store
    // receipt refunded or voided while Discord permissions were checked must
    // never be announced as a newly confirmed payment.
    const claim = row
      ? await db.prepare(`INSERT OR IGNORE INTO discord_announcement_posts
          (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
          SELECT ?, 'private_payment_notice', ?, ?, 'claimed', ?, ?
          FROM store_commerce_receipts r JOIN store_commerce_orders o ON o.id = r.order_id
          JOIN store_commerce_order_items i ON i.order_id = o.id JOIN users u ON u.id = o.purchasing_user_id
          WHERE r.id = ? AND r.receipt_number = ? AND r.total_amount_minor = ? AND r.currency = ? AND r.issued_at = ?
          AND r.status = 'issued' AND o.stripe_mode = 'live' AND o.livemode = 1 AND o.status = 'fulfilled'
          AND r.purchasing_user_id = o.purchasing_user_id AND o.order_number = ? AND i.product_name = ? AND u.discord_id = ?
          AND o.total_amount_minor = r.total_amount_minor AND o.currency = r.currency
          AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts WHERE event_type = 'private_payment_notice' AND status != 'sent')`)
        .bind(payment.key, CHANNEL, payment.key, time, time, row.id, row.receipt_number,
          row.total_amount_minor, row.currency, row.issued_at, row.order_number, row.product_name, row.discord_user_id).run()
      : await db.prepare(`INSERT OR IGNORE INTO discord_announcement_posts
          (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
          SELECT ?, 'private_payment_notice', ?, ?, 'claimed', ?, ?
          WHERE EXISTS (SELECT 1 FROM billing_webhook_receipts WHERE stripe_mode = 'live' AND outcome = 'applied'
            AND event_id = ? AND event_type = ? AND stripe_customer_id = ? AND stripe_subscription_id = ? AND committed_at = ? AND discord_user_id = ?)
          AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts WHERE event_type = 'private_payment_notice' AND status != 'sent')`)
        .bind(payment.key, CHANNEL, payment.key, time, time, invoiceProof?.event_id ?? null, invoiceProof?.event_type ?? null,
          invoiceProof?.stripe_customer_id ?? null, invoiceProof?.stripe_subscription_id ?? null, invoiceProof?.committed_at ?? null, invoiceProof?.discord_user_id ?? null).run();
    if (!claim.success || (claim.meta.changes !== 0 && claim.meta.changes !== 1)) return { status: "failed", reason: "claim_failed" } as const;
    if (claim.meta.changes === 0) {
      const existing = await db.prepare("SELECT dedupe_key, status FROM discord_announcement_posts WHERE dedupe_key = ?")
        .bind(payment.key).first<{ dedupe_key: string; status: string }>();
      if (!existing || existing.dedupe_key !== payment.key) return { status: "failed", reason: "payment_record_changed" } as const;
      if (existing.status !== "sent") return { status: "failed", reason: "previous_delivery_unconfirmed" } as const;
    }
    if (invoiceEventId) {
      const eventKey = `private-payment:event:${invoiceEventId}`;
      const marked = await db.prepare(`INSERT OR IGNORE INTO discord_announcement_posts
        (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
        VALUES (?, 'private_payment_event', ?, ?, 'handled', ?, ?)`).bind(eventKey, CHANNEL, eventKey, time, time).run();
      if (!marked.success) return { status: "failed", reason: "event_marker_failed" } as const;
    }
    if (claim.meta.changes === 0) return { status: "no_op", reason: "already_handled" } as const;
    let status: "sent" | "failed" | "uncertain" = "uncertain", messageId: string | null = null;
    try {
      const response = await (options.request ?? fetch)(`https://discord.com/api/v10/channels/${CHANNEL}/messages`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(3500),
        headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
        body: JSON.stringify(paymentMessage(payment)),
      });
      if (response.ok) {
        const body = await response.json() as { id?: unknown; channel_id?: unknown };
        if (typeof body.id === "string" && /^[1-9]\d{16,19}$/.test(body.id) && body.channel_id === CHANNEL) { status = "sent"; messageId = body.id; }
      } else if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) status = "failed";
    } catch { /* The message may have been accepted. Do not automatically resend. */ }
    const receipt = await db.prepare(`UPDATE discord_announcement_posts SET status = ?, message_id = ?, failure_reason = ?, updated_at = ?
      WHERE dedupe_key = ? AND status = 'claimed'`).bind(status, messageId, status === "sent" ? null : `delivery_${status}`, new Date().toISOString(), payment.key).run();
    if (!receipt.success || receipt.meta.changes !== 1) return { status: "failed", reason: "receipt_unconfirmed" } as const;
    return status === "sent" ? { status: "sent", kind: payment.kind } as const : { status: "failed", reason: `delivery_${status}` } as const;
  } catch { return { status: "failed", reason: "source_or_delivery_unavailable" } as const; }
}

// A single explicitly requested, fictional receipt. It never creates a
// checkout or uses a customer's payment, and shares the live destination
// checks and message layout. Uncertain outcomes are never retried.
export async function publishPrivatePaymentTest(env: NoticeEnv & { DZN_PRIVATE_PAYMENT_NOTICE_TEST_ENABLED?: string },
  discordId: string, options: Options = {}) {
  const token = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  if (env.DZN_PRIVATE_PAYMENT_NOTICE_TEST_ENABLED !== "true" || !env.DB || !token || !/^[1-9]\d{16,19}$/.test(discordId)) return { status: "failed", reason: "not_configured" } as const;
  const now = options.now ?? new Date();
  if (!Number.isFinite(now.getTime())) return { status: "failed", reason: "invalid_time" } as const;
  const request = options.request ?? fetch, key = "private-payment:test:v1", time = now.toISOString();
  try {
    if (!await safeDestination(token, request)) return { status: "failed", reason: "private_channel_not_verified" } as const;
    const claim = await env.DB.prepare(`INSERT OR IGNORE INTO discord_announcement_posts
      (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
      VALUES (?, 'private_payment_test', ?, ?, 'claimed', ?, ?)`).bind(key, CHANNEL, key, time, time).run();
    if (!claim.success) return { status: "failed", reason: "claim_failed" } as const;
    if (claim.meta.changes !== 1) return { status: "failed", reason: "already_sent_or_unconfirmed" } as const;
    const sample: Payment = { key, kind: "store", reference: "TEST-ORDER", item: "TEST item — no payment taken",
      discordId, amount: 200, currency: "gbp", occurred: time };
    let status: "sent" | "failed" | "uncertain" = "uncertain", messageId: string | null = null;
    try {
      const response = await request(`https://discord.com/api/v10/channels/${CHANNEL}/messages`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(3500),
        headers: { authorization: `Bot ${token}`, "content-type": "application/json" }, body: JSON.stringify(paymentMessage(sample, true)),
      });
      if (response.ok) {
        const body = await response.json() as { id?: unknown; channel_id?: unknown };
        if (typeof body.id === "string" && /^[1-9]\d{16,19}$/.test(body.id) && body.channel_id === CHANNEL) { status = "sent"; messageId = body.id; }
      } else if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) status = "failed";
    } catch { /* A timeout can mean the test was delivered. */ }
    const saved = await env.DB.prepare(`UPDATE discord_announcement_posts SET status = ?, message_id = ?, failure_reason = ?, updated_at = ?
      WHERE dedupe_key = ? AND status = 'claimed'`).bind(status, messageId, status === "sent" ? null : `delivery_${status}`, new Date().toISOString(), key).run();
    if (!saved.success || saved.meta.changes !== 1) return { status: "failed", reason: "receipt_unconfirmed" } as const;
    return status === "sent" ? { status: "sent" } as const : { status: "failed", reason: `delivery_${status}` } as const;
  } catch { return { status: "failed", reason: "delivery_or_storage_unavailable" } as const; }
}

function paymentMessage(payment: Payment, test = false) {
  return { allowed_mentions: { parse: [] }, embeds: [{ title: test ? "TEST — no payment taken" : payment.kind === "store" ? "Store payment confirmed" : "Subscription payment confirmed",
    fields: [{ name: "Item", value: payment.item },
      { name: "Amount", value: `${payment.currency.toUpperCase()} ${(payment.amount / 100).toFixed(2)}`, inline: true },
      { name: "Order reference", value: payment.reference, inline: true }, { name: "Date recorded", value: payment.occurred },
      { name: "Discord user", value: `<@${payment.discordId}>` }],
    footer: { text: test ? "TEST receipt • no transaction was created" : "Private payment notice • details remain in DZN and Stripe" } }] };
}

function validStart(value: unknown, now: Date): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return false;
  const start = Date.parse(value), current = now.getTime();
  return Number.isFinite(start) && Number.isFinite(current) && new Date(start).toISOString() === value && start <= current;
}

function validPayment(value: Payment | null): value is Payment {
  return Boolean(value && Number.isSafeInteger(value.amount) && value.amount > 0 && value.amount <= 100_000_000 && value.currency === "gbp" &&
    /^[1-9]\d{16,19}$/.test(value.discordId) && /^[A-Za-z0-9_-]{1,120}$/.test(value.reference) && value.item.length > 0 &&
    typeof value.occurred === "string" && Number.isFinite(Date.parse(value.occurred)));
}

function safeItem(value: unknown): string {
  return typeof value === "string" ? value.replace(/[@<>`*_~|\[\]\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 100) : "";
}

function invoicePayment(raw: unknown, row: InvoiceRow, env: Env): Payment | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as { id?: unknown; livemode?: unknown; type?: unknown; data?: { object?: Record<string, unknown> } };
  const invoice = event.data?.object;
  const nested = invoice?.parent as { subscription_details?: { subscription?: unknown } } | undefined;
  const direct = stripeId(invoice?.subscription), nestedId = stripeId(nested?.subscription_details?.subscription);
  if (event.id !== row.event_id || event.type !== row.event_type || event.livemode !== true || !["invoice.paid", "invoice.payment_succeeded"].includes(String(event.type)) ||
      !invoice || invoice.object !== "invoice" || invoice.status !== "paid" || typeof invoice.id !== "string" || !/^in_[A-Za-z0-9_]{1,120}$/.test(invoice.id) ||
      stripeId(invoice.customer) !== row.stripe_customer_id || (direct && nestedId && direct !== nestedId) || (direct ?? nestedId) !== row.stripe_subscription_id ||
      typeof invoice.amount_paid !== "number" || typeof invoice.currency !== "string") return null;
  return { key: `private-payment:invoice:${invoice.id}`, kind: "subscription", reference: invoice.id,
    item: subscriptionItem(invoice.lines, env), discordId: row.discord_user_id,
    amount: invoice.amount_paid, currency: invoice.currency.toLowerCase(), occurred: row.committed_at };
}

function subscriptionItem(lines: unknown, env: Env): string {
  if (!lines || typeof lines !== "object" || !Array.isArray((lines as { data?: unknown }).data)) return "DZN subscription (plan unavailable)";
  const data = (lines as { data: unknown[] }).data;
  if (data.length > 100) return "DZN subscription (plan unavailable)";
  const plans = new Set<string>();
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const line = raw as { price?: unknown; pricing?: { price_details?: { price?: unknown } } };
    const price = stripeId(line.price) ?? stripeId(line.pricing?.price_details?.price);
    if (price && price === env.STRIPE_PRICE_STARTER) plans.add("Starter");
    if (price && price === env.STRIPE_PRICE_PRO) plans.add("Pro");
    if (price && price === env.STRIPE_PRICE_PREMIUM) plans.add("Premium");
  }
  return plans.size === 1 ? `DZN ${[...plans][0]} subscription` : "DZN subscription (plan unavailable)";
}

async function safeDestination(token: string, request: typeof fetch): Promise<boolean> {
  const get = (path: string) => request(`https://discord.com/api/v10${path}`, { headers: { authorization: `Bot ${token}` },
    redirect: "manual", signal: AbortSignal.timeout(3500) });
  const [channelResponse, rolesResponse, guildResponse, selfResponse, memberResponse] = await Promise.all([
    get(`/channels/${CHANNEL}`), get(`/guilds/${GUILD}/roles`), get(`/guilds/${GUILD}`), get("/users/@me"),
    get(`/guilds/${GUILD}/members/${BOT_APP}`),
  ]);
  if (![channelResponse, rolesResponse, guildResponse, selfResponse, memberResponse].every(r => r.ok)) return false;
  const channel = await channelResponse.json() as { id?: unknown; guild_id?: unknown; type?: unknown; permission_overwrites?: unknown };
  const roles = await rolesResponse.json() as Array<{ id?: unknown; permissions?: unknown }>;
  const guild = await guildResponse.json() as { id?: unknown; owner_id?: unknown };
  const self = await selfResponse.json() as { id?: unknown; bot?: unknown };
  const member = await memberResponse.json() as { user?: { id?: unknown; bot?: unknown }; roles?: unknown };
  if (channel.id !== CHANNEL || channel.guild_id !== GUILD || channel.type !== 0 || guild.id !== GUILD ||
      typeof guild.owner_id !== "string" || !/^[1-9]\d{16,19}$/.test(guild.owner_id) || self.id !== BOT_APP || self.bot !== true ||
      member.user?.id !== BOT_APP || member.user?.bot !== true || !Array.isArray(member.roles) ||
      !member.roles.every(id => typeof id === "string" && /^[1-9]\d{16,19}$/.test(id)) ||
      new Set(member.roles).size !== member.roles.length || !Array.isArray(channel.permission_overwrites) || !Array.isArray(roles)) return false;
  const roleIds = new Set<string>();
  const adminRoles = new Set<string>();
  for (const role of roles) {
    if (typeof role.id !== "string" || !/^[1-9]\d{16,19}$/.test(role.id) || roleIds.has(role.id) ||
        typeof role.permissions !== "string" || !/^\d{1,20}$/.test(role.permissions)) return false;
    roleIds.add(role.id);
    if ((BigInt(role.permissions) & ADMIN) !== BigInt(0)) {
      if (role.id !== OWNER_ROLE) return false;
      adminRoles.add(role.id);
    }
  }
  if (![GUILD, OWNER_ROLE, ...member.roles].every(id => roleIds.has(id)) ||
      member.roles.some(id => adminRoles.has(id)) || adminRoles.has(GUILD)) return false;
  let everyoneDenied = false, botView = false, botSend = false, botHistoryDenied = false;
  const overwriteIds = new Set<string>();
  for (const raw of channel.permission_overwrites) {
    if (!raw || typeof raw !== "object") return false;
    const overwrite = raw as { id?: unknown; type?: unknown; allow?: unknown; deny?: unknown };
    if (typeof overwrite.id !== "string" || !/^[1-9]\d{16,19}$/.test(overwrite.id) ||
        typeof overwrite.allow !== "string" || !/^\d{1,20}$/.test(overwrite.allow) ||
        typeof overwrite.deny !== "string" || !/^\d{1,20}$/.test(overwrite.deny) || (overwrite.type !== 0 && overwrite.type !== 1) ||
        overwriteIds.has(`${overwrite.type}:${overwrite.id}`)) return false;
    overwriteIds.add(`${overwrite.type}:${overwrite.id}`);
    const allow = BigInt(overwrite.allow), deny = BigInt(overwrite.deny);
    if (overwrite.id === GUILD && Number(overwrite.type) === 0) everyoneDenied = (deny & VIEW) !== BigInt(0) && (allow & VIEW) === BigInt(0);
    if ((allow & VIEW) !== BigInt(0)) {
      if (Number(overwrite.type) === 0 && overwrite.id !== OWNER_ROLE) return false;
      if (Number(overwrite.type) === 1 && ![guild.owner_id, BOT_APP].includes(overwrite.id)) return false;
    }
    if (overwrite.id === BOT_APP && Number(overwrite.type) === 1) {
      botView = (allow & VIEW) !== BigInt(0) && (deny & VIEW) === BigInt(0);
      const send = BigInt(1) << BigInt(11), embed = BigInt(1) << BigInt(14);
      botSend = (allow & send) !== BigInt(0) && (allow & embed) !== BigInt(0) && (deny & (send | embed)) === BigInt(0);
      const history = BigInt(1) << BigInt(16);
      botHistoryDenied = (deny & history) !== BigInt(0) && (allow & history) === BigInt(0);
    }
  }
  return everyoneDenied && botView && botSend && botHistoryDenied;
}
