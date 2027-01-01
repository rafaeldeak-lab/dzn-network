import { publishPrivatePaymentTest } from "../../../_lib/central-discord-payment-notices";
import { requirePlatformOwner } from "../../../_lib/platform-owner";
import type { Env, PagesFunction } from "../../../_lib/types";

const ORIGIN = "https://dayz-network.com";
const PATH = "/api/owner/discord/test-private-receipt";
const headers = { "cache-control": "private, no-store", "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff", "referrer-policy": "same-origin" };

export const onRequest: PagesFunction = async ({ request, env }) => {
  const configured = env as Env & { DZN_PRIVATE_PAYMENT_NOTICE_TEST_ENABLED?: string; DZN_PRIVATE_PAYMENT_TEST_DISCORD_ID?: string };
  const url = new URL(request.url);
  if (url.origin !== ORIGIN || url.pathname !== PATH || configured.DZN_PRIVATE_PAYMENT_NOTICE_TEST_ENABLED !== "true") return page("Unavailable.", 404);
  if (request.method !== "GET" && request.method !== "POST") return page("Method not allowed.", 405);
  const auth = await requirePlatformOwner(env, request, { mode: request.method === "GET" ? "page" : "api" });
  if (!auth.ok) return auth.response;
  if (request.method === "GET") return page(`<p>Send one clearly marked test receipt to the private billing channel. No payment will be made.</p><form method="post" action="${PATH}"><button name="confirm" value="send">Send test receipt</button></form>`, 200);
  if (request.headers.get("origin") !== ORIGIN || request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/x-www-form-urlencoded") return page("Not confirmed.", 403);
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 32)) return page("Invalid request.", 400);
  const body = await readBody(request);
  if (body !== "confirm=send") return page("Not confirmed.", 400);
  const result = await publishPrivatePaymentTest(configured, configured.DZN_PRIVATE_PAYMENT_TEST_DISCORD_ID ?? "");
  return result.status === "sent" ? page("Discord confirmed the test receipt. No payment was made.", 200) :
    page(`Test receipt not confirmed: ${result.reason}. It will not be automatically retried.`, 409);
};

function page(message: string, status: number) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>DZN receipt test</title></head><body><main><h1>DZN receipt test</h1>${message}</main></body></html>`, { status, headers });
}

async function readBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(32);
  let offset = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (offset + part.value.length > bytes.length) { await reader.cancel(); return null; }
      bytes.set(part.value, offset); offset += part.value.length;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset));
  } catch { return null; } finally { reader.releaseLock(); }
}
