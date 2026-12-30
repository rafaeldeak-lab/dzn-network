"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, BadgeCheck, ChevronDown, Check, FileText, Flag, Gamepad2, Gift, History, KeyRound, LoaderCircle, LockKeyhole, Monitor, Radio, RefreshCw, Search, ShieldCheck, Signal, X } from "lucide-react";
import { serverForCheck, type PlayerServer } from "@/lib/player-server-platform";
import { formatPublicServerName } from "@/lib/public-display-text";
import { supplies } from "@/lib/vault-supplies";
import { psnMessages } from "@/lib/player-link-status";
import { useActiveProof } from "./use-active-proof";
import { GameLinkGuide } from "./game-link-guide";
import s from "./fair-play-station.module.css";

type Status={tier:"Trusted"|"Verified"|"Explorer"|"Review";days:number;seconds?:number;connected?:number;handle?:string;previous?:string;pending?:number;proofExpires?:string|null;checked_at?:string;waiting?:string[]};
type Pilot={serverId:string;server:string;players:number;samples:number;latest?:string;synced?:string;failures:number;expires?:number;
  match?:{name:string;kills:number;deaths:number;pvp:number;suicides:number;joins:number;observations:number;lastSeen?:string}};
type Panel={servers:PlayerServer[]|null;status:Status;pilot?:Pilot;cases:{id:string;kind:string;created_at:string;decision?:string;detail:string;response?:string}[];
  awards:{kind:string;campaign:string;created_at:string;item:string}[]};
type Send=(body:Record<string,unknown>,url?:string)=>Promise<boolean>;
type Section="verify"|"rewards"|"help"|"cases";
const sections = [["verify","Verify",ShieldCheck],["rewards","Rewards",Gift],["help","Get help",Flag],["cases","My cases",History]] as const;
const helpTypes = [["report","Report a player",Flag],["appeal","Appeal a decision",FileText],["recovery","Recover account",KeyRound]] as const;
const messages:Record<string,string>={
  ...psnMessages,
  pilot:"Xbox testing is limited to the approved server owner.",
  xbox_missing:"Discord sign-in worked, but this Discord account has no Xbox connection.",
  xbox_revoked:"Discord’s Xbox connection has expired. Reconnect Xbox in Discord first.",
  xbox_unverified:"Discord hasn’t verified this Xbox account yet. Finish signing in to Xbox in Discord.",
  xbox_multiple:"Discord returned several verified Xbox accounts. Keep one connected so DZN can identify your gamertag.",
  xbox_name:"Discord didn’t return a usable Xbox gamertag. Check the gamertag in Connections and reconnect Xbox.",
  xbox_retry:"Discord couldn’t check Xbox. Try again shortly.",
};
const stamp=(value?:string)=>value?value.slice(0,16).replace("T"," ")+" UTC":"Waiting for data";
const oauth=(platform:"psn"|"xbox",serverId?:string)=>"/api/auth/discord/start?returnTo="+encodeURIComponent("/player/fair-play?connect="+platform)
  +(platform==="psn"&&serverId?"&serverId="+encodeURIComponent(serverId):"");
const api="/api/player/fair-play";

