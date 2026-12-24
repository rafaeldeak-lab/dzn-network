"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, BadgeCheck, ChevronRight, CircleHelp, Crosshair, RefreshCw, ShieldCheck, UsersRound } from "lucide-react";
import { supplies } from "@/lib/vault-supplies";
import css from "./fair-play.module.css";

type Person={id:string;username:string;handle?:string;held?:number;main_name?:string;public_handle?:string};
type Case={id:string;user_id:string;kind:string;username?:string;reporter?:string;reviewer?:string;detail:string;created_at:string;response?:string;decision?:string};
type View={
  profile?:Person;people?:Person[];cases:Case[];more?:boolean;
  evidence?:{server:string;matches:number;first_at:string;last_at:string}[];
  counts?:{total:number;reports:number;appeals:number;recoveries:number};
  status?:{tier:string;connected?:number;days:number;seconds?:number;previous?:string;handle?:string;checked_at?:string};
  awards?:{kind:string;campaign:string;item:string;created_at:string}[];
  servers?:{name:string;game:string;platform:string;last_sync_status:string;last_sync_at:string;failures:number;last_event:string;kills:number}[];
};
const outcomes:Record<string,string>={
  connected:"PSN checked. Continue with the imported server record below.",
  session:"Sign in again and use the same Discord account for both steps.",
  missing:"Connect one verified PlayStation account in Discord Settings → Connections, then retry.",
  conflict:"This connection could not be matched to your main account. Request recovery below.",
  unavailable:"Discord could not confirm your PlayStation connection. Try again later.",
};
const stamp=(s?:string)=>s ? s.replace("T"," ").slice(0,16)+" UTC" : "No record";
const itemName=(id:string)=>supplies.find(s=>s.id===id)?.name??id;

