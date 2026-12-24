import { getSessionUser } from "./_lib/db";
import { redirect } from "./_lib/http";
import { requirePlatformOwner } from "./_lib/platform-owner";
import { mainSignInPath } from "./_lib/player-main-account";
import type { PagesFunction } from "./_lib/types";

const protectedAppPagePrefixes = [
  "/dashboard",
  "/dzn-pulse",
  "/events",
  "/owner",
  "/player",
  "/seasons",
  "/setup",
  "/test",
];

const legacyPageRedirects: Record<string, string> = {
  "/player-hub": "/player",
};

export const onRequest: PagesFunction = async ({ request, env, next }) => {
  const url = new URL(request.url);
  if (isManagedPagesPreviewHost(url.hostname)) {
    return new Response("Not found", {
      status: 404,
      headers: { "cache-control": "no-store" },
    });
  }
  const legacyRedirectPath = legacyPageRedirects[url.pathname];
  if (legacyRedirectPath && isPageNavigationMethod(request.method)) {
    const target = new URL(legacyRedirectPath, url.origin);
    target.search = url.search;
    return redirect(`${target.pathname}${target.search}`);
  }
  // Static export also emits .html/.txt and nested RSC artifacts. Apply the
  // same owner check to those aliases so they cannot bypass the page function.
  if (isAutopilotOwnerPath(url.pathname) && isPageNavigationMethod(request.method)) {
    try {
      const auth = await requirePlatformOwner(env, request, { mode: "page" });
      if (!auth.ok) return auth.response;
      const response = await next();
      const headers = new Headers(response.headers);
      headers.set("cache-control", "private, no-store");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch {
      return new Response("Owner access could not be verified.", { status: 503, headers: { "cache-control": "private, no-store" } });
    }
  }
  if (!isProtectedAppPagePath(url.pathname) || !isPageNavigationMethod(request.method)) {
    return next();
  }

  try {
    const user = await getSessionUser(env, request);
    if (user) {
      if (/^\/player(?:\/|$)/.test(url.pathname) && !/^\/player\/(main-account|privacy|settings)(?:[./]|$)/.test(url.pathname)) {
        const target = await mainSignInPath(env, user, url.pathname + url.search);
        if (target.startsWith("/player/main-account?")) return redirect(target);
      }
      return next();
    }
  } catch {
    // Treat unreadable/invalid session state as logged out for page navigation.
  }

  const loginUrl = new URL("/login", url.origin);
  loginUrl.searchParams.set("returnTo", `${url.pathname}${url.search}`);
  return redirect(`${loginUrl.pathname}${loginUrl.search}`);
};

export function isProtectedAppPagePath(pathname: string) {
  return protectedAppPagePrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function isAutopilotOwnerPath(pathname: string) {
  let normalized = pathname;
  try {
    for (let i = 0; i < 2; i++) {
      const decoded = decodeURIComponent(normalized);
      if (decoded === normalized) break;
      normalized = decoded;
    }
  } catch { return false; }
  return /^\/owner\/fair-play(?:\.html|\.txt|\/.*)?$/.test(normalized) || normalized === "/owner/autopilot" || normalized === "/owner/autopilot.html" || normalized === "/owner/autopilot.txt"
    || normalized.startsWith("/owner/autopilot/");
}

export function isManagedPagesPreviewHost(hostname: string) {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  return host !== "dzn-network.pages.dev" && host.endsWith(".dzn-network.pages.dev");
}

function isPageNavigationMethod(method: string) {
  return method === "GET" || method === "HEAD";
}