export function FairPlayStation(){
  const [panel,setPanel]=useState<Panel>();
  const [section,sectionTo]=useState<Section>("verify");
  const [choice,setChoice]=useState<string>();
  const [notice,notify]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const seq=useRef(0);
  const load=useCallback(async(initial=false)=>{
    const id=++seq.current;
    setLoading(true);
    try{
      const r=await fetch(api,{cache:"no-store"});
      if(!r.ok)throw Error();
      const next:Panel=await r.json();
      if(!next.status||id!==seq.current)return;
      if(initial){
        const url=new URL(location.href);
        const result=url.searchParams.get("result");
        const returningXbox=result?.startsWith("xbox") || result==="pilot";
        const returningPSN=!!result && (result==="connected" || Object.hasOwn(psnMessages,result));
        const platform=returningXbox?"Xbox":returningPSN?"PlayStation":url.hash==="#xbox"?"Xbox":url.hash==="#psn"?"PlayStation":undefined;
        const requested=returningXbox ? next.pilot?.serverId : url.searchParams.get("serverId");
        const selected=serverForCheck(next.servers??[],requested,platform);
        setChoice(selected?.id);
        if(result && Object.hasOwn(messages,result) &&
          (!returningXbox || selected?.platform==="Xbox") &&
          (!returningPSN || selected?.psn || next.servers?.length===0))notify(messages[result]);
        if(result){url.searchParams.delete("result");window.history.replaceState(window.history.state,"",url)}
        if(sections.some(([key])=>url.hash==="#"+key))sectionTo(url.hash.slice(1) as Section);
      }
      setPanel(next);setError(false);
    }catch{if(id===seq.current){setError(true);setPanel(undefined)}}
    finally{if(id===seq.current)setLoading(false)}
  },[]);
  useEffect(()=>{const id=setTimeout(()=>void load(true),0);return ()=>clearTimeout(id)},[load]);
  const servers=panel?.servers;
  const selected=serverForCheck(servers??[],choice);
  const pilot=selected?.platform==="Xbox" && panel?.pilot?.serverId===selected.id ? panel.pilot : null;
  const expires=pilot?.expires;
  const onXbox=!!pilot;
  const pilotVisible=onXbox && section==="verify";
  useEffect(()=>{
    if (!pilotVisible && !expires)return;
    function update(){if(document.visibilityState==="visible")void load()}
    const timer=pilotVisible?window.setInterval(update,60000):undefined;
    const expiry=expires?window.setTimeout(()=>void load(),Math.max(1000,expires-Date.now()+1000)):undefined;
    document.addEventListener("visibilitychange",update);
    return ()=>{clearInterval(timer);clearTimeout(expiry);document.removeEventListener("visibilitychange",update)};
  },[pilotVisible,expires,load]);

  const send:Send=async(body,url=api)=>{
    if(busy)return false;
    setBusy(true);notify("");
    try{
      const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const v=await r.json();
      notify(v.message??(r.ok?"Saved.":"Check your details and try again."));
      if(r.ok||r.status===409)await load();
      if(r.ok&&["appeal","report","recovery"].includes(String(body.kind))) sectionTo("cases");
      return r.ok;
    }catch{notify("Connection interrupted. Refresh before trying again.");return false}
    finally{setBusy(false)}
  };
  const status=panel?.status;
  function changeTab(tab:Section){sectionTo(tab);notify("")}
  return <main className={s.station}>
    <div className={s.top}>
      <Link href="/player"><ArrowLeft/>Player Hub</Link>
      <div>
        <button type="button" aria-label="Refresh Fair Play" title="Refresh" disabled={loading||busy} onClick={()=>{notify("");void load()}}><RefreshCw className={loading?s.spinning:""}/></button></div>
    </div>
    <header className={s.hero}>
      <div className={s.sky} aria-hidden="true"/>
      <div className={s.sparks} aria-hidden="true">{Array.from({length:25},(_,i)=><i key={i} style={{left:((i*37)%100)+"%",bottom:((i*17)%43)+"%",animationDelay:-(i*1.47)+"s",animationDuration:(6+i%7)+"s"}}/>)}</div>
      <div className={s.title}><small><span/> DZN NETWORK &nbsp; / &nbsp; PLAYER SECURITY</small>
        <h1>Fair Play</h1>
        <p>{status?.tier==="Review"?"Rewards on hold. You can appeal in Get help.":onXbox?"Test Xbox tracking without changing your main.":"One main account. Your stats and rewards."}</p>
      </div>
      <span className={s.gridRef} aria-hidden="true">+ &nbsp; 062 &nbsp; / &nbsp; 128 &nbsp; +</span>
    </header>
    <nav className={s.tabs} aria-label="Fair Play">
      {sections.map(([key,label,Icon])=><button key={key} aria-current={key===section?"page":undefined} onClick={()=>changeTab(key)} disabled={busy}>
        <Icon/>{label}{key==="cases"&&!!panel?.cases.length&&<b>{panel.cases.length}</b>}</button>)}
    </nav>
    {notice && <div role="status" className={s.notice}>{notice}<button aria-label="Dismiss" onClick={()=>notify("")}><X/></button></div>}
    {!panel||!status?<article className={s.loading} role="status">{error?<><p>Check your Discord sign-in and try again.</p><button onClick={()=>void load()}>Retry</button></>:<><LoaderCircle className={s.spinning}/> Checking access…</>}</article>:
    <div className={s.layout}>
      <article key={section} className={s.active}>
        {section==="verify"&&<>
          <div className={s.label}>
            <small><Radio/> {servers && servers.length>1?"Your servers":"Account check"}</small>
            {servers && servers.length>1 && <span>{servers.length} linked</span>}
          </div>
          {servers && servers.length>1 && <div className={s.picker}>
            <select aria-label="Choose linked server" value={selected?.id} disabled={loading||busy} onChange={e=>{
              const id=e.target.value;
              setChoice(id);notify("");
              const url=new URL(location.href);
              url.searchParams.set("serverId",id);
              if(url.hash==="#psn"||url.hash==="#xbox")url.hash="";
              window.history.replaceState(window.history.state,"",url);
            }}>
              {servers.map(server=><option key={server.id} value={server.id}>{server.platform} · {formatPublicServerName(server.name)}</option>)}
            </select><ChevronDown aria-hidden="true"/>
          </div>}
          {selected && servers?.length===1 && !pilot && <p className={s.single}>{formatPublicServerName(selected.name)}</p>}
          {!servers?<div role="status"><p>Couldn’t check your linked servers.</p><button type="button" className={s.secondary} disabled={loading} onClick={()=>void load()}>Try again</button></div>:
            pilot?<Xbox key={pilot.serverId} pilot={pilot}/>:
            !selected || selected.psn?<PlayStation key={selected?.id??"player"} server={selected} status={status} busy={busy} send={send}/>:
            <div key={selected.id} className={s.enter} role="status">
              <h2>{selected.platform==="PC"?<Monitor/>:<Gamepad2/>}{selected.platform==="Unconfirmed"?"Platform unconfirmed":selected.platform}</h2>
              <p>{selected.platform==="Xbox"?"Xbox verification is in testing. This server has no active test access.":
                selected.platform==="PC"?"PC tracking is coming soon. You don’t need to link an account yet.":
                "DZN couldn’t confirm this server for verification. Check the Nitrado service in your dashboard."}</p>
              {selected.platform==="Xbox" ? <GameLinkGuide mode="xbox" fairPlay/> :
                selected.platform==="PC" ? <GameLinkGuide mode="pc" fairPlay/> : null}
              <Link className={s.secondary} href="/dashboard">Open dashboard <ArrowRight/></Link>
            </div>}
          <footer><LockKeyhole/> Private</footer>
        </>}
        {section==="rewards"&&<Rewards panel={panel} busy={busy} send={send}/>}
        {section==="help"&&<Help busy={busy} send={send}/>}
        {section==="cases"&&<>
          <small><History/> Private history</small><h2>My cases</h2>
          {!panel.cases.length&&<><p>No reports or appeals yet.</p><button className={s.secondary} onClick={()=>changeTab("help")}>Get help <ArrowRight/></button></>}
          {panel.cases.map(c=><details key={c.id} className={s.detail}>
            <summary><span>{helpTypes.find(t=>t[0]===c.kind)?.[1]||c.kind} <em>{stamp(c.created_at)}</em></span><b>{c.decision||"Open"}</b><ChevronDown/></summary>
            <p>{c.detail}</p>{c.response&&<p><strong>DZN · </strong>{c.response}</p>}
          </details>)}
        </>}
      </article>
      <aside className={s.pass}>
        <div className={s.medal} aria-hidden="true"><i/><i/><div/></div>
        <div className={s.rank}><small>FAIR PLAY STATUS</small><h2>{status.tier}</h2></div>
        <div className={s.meterGroup}>
          <Gauge label="Membership" value={status.days} max={7} unit="days"/>
          <Gauge label="Verified play" value={Math.floor((status.seconds||0)/60)} max={300} unit="min"/>
        </div>
        <details className={s.explain}><summary>How to earn Trusted <ChevronDown/></summary>
          <p>Verify your main, be a member for 7 days and log 5 hours on a verified server. Only verified play counts towards this total.</p>
        </details>
      </aside>
    </div>}
  </main>
}

