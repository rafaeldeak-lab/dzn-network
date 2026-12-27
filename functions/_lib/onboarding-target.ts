import { getOwnedOnboardingServerCandidates } from "./db";
import { json, readBoundedJson } from "./http";
import type { Env } from "./types";

export async function resolveOnboardingTarget(env: Env, userId: string, request: Request) {
  const parsed = await readBoundedJson<{ linked_server_id?: unknown; path?: unknown; publishReview?: unknown }>(request, 2048);
  if (!parsed.ok) return { response: json({ error: parsed.message }, { status: parsed.status }) } as const;
  const body = parsed.value;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { response: json({ error: "Invalid setup request" }, { status: 400 }) } as const;
  }
  const supplied = Object.hasOwn(body, "linked_server_id");
  const id = body.linked_server_id;
  if (supplied && (typeof id !== "string" || !id.trim() || id !== id.trim() || id.length > 128 || /[\u0000-\u001f]/.test(id))) {
    return { response: json({ error: "Invalid linked server" }, { status: 400 }) } as const;
  }
  const servers = await getOwnedOnboardingServerCandidates(env, userId, typeof id === "string" ? id : null);
  if (servers.length !== 1) {
    return { response: json({ error: supplied ? "Linked server not found" : "Choose the server to check or publish." }, { status: supplied ? 404 : 400 }) } as const;
  }
  return { server: servers[0]!, body } as const;
}
