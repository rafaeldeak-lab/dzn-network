import { getDiscordPublishingContextForLinkedServer, isActiveSubscriptionStatus } from "../../../../_lib/automation";
import { getSessionUser, requireDb } from "../../../../_lib/db";
import { dispatchDiscordPostsForGuild } from "../../../../_lib/discord-posting";
import { json, methodNotAllowed } from "../../../../_lib/http";
import { isMockAuth } from "../../../../_lib/mock";
import type { Env, PagesFunction, SessionUser } from "../../../../_lib/types";

export const onRequest: PagesFunction = async ({ request, env, params }) => {
  const user = await resolveUser(env, request);
  if (!user) return json({ error: "Unauthorized" }, { status: 401 });

  const linkedServerId = sanitizeLinkedServerId(params.serverId);
  if (!linkedServerId) return json({ error: "Invalid server id" }, { status: 400 });

  const access = await requireOwnedServer(env, user.id, linkedServerId);
  if (!access) return json({ error: "Server not found" }, { status: 404 });

  if (request.method !== "POST") return methodNotAllowed();

  const context = await getDiscordPublishingContextForLinkedServer(env, linkedServerId);
  if (!context) return json({ error: "Automation is not ready for this server yet." }, { status: 409 });
  if (!context.discordPublishingEligible || !isActiveSubscriptionStatus(context.subscriptionStatus)) {
    return json({ error: "Active DZN Pro access is required to run Discord auto-post dispatch." }, { status: 403 });
  }

  const result = await dispatchDiscordPostsForGuild(env, context.guildId, {
    maxJobs: 25,
    force: false,
  });

  return json(result);
};

async function requireOwnedServer(env: Env, userId: string, linkedServerId: string) {
  return requireDb(env)
    .prepare("SELECT id FROM linked_servers WHERE id = ? AND user_id = ? LIMIT 1")
    .bind(linkedServerId, userId)
    .first<{ id: string }>();
}

async function resolveUser(env: Env, request: Request): Promise<SessionUser | null> {
  const user = await getSessionUser(env, request);
  if (user || !isMockAuth(env.MOCK_AUTH)) return user;
  return {
    id: "mock-user",
    discord_id: "mock-discord-user",
    username: "RafaelDeak",
    avatar: null,
  };
}

function sanitizeLinkedServerId(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9-]{8,80}$/.test(value) ? value : null;
}
