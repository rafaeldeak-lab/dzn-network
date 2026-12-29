"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Send } from "lucide-react";

const endpoint = "/api/player/share-handle";
type Option = { id:string; name:string; preview:string; wait:number };
type Options = { handle:string|null; servers:Option[] };

export function ShareHandle({ expected, disabled }: {expected?:string; disabled?:boolean}) {
  const [open,setOpen] = useState(false);
  const panel = useId();
  return <div className="min-w-0 border-t border-cyan-100/10">
    <button type="button" aria-expanded={open} aria-controls={panel} onClick={()=>setOpen(!open)}
      className="flex min-h-11 w-full items-center gap-2 text-left text-sm font-bold text-cyan-100">
      <Send size={16} className="shrink-0"/> Share handle with a server owner
      <ChevronDown size={16} className={open ? "ml-auto rotate-180" : "ml-auto"}/>
    </button>
    <div id={panel} hidden={!open}>{open && <SharePicker expected={expected} disabled={disabled}/>}</div>
  </div>;
}

function SharePicker({expected, disabled}: {expected?:string; disabled?:boolean}) {
  const [options,setOptions] = useState<Options>();
  const [id,select] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,notify] = useState("");
  const [error,setError] = useState("");
  const [now,tick] = useState(0);
  const active = useRef(false);
  const load = useCallback(async(signal?:AbortSignal) => {
    try {
      const response = await fetch(endpoint,{cache:"no-store",signal});
      const data = await response.json();
      if (!response.ok || !data.ok || !Array.isArray(data.servers)) throw Error(data.message);
      if (signal?.aborted) return;
      const time = Date.now();
      tick(time);
      setOptions({handle:data.handle, servers:data.servers.map((s:Option)=>({...s,wait:s.wait ? time+s.wait*1000 : 0}))});
      setError("");
    } catch {
      if (!signal?.aborted) {
        setOptions(undefined);
        setError("Direct sharing is unavailable. You can still copy your handle in Privacy & Sharing.");
      }
    }
  },[]);
  useEffect(()=>{
    const controller = new AbortController();
    const timer = window.setTimeout(()=>void load(controller.signal),0);
    return ()=>{ clearTimeout(timer); controller.abort(); };
  },[load]);
  const target = options?.servers.find(s=>s.id===id);
  const remaining = target ? Math.ceil((target.wait-now)/1000) : 0;
  const cooling = remaining>0;
  useEffect(()=>{
    if (!cooling) return;
    const timer=setInterval(()=>tick(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[cooling]);
  async function send() {
    if (!target || active.current || disabled || cooling || !options?.handle) return;
    active.current=true;
    setBusy(true);
    notify("");
    try {
      const result = await fetch(endpoint,{method:"POST",cache:"no-store",headers:{"content-type":"application/json"},
        body:JSON.stringify({server:target.id,preview:target.preview})});
      const reply = await result.json();
      notify(reply.message || "Delivery unconfirmed. Check before trying again.");
    } catch { notify("Delivery unconfirmed. DZN won’t resend automatically."); }
    finally {
      await load();
      active.current=false;
      setBusy(false);
    }
  }
  return <div className="grid min-w-0 gap-3 pb-3 text-sm text-slate-300 [overflow-wrap:anywhere]">
    {message && <p className="font-semibold text-cyan-100" role="status">{message}</p>}
    {error ? <p role="alert">{error} <button type="button" className="underline" onClick={()=>void load()}>Retry</button></p>
      : !options ? <p role="status">Checking your communities…</p>
      : !options.handle ? <p>To share a handle, turn on your public profile in <a className="underline" href="/player/profile#profile-settings">Privacy &amp; Sharing</a>.</p>
      : expected && options.handle!==expected ? <p role="alert">Your handle changed. Refresh your profile before sending.</p>
      : !options.servers.length ? <p>No eligible servers. Refresh your Discord matches in Player Hub, then reopen this list. Owners must accept DZN Discord notifications. Servers that already have your handle are excluded.</p>
      : <>
        <label className="grid min-w-0 gap-1.5 font-bold text-slate-100">Choose a server
          <select value={id} disabled={busy || disabled} onChange={event=>{select(event.target.value);notify("");}}
            className="min-h-11 w-full min-w-0 max-w-full truncate rounded-lg border border-cyan-200/25 bg-[#0a1526] px-3 text-sm text-white">
            <option value="">Select a matched community server</option>
            {options.servers.map(server=><option key={server.id} value={server.id}>{server.name}{server.wait>now?" · Cooldown":""}</option>)}
          </select>
        </label>
        {target && <div className="grid gap-2 rounded-lg border border-cyan-200/15 bg-black/20 p-3">
          <p>Send <strong className="text-cyan-100">@{options.handle}</strong> by private Discord message to the owner of <strong>{target.name}</strong> for their community directory.</p>
          <p>This won’t publish a listing, link game stats or send your private DayZ name.</p>
          {cooling ? <p className="font-bold text-amber-100">Available again in {Math.floor(remaining/3600)}h {Math.floor(remaining%3600/60)}m {remaining%60}s</p> :
            <button type="button" onClick={send} disabled={busy || disabled} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-cyan-200 px-3 font-bold text-slate-950 disabled:opacity-60">
              <Send size={15}/>{busy ? "Sending…" : "Send handle on Discord"}
            </button>}
        </div>}
        <p className="text-xs leading-relaxed text-slate-400">One attempt per owner, up to three in 24 hours. Wait 10 minutes between attempts. Busy owners may have a longer wait.</p>
      </>}
  </div>;
}
