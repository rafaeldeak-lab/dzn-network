type PublicStatusInput = {
  status: string;
  lifecycle?: { historical?: boolean; label?: string };
  is_online: boolean;
  server_status?: string | null;
  metadata_last_checked_at?: string | null;
  player_count_last_checked_at?: string | null;
  server_status_confirmed_at?: string | null;
};

export const SERVER_STATUS_EVIDENCE_MAX_AGE_MS = 15 * 60 * 1000;

// Nitrado's game process state is independent of the player query. A server
// with no players can be running, and an unavailable query is not a stop.
export function nitradoStatusLabel(value: string | null | undefined) {
  switch (value?.trim().toLowerCase()) {
    case "started": case "online": case "running": case "active": return "Online";
    case "stopped": case "offline": case "suspended": return "Offline";
    case "restart": case "restarting": case "starting": return "Restarting";
    case "stopping": return "Stopping";
    default: return null;
  }
}

export function publicServerStatusEvidence(value: string | null | undefined, now = Date.now()) {
  if (!value) return null;
  const confirmedAt = Date.parse(value);
  if (!Number.isFinite(confirmedAt) || confirmedAt > now) return null;
  return { confirmedAt, isFresh: now - confirmedAt <= SERVER_STATUS_EVIDENCE_MAX_AGE_MS };
}

// Presentation only: lifecycle defaults and saved tokens are not verification evidence.
export function publicServerStatusPresentation(server: PublicStatusInput): {
  label: string;
  tone: "zinc" | "orange" | "emerald";
} {
  if (server.lifecycle?.historical) return { label: server.lifecycle.label ?? "Legacy / Offline", tone: "zinc" };
  if (server.status.toLowerCase() !== "live") return { label: "Setup incomplete", tone: "orange" };
  if (publicServerStatusEvidence(server.server_status_confirmed_at)?.isFresh) {
    const state = server.server_status === undefined
      ? (server.is_online ? "Online" : "Offline")
      : nitradoStatusLabel(server.server_status);
    if (state) return { label: state, tone: state === "Online" ? "emerald" : state === "Offline" ? "zinc" : "orange" };
  }
  const checked = [server.metadata_last_checked_at, server.player_count_last_checked_at]
    .some((value) => Boolean(value) && Number.isFinite(Date.parse(value!)));
  if (!checked) return { label: "Status not checked", tone: "zinc" };
  // These timestamps also advance on failures and player-count-only refreshes.
  // An expired or missing confirmation therefore cannot be presented as Online.
  return { label: "Status unavailable", tone: "zinc" };
}
