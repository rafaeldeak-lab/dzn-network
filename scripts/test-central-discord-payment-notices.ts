import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { publishPrivatePaymentNotice, publishPrivatePaymentTest } from "../functions/_lib/central-discord-payment-notices";
import { onRequest as testReceiptRoute } from "../functions/api/owner/discord/test-private-receipt";
import { onRequest as receiptStatusRoute } from "../functions/api/owner/discord/private-receipt-status";
import type { Env } from "../functions/_lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const guild = "1504922257481531402", channel = "1505519896249765990", ownerRole = "1505514618586402876";
const legacyBotRole = "1505514844575633408", bot = "1504270029795885178", owner = "123456789012345678";
const botRole = "123456789012345680";
const view = 1 << 10, send = 1 << 11, embed = 1 << 14, history = 1 << 16;
const now = new Date("2027-01-01T12:05:00.000Z");

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("migrations/0056_discord_server_announcements.sql", "utf8"));
  sql.exec(`CREATE TABLE store_commerce_orders (id TEXT, stripe_mode TEXT, livemode INTEGER, status TEXT,
      total_amount_minor INTEGER DEFAULT 200, currency TEXT DEFAULT 'gbp', order_number TEXT DEFAULT 'DZN-ORDER-123', purchasing_user_id TEXT DEFAULT 'user');
    CREATE TABLE users (id TEXT, discord_id TEXT);
    CREATE TABLE store_commerce_order_items (order_id TEXT, product_name TEXT);
    INSERT INTO users VALUES ('user', '123456789012345677');
    INSERT INTO store_commerce_order_items VALUES ('order', 'The Undertow');
    CREATE TABLE store_commerce_receipts (id TEXT, receipt_number TEXT, order_id TEXT, total_amount_minor INTEGER, currency TEXT, issued_at TEXT, status TEXT,
      purchasing_user_id TEXT GENERATED ALWAYS AS ('user') VIRTUAL);
    CREATE TABLE billing_webhook_receipts (event_id TEXT, stripe_customer_id TEXT, stripe_subscription_id TEXT, committed_at TEXT,
      stripe_mode TEXT, outcome TEXT, event_type TEXT, discord_user_id TEXT GENERATED ALWAYS AS ('123456789012345677') VIRTUAL);`);
  const db = { prepare(query: string) { const statement = sql.prepare(query); return { bind(...args: unknown[]) { return {
    async first() { return statement.get(...args) ?? null; },
    async run() { return { success: true, meta: { changes: Number(statement.run(...args).changes) } }; },
  }; } }; } } as unknown as D1Database;
  const env = { DB: db, DISCORD_BOT_TOKEN: "fixture-token", DZN_PRIVATE_PAYMENT_NOTICES_ENABLED: "true",
    DZN_PRIVATE_PAYMENT_NOTICES_FROM: "2027-01-01T00:00:00.000Z", STRIPE_PRICE_PRO: "price_pro_fixture",
    STRIPE_PRICE_PREMIUM: "price_premium_fixture" } as Env;
  const bodies: string[] = [];
  let openChannel = false, failPost = false, wrongBot = false, botAdmin = false, historyAllowed = false, legacyAdmin = false, legacyView = false;
  const request: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === `/api/v10/channels/${channel}`) return Response.json({ id: channel, guild_id: guild, type: 0,
      permission_overwrites: [
        { id: guild, type: 0, allow: openChannel ? String(view) : "0", deny: openChannel ? "0" : String(view) },
        { id: bot, type: 1, allow: String(view | send | embed), deny: historyAllowed ? "0" : String(history) },
        ...(legacyView ? [{ id: legacyBotRole, type: 0, allow: String(view), deny: "0" }] : []),
      ] });
    if (path === `/api/v10/guilds/${guild}/roles`) return Response.json([
      { id: guild, permissions: "0" }, { id: ownerRole, permissions: "8" }, { id: legacyBotRole, permissions: legacyAdmin || botAdmin ? "8" : "0" }, { id: botRole, permissions: "0" },
    ]);
    if (path === `/api/v10/guilds/${guild}`) return Response.json({ id: guild, owner_id: owner });
    if (path === "/api/v10/users/@me") return Response.json({ id: wrongBot ? owner : bot, bot: true });
    if (path === `/api/v10/guilds/${guild}/members/${bot}`) return Response.json({ user: { id: bot, bot: true }, roles: [botAdmin ? legacyBotRole : botRole] });
    if (path === `/api/v10/channels/${channel}/messages`) {
      bodies.push(String(init?.body));
      if (failPost) throw new Error("fixture timeout");
      return Response.json({ id: "123456789012345679", channel_id: channel });
    }
    throw new Error("Unexpected fixture path");
  };
  const invoice = (eventId: string) => ({ id: eventId, livemode: true, type: "invoice.paid", data: { object: {
    object: "invoice", id: "in_fixture", status: "paid", customer: "cus_fixture", subscription: "sub_fixture",
    amount_paid: 200, currency: "gbp", customer_email: "never-share@example.invalid", payment_method: "never-share",
    lines: { data: [{ price: { id: "price_pro_fixture" } }] },
  } } });
  return { sql, env, request, bodies, invoice, setOpen(value: boolean) { openChannel = value; },
    setFail(value: boolean) { failPost = value; }, setWrongBot(value: boolean) { wrongBot = value; },
    setBotAdmin(value: boolean) { botAdmin = value; }, setHistoryAllowed(value: boolean) { historyAllowed = value; },
    setLegacyAdmin(value: boolean) { legacyAdmin = value; }, setLegacyView(value: boolean) { legacyView = value; } };
}

