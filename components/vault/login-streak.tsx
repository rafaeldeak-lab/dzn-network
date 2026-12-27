"use client";

import { useEffect, useState } from "react";
import { Check, Gift, X } from "lucide-react";
import { streakGear, type LoginStreak } from "@/lib/survivor";

let pending: Promise<LoginStreak | undefined> | undefined;
export function recordVisit() {
  // Coalesce the header and Player Vault requests. The server scopes every check-in to the current session.
  pending ??= fetch("/api/player/vault", { method: "POST", credentials: "include", cache: "no-store",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "check_in" }) })
    .then(async res => res.ok ? (await res.json()).login as LoginStreak | undefined : undefined)
    .catch(() => undefined).finally(() => { pending = undefined; });
  return pending;
}

const hide = "dzn:daily-claimed";
export function claimedToday() { window.dispatchEvent(new Event(hide)); }

export function LoginNotice() {
  const [login, setLogin] = useState<LoginStreak>();
  useEffect(() => {
    let live = true, timer = 0, close = 0;
    const dismiss = () => setLogin(undefined);
    async function visit() {
      if (!live || document.hidden) return;
      const result = await recordVisit();
      if (!live || !result) return;
      const next = Date.parse(result.day+"T00:00:00Z")+86402000-Date.now();
      timer = window.setTimeout(() => { timer=0; void visit(); }, Math.max(60000, next));
      const key = "dzn:daily:"+result.day;
      if (!result.available || location.hash === "#crates") return;
      try {
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "seen");
      } catch { /* Browsers may disable tab storage. */ }
      setLogin(result);
      close=window.setTimeout(dismiss, 11000);
    }
    const visible = () => { if (!timer && !document.hidden) void visit(); };
    void visit();
    document.addEventListener("visibilitychange", visible);
    window.addEventListener(hide,dismiss);
    return () => {
      live=false; window.clearTimeout(timer); window.clearTimeout(close);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener(hide,dismiss);
    };
  }, []);
  return login ? <aside className="survivor-notice" role="status">
    <a href="/player/cabinet#crates" onClick={()=>setLogin(undefined)}><Gift size={22}/><span>
      <strong>Free crate ready · Day {login.streak}</strong>
      <small>{login.gift ? login.gift + " milestone · " : ""}Open in Player Vault →</small></span></a>
    <button aria-label="Dismiss crate notification" onClick={()=>setLogin(undefined)}><X size={16}/></button>
  </aside> : null;
}

export function StreakCalendar({ login }: {login: LoginStreak}) {
  const first = new Date(login.day+"T00:00:00Z");
  first.setUTCDate(first.getUTCDate()-Math.min(6,login.streak-1));
  return <section className="streak-strip" aria-label="Login streak calendar">
    <div className="case-line"><h3>{login.streak} day login streak</h3><small>00:00 UTC reset</small></div>
    <ol>{streakGear.map((item,i)=>{
      const date = new Date(first.getTime()+86400000*i);
      const done = i<login.streak;
      const current = date.toISOString().slice(0,10)===login.day;
      return <li key={item.id} data-done={done} aria-current={current ? "date":undefined}>
        <small>{date.toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"})}</small>
        {done?<Check size={16}/>:<Gift size={16}/>}
        <strong>{login.streak>7 ? "Checked in" : item.name}</strong></li>;
    })}</ol>
    <p>Visit on consecutive UTC days. A missed day restarts the streak. You keep every unlock and each milestone is awarded once.</p>
  </section>;
}
