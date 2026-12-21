import { methodNotAllowed } from "../_lib/http";
import { requirePlatformOwner } from "../_lib/platform-owner";
import type { PagesFunction } from "../_lib/types";

export const onRequestGet: PagesFunction = async ({ env, request, next }) => {
  const auth = await requirePlatformOwner(env, request, { mode: "page" });
  if (!auth.ok) return auth.response;
  const response = await next();
  const headers = new Headers(response.headers);
  headers.set("cache-control", "private, no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

export const onRequestHead = onRequestGet;
export const onRequestPost = methodNotAllowed;
export const onRequestPut = methodNotAllowed;
export const onRequestPatch = methodNotAllowed;
export const onRequestDelete = methodNotAllowed;