async function run() {
  {
    const f = fixture();
    try {
      const id = "123456789012345677", options = { now, request: f.request };
      assert.deepEqual(await publishPrivatePaymentTest(f.env, id, options), { status: "failed", reason: "not_configured" });
      const enabled = { ...f.env, DZN_PRIVATE_PAYMENT_NOTICE_TEST_ENABLED: "true" };
      assert.deepEqual(await publishPrivatePaymentTest(enabled, id, options), { status: "sent" });
      assert.deepEqual(await publishPrivatePaymentTest(enabled, id, options), { status: "failed", reason: "already_sent_or_unconfirmed" });
      assert.equal(f.bodies.length, 1);
      assert.match(f.bodies[0], /TEST/);
      assert.match(f.bodies[0], /no payment taken/i);
      assert.deepEqual(JSON.parse(f.bodies[0]).allowed_mentions, { parse: [] });
      const route = await testReceiptRoute({ request: new Request("https://dayz-network.com/api/owner/discord/test-private-receipt"),
        env: f.env, params: {}, data: {}, next: async () => new Response(null), waitUntil: () => {} });
      assert.equal(route.status, 404);
      const anonymous = await testReceiptRoute({ request: new Request("https://dayz-network.com/api/owner/discord/test-private-receipt", {
        method: "POST", headers: { origin: "https://dayz-network.com", "content-type": "application/x-www-form-urlencoded" }, body: "confirm=send" }),
        env: enabled, params: {}, data: {}, next: async () => new Response(null), waitUntil: () => {} });
      assert.equal(anonymous.status, 401);
      assert.equal(f.bodies.length, 1);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      const underlying = f.env.DB!;
      const db = { prepare(query: string) {
        if (query.includes("FROM sessions")) return { bind() { return { async first() {
          return { id: "owner", discord_id: owner, username: "Owner", avatar: null };
        } }; } };
        return underlying.prepare(query);
      } } as unknown as D1Database;
      const routeEnv = { ...f.env, DB: db, DZN_PLATFORM_OWNER_DISCORD_IDS: owner,
        DZN_PRIVATE_PAYMENT_NOTICE_TEST_ENABLED: "true", DZN_PRIVATE_PAYMENT_TEST_DISCORD_ID: "123456789012345677" };
      const context = (origin: string) => ({ request: new Request("https://dayz-network.com/api/owner/discord/test-private-receipt", {
        method: "POST", headers: { cookie: "dzn_session=fixture", origin, "content-type": "application/x-www-form-urlencoded" }, body: "confirm=send" }),
        env: routeEnv, params: {}, data: {}, next: async () => new Response(null), waitUntil: () => {} });
      const originalFetch = globalThis.fetch;
      globalThis.fetch = f.request;
      try {
        const statusContext = (cookie: string) => ({ request: new Request("https://dayz-network.com/api/owner/discord/private-receipt-status", { headers: cookie ? { cookie } : {} }),
          env: routeEnv, params: {}, data: {}, next: async () => new Response(null), waitUntil: () => {} });
        assert.equal((await receiptStatusRoute(statusContext(""))).status, 401);
        assert.equal((await receiptStatusRoute({ ...statusContext("dzn_session=fixture"), env: { ...routeEnv, DZN_PLATFORM_OWNER_DISCORD_IDS: "123456789012345679" } })).status, 403);
        const status = await receiptStatusRoute(statusContext("dzn_session=fixture"));
        assert.equal(status.status, 200);
        assert.equal(status.headers.get("cache-control"), "private, no-store");
        const indicators = await status.json() as Record<string, unknown>;
        assert.equal(indicators.enabled, true);
        assert.equal(indicators.database_configured, true);
        assert.equal(indicators.bot_credential_configured, true);
        assert.deepEqual(Object.keys(indicators).sort(), ["bot_credential_configured", "database_configured", "enabled", "start_valid"]);
        const disabled = await receiptStatusRoute({ ...statusContext("dzn_session=fixture"), env: { ...routeEnv, DZN_PRIVATE_PAYMENT_NOTICES_ENABLED: "false", DZN_PRIVATE_PAYMENT_NOTICES_FROM: "invalid" } as Env });
        const disabledIndicators = await disabled.json() as Record<string, unknown>;
        assert.equal(disabledIndicators.enabled, false);
        assert.equal(disabledIndicators.start_valid, false);
        assert.equal(f.bodies.length, 0);
        assert.equal((await testReceiptRoute(context("https://other.invalid"))).status, 403);
        assert.equal(f.bodies.length, 0);
        assert.equal((await testReceiptRoute(context("https://dayz-network.com"))).status, 200);
        assert.equal(f.bodies.length, 1);
        assert.match(f.bodies[0], /TEST/);
      } finally { globalThis.fetch = originalFetch; }
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      const enabled = { ...f.env, DZN_PRIVATE_PAYMENT_NOTICE_TEST_ENABLED: "true" }, options = { now, request: f.request };
      f.setFail(true);
      assert.deepEqual(await publishPrivatePaymentTest(enabled, "123456789012345677", options), { status: "failed", reason: "delivery_uncertain" });
      f.setFail(false);
      assert.deepEqual(await publishPrivatePaymentTest(enabled, "123456789012345677", options), { status: "failed", reason: "already_sent_or_unconfirmed" });
      assert.equal(f.bodies.length, 1);
    } finally { f.sql.close(); }
  }
  for (const older of ["store", "subscription"] as const) {
    const f = fixture();
    try {
      const storeTime = older === "store" ? "2027-01-01T12:00:00.000Z" : "2027-01-01T12:02:00.000Z";
      const invoiceTime = older === "subscription" ? "2027-01-01T12:00:00.000Z" : "2027-01-01T12:02:00.000Z";
      f.sql.prepare("INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled')").run();
      f.sql.prepare("INSERT INTO store_commerce_receipts VALUES ('store_receipt_fair', 'DZN-R-FAIR', 'order', 200, 'gbp', ?, 'issued')").run(storeTime);
      f.sql.prepare("INSERT INTO billing_webhook_receipts VALUES ('evt_fair','cus_fixture','sub_fixture',?,'live','applied','invoice.paid')").run(invoiceTime);
      const options = { now, request: f.request, stripeEvent: async (id: string) => f.invoice(id) };
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, options), { status: "sent", kind: older });
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, options), { status: "sent", kind: older === "store" ? "subscription" : "store" });
      assert.equal(f.bodies.length, 2);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled');
        INSERT INTO store_commerce_receipts VALUES ('store_receipt_123', 'DZN-R-123', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued');`);
      assert.equal((await publishPrivatePaymentNotice({ ...f.env, DZN_PRIVATE_PAYMENT_NOTICES_ENABLED: undefined }, { now, request: f.request })).status, "no_op");
      f.setOpen(true);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "failed", reason: "private_channel_not_verified" });
      f.setOpen(false); f.setWrongBot(true);
      assert.equal((await publishPrivatePaymentNotice(f.env, { now, request: f.request })).status, "failed");
      f.setWrongBot(false); f.setBotAdmin(true);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "failed", reason: "private_channel_not_verified" });
      f.setBotAdmin(false); f.setLegacyAdmin(true);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "failed", reason: "private_channel_not_verified" });
      f.setLegacyAdmin(false); f.setLegacyView(true);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "failed", reason: "private_channel_not_verified" });
      f.setLegacyView(false); f.setHistoryAllowed(true);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "failed", reason: "private_channel_not_verified" });
      f.setHistoryAllowed(false);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "sent", kind: "store" });
      assert.equal((await publishPrivatePaymentNotice(f.env, { now, request: f.request })).status, "no_op");
      assert.equal(f.bodies.length, 1);
      assert.match(f.bodies[0], /DZN-ORDER-123/);
      assert.match(f.bodies[0], /The Undertow/);
      assert.match(f.bodies[0], /123456789012345677/);
      assert.doesNotMatch(f.bodies[0], /DZN-R-123/);
      assert.doesNotMatch(f.bodies[0], /customer|card|payment_method/i);
      assert.deepEqual(JSON.parse(f.bodies[0]).allowed_mentions, { parse: [] });
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO billing_webhook_receipts VALUES
        ('evt_one','cus_fixture','sub_fixture','2027-01-01T12:00:00.000Z','live','applied','invoice.paid'),
        ('evt_two','cus_fixture','sub_fixture','2027-01-01T12:01:00.000Z','live','applied','invoice.payment_succeeded');`);
      const getEvent = async (id: string) => ({ ...f.invoice(id), type: id === "evt_two" ? "invoice.payment_succeeded" : "invoice.paid" });
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request, stripeEvent: getEvent }), { status: "sent", kind: "subscription" });
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request, stripeEvent: getEvent }), { status: "no_op", reason: "already_handled" });
      assert.equal(f.bodies.length, 1);
      assert.match(f.bodies[0], /DZN Pro subscription/);
      assert.match(f.bodies[0], /123456789012345677/);
      assert.doesNotMatch(f.bodies[0], /never-share|customer_email|payment_method/);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO billing_webhook_receipts VALUES
        ('evt_premium','cus_fixture','sub_fixture','2027-01-01T12:00:00.000Z','live','applied','invoice.paid');`);
      const premium = f.invoice("evt_premium");
      premium.data.object.lines.data[0].price.id = "price_premium_fixture";
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request, stripeEvent: async () => premium }),
        { status: "sent", kind: "subscription" });
      assert.equal(f.bodies.length, 1);
      assert.match(f.bodies[0], /DZN Premium subscription/);
      assert.doesNotMatch(f.bodies[0], /never-share|customer_email|payment_method/);
      assert.deepEqual(JSON.parse(f.bodies[0]).allowed_mentions, { parse: [] });
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO billing_webhook_receipts VALUES
        ('evt_ambiguous','cus_fixture','sub_fixture','2027-01-01T12:00:00.000Z','live','applied','invoice.paid');`);
      const ambiguous = f.invoice("evt_ambiguous");
      ambiguous.data.object.lines.data.push({ price: { id: "price_premium_fixture" } });
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request, stripeEvent: async () => ambiguous }),
        { status: "sent", kind: "subscription" });
      assert.match(f.bodies[0], /DZN subscription \(plan unavailable\)/);
      assert.doesNotMatch(f.bodies[0], /DZN (Pro|Premium) subscription/);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO billing_webhook_receipts VALUES
        ('evt_zero','cus_fixture','sub_fixture','2027-01-01T12:00:00.000Z','live','applied','invoice.paid');`);
      const zero = f.invoice("evt_zero"); zero.data.object.amount_paid = 0;
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request, stripeEvent: async () => zero }), { status: "no_op", reason: "no_payment_taken" });
      assert.equal((await publishPrivatePaymentNotice(f.env, { now, request: f.request, stripeEvent: async () => zero })).status, "no_op");
      assert.equal(f.bodies.length, 0);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO billing_webhook_receipts VALUES
        ('evt_wrong','cus_fixture','sub_fixture','2027-01-01T12:00:00.000Z','live','applied','invoice.paid');`);
      for (const change of ["customer", "subscription", "type", "mode"] as const) {
        const event = f.invoice("evt_wrong");
        if (change === "customer") event.data.object.customer = "cus_other";
        if (change === "subscription") event.data.object.subscription = "sub_other";
        if (change === "type") event.type = "invoice.payment_succeeded";
        if (change === "mode") event.livemode = false;
        assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request, stripeEvent: async () => event }),
          { status: "failed", reason: "unverified_invoice" });
      }
      assert.equal(f.bodies.length, 0);
      assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM discord_announcement_posts").get().count, 0);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled');
        INSERT INTO store_commerce_receipts VALUES ('store_receipt_456', 'DZN-R-456', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued');`);
      f.setFail(true);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "failed", reason: "delivery_uncertain" });
      f.setFail(false);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }),
        { status: "failed", reason: "previous_delivery_unconfirmed" });
      assert.equal(f.bodies.length, 1);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled');
        INSERT INTO store_commerce_receipts VALUES
          ('store_receipt_first', 'DZN-R-FIRST', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued'),
          ('store_receipt_later', 'DZN-R-LATER', 'order', 200, 'gbp', '2027-01-01T12:01:00.000Z', 'issued');`);
      f.setFail(true);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }),
        { status: "failed", reason: "delivery_uncertain" });
      f.setFail(false);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }),
        { status: "failed", reason: "previous_delivery_unconfirmed" });
      assert.equal(f.bodies.length, 1);
      assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM discord_announcement_posts WHERE event_type = 'private_payment_notice'").get().count, 1);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO billing_webhook_receipts VALUES
        ('evt_parallel','cus_fixture','sub_fixture','2027-01-01T12:00:00.000Z','live','applied','invoice.paid');`);
      let inserted = false;
      const request: typeof fetch = async (input, init) => {
        if (!inserted) {
          inserted = true;
          f.sql.prepare(`INSERT INTO discord_announcement_posts (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
            VALUES ('other', 'private_payment_notice', ?, 'other', 'claimed', ?, ?)`).run(channel, now.toISOString(), now.toISOString());
        }
        return f.request(input, init);
      };
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request, stripeEvent: async () => f.invoice("evt_parallel") }),
        { status: "failed", reason: "payment_record_changed" });
      assert.equal(f.bodies.length, 0);
      assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM discord_announcement_posts WHERE event_type = 'private_payment_notice'").get().count, 1);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled');
        INSERT INTO store_commerce_receipts VALUES ('store_receipt_parallel', 'DZN-R-PARALLEL', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued');`);
      let inserted = false;
      const request: typeof fetch = async (input, init) => {
        if (!inserted) {
          inserted = true;
          f.sql.prepare(`INSERT INTO discord_announcement_posts (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
            VALUES ('other', 'private_payment_notice', ?, 'other', 'claimed', ?, ?)`).run(channel, now.toISOString(), now.toISOString());
        }
        return f.request(input, init);
      };
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request }),
        { status: "failed", reason: "payment_record_changed" });
      assert.equal(f.bodies.length, 0);
      assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM discord_announcement_posts WHERE event_type = 'private_payment_notice'").get().count, 1);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled');
        INSERT INTO store_commerce_receipts VALUES ('store_receipt_race', 'DZN-R-RACE', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued');`);
      let changed = false;
      const request: typeof fetch = async (input, init) => {
        if (!changed) { changed = true; f.sql.exec("UPDATE store_commerce_receipts SET status = 'refunded'"); }
        return f.request(input, init);
      };
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request }),
        { status: "failed", reason: "payment_record_changed" });
      assert.equal(f.bodies.length, 0);
      assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM discord_announcement_posts").get().count, 0);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status, total_amount_minor, currency)
        VALUES ('order', 'live', 1, 'fulfilled', 201, 'gbp');
        INSERT INTO store_commerce_receipts VALUES ('store_receipt_mismatch', 'DZN-R-MISMATCH', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued');`);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }),
        { status: "failed", reason: "store_receipt_order_mismatch" });
      f.sql.exec("UPDATE store_commerce_orders SET total_amount_minor = 200, currency = 'usd'");
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }),
        { status: "failed", reason: "store_receipt_order_mismatch" });
      assert.equal(f.bodies.length, 0);
      assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM discord_announcement_posts").get().count, 0);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled');
        INSERT INTO store_commerce_receipts VALUES ('store_receipt_noidentity', 'DZN-R-NOIDENTITY', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued');
        DELETE FROM users;`);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "failed", reason: "invalid_payment" });
      assert.equal(f.bodies.length, 0);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled');
        INSERT INTO store_commerce_receipts VALUES ('store_receipt_noitem', 'DZN-R-NOITEM', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued');
        DELETE FROM store_commerce_order_items;`);
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request: f.request }), { status: "failed", reason: "invalid_payment" });
      assert.equal(f.bodies.length, 0);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO store_commerce_orders (id, stripe_mode, livemode, status) VALUES ('order', 'live', 1, 'fulfilled');
        INSERT INTO store_commerce_receipts VALUES ('store_receipt_totalrace', 'DZN-R-TOTAL', 'order', 200, 'gbp', '2027-01-01T12:00:00.000Z', 'issued');`);
      let changed = false;
      const request: typeof fetch = async (input, init) => {
        if (!changed) { changed = true; f.sql.exec("UPDATE store_commerce_orders SET total_amount_minor = 201"); }
        return f.request(input, init);
      };
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request }),
        { status: "failed", reason: "payment_record_changed" });
      assert.equal(f.bodies.length, 0);
    } finally { f.sql.close(); }
  }
  {
    const f = fixture();
    try {
      f.sql.exec(`INSERT INTO billing_webhook_receipts VALUES
        ('evt_race','cus_fixture','sub_fixture','2027-01-01T12:00:00.000Z','live','applied','invoice.paid');`);
      let changed = false;
      const request: typeof fetch = async (input, init) => {
        if (!changed) { changed = true; f.sql.exec("UPDATE billing_webhook_receipts SET outcome = 'superseded'"); }
        return f.request(input, init);
      };
      assert.deepEqual(await publishPrivatePaymentNotice(f.env, { now, request, stripeEvent: async () => f.invoice('evt_race') }),
        { status: "failed", reason: "payment_record_changed" });
      assert.equal(f.bodies.length, 0);
      assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM discord_announcement_posts").get().count, 0);
    } finally { f.sql.close(); }
  }
  console.log("Private payment notices: local SQLite and simulated Discord/Stripe only; no real payment or Discord delivery.");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
