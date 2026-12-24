import { json, methodNotAllowed, readBoundedJson } from "../../../_lib/http";
import { privateNoStoreHeaders } from "../../../_lib/performance";
import { requirePlatformOwner } from "../../../_lib/platform-owner";
import {
  createStoreCatalogDraft,
  listStoreCatalogDrafts,
  storeDraftAdminEnabled,
} from "../../../_lib/store-catalog-admin";
import { storeRuntime } from "../../../_lib/store-commerce";
import type { PagesFunction } from "../../../_lib/types";

// A POST creates an inactive draft only. It says nothing about the public store.
const draftBoundary = {
  storeActive: false,
  publicCatalogEnabled: false,
  checkoutEnabled: false,
  paymentsEnabled: false,
  fulfilmentEnabled: false,
} as const;

export const onRequestGet: PagesFunction = async ({ env, request }) => {
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return privateResponse(auth.response);
  if (!storeDraftAdminEnabled(env)) return disabled();

  const url = new URL(request.url);
  const limitValue = url.searchParams.get("limit");
  const limit = limitValue === null ? undefined : Number(limitValue);
  const result = await listStoreCatalogDrafts(env, {
    cursor: url.searchParams.get("cursor"),
    limit,
  });
  const runtime = result.ok ? await storeRuntime(env, request, result.products.map(item => item.id)) : undefined;
  return json({ ...result, runtime }, { status: result.status, headers: privateNoStoreHeaders() });
};

export const onRequestPost: PagesFunction = async ({ env, request }) => {
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return privateResponse(auth.response);
  if (!sameOrigin(request)) {
    return json({ ok: false, error: "FORBIDDEN", message: "Cross-origin Store draft requests are not allowed." }, {
      status: 403,
      headers: privateNoStoreHeaders(),
    });
  }
  if (!storeDraftAdminEnabled(env)) return disabled();

  const body = await readBoundedJson<{ product?: unknown; price?: unknown }>(request, 16 * 1024);
  if (!body.ok) return json({ ok: false, error: body.error, message: body.message }, { status: body.status, headers: privateNoStoreHeaders() });
  const product = body.value?.product;
  if (product && typeof product === "object" && "productKey" in product &&
    typeof product.productKey === "string" && /^dzn-(field|case)-/.test(product.productKey.trim().toLowerCase().replaceAll("_", "-"))) {
    return json({ ok: false, error: "RESERVED_DESIGN_KEY", message: "This product key is reserved for a reviewed release." },
      { status: 400, headers: privateNoStoreHeaders() });
  }
  const result = await createStoreCatalogDraft(env, auth.user, body.value);
  return json({ ...result, ...draftBoundary }, { status: result.status, headers: privateNoStoreHeaders() });
};

export const onRequestPut = methodNotAllowed;
export const onRequestPatch = methodNotAllowed;
export const onRequestDelete = methodNotAllowed;

function disabled() {
  return json({ ok: false, error: "STORE_DRAFT_ADMIN_DISABLED", ...draftBoundary }, {
    status: 404,
    headers: privateNoStoreHeaders(),
  });
}

function privateResponse(response: Response) {
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: privateNoStoreHeaders(response.headers),
  });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
