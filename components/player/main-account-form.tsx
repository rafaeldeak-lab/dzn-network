"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, LockKeyhole, ShieldCheck } from "lucide-react";
import s from "./main-account.module.css";

type RecordState = {
  state: "required" | "declared" | "pending" | "linked" | "exempt";
  name: string | null;
  next: string;
};

function endpoint() {
  const next = new URLSearchParams(window.location.search).get("next") || "/player";
  return "/api/player/main-account?next=" + encodeURIComponent(next);
}

export function MainAccountForm() {
  const [account, setAccount] = useState<RecordState>();
  const [name, setName] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    fetch(endpoint(), { cache: "no-store", signal: abort.signal })
      .then(async response => {
        if (response.status === 401) { window.location.replace("/login?returnTo=/player/main-account"); return; }
        if (!response.ok) throw new Error();
        const data: RecordState = await response.json();
        if (!abort.signal.aborted) { setAccount(data); setName(data.name ?? ""); }
      }).catch(() => { if (!abort.signal.aborted) setError("We couldn't check your account. Please try again."); });
    return () => abort.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !account || !confirmed || !name.trim()) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint(), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, confirmed, previous: account.name }) });
      const result = await response.json();
      if (response.ok && result.ok) { window.location.replace(result.next); return; }
      setError(result.message || "Couldn't save your name. Please try again.");
    } catch { setError("Connection lost. Please try again."); }
    setSaving(false);
  }

  return <main className={s.page}>
    <section className={s.panel}>
      <aside aria-hidden="true"><div/><span>DZN &nbsp; / &nbsp; SURVIVOR ID</span></aside>
      <article>
        <small><ShieldCheck size={17}/> PLAYER HUB &nbsp; / &nbsp; ACCOUNT</small>
        <h1>Your main DayZ account</h1>
        {!account && !error && <p role="status">Checking your saved DayZ name…</p>}
        {account && (account.state === "required" || account.state === "declared" ?
          <form onSubmit={save}>
            <p>Discord signed in. {account.state === "declared" ? "Your DayZ name is saved. Only change it to correct a mistake." : "Save your main in-game name once to continue."}</p>
            <label htmlFor="main-dayz-name">In-game name</label>
            <input id="main-dayz-name" value={name} onChange={e => { setName(e.target.value); setConfirmed(false); }}
              placeholder="Your exact DayZ name" required maxLength={64} spellCheck={false} autoCapitalize="none" autoComplete="off" />
            <label className={s.confirm}><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>
              This is my main account. I won’t link an alt to this Discord login.</label>
            <button disabled={!confirmed || !name.trim() || saving}>{saving ? "Saving…" : "Save and continue"} <ArrowRight size={17}/></button>
            <p className={s.note}><LockKeyhole size={16}/>Your name stays private. Saving it lets you browse. To link stats later, open Game Stats, choose your server and confirm your console account.</p>
          </form> :
          <><p>{account.state === "pending" ? "Your main account is waiting for review." : account.state === "linked" ?
            "Your Discord already has a linked game account." : "You can continue without declaring a main."}</p>
            <a href={account.next}>Continue <ArrowRight size={17}/></a></>)}
        {account?.state === "declared" && <a href={account.next}>Keep saved name and continue <ArrowRight size={17}/></a>}
        {error && <p role="alert">{error} <button type="button" onClick={() => window.location.reload()}>Refresh</button></p>}
      </article>
    </section>
  </main>;
}