function Gauge({label,value,max,unit}:{label:string;value:number;max:number;unit:string}){
  const score=Math.max(0,Math.min(value,max));
  return <div className={s.gauge}><div>{label}<b>{score===max&&<Check/>}{score} / {max} {unit}</b></div>
    <div role="progressbar" aria-label={label} aria-valuenow={score} aria-valuemax={max} className={s.bar}><i style={{"--fill":(score/max*100)+"%"} as CSSProperties}/></div></div>
}

function Xbox({pilot:p}:{pilot:Pilot}){
  const m=p.match, ranked=m?m.pvp+m.suicides:0;
  return <div className={s.enter}>
    <h2><Gamepad2/> Xbox test <b className={s.tag}>Private pilot</b></h2>
    {!p.expires && <GameLinkGuide mode="pilot" fairPlay/>}
    <div className={s.server} data-warning={!!p.failures||!p.synced}><span className={s.beacon}/><div><strong>{p.server}</strong><em>{p.failures>0?"Last read failed":p.synced?"Last sync · "+stamp(p.synced):"Waiting for a sync"}</em></div>
      <Signal/></div>
    {!p.expires&&<>
      <p>On the Discord account you use for DZN, open <strong>Settings → Connections → Xbox</strong>. Sign in with the Microsoft account you play DayZ on, then come back here.</p>
      <a className={s.cta} href={oauth("xbox")}><Gamepad2/>Check my Xbox connection<ArrowRight/></a>
      <p>Player sightings count everyone on this server. They can’t confirm your gamertag.</p></>}
    {m?<><p className={s.success}><BadgeCheck/> Matched · {m.name}</p>
      <div className={s.stats}>{[[m.joins,"Joins"],[m.kills,"Kills"],[ranked,"Ranked deaths"],[Math.max(0,m.deaths-ranked),"Other deaths"]].map(([v,k])=><div key={k}><b>{v}</b><em>{k}</em></div>)}</div>
      <p>{m.observations} observations · {m.pvp} PvP deaths · {m.suicides} suicides</p></>:
      <><div className={s.stats}><div><b>{p.players}</b><em>Xbox {p.players===1?"profile":"profiles"}</em></div><div><b>{p.samples}</b><em>Player sightings</em></div></div>
        {p.expires&&<p>Xbox connected. We couldn’t match one player yet. Join this server with that gamertag and wait for the next sync.</p>}</>}
    {p.expires&&<a className={s.secondary} href={oauth("xbox")}><Gamepad2/>Recheck Xbox<ArrowRight/></a>}
    <details className={s.explain}><summary>{p.expires?"Check valid until "+stamp(new Date(p.expires).toISOString()):"How to connect Xbox"}<ChevronDown/></summary>
      <p>Open Discord Settings → Connections and link your Xbox account. Play on this server, then run the check. Your comparison stays in this browser for 30 minutes. It can’t replace a main or unlock rewards.</p>
    </details>
  </div>
}

