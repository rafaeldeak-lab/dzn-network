import { redirect } from "../_lib/http";
import type { PagesFunction } from "../_lib/types";

export const onRequestGet: PagesFunction = async ({ request, next }) => {
  const url = new URL(request.url);
  // Only legacy profile links; do not shadow the canonical page, preview, or child routes.
  const slug = /^\/servers\/([a-z0-9][a-z0-9-]{0,89})\/?$/.exec(url.pathname)?.[1];
  if (!slug || slug === "profile" || slug === "preview") return next();

  // An incoming slug query cannot override the profile identified by the old link.
  url.searchParams.set("slug", slug);
  return redirect(`/servers/profile${url.search}`);
};
