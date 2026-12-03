import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createOwnerSupportPeopleHandler, onRequestGet } from "../functions/api/owner/support-people";
import { json } from "../functions/_lib/http";
import { normalizeOwnerPeopleQuery, recordOwnerPeopleSearch, searchOwnerSupportPeople } from "../functions/_lib/owner-support-people";
import { authorizePlatformOwnerUser } from "../functions/_lib/platform-owner";
import type { Env, PagesContext, SessionUser } from "../functions/_lib/types";

type Scalar = string | number | null;
type Row = Record<string, Scalar>;
type SQLite = {
  exec(sql: string): void;
  prepare(sql: string): { run(...params: Scalar[]): { changes: number }; all(...params: Scalar[]): Row[] };
  close(): void;
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (filename: string) => SQLite };

async function run() {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, discord_id TEXT NOT NULL UNIQUE, username TEXT, email TEXT);
      CREATE TABLE linked_servers (id TEXT PRIMARY KEY, user_id TEXT, status TEXT, merged_into_server_id TEXT, verified_server INTEGER);
      INSERT INTO users VALUES ('u1','123456789012345671','Test.Account','hidden@example.test'),
        ('u2','123456789012345672','AnotherUser','hidden2@example.test'), ('u3','123456789012345673','NoDraft','hidden3@example.test'),
        ('u4','123456789012345674','DraftOnly','hidden4@example.test');
      INSERT INTO linked_servers VALUES ('srv-live', 'u2', 'live', NULL, 1), ('srv-deleted', 'u2', 'deleted', NULL, 1),
        ('srv-merged', 'u2', 'merged', 'srv-live', 1), ('srv-pending', 'u1', 'pending', NULL, 0);`);
    sqlite.exec(readFileSync("migrations/0074_onboarding_drafts.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0055_discord_control_phase_2a.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0012_billing_plans_and_advertising.sql", "utf8"));
    sqlite.exec(readFileSync("migrations/0067_billing_webhook_reconciliation.sql", "utf8"));
    const billing = sqlite.prepare("INSERT INTO owner_billing_accounts (id,discord_user_id,stripe_customer_id,stripe_subscription_id,plan_key,plan_status,created_at,updated_at) VALUES (?,?,?,?,?,?,'2026-12-01','2026-12-01')");
    billing.run("acct-draft", "123456789012345674", "cus_private_A", "sub_private_A", "starter", "past_due");
    billing.run("acct-linked", "123456789012345672", null, null, "free", "free");
    billing.run("acct-pending", "123456789012345671", "cus_private_B", null, "pro", "trialing");
    const insertNotice = sqlite.prepare("INSERT INTO billing_webhook_receipts VALUES (?,?,?,'private_hash',?,?,?,?,?,1)");
    const addNotice = (event: string, type: string, at: string, opts: { mode?: string; customer?: string; subscription?: string; discord?: string; outcome?: string } = {}) =>
      insertNotice.run(opts.mode ?? "live", event, type, opts.customer ?? "cus_private_A", opts.subscription ?? "sub_private_A", opts.discord ?? "123456789012345674", opts.outcome ?? "applied", at);
    addNotice("evt_private_paid", "invoice.paid", "2026-12-02T18:35:00.001Z");
    addNotice("evt_private_failed", "invoice.payment_failed", "2026-12-02T18:35:00.002Z");
    addNotice("evt_private_test", "invoice.paid", "2026-12-03T18:35:00.003Z", { mode: "test" });
    addNotice("evt_private_old", "invoice.paid", "2026-12-03T18:35:00.004Z", { subscription: "sub_private_other" });
    addNotice("evt_private_othercustomer", "invoice.paid", "2026-12-03T18:35:00.005Z", { customer: "cus_private_other" });
    addNotice("evt_private_otherowner", "invoice.paid", "2026-12-03T18:35:00.005Z", { discord: "123456789012345673" });
    addNotice("evt_private_superseded", "invoice.paid", "2026-12-03T18:35:00.006Z", { outcome: "superseded" });
    addNotice("evt_private_checkout", "checkout.session.completed", "2026-12-03T18:35:00.007Z");
    sqlite.prepare("INSERT INTO onboarding_drafts (user_id,current_step,completion_percent,public_rules,updated_at) VALUES (?, ?, ?, ?, ?)")
      .run("u1", 2, 34, "PRIVATE FREE TEXT", "2026-12-03T20:30:00Z");
    sqlite.prepare("INSERT INTO onboarding_drafts (user_id,current_step,completion_percent) VALUES (?, ?, ?)").run("u4", 1, 15);
    const db = { prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      return { bind(...params: Scalar[]) {
        return {
          async all() { return { success: true, results: statement.all(...params) }; },
          async run() { return { success: true, meta: { changes: Number(statement.run(...params).changes) } }; },
        };
      } };
    } };
    const owner = { id: "owner-internal", discord_id: "123456789012345677", username: "test-owner", avatar: null } as SessionUser;
    const other = { ...owner, id: "not-owner", discord_id: "123456789012345678" };
    const env = { DB: db, DZN_PLATFORM_OWNER_DISCORD_IDS: owner.discord_id } as unknown as Env;
    const ctx = (request: Request): PagesContext => ({
      env, request, params: {}, additionalContext: null, waitUntil: () => undefined,
      next: async () => new Response(null, { status: 404 }), data: {},
    } as PagesContext);
    const handler = createOwnerSupportPeopleHandler({
      authorize: async (targetEnv, request) => {
        const session = request.headers.get("x-fixture-session") === "owner" ? owner : request.headers.get("x-fixture-session") === "other" ? other : null;
        const auth = authorizePlatformOwnerUser(targetEnv, session);
        return auth.ok ? auth : { ok: false, response: json({ ok: false }, { status: auth.status }) };
      },
      lookup: searchOwnerSupportPeople,
      audit: recordOwnerPeopleSearch,
    });
    const origin = "https://example.test";
    const request = (body: string, session = "owner", requestOrigin = origin, contentType = "application/json", suffix = "") =>
      new Request(`${origin}/api/owner/support-people${suffix}`, { method: "POST",
        headers: { origin: requestOrigin, "content-type": contentType, "x-fixture-session": session }, body });
    const lookup = (query: string) => handler(ctx(request(JSON.stringify({ query }))));
    const auditRows = () => sqlite.prepare("SELECT actor_user_id, actor_discord_id, action, target_slot, before_json, after_json, request_id, reason FROM discord_owner_audit_log").all().map(row => ({ ...row }));

    assert.equal((await handler(ctx(request('{"query":"Test.Account"}', "")))).status, 401);
    assert.equal((await handler(ctx(request('{"query":"Test.Account"}', "other")))).status, 403);
    assert.equal((await handler(ctx(request('{"query":"Test.Account"}', "owner", "https://outside.test")))).status, 403);
    assert.equal((await handler(ctx(request('{"query":"Test.Account"}', "owner", origin, "text/plain")))).status, 415);
    assert.equal((await handler(ctx(request('{"query":"Test.Account"}', "owner", origin, "application/json", "?query=Test.Account")))).status, 403);
    assert.equal(onRequestGet().status, 405);
    for (const invalid of ["Te", "*", "t%_", "' OR 1=1", "x".repeat(300)]) assert.equal((await lookup(invalid)).status, 400);
    assert.equal(normalizeOwnerPeopleQuery("a_b")?.value, "a_b");
    assert.deepEqual(auditRows(), []);

    const exact = await lookup("  @tESt.accOUnT ");
    assert.equal(exact.status, 200);
    assert.match(exact.headers.get("cache-control") ?? "", /no-store/);
    const body = await exact.text();
    assert.doesNotMatch(body, /hidden@example|PRIVATE FREE TEXT|u1|srv-live|123456789012345671/);
    assert.deepEqual(JSON.parse(body), { ok: true, people: [{
      discordIdMasked: "1234...5671", username: "Test.Account", setupState: "setup_incomplete",
      linkedServerCount: 1, verifiedServerCount: 0, onboardingStep: 2, completionPercent: 34, lastSetupAt: "2026-12-03T20:30:00Z",
      billing: { accountState: "recorded", planKey: "pro", accessStatus: "trialing", paymentEvidence: { status: "unavailable", recordedAt: null } },
    }], truncated: false });
    assert.deepEqual(auditRows(), [{ actor_user_id: "owner-internal", actor_discord_id: null,
      action: "support_people_searched", target_slot: null, before_json: null, after_json: null, request_id: null, reason: null }]);

    const linked = await (await lookup("123456789012345672")).json();
    assert.equal(linked.people[0].setupState, "linked");
    assert.equal(linked.people[0].linkedServerCount, 1);
    assert.equal(linked.people[0].verifiedServerCount, 1);
    assert.deepEqual(linked.people[0].billing, { accountState: "recorded", planKey: "free", accessStatus: "free",
      paymentEvidence: { status: "no_receipt", recordedAt: null } });
    const noBilling = (await (await lookup("NoDraft")).json()).people[0];
    assert.equal(noBilling.setupState, "not_linked");
    assert.deepEqual(noBilling.billing, { accountState: "not_found", planKey: null, accessStatus: null,
      paymentEvidence: { status: "no_receipt", recordedAt: null } });
    const draftResponse = await (await lookup("DraftOnly")).text();
    assert.doesNotMatch(draftResponse, /cus_private|sub_private|evt_private|private_hash|stripe_|invoice_amount/);
    const abandoned = JSON.parse(draftResponse).people[0];
    assert.equal(abandoned.setupState, "setup_incomplete");
    assert.equal(abandoned.linkedServerCount, 0);
    assert.deepEqual(abandoned.billing, { accountState: "recorded", planKey: "starter", accessStatus: "past_due",
      paymentEvidence: { status: "payment_failure_recorded", recordedAt: "2026-12-02T18:35:00.002Z" } });
    addNotice("evt_private_newpaid", "invoice.payment_succeeded", "2026-12-04T18:35:00.003Z");
    assert.deepEqual((await (await lookup("DraftOnly")).json()).people[0].billing.paymentEvidence,
      { status: "invoice_recorded", recordedAt: "2026-12-04T18:35:00.003Z" });
    addNotice("evt_private_tie", "invoice.payment_failed", "2026-12-04T18:35:00.003Z");
    assert.deepEqual((await (await lookup("DraftOnly")).json()).people[0].billing.paymentEvidence,
      { status: "unavailable", recordedAt: null });
    assert.deepEqual(await (await lookup("Test")).json(), { ok: true, people: [], truncated: false });
    for (let i = 1; i < 14; i++) sqlite.prepare("INSERT INTO users VALUES (?, ?, 'Duplicate', NULL)").run(`dup-${i}`, `2234567890123456${String(i).padStart(2, "0")}`);
    const limited = await (await lookup("duplicate")).json();
    assert.equal(limited.people.length, 10);
    assert.equal(limited.truncated, true);

    assert.doesNotMatch(JSON.stringify(auditRows()), /cus_private|sub_private|evt_private|DraftOnly|123456789012345674/);
    sqlite.exec("DROP TABLE billing_webhook_receipts;");
    assert.deepEqual((await (await lookup("DraftOnly")).json()).people[0].billing,
      { accountState: "recorded", planKey: "starter", accessStatus: "past_due", paymentEvidence: { status: "unavailable", recordedAt: null } });
    sqlite.exec("DROP TABLE owner_billing_accounts;");
    assert.deepEqual((await (await lookup("DraftOnly")).json()).people[0].billing,
      { accountState: "unavailable", planKey: null, accessStatus: null, paymentEvidence: { status: "unavailable", recordedAt: null } });
    sqlite.exec("DROP TABLE discord_owner_audit_log;");
    const inaccessible = await lookup("Test.Account");
    assert.equal(inaccessible.status, 503);
    assert.deepEqual(await inaccessible.json(), { ok: false, error: "support_lookup_unavailable" });
  } finally { sqlite.close(); }
}

run().then(() => console.log("Owner people lookup authorization, privacy, audit, bounds and setup fixtures passed."));