function PlayStation({status:t,busy,send,server}:{status:Status;busy:boolean;send:Send;server?:PlayerServer}){
  const profile=server?"/player/profile?serverId="+encodeURIComponent(server.id)+"#game-account":"/player/profile#game-account";
  const verified=t.tier==="Verified"||t.tier==="Trusted";
  const hasCode=useActiveProof(t.proofExpires);
  const step=verified?3:!t.connected?0:t.previous||t.pending?2:1;
  const waiting=step===1 && t.waiting?.find(slug=>!server || server.slug===slug);
  if(t.tier==="Review")return <div className={s.enter}><h2><ShieldCheck/>Under review</h2>
    <p>Check My cases or request an appeal in Get help.</p>
    <Link href={profile} className={s.secondary}>View linked servers <ArrowRight/></Link>
    <a className={s.minor} href={oauth("psn",server?.id)}>Recheck PSN</a></div>;
  return <div className={s.enter}>
    <h2><Gamepad2/> PlayStation</h2>
    <div className={s.steps}>{["Connect","Find player",verified?"Verified":"Verify"].map((v,i)=><span data-done={step>i} aria-current={step===i?"step":undefined} key={v}><b>{step>i?<Check/>:i+1}</b>{v}</span>)}</div>
    {step < 2 && !waiting && <GameLinkGuide mode="standard" confirmed={step===1} fairPlay/>}
    {step===0?<><p><strong>Discord signed in.</strong> {t.handle ? "Your PlayStation check needs renewing." : "PlayStation hasn’t been confirmed yet."}</p>
      <p>In Discord, open Settings → Connections → PlayStation Network. Sign in with your main PSN, then return here. Authorise DZN to read your connections. This keeps your existing DZN login.</p>
      <a href={oauth("psn",server?.id)} className={s.cta}><ShieldCheck/> Check PSN with Discord <ArrowRight/></a></>:
      <><p className={s.success}><BadgeCheck/>{t.handle} · {verified?"DayZ stats linked":"PSN confirmed"}</p>
        {waiting&&<><p>Waiting for server activity. Play with your confirmed PSN and we’ll notify you in DZN when your stats link. No need to submit again.</p>
          <Link href={"/player/profile?gameServer="+encodeURIComponent(waiting)+"#game-account"} className={s.cta}>View automatic link <ArrowRight/></Link></>}
        {step===1&&!waiting&&<><p>{server?"Open your game account to match your recent DayZ activity on this server.":"Choose a server and press Link my stats once. DZN can keep checking while you play."}</p>
          <Link href={profile} className={s.cta}>{server?"Link my stats":"Find my server"} <ArrowRight/></Link></>}
        {step===2&&(!t.previous||!hasCode)&&<>
          <p>{t.previous?"A reviewer needs to check this link. If you haven’t heard from them, open Get help.":"Check your request for updates or retry after the next server sync."}</p>
          <Link href={profile} className={s.secondary}>View link requests <ArrowRight/></Link></>}
        {step===2&&t.previous&&hasCode&&<form onSubmit={async e=>{e.preventDefault();const target=e.currentTarget;if(await send({claim_id:t.previous,proof_code:new FormData(target).get("code")},"/api/player/game-identities/proof-code"))target.reset()}}>
          <p>A reviewer created a code valid until {stamp(t.proofExpires ?? undefined)}. If it hasn’t arrived in PlayStation messages, open Get help.</p>
          <label>PlayStation message code<input name="code" placeholder="DZN-XXXX-XXXX" required autoComplete="one-time-code" maxLength={20}/></label>
          <button disabled={busy} className={s.cta}><KeyRound/> Confirm code</button></form>}
        {step===3&&<><p>You’re verified. No PlayStation message or code needed.</p>
          <Link href={profile} className={s.secondary}>View linked servers <ArrowRight/></Link></>}
        {!verified && <a className={s.minor} href={oauth("psn",server?.id)}>Recheck PSN</a>}</>}
    <details className={s.explain}><summary>How verification works <ChevronDown/></summary>
      <p>DZN checks your verified Discord connection against the DayZ account on your server. Only manual reviews may need a message code. Recheck PSN every 30 days.</p>
      <Link href={profile}>Open link requests <ArrowRight/></Link>
    </details>
  </div>
}

