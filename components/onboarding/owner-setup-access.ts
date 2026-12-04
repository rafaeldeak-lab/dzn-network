import type { AuthResponse } from "./types";

export function canStartOwnerSetup(navigation: AuthResponse["navigation"]) {
  const status = navigation?.plan_status?.trim().toLowerCase();
  const tier = navigation?.plan_tier;
  return (tier === "starter" || tier === "pro") && (status === "active" || status === "trialing");
}
