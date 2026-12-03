import { json, methodNotAllowed } from "../../_lib/http";
import { normalizeOwnerPeopleQuery, recordOwnerPeopleSearch, searchOwnerSupportPeople } from "../../_lib/owner-support-people";
import { requirePlatformOwner } from "../../_lib/platform-owner";
import type { PagesFunction } from "../../_lib/types";

type Dependencies = {
  authorize: typeof requirePlatformOwner;
  lookup: typeof searchOwnerSupportPeople;
  audit: typeof recordOwnerPeopleSearch;
};

const MAX_REQUEST_BYTES = 256;

export function createOwnerSupportPeopleHandler(dependencies: Dependencies): PagesFunction {
  return async ({ env, request }) => {
    const auth = await dependencies.authorize(env, request);
    if (!auth.ok) return auth.response;
    if (!sameOrigin(request) || new URL(request.url).search) return json({ ok: false, error: "forbidden" }, { status: 403 });
    if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      return json({ ok: false, error: "invalid_content_type" }, { status: 415 });
    }

    const body = await readBoundedBody(request);
    const query = normalizeOwnerPeopleQuery(body && typeof body === "object" && "query" in body ? body.query : null);
    if (!query) return json({ ok: false, error: "invalid_query" }, { status: 400 });

    try {
      const result = await dependencies.lookup(env, query);
      await dependencies.audit(env, auth.user);
      return json({ ok: true, people: result.people, truncated: result.truncated });
    } catch {
      return json({ ok: false, error: "support_lookup_unavailable" }, { status: 503 });
    }
  };
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin === new URL(request.url).origin && request.headers.get("sec-fetch-site") !== "cross-site";
}

async function readBoundedBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let input = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(input + decoder.decode());
      bytes += value.byteLength;
      if (bytes > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return null;
      }
      input += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export const onRequestPost = createOwnerSupportPeopleHandler({
  authorize: requirePlatformOwner,
  lookup: searchOwnerSupportPeople,
  audit: recordOwnerPeopleSearch,
});
export const onRequestGet = methodNotAllowed;
export const onRequestPut = methodNotAllowed;
export const onRequestPatch = methodNotAllowed;
export const onRequestDelete = methodNotAllowed;