function Rewards({panel,busy,send}:{panel:Panel;busy:boolean;send:Send}){
  const claimed=panel.awards?.some(a=>a.campaign==="trusted-welcome");
  return <><small><Gift/> Competitive rewards</small><h2>Trusted crate</h2>
    <div className={s.crate} aria-hidden="true"/>
    {claimed?<p>Collected · Check your Player Vault.</p>:panel.status.tier==="Trusted"?
      <button className={s.cta} disabled={busy} onClick={()=>send({kind:"welcome"})}>Open crate <ArrowRight/></button>:
      <p>Earn Trusted to unlock a new cosmetic.</p>}
    {panel.awards?.map(a=><div className={s.award} key={a.campaign}><BadgeCheck/>{supplies.find(v=>v.id===a.item)?.name||a.item}<em>{stamp(a.created_at)}</em></div>)}
    <Link className={s.secondary} href="/player/cabinet">Open Player Vault <ArrowRight/></Link></>
}

function Help({busy,send}:{busy:boolean;send:Send}){
  const [kind,choose]=useState("report");
  const [handle,set]=useState("");
  const [players,results]=useState<{name:string;handle:string}[]>([]);
  useEffect(()=>{
    if(kind!=="report")return;
    const c=new AbortController();
    const timer=setTimeout(()=>void fetch("/api/player/rivals?q="+encodeURIComponent(handle.replace(/^@/,"")),{cache:"no-store",signal:c.signal})
      .then(r=>r.json()).then(v=>{if(!c.signal.aborted)results(v.players??[])}).catch(()=>{}),200);
    return ()=>{clearTimeout(timer);c.abort()};
  },[handle,kind]);
  const submit=async(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();await send({kind,handle,detail:new FormData(e.currentTarget).get("detail")});
  };
  return <><small><LockKeyhole/> Private support</small><h2>Get help</h2>
    <div className={s.types}>{helpTypes.map(([key,text,Icon])=><button key={key} aria-pressed={kind===key} disabled={busy} onClick={()=>choose(key)}><Icon/>{text}</button>)}</div>
    <form key={kind} onSubmit={submit}>
      {kind==="report"&&<label><Search/> Public DZN handle<input list="rival-list" required value={handle} onChange={e=>set(e.target.value)} placeholder="Search name or @handle" maxLength={64} autoComplete="off"/>
        <datalist id="rival-list">{players.map(p=><option key={p.handle} value={"@"+p.handle}>{p.name}</option>)}</datalist></label>}
      <label>What happened?<textarea name="detail" placeholder="Include the server, date and details. Never send a code or password." required minLength={10} maxLength={1000} rows={3}/></label>
      <button type="submit" disabled={busy} className={s.cta}>{busy?"Sending…":"Submit privately"}<ArrowRight/></button>
    </form></>
}
