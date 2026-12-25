import assert from "node:assert/strict";
import { createWebhookFixture } from "./fixtures/billing-webhook";
import { createSession } from "../functions/_lib/db";
import { onRequest } from "../functions/api/billing/plan-schedule";
import { countdown } from "../lib/billing/plan-schedule";

async function main() {
  const { db, env } = await createWebhookFixture();
  const realFetch = globalThis.fetch;
  const trial = Math.floor(Date.now() / 1000) + 31000;
  const end = trial + 2600000;
  db.sqlite.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT, session_token_hash TEXT, expires_at TEXT, created_at TEXT);
    ALTER TABLE users ADD COLUMN username TEXT;
    ALTER TABLE users ADD COLUMN avatar TEXT;
    INSERT INTO owner_billing_accounts
      (id, discord_user_id, stripe_customer_id, stripe_subscription_id, plan_key, plan_status, created_at, updated_at)
      VALUES ('owner','discord-owner','cus_owner','sub_owner','starter','trialing',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
  `);
  const owner = await createSession(env, "user-owner");
  const other = await createSession(env, "user-other");
  const account = { id:"sub_owner", customer:"cus_owner", metadata:{ discord_user_id:"discord-owner" }, livemode:false,
    status:"trialing", current_period_end:end, trial_end:trial, cancel_at_period_end:false,
    items:{ data:[{ price:{ id:"price_starter_fixture" } }] } };
  let provider: Record<string, unknown> = account;
  const calls: string[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.method, "GET");
    assert.equal(String(url), "https://api.stripe.com/v1/subscriptions/sub_owner");
    return Response.json(provider);
  };
  db.allWrites = [];
  async function read(token: string, code = 200, method = "GET", host = "local.test") {
    const request = new Request("https://" + host + "/api/billing/plan-schedule?subscription=sub_other&discord_id=discord-other", {
      method, headers: { cookie: "dzn_session=" + token },
    });
    const response = await onRequest({ env, request, params:{}, data:{}, waitUntil() {}, next:async () => new Response(null) });
    assert.equal(response.status, code);
    if (code === 405) return;
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(response.headers.get("Vary"), "Cookie");
    const body = await response.text();
    assert.doesNotMatch(body, /cus_owner|sub_owner|price_|discord-owner|customer|subscription_id|sk_test/);
    return JSON.parse(body).schedule;
  }
  const iso = (at: number) => new Date(at * 1000).toISOString();
  try {
    await read("", 401);
    await read(owner.token, 405, "POST");
    await read(owner.token, 503, "GET", "dayz-network.com");
    assert.equal(await read(other.token), null);
    assert.equal(calls.length, 0);
    assert.deepEqual(await read(owner.token), { plan:"starter", state:"trial", at:iso(trial) });
    const pro = { ...account, status:"active", trial_end:null, current_period_end:undefined,
      items:{ data:[{ price:{ id:"price_pro_fixture" }, current_period_end:end }] } };
    provider = pro;
    assert.deepEqual(await read(owner.token), { plan:"pro", state:"renewal", at:iso(end) });
    env.STRIPE_PRICE_PREMIUM = "price_older";
    env.STRIPE_PRICE_NETWORK = "price_network";
    for (const id of ["price_older", "price_network", "price_legacy_fixture"]) {
      provider = { ...pro, items: { data:[{ price:{ id }, current_period_end:end }] } };
      assert.deepEqual(await read(owner.token), { plan:"pro", legacy:true, state:"renewal", at:iso(end) });
    }
    provider = { ...pro, cancel_at_period_end:true };
    assert.deepEqual(await read(owner.token), { plan:"pro", state:"ending", at:iso(end) });
    provider = { ...account, cancel_at:trial };
    assert.deepEqual(await read(owner.token), { plan:"starter", state:"ending", at:iso(trial) });
    provider = { ...pro, cancel_at:end + 100000 };
    assert.deepEqual(await read(owner.token), { plan:"pro", state:"renewal", at:iso(end), endsLater:iso(end + 100000) });
    provider = { ...account, trial_end:null };
    assert.deepEqual(await read(owner.token), { plan:"starter", state:"trial", at:null });
    provider = { ...account, pause_collection:{ behavior:"void" } };
    assert.equal((await read(owner.token)).state, "attention");
    provider = { ...account, status:"past_due" };
    assert.equal((await read(owner.token)).state, "attention");
    provider = { ...account, status:"canceled" };
    assert.equal((await read(owner.token)).state, "ended");
    for (const mismatch of [{ id:"sub_other" }, { customer:"cus_other" }, { metadata:{ discord_user_id:"discord-other" } },
      { livemode:true }, { items:{ data:[] } }, { items:{ data:[{ price:{ id:"price_unrecognised" } }] } }]) {
      provider = { ...account, ...mismatch };
      await read(owner.token, 503);
    }
    assert.equal(db.allWrites.length, 0);
    db.sqlite.exec(`INSERT INTO owner_billing_accounts
      (id, discord_user_id, stripe_customer_id, stripe_subscription_id, plan_key, plan_status, created_at, updated_at)
      VALUES ('other','discord-other','cus_owner','sub_other','starter','trialing',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`);
    const before = calls.length;
    await read(owner.token, 503);
    assert.equal(calls.length, before);
    assert.deepEqual(countdown(90061), ["01","01","01","01"]);
    assert.deepEqual(countdown(-1), ["00","00","00","00"]);
    console.log("Plan schedule passed with isolated owner sessions, simulated Stripe dates and no billing writes.");
  } finally {
    globalThis.fetch = realFetch;
    db.sqlite.close();
  }
}

void main();
