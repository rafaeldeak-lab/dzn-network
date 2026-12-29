// A return code can explain a failed check. Only private server data can mark it successful.
export const psnMessages: Record<string, string> = {
  missing: "Discord didn’t return a PlayStation account. In Discord, open Settings → Connections, add PlayStation Network and sign in to PSN. Then check again here.",
  psn_revoked: "Your PlayStation connection expired. Reconnect PlayStation Network in Discord Settings → Connections, then check again.",
  psn_unverified: "Discord hasn’t verified PlayStation yet. Finish signing in to PSN in Discord Settings → Connections, then check again.",
  psn_multiple: "Discord returned several PlayStation accounts. Keep only your main verified PSN connected and check again.",
  psn_invalid: "Discord didn’t return a usable PSN online ID. Check the PlayStation connection in Discord or use Get help.",
  session: "The Discord account didn’t match your DZN session. Use the same Discord account you used to sign in.",
  conflict: "This PlayStation account could not be matched. Use Get help in Fair Play to recover your account.",
  unavailable: "DZN couldn’t check Discord right now. Try again shortly. You don’t need to change your saved name.",
};
export type LinkSummary = {
  state: "required" | "declared" | "linked" | "pending" | "exempt";
  name: string | null;
  verification: "review" | "verified" | "confirmed" | "expired" | "missing";
  mismatch: boolean;
  waiting?: boolean;
};
