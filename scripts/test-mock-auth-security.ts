import assert from "node:assert/strict";
import { isMockAuth } from "../functions/_lib/mock";
import { requireServerOwnerOrDznAdmin } from "../functions/_lib/public-cache";
import { onRequest as mockStart } from "../functions/api/auth/mock/start";
import type { Env, PagesContext, SessionUser } from "../functions/_lib/types";

async function main() {
  const user = { id: "visitor", discord_id: "other", username: "visitor", avatar: null } as SessionUser;
  const server = { id: "server", user_id: "owner", guild_id: null };
  const db = { prepare: () => ({ bind: () => ({ first: async () => server }) }) };
  for (const setting of [undefined, "", "false", "1", "TRUE"]) {
    const env = { DB: db, MOCK_AUTH: setting } as unknown as Env;
    assert.equal(isMockAuth(setting), false);
    assert.equal((await requireServerOwnerOrDznAdmin(env, user, server.id)).allowed, false);
    const context = { request: new Request("https://dzn.test/api/auth/mock/start"), env, params: {}, data: {},
      next: async () => new Response(), waitUntil() {} } as PagesContext;
    const response = await mockStart(context);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/login?error=mock_disabled");
    assert.equal(response.headers.has("set-cookie"), false);
  }
  const owner = { ...user, id: "owner" };
  assert.equal((await requireServerOwnerOrDznAdmin({ DB: db } as unknown as Env, owner, server.id)).allowed, true);
  console.log("Disabled mock mode and server-owner authorization checks passed.");
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
