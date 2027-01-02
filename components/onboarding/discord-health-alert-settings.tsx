"use client";

import { useEffect, useState } from "react";

type Channel = { id: string; name: string; type: string; canSelect: boolean; categoryName?: string | null };

/** Separate from event and advertisement routing: health messages are opt-in. */
export function DiscordHealthAlertSettings({ serverId, channels }: { serverId: string; channels: Channel[] }) {
  const [channelId, setChannelId] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [monitoringAvailable, setMonitoringAvailable] = useState(false);
  const [deliveryAttention, setDeliveryAttention] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const endpoint = `/api/servers/${encodeURIComponent(serverId)}/health-alerts`;
  useEffect(() => {
    let current = true;
    fetch(endpoint, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Health alert settings are unavailable.");
        const body = await response.json() as { enabled?: boolean; channel_id?: string | null; monitoring_available?: boolean; delivery_attention?: boolean };
        if (current) { setEnabled(body.enabled === true); setChannelId(body.channel_id ?? ""); setMonitoringAvailable(body.monitoring_available === true); setDeliveryAttention(body.delivery_attention === true); setMessage(""); }
      }).catch(() => { if (current) setMessage("Health alert settings are unavailable. Try again later."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [endpoint]);

  async function save(nextEnabled: boolean) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(endpoint, { method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: nextEnabled, channel_id: channelId }) });
      const body = await response.json() as { enabled?: boolean; error?: string };
      if (!response.ok) throw new Error(body.error || "Unable to save health alerts.");
      setEnabled(body.enabled === true);
      setMessage(body.enabled ? (monitoringAvailable ? "Health alerts enabled for the selected channel." : "Channel saved. Health alert monitoring is currently unavailable.") : "Health alerts turned off.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to save health alerts."); }
    finally { setBusy(false); }
  }
  const choices = channels.filter(channel => channel.canSelect && channel.type === "text");
  return <div className="mt-6 border-t border-white/10 pt-5">
    <h3 className="text-sm font-black text-white">Server health alerts</h3>
    <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-300">Choose a channel for confirmed offline and recovery alerts. Everyone who can see that channel can see the server name and status. Missing or old checks are never reported as offline.</p>
    <p className="mt-2 max-w-3xl text-xs leading-5 text-zinc-400">Checks run at most every 15 minutes; alerts may take longer when several servers need attention.</p>
    <label className="mt-4 block max-w-lg text-xs font-bold text-zinc-300">Alert channel
      <select value={channelId} onChange={event => setChannelId(event.target.value)} disabled={busy}
        className="mt-2 w-full rounded-lg border border-white/10 bg-[#080b16] px-3 py-3 text-sm font-bold text-white">
        <option value="">Select a channel</option>
        {channelId && !choices.some(channel => channel.id === channelId) ? <option value={channelId} disabled>Saved channel — refresh channels to verify</option> : null}
        {choices.map(channel => <option key={channel.id} value={channel.id}>{channel.categoryName ? `${channel.categoryName} / ` : ""}#{channel.name}</option>)}
      </select>
    </label>
    <div className="mt-4 flex flex-wrap gap-2">
      <button type="button" onClick={() => void save(true)} disabled={busy || !choices.some(channel => channel.id === channelId)} className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-black text-white disabled:opacity-50">{enabled ? "Update alert channel" : "Enable health alerts"}</button>
      <button type="button" onClick={() => void save(false)} disabled={busy || !enabled} className="rounded-lg border border-white/20 px-4 py-2 text-xs font-black text-white disabled:opacity-50">Turn off</button>
    </div>
    <p className="mt-2 text-xs text-zinc-400" role="status">{message || (deliveryAttention ? "A previous alert needs review; further alerts are paused." : !monitoringAvailable ? "Health alert monitoring is currently unavailable." : enabled ? "Health alerts are enabled." : "Health alerts are off.")}</p>
  </div>;
}
