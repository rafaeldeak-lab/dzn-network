import { verificationSummary } from "../../_lib/fair-play";
import { playerLinkWaits } from "../../_lib/player-link-waits";
import { getSessionUser } from "../../_lib/db";
import { json, methodNotAllowed, readBoundedJson } from "../../_lib/http";
import { declareMain, mainDestination, mainName, readMainAccount } from "../../_lib/player-main-account";
import { privateNoStoreHeaders } from "../../_lib/performance";
import type { PagesFunction } from "../../_lib/types";

export const onRequest: PagesFunction = async ({ request, env }) => {
  const reply = (value: object, status = 200) => json(value, { status, headers: privateNoStoreHeaders() });
  const fail = (message: string, status: number) => reply({ ok: false, message }, status);
  if (!["GET", "POST"].includes(request.method)) return methodNotAllowed();
  const user = await getSessionUser(env, request);
  if (!user) return fail("Sign in with Discord to continue.", 401);
  const url = new URL(request.url);
  const next = mainDestination(url.searchParams.get("next"));
  if (request.method === "GET") {
    const account = await readMainAccount(env, user);
    if (account.state === "unavailable") return fail("Could not check your account. Please try again.", 503);
    if (url.searchParams.get("summary") === "1") {
      try {
        const summary = await verificationSummary(env.DB, user.id, account.state === "declared" ? account.name : null);
        const waiting = summary.verification === "confirmed" && !summary.mismatch
          && (await playerLinkWaits(env.DB,user).catch(() => [])).length > 0;
        return reply({ ok: true, ...account, ...summary, ...(waiting ? {waiting:true} : {}) });
      } catch { return fail("Could not check your game verification. Try again.", 503); }
    }
    return reply({ ok: true, ...account, next });
  }
  if (request.headers.get("Origin") !== url.origin) return fail("Please use your DZN account page.", 403);
  const body = await readBoundedJson<{ name?: unknown; confirmed?: unknown; previous?: unknown }>(request, 1024);
  if (!body.ok) return fail("Check your entry and try again.", body.status);
  const name = mainName(body.value?.name);
  if (!name || body.value.confirmed !== true) return fail("Enter your in-game name and confirm this is your main account.", 400);
  try {
    if (!await declareMain(env, user, name, mainName(body.value.previous))) {
      return fail("Your account has changed or a review has started. Refresh to see its status.", 409);
    }
    return reply({ ok: true, next });
  } catch {
    return fail("Could not save your main name. Please try again.", 503);
  }
};
