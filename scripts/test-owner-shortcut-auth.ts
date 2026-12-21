import assert from "node:assert/strict";

import { onRequest } from "../functions/api/auth/me";
import type { Env, PagesContext, SessionUser } from "../functions/_lib/types";

const creator = "123456789012345678";
const otherOwner = "234567890123456789";
const member = "345678901234567890";

async function check(discordId: string | null, creatorSetting: unknown, owners: string) {
  const user: SessionUser | null = discordId ? { id: "test-user", discord_id: discordId, username: "Test", avatar: null } : null;
  const env = {
    DZN_PLATFORM_CREATOR_DISCORD_ID: creatorSetting,
    DZN_PLATFORM_OWNER_DISCORD_IDS: owners,
    SESSION_SECRET: "local-test-only",
    DB: {
      prepare(sql: string) {
        return {
          bind() {
            return {
              first: async () => sql.includes("FROM sessions") ? user : null,
              all: async () => ({ results: [] }),
            };
          },
        };
      },
    },
  } as unknown as Env;
  const request = new Request("https://dzn.test/api/auth/me", {
    headers: discordId ? { cookie: "dzn_session=local-test" } : {},
  });
  const response = await onRequest({ request, env, params: {}, data: {}, waitUntil() {}, next: async () => new Response() } as PagesContext);
  const body = await response.json() as { authenticated: boolean; navigation?: { can_open_owner_console?: boolean } };
  return { status: response.status, body };
}

async function run() {
  const owners = `${creator},${otherOwner}`;
  assert.equal((await check(creator, creator, owners)).body.navigation?.can_open_owner_console, true);
  assert.equal((await check(otherOwner, creator, owners)).body.navigation?.can_open_owner_console, false);
  assert.equal((await check(member, creator, owners)).body.navigation?.can_open_owner_console, false);
  assert.equal((await check(creator, creator, otherOwner)).body.navigation?.can_open_owner_console, false);
  assert.equal((await check(creator, undefined, owners)).body.navigation?.can_open_owner_console, false);
  assert.equal((await check(creator, ` ${creator}`, owners)).body.navigation?.can_open_owner_console, false);
  const anonymous = await check(null, creator, owners);
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.authenticated, false);
  assert.equal(anonymous.body.navigation, undefined);
  console.log("Owner shortcut authorization tests passed.");
}

void run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
