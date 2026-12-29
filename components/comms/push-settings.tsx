"use client";

import { BellRing } from "lucide-react";
import { useEffect, useState } from "react";
import ui from "./chat.module.css";

type State = "checking" | "off" | "on" | "install" | "blocked" | "unsupported" | "error";
type Settings = { muted: boolean; quiet: string[] };
const api = "/api/comms/push";
const options = { credentials: "same-origin", cache: "no-store", redirect: "error" } as const;

async function save(body: object) {
  const response = await fetch(api, {
    ...options, method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(String(response.status));
}

let pending = Promise.resolve();
export function syncPushPreferences(muted: boolean, quiet: string[]) {
  if (!("Notification" in window) || Notification.permission !== "granted") return Promise.resolve();
  pending = pending.catch(() => {}).then(() => save({ action: "preferences", muted, quiet }));
  return pending;
}

function applicationKey(key: string) {
  return Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/") + "="), c => c.charCodeAt(0));
}

async function fingerprint(endpoint: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function requiresHomeScreen() {
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return appleMobile && !window.matchMedia("(display-mode: standalone)").matches &&
    !(navigator as Navigator & { standalone?: boolean }).standalone;
}

export function PushSettings({ muted, quiet }: Settings) {
  const [state, setState] = useState<State>("checking");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    async function inspect(): Promise<State> {
      if (requiresHomeScreen()) return "install";
      if (!window.isSecureContext || !("serviceWorker" in navigator) ||
          !("Notification" in window) || !("PushManager" in window)) return "unsupported";
      if (Notification.permission === "denied") return "blocked";
      const response = await fetch(api, { ...options, signal: AbortSignal.timeout(8000) });
      if (!response.ok) return "error";
      const config = await response.json();
      if (!active || !/^[\w-]{87}$/.test(config?.publicKey)) return "error";
      setKey(config.publicKey);
      if (!config.device || Notification.permission !== "granted") return "off";
      const registration = await navigator.serviceWorker.getRegistration("/");
      const sub = await registration?.pushManager.getSubscription();
      return sub && await fingerprint(sub.endpoint) === config.device ? "on" : "off";
    }
    void inspect().then(value => { if (active) setState(value); })
      .catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, [retry]);

  async function toggle() {
    setBusy(true);
    setProblem("");
    try {
      if (state === "on") {
        await save({ action: "disable" });
        setState("off");
        const registration = await navigator.serviceWorker.getRegistration("/");
        const old = await registration?.pushManager.getSubscription();
        await old?.unsubscribe().catch(() => false);
        return;
      }
      // Ask only from this button gesture, including in a Home Screen web app.
      const permission = await Notification.requestPermission();
      if (permission === "denied") { setState("blocked"); return; }
      if (permission !== "granted") { setProblem("Choose Allow to receive alerts on this device."); return; }
      await navigator.serviceWorker.register("/dzn-push.js", { scope: "/", updateViaCache: "none" });
      const registration = await navigator.serviceWorker.ready;
      const applicationServerKey = applicationKey(key);
      const old = await registration.pushManager.getSubscription();
      const oldKey = old?.options.applicationServerKey;
      if (old && (!oldKey || new Uint8Array(oldKey).some((v, i) => v !== applicationServerKey[i]))) {
        await old.unsubscribe();
      }
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      await save({ action: "enable", subscription: subscription.toJSON(), muted, quiet });
      setState("on");
    } catch (e) {
      const status = e instanceof Error ? e.message : "";
      setProblem(status === "409" ? "Sign out on an older device first. You can use up to five devices."
        : status === "401" ? "Sign in again to manage push alerts."
        : "Couldn't change push alerts. Check this browser’s notification permissions and try again.");
    } finally { setBusy(false); }
  }

  const enabled = state === "on";
  return <section aria-label="Mention push notifications" className="grid gap-2 rounded-xl border border-cyan-300/20 bg-cyan-400/[.05] p-3">
    <div className="flex items-center gap-2 text-sm font-bold text-cyan-100">
      <BellRing size={17} aria-hidden="true"/> @mention push alerts
    </div>
    <p role="status">{
      state === "install" ? "On iOS 16.4 or later, open DZN in Safari. Tap Share → Add to Home Screen, then open DZN from that icon and return to this bell."
      : state === "unsupported" ? "Push isn’t available in this browser. Missed mentions still appear in the bell."
      : state === "blocked" ? "Notifications are blocked. Allow notifications for DZN in your device or browser settings, then reopen this bell."
      : state === "error" ? "Couldn’t check push settings. Make sure you’re signed in."
      : state === "checking" ? "Checking this device…"
      : enabled && muted ? "Push is paused. Choose a pop-up option below to resume alerts."
      : enabled ? "On for this device until you sign out or your session expires. Muted chats stay quiet."
      : "Get notified even with DZN closed. Tap to open the exact message. Names and chat text stay private."
    }</p>
    {(enabled || state === "off") && <button type="button" className={ui.primary} disabled={busy} onClick={toggle}>
      {busy ? "Updating…" : enabled ? "Turn off push on this device" : "Turn on push for this device"}
    </button>}
    {state === "error" && <button type="button" className={ui.primary} onClick={() => { setState("checking"); setRetry(n => n + 1); }}>Check again</button>}
    {problem && <p role="alert">{problem}</p>}
  </section>;
}
