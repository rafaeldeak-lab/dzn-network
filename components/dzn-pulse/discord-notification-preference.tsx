"use client";

import { useEffect, useState } from "react";

type Preference = { ok: boolean; discord_enabled: boolean; discord_available: boolean };

export function DiscordNotificationPreference() {
  const [preference, setPreference] = useState<Preference | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/dzn-pulse/preferences", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Preferences unavailable");
        const value = await response.json() as Preference;
        if (typeof value.discord_enabled !== "boolean" || typeof value.discord_available !== "boolean") throw new Error("Invalid preferences");
        setPreference(value);
      }).catch(() => { if (!controller.signal.aborted) setMessage("Notification settings are unavailable right now."); });
    return () => controller.abort();
  }, []);

  async function change(enabled: boolean) {
    setSaving(true);
    setMessage("");
    setPreference((current) => current ? { ...current, discord_enabled: enabled } : current);
    try {
      const response = await fetch("/api/dzn-pulse/preferences", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ discord_enabled: enabled }) });
      if (!response.ok) throw new Error("Save failed");
      const value = await response.json() as Preference;
      if (value.discord_enabled !== enabled || typeof value.discord_available !== "boolean") throw new Error("Unexpected response");
      setPreference(value);
      setMessage(enabled ? "Discord notifications enabled." : "Discord notifications disabled.");
    } catch {
      // The server may have saved the choice even if its response was lost.
      try {
        const response = await fetch("/api/dzn-pulse/preferences", { credentials: "same-origin", cache: "no-store" });
        const value = await response.json() as Preference;
        if (!response.ok || typeof value.discord_enabled !== "boolean" || typeof value.discord_available !== "boolean") throw new Error("Refresh failed");
        setPreference(value);
        setMessage("Please check your current notification setting.");
      } catch { setPreference(null); setMessage("Could not confirm your notification setting. Reload to check it."); }
    }
    finally { setSaving(false); }
  }

  if (!preference && !message) return null;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.035] px-4 py-3" aria-label="Notification settings">
      <div>
        <p className="text-sm font-bold text-white">Discord notifications</p>
        <p className="text-xs text-zinc-400">Allow DZN to send account and event updates to your linked Discord account.</p>
        {message ? <p className="mt-1 text-xs text-violet-200" role="status">{message}</p> : null}
        {preference && !preference.discord_available ? <p className="mt-1 text-xs text-zinc-400">Discord delivery is currently unavailable.</p> : null}
      </div>
      {preference ? <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-zinc-200">
        <input type="checkbox" checked={preference.discord_enabled} disabled={saving || (!preference.discord_available && !preference.discord_enabled)}
          onChange={(event) => void change(event.currentTarget.checked)} className="h-4 w-4 accent-violet-500" />
        Enabled
      </label> : null}
    </section>
  );
}