export function FairPlay({owner}:{owner:boolean}) {
  const base=owner?"/api/owner/fair-play":"/api/player/fair-play";
  const [data,setData]=useState<View>();
  const [user,setUser]=useState("");
  const [search,setSearch]=useState("");
  const [page,setPage]=useState(0);
  const [tick,refresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [code,setCode]=useState("");
  const [checked,setChecked]=useState(0);
  const [kind,setKind]=useState("report");
  const [handle,setHandle]=useState("");
  const [players,setPlayers]=useState<{name:string;handle:string}[]>([]);
  const [award,setAward]=useState("reward");
  const noticeRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const result=new URLSearchParams(location.search).get("result");
    if (result && Object.hasOwn(outcomes,result)) {
      const timer=setTimeout(()=>setNotice(outcomes[result]),0);
      return ()=>clearTimeout(timer);
    }
  },[]);
  useEffect(()=>{
    if (owner || kind!=="report") return;
    const c=new AbortController();
    const timer=setTimeout(()=>void fetch("/api/player/rivals?q="+encodeURIComponent(handle.replace(/^@/,"")),{signal:c.signal,cache:"no-store"})
      .then(r=>r.json()).then(v=>{if(!c.signal.aborted)setPlayers(v.players??[])}).catch(()=>{}),250);
    return ()=>{clearTimeout(timer);c.abort()};
  },[handle,kind,owner]);
  useEffect(()=>{
    const c=new AbortController();
    const params=new URLSearchParams({q:search,page:String(page),user});
    void fetch(base+"?"+params,{cache:"no-store",signal:c.signal}).then(async r=>{
      const v=await r.json();
      if (!r.ok) throw new Error(v.message);
      if (!c.signal.aborted) {setChecked(Date.now());setData(v)}
    }).catch(()=>{if(!c.signal.aborted){setData(undefined);setNotice("Access unavailable. Check your sign-in and refresh.")}});
    return ()=>c.abort();
  },[base,user,search,page,tick]);
  function open(id:string) {
    setNotice("");setData(undefined);setUser(id);setCode("");setAward("reward");
    window.scrollTo({top:0});
  }
  async function send(fields:Record<string,unknown>,url=base) {
    if(busy)return;
    setBusy(true);setNotice("");setCode("");
    try {
      const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(fields)});
      const v=await r.json();
      setNotice(v.message??(r.ok?"Saved.":"Could not save. Refresh to check the request."));
      if(r.ok && v.code)setCode(v.code);
      if(r.ok || r.status===409)refresh(n=>n+1);
      return r.ok;
    } catch {setNotice("Connection interrupted. Refresh to check before trying again.")}
    finally {setBusy(false);requestAnimationFrame(()=>noticeRef.current?.focus())}
  }
  function form(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    return Object.fromEntries(new FormData(e.currentTarget));
  }
  const status=data?.status;
  const counts=data?.counts;
  const previous=status?.previous;
  return <main className={css.shell}>
    <header>
      {user ? <button disabled={busy} onClick={()=>open("")}><ArrowLeft/> All cases</button> :
        <Link href={owner?"/owner":"/player"}><ArrowLeft/> {owner?"Owner Console":"Player Hub"}</Link>}
      <button disabled={busy} onClick={()=>{setNotice("");setCode("");refresh(n=>n+1)}}><RefreshCw/> Refresh</button>
    </header>
    <section className={css.hero}>
      <div><small>DZN NETWORK &nbsp; / &nbsp; {owner?"OWNER OPERATIONS":"PLAYER SECURITY"}</small>
        <h1>{data?.profile?.username || "Fair Play"}</h1>
        <p>{owner?user?"Private account review":"Review flags, resolve appeals and check server imports.":"Keep your DayZ stats and competitive rewards tied to one main account."}</p>
        <div className={css.tags}><b>PlayStation</b><span>Xbox in testing</span><span>PC coming soon</span></div>
      </div><ShieldCheck aria-hidden="true" className={css.mark}/>
    </section>
    <div tabIndex={-1} ref={noticeRef} role="status" className={css.notice}>{notice}{code && <strong> {code} · Send once by PlayStation message to {status?.handle} only.</strong>}</div>
    {!data && !notice && <p role="status">Checking account access…</p>}
    {counts && <>
      <section className={css.metrics}>{[["Open cases",counts.total],["Reports",counts.reports],["Appeals",counts.appeals],["Recoveries",counts.recoveries]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v||0}</strong></div>)}</section>
      <div className={css.bar}>
        <form onSubmit={e=>{const f=form(e);setNotice("");setData(undefined);setSearch(String(f.q).trim());setPage(0);refresh(n=>n+1)}}>
          <input name="q" defaultValue={search} aria-label="Search players and cases" placeholder="Discord name, main name, handle or case type" maxLength={64}/><button>Search</button>
        </form>
        <Link href="/owner/player-game-identity-claims">Review stat claims <ChevronRight/></Link>
      </div>
      <section className={css.grid}>
        <article><h2><ShieldCheck/> Review queue</h2><p>Open cases first. Network matches alone never pause rewards.</p>
          {!data.cases.length && <p>No matching cases.</p>}
          {data.cases.map(c=><button key={c.id} className={css.row} onClick={()=>open(c.user_id)}><span><small>{c.kind} · {c.decision||"Open"}</small>{c.username}<em>{stamp(c.created_at)}</em></span><ChevronRight/></button>)}
        </article>
        <article><h2><UsersRound/> Player accounts</h2><p>Choose a player to review their evidence and awards.</p>
          {!data.people?.length && <p>No matching accounts.</p>}
          {data.people?.map(p=><button className={css.row} key={p.id} onClick={()=>open(p.id)}><span>{p.username}<em>{p.handle||p.main_name||p.public_handle||"No main declared"}</em></span>{p.held===1?"Held":<ChevronRight/>}</button>)}
        </article>
      </section>
      <header><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> Page {page+1} <button disabled={!data.more} onClick={()=>setPage(page+1)}>Next</button></header>
      <article><h2><Crosshair/> Live server imports</h2><p>Latest imported activity and synchronisation attempts in UTC. A quiet server can have old events.</p>
        {data.servers?.map((s,i)=><div key={i} className={css.case}>
          <small>{s.game} · {s.failures>0?"Read failed": !s.last_sync_at || checked-Date.parse(s.last_sync_at)>3600000?"Sync overdue":"Recent sync"}</small>
          <h3>{s.name} · {s.kills.toLocaleString()} kills</h3>
          <p>Last event {stamp(s.last_event)} · Last sync {stamp(s.last_sync_at)}</p>
          <em>{s.last_sync_status||"No sync"} · {s.failures||0} failed reads in a row</em>
        </div>)}</article>
    </>}
    {status && <section className={css.grid}>
      <div>
        <article><h2><BadgeCheck/> {status.tier}</h2>
          <p>{status.tier==="Review"?"Competitive rewards paused for review. Your existing items are safe.":status.tier==="Explorer"?"Browse and build while verification is pending. Verified players can earn competitive cosmetics.":"Verified for competitive cosmetics. Trusted unlocks prize eligibility and the bonus crate."}</p>
          <h3>Trusted progress</h3>
          <label>{Math.min(status.days,7)} / 7 days on DZN<progress max={7} value={status.days}/></label>
          <label>{Math.min(300,Math.floor((status.seconds||0)/60))} / 300 minutes observed<progress max={18000} value={status.seconds||0}/></label>
          <p>Requires verification and continuous player list samples on a proven server. Offline time and long gaps are excluded.</p>
          {!owner && status.tier==="Trusted" && !data.awards?.some(a=>a.campaign==="trusted-welcome") && <button className={css.cta} disabled={busy} onClick={()=>send({kind:"welcome"})}>Open Trusted crate · 1 new item</button>}
        </article>
        <article><h2><ShieldCheck/> Account verification</h2>
          <h3>1 · PlayStation Network</h3>
          <p>{status.connected ? status.handle+" · Checked "+stamp(status.checked_at):"PSN verification required"}</p>
          {!owner && <><p>Link your main PSN under Discord Settings → Connections. Allow DZN to check that connection every 30 days. Only your verified PSN details are kept.</p>
            <a className={css.cta} href="/api/auth/discord/start?returnTo=%2Fplayer%2Ffair-play%3Fconnect%3Dpsn">{status.connected?"Recheck PSN":"Check PSN with Discord"}</a></>}
          <h3>2 · Imported DayZ record</h3>
          <p>Use the same online ID on a linked PlayStation server. A typed name alone never unlocks stats.</p>
          <Link href={owner?"/owner/player-game-identity-claims":"/player/profile#game-account"}>{owner?"Review stat claims":"Find my server and request a link"} <ChevronRight/></Link>
          <h3>3 · One-time code</h3>
          <p>A reviewer must send the code directly to the imported PlayStation account. It expires in 30 minutes. Enter it on the link request for final review.</p>
          {previous && (owner ? <button disabled={busy} onClick={()=>send({},"/api/owner/player-game-identity-claims/"+encodeURIComponent(previous)+"/proof-code")}>Issue code for existing link</button> :
             <form onSubmit={e=>send({claim_id:previous,...form(e)},"/api/player/game-identities/proof-code")}><label>Code for existing link<input required autoComplete="one-time-code" name="proof_code" placeholder="DZN-XXXX-XXXX"/></label><button disabled={busy}>Verify existing link</button></form>)}
        </article>
        <article><h2>Competitive awards</h2>
          {data.awards?.map(a=><div className={css.case} key={a.campaign}><small>{a.kind} · {a.campaign}</small>{itemName(a.item)}<em>{stamp(a.created_at)}</em></div>)}
          {!data.awards?.length && <p>No competitive awards yet.</p>}
          {owner ? <form onSubmit={e=>send({...form(e),action:"award",user,kind:award})}>
            <label>Competition round<input name="campaign" required minLength={3} maxLength={48} pattern="[a-zA-Z0-9_\-]+" placeholder="winter-final-01"/></label>
            <label>Award<select value={award} onChange={e=>setAward(e.target.value)}><option value="reward">Verified · cosmetic</option><option value="prize">Trusted · prize cosmetic</option><option value="crate">Trusted · one random unowned item</option></select></label>
            {award!=="crate" && <label>Vault item<select name="item">{supplies.map(s=><option key={s.id} value={s.id}>{s.name} · {s.kind}</option>)}</select></label>}
            <p>One award per round and identity. Delivery is immediate.</p>
            <button disabled={busy || (award==="reward"?!["Verified","Trusted"].includes(status.tier):status.tier!=="Trusted")}>Deliver to Vault</button></form> : <Link href="/player/cabinet">Open Player Vault <ChevronRight/></Link>}
        </article>
      </div>
      <div>
        <article><h2><CircleHelp/> {owner?"Account controls":"Reports and appeals"}</h2>
        {owner ? <Decision busy={busy} save={values=>send({...values,user})}/> :
          <form onSubmit={async e=>{const target=e.currentTarget;if(await send({...form(e),kind,handle})){target.reset();setHandle("")}}}>
            <label>How can we help?<select value={kind} onChange={e=>setKind(e.target.value)}><option value="report">Report a player</option><option value="appeal">Appeal a hold or decision</option><option value="recovery">Recover or change my main account</option></select></label>
            {kind==="report" && <label>Public DZN handle<input required list="rivals" maxLength={64} autoComplete="off" value={handle} onChange={e=>setHandle(e.target.value)} placeholder="Search by name or @handle"/>
            <datalist id="rivals">{players.map(p=><option key={p.handle} value={"@"+p.handle}>{p.name}</option>)}</datalist></label>}
            <label>What happened?<textarea name="detail" required minLength={10} maxLength={1000} rows={5} placeholder="Include the server, date and relevant details."/></label>
            <p>Only DZN’s platform owner reviews this request. Never include passwords, access tokens or proof codes.</p>
            <button className={css.cta} disabled={busy}>Submit privately</button>
          </form>}
        </article>
        {owner && !!data.evidence?.length && <article><h2>Repeated opponents</h2>
          <p>Totals per opponent over the last 24 hours. Check whether the server was hosting a deathmatch or a scheduled event.</p>
          {data.evidence.map((row,i)=><div key={i} className={css.case}><small>{row.server}</small>
            {row.matches} kills against one opponent<em>{stamp(row.first_at)} – {stamp(row.last_at)}</em></div>)}
        </article>}
        <article><h2>{owner?"Account history":"My cases"}</h2>
          {!data.cases.length && <p>No cases to show.</p>}
          {data.cases.map(c=><div className={css.case} key={c.id}><small>{c.kind} · {c.decision||"Open"}</small>
          <em>{stamp(c.created_at)} {c.reporter && " · From "+c.reporter}</em><p>{c.detail}</p>
          {c.response && <p><b>{c.reviewer||"DZN"}</b> · {c.response}</p>}
          {owner && !c.decision && <Decision busy={busy} entry={c} save={values=>send({...values,user,id:c.id})}/>}</div>)}
        </article>
      </div>
    </section>}
  </main>;
}

function Decision({entry,busy,save}:{entry?:Case;busy:boolean;save:(v:Record<string,unknown>)=>Promise<boolean|undefined>}) {
  return <form onSubmit={async e=>{e.preventDefault();const target=e.currentTarget;
    if(await save(Object.fromEntries(new FormData(target))))target.reset()}}>
    <label>Decision<select name="action" required defaultValue=""><option disabled value="">Choose a decision</option>
      {entry && <option value="dismiss">Close without changing access</option>}
      <option value="hold">Hold competitive rewards</option><option value="release">Release hold and clear active flags</option>
      {entry?.kind==="recovery" && <option value="reset">Release main binding after unlinking</option>}
    </select></label>
    {entry?.kind==="recovery" && <p>Verify evidence independently. Revoke old links and close pending claims first. Recovery requires fresh proof and preserves reward history.</p>}
    <label>Reason {entry && ["recovery","appeal"].includes(entry.kind)?"· visible to applicant":"· private"}<textarea name="note" rows={3} required minLength={5} maxLength={500}/></label>
    <button disabled={busy}>Record decision</button>
  </form>;
}
