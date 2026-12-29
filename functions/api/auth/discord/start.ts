import { createSession, ensureMockUser, getSessionUser, SESSION_COOKIE } from "../../../_lib/db";
import { xboxRental, xboxReturn } from "../../../_lib/fair-xbox";
import { consoleReturn } from "../../../_lib/fair-binding";
import { buildDiscordAuthorizeUrl } from "../../../_lib/discord";
import { methodNotAllowed, redirect, setCookie } from "../../../_lib/http";
import { isMockAuth } from "../../../_lib/mock";
import { createOAuthState, OAUTH_RETURN_COOKIE, OAUTH_STATE_COOKIE, safeReturnTo } from "../../../_lib/oauth";
import type { PagesFunction } from "../../../_lib/types";

export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "GET") {
    return methodNotAllowed();
  }

  const url = new URL(request.url);
  const returnTo = safeReturnTo(url.searchParams.get("returnTo"));

  if (isMockAuth(env.MOCK_AUTH)) {
    const { userId } = await ensureMockUser(env);
    const session = await createSession(env, userId);
    return redirect(returnTo, {
      "set-cookie": setCookie(SESSION_COOKIE, session.token, { maxAge: session.maxAge }),
    });
  }

  if (returnTo === xboxReturn) {
    const current = await getSessionUser(env,request);
    if (!current || !await xboxRental(env,current).catch(()=>null)) return redirect("/player/fair-play?result=pilot");
  }
  const state = createOAuthState();
  let destination: URL;

  try {
    destination = new URL(buildDiscordAuthorizeUrl(env, state, returnTo === consoleReturn || returnTo === xboxReturn));
  } catch {
    return redirect("/login?error=discord_authorize");
  }

  if (destination.origin !== "https://discord.com" || destination.pathname !== "/oauth2/authorize") {
    return redirect("/login?error=discord_authorize");
  }

  const headers = new Headers();
  headers.append("set-cookie", setCookie(OAUTH_STATE_COOKIE, state, {
    maxAge: 60 * 10,
    httpOnly: true,
    path: "/api/auth/discord/callback",
    sameSite: "Lax",
  }));
  // This optional navigation hint stays on DZN. It never changes Discord scopes.
  const serverId = url.searchParams.get("serverId");
  // Only a public server reference can accompany a Game Stats check.
  const gameServer = url.searchParams.get("gameServer");
  const returnPath = returnTo === consoleReturn && gameServer && /^[a-zA-Z0-9_-]{1,96}$/.test(gameServer)
    ? consoleReturn + "&gameServer=" + gameServer
    : returnTo === consoleReturn && serverId && /^[A-Za-z0-9_-]{1,96}$/.test(serverId)
    ? consoleReturn + "&serverId=" + serverId : returnTo;
  headers.append("set-cookie", setCookie(OAUTH_RETURN_COOKIE, returnPath, {
    maxAge: 60 * 10,
    httpOnly: true,
    path: "/api/auth/discord/callback",
    sameSite: "Lax",
  }));

  return redirect(destination.toString(), headers);
};
