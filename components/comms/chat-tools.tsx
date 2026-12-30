"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, AtSign, Bell, Check, Star, LockKeyhole, Search, X, Plus } from "lucide-react";
import { mentionHash, MentionButton, parseMentionHash, useMentionAlerts, type MentionAlert } from "./mention-alerts";
import { sendCommsMessage, updateConversation, type CommsChannel, type CommsHistoryMessage } from "./comms-history-client";
import { ReleasePing } from "./release-alerts";
import { syncPushPreferences } from "./push-settings";
import ui from "./chat.module.css";
import { chatTags } from "@/lib/comms-mentions";

export function ChatPrivacy(){
  return <Link className={ui.privacy} href="/terms#chat" target="_blank" rel="noopener noreferrer">
    <LockKeyhole size={13} aria-hidden="true"/> Chat terms &amp; privacy
    <span className="sr-only"> (opens in a new tab)</span>
  </Link>;
}

export function Sheet({title,close,children}:{title:string;close:()=>void;children:ReactNode}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} aria-label={title} className={ui.sheet} onCancel={close} onClick={e=>{if(e.target===ref.current)close();}}>
    <div>
      <header><h2>{title}</h2><button type="button" aria-label="Close" onClick={close}><X size={20}/></button></header>
      {children}
    </div>
  </dialog>;
}

const stickers = {
  camp:["⛺","Base camp"], coast:["🌊","Back to the coast"], loot:["🎒","Loot run"],
  danger:["☣️","Hot zone"], squad:["🫡","On my way"], infected:["🧟","Infected!"],
  beans:["🥫","Got beans?"], sniper:["🎯","Nice shot"], meds:["🩹","Need meds"]
};
function Sticker({id}:{id:string}){
  const [icon,label]=stickers[id as keyof typeof stickers];
  return <span className={ui.sticker} data-art={id}><span aria-hidden>{icon}</span>{label}</span>;
}
const gifs = {
  gg:"GG good game win", hype:"Let’s go hype excited", rip:"RIP back to the coast dead", lol:"LOL laugh funny",
  squad:"Squad up team", oops:"Oops sorry", clutch:"Clutch last alive", brb:"Be right back looting"
};
const emojiSets = [
  ["Popular","😂laugh 🔥fire 💜heart 👍yes 🫡salute 💀skull 🚀boost 👀eyes 🥳party 🫶love 🙌yay 👏clap 😎cool 🤣lol 🏆trophy 👋wave"],
  ["Faces","😀grin 😃smile 😁happy 😅sweat 😉wink 😊blush 😇angel 😍love 🥰hearts 😘kiss 😋yum 😜tongue 🤪crazy 🤔think 🤫quiet 😬grimace 🙄eyes 🫠melt 🥹moved 😭cry 😱scream 🥺please 😢sad 😤mad 😡angry 🤯mind 🥶cold 😴sleep 🤡clown 👻ghost 🤖robot 😈devil 😮wow"],
  ["Gestures","👎no 👌ok ✌peace 🤞luck 🤙call 🤝deal 🙏thanks 💪strong 👊fist 👉right 👈left 👆up 👇down 🤚stop 👐hands 🫵you"],
  ["Survival","🧟zombie 🪖helmet 🎒bag 🥾boot 🧤gloves 🧢cap 🔦light 🔪knife 🪓axe 🪚saw 🔨hammer 🛠tools 🧱brick 🛢barrel ⛺camp 🏕camp 🧭compass 🗺map 🚗car 🚁heli 🛶boat 🌲tree 🐻bear 🐺wolf 🦌deer 🐔chicken 🥫food 🍎apple 💧water 🩹bandage 🩸blood 💊pills"],
  ["Symbols","💯hundred 💥boom ⚡lightning ✨sparkle ⭐star 🎉party 🥇first 🎯target 🎮game 👑crown ✅check ❌cross ⛔stop 🚨alert 🔔bell 💬chat 💙blue 💚green 🖤black 💛yellow 🧡orange 💔broken 💕love 💎diamond"]
];
function Gif({id}:{id:string}) {
  const label=gifs[id as keyof typeof gifs];
  return <span className={ui.gif}><Image unoptimized src={"/comms/"+id+".gif"} width={240} height={136} alt={label}/><span>{label}</span></span>;
}
function highlightTags(text: string) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const tag of chatTags(text)) {
    parts.push(text.slice(cursor, tag.start), <mark key={tag.start} className={ui.tag}>{text.slice(tag.start, tag.end)}</mark>);
    cursor = tag.end;
  }
  return [...parts, text.slice(cursor)];
}
export function MessageBody({body, tagged, personal}:{body:string;tagged?:boolean;personal?:boolean}) {
  return <div className={ui.body} data-personal={personal || undefined}>{body.split(/(\[(?:GIF|Sticker):[a-z]+\])/g).map((part,i)=>{
    if (tagged && !(i%2)) return highlightTags(part);
    const id=part.slice(part.indexOf(":")+1,-1);
    if(i%2 && part.startsWith("[Sticker:"))return Object.hasOwn(stickers,id) && i<8?<Sticker id={id} key={i}/>:part;
    return i%2 && Object.hasOwn(gifs,id) && i<8 ? <Gif key={i} id={id}/> : part;
  })}</div>;
}
export function Picker({mode:initialMode,close,pick,allowed,chosen=[]}:{mode:"emoji"|"gif"|"react";close:()=>void;pick:(symbol:string)=>void;allowed?:string[];chosen?:string[]}) {
  const [mode,select]=useState<"emoji"|"gif"|"react"|"sticker">(initialMode);
  const [query,setQuery]=useState("");
  const [recent]=useState<string[]>(()=>{
    try {
      const list=JSON.parse(localStorage.getItem("dzn.chat.recent")||"[]");
      if(Array.isArray(list))return list.filter(item=>typeof item==="string").slice(0,12);
    } catch {}
    return [];
  });
  function choose(item:string){
    try{localStorage.setItem("dzn.chat.recent",JSON.stringify([item,...recent.filter(x=>x!==item)].slice(0,12)));}catch{}
    pick([...item][0]);
  }
  const [favourites,setFavourites]=useState<string[]>(()=>{
    try {
      const ids=JSON.parse(localStorage.getItem("dzn.chat.gif-stars")||"[]");
      if(Array.isArray(ids))return ids.filter(id=>Object.hasOwn(gifs,id));
    } catch {}
    return [];
  });
  function star(id:string){
    const next=favourites.includes(id)?favourites.filter(g=>g!==id):[id,...favourites];
    setFavourites(next);
    try{localStorage.setItem("dzn.chat.gif-stars",JSON.stringify(next));}catch{}
  }
  const q=query.toLowerCase().trim();
  const frequent=recent.filter(item=>emojiSets.some(([,items])=>items.split(" ").includes(item)));
  const catalog=[...(frequent.length&&!q?[["Frequent",frequent.join(" ")]]:[]),...emojiSets].map(([title,list])=>({title,items:list.split(" ").filter(item=>(!allowed || allowed.includes([...item][0])) && (title.toLowerCase()+" "+item).includes(q))})).filter(group=>group.items.length);
  const choices=Object.entries(gifs).sort(([a],[b])=>Number(favourites.includes(b))-Number(favourites.includes(a))).filter(([id,label])=>(id+" "+label.toLowerCase()).includes(q));
  const art=Object.entries(stickers).filter(([id,[,label]])=>(id+" "+label.toLowerCase()).includes(q));
  return <Sheet title={mode==="sticker"?"Stickers":mode==="gif"?"DZN GIFs":mode==="react"?"React to message":"Emoji"} close={close}>
    {mode!=="react" && <div className={ui.tabs}>{(["emoji","gif","sticker"] as const).map((id,i)=>
      <button key={id} aria-pressed={mode===id} onClick={()=>{select(id);setQuery("");}}>{["Emoji","GIFs","Stickers"][i]}</button>)}</div>}
    <label className={ui.search}><Search size={18}/><input aria-label="Search picker" placeholder={mode==="gif"?"Search GIFs":mode==="sticker"?"Search stickers":"Search emoji"} value={query} onChange={e=>setQuery(e.target.value)}/></label>
    {mode==="react" && <p>Tap a highlighted emoji to remove your reaction.</p>}
    <div className={ui.options}>
      {mode==="sticker"?<div className={ui.art}>{art.map(([id])=><button key={id} onClick={()=>pick("[Sticker:"+id+"]")}><Sticker id={id}/></button>)}</div>:mode==="gif"? <div className={ui.gifs}>{choices.map(([id,label])=><div key={id}>
          <button type="button" aria-label={label} onClick={()=>pick("[GIF:"+id+"]")}><Gif id={id}/></button>
          <button className={ui.star} aria-label={"Favourite "+label} aria-pressed={favourites.includes(id)} onClick={()=>star(id)}><Star size={15}/></button>
        </div>)}</div>
        :catalog.map(({title,items})=><section key={title}><h3>{title}</h3><div className={ui.emojis}>{items.map(item=>{
          const [symbol,...name]=[...item];
          return <button type="button" key={item} aria-pressed={chosen.includes(symbol)} title={name.join("")} aria-label={symbol+" "+name.join("")} onClick={()=>choose(item)}>{symbol}</button>;
        })}</div></section>)}
      {!(mode==="gif"?choices:mode==="sticker"?art:catalog).length && <p>No matches. Try another search.</p>}
    </div>
  </Sheet>;
}

type Invite={slug:string;sender:string;name:string};
type Room={slug:string;name:string;activity:string|null;latest:string|null;created_at:string|null;mention:number;latest_tag?:string;tag_at?:string;members:string;pending:number};
type Inbox={me?:string;release?:string;platformOwner?:boolean;rooms:Room[];requests:Invite[];mentions?:MentionAlert[]};
const empty:Inbox={rooms:[],requests:[]};
const prefKey="dzn.chat.alerts";
export function useInbox(enabled:boolean,current:string) {
  const [data,setData]=useState<Inbox>(empty);
  const [notice,setNotice]=useState<string|MentionAlert>("");
  const {mentions,publish}=useMentionAlerts();
  const [unread,setUnread]=useState<string[]>([]);
  const [mode,setMode]=useState("priority");
  const [quiet,setQuiet]=useState<string[]>([]);
  const [pushError,setPushError]=useState("");
  const [revision,refresh]=useState(0);
  const before=useRef<Inbox|null>(null);
  const active=useRef(current);
  useEffect(()=>{active.current=current;},[current]);
  useEffect(()=>()=>publish([]),[enabled,publish]);
  useEffect(()=>{
    if (!enabled) return;
    const controller=new AbortController();
    let timer:number;
    let busy=false;
    async function read(){
      if (busy || document.hidden || controller.signal.aborted) return;
      busy=true;
      let retry=true;
      try {
        const res=await fetch("/api/comms/conversations",{cache:"no-store",credentials:"same-origin",redirect:"error",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
        if (controller.signal.aborted) return;
        if ([401,403,404].includes(res.status)) {
          retry=false; before.current=null; setData(empty); setNotice(""); setUnread([]); publish([]); return;
        }
        if (!res.ok) return;
        const next=await res.json() as Inbox;
        if (controller.signal.aborted || !Array.isArray(next.rooms) || !Array.isArray(next.requests)) return;
        let pref="priority";
        try {pref=localStorage.getItem(prefKey)||pref;} catch {}
        setMode(pref);
        let muted:string[]=[];
        try{const items=JSON.parse(localStorage.getItem("dzn.chat.quiet")||"[]");if(Array.isArray(items))muted=items;}catch{}
        setQuiet(muted);
        const prev=before.current;
        const tags=(next.mentions??[]).flatMap(tag=>{
          const room=next.rooms.find(r=>r.slug===tag.slug);
          return room && parseMentionHash(mentionHash(tag)) && typeof tag.created_at==="string"
            ? [{...tag,room:room.name}] : [];
        });
        publish(tags);
        // Group a burst into one pop-up. All unread items remain in both bells.
        // Remember only opaque IDs, so a page change can't replay the same pop-up.
        const shown=new Set(prev?.mentions?.map(t=>t.id));
        try {
          const saved=JSON.parse(sessionStorage.getItem("dzn.chat.shownTags")||"[]");
          if(Array.isArray(saved)) saved.forEach(id=>shown.add(id));
          sessionStorage.setItem("dzn.chat.shownTags",JSON.stringify(tags.map(t=>t.id)));
        } catch {}
        const tag=tags.find(t=>!shown.has(t.id) && !muted.includes(t.slug) && window.location.hash!==mentionHash(t));
        const fresh=next.rooms.filter(r=>{
          const old=prev?.rooms.find(x=>x.slug===r.slug);
          return old && r.slug!==active.current && r.latest && r.latest!==old.latest && (!old.created_at || (r.created_at||"")>=old.created_at);
        });
        const alert=fresh.find(r=>{
          if (muted.includes(r.slug) || tags.some(t=>t.id===r.latest)) return false;
          const old=prev?.rooms.find(x=>x.slug===r.slug);
          // Another message may arrive between the tag and the next inbox poll.
          const tagged=r.latest_tag && r.latest_tag!==old?.latest_tag && (r.tag_at||"")>=(old?.created_at||"");
          return pref==="all" || r.mention || tagged || r.slug!=="global-chat";
        });
        if (pref!=="mute" && tag) setNotice(tag);
        else if (pref!=="mute" && prev) {
          if(next.requests.some(r=>!prev.requests.some(i=>i.slug===r.slug))) setNotice("requests");
          else if(alert) setNotice(alert.slug);
        }
        setUnread(old=>next.rooms.filter(r=>r.slug!==active.current && (old.includes(r.slug)||fresh.includes(r))).map(r=>r.slug));
        before.current=next; setData(next);
      } catch { /* Retry a transient outage without manufacturing activity. */ }
      finally {busy=false; if(retry && !controller.signal.aborted) timer=window.setTimeout(read,active.current?9000:20000);}
    }
    function wake(){window.clearTimeout(timer); void read();}
    void read();
    document.addEventListener("visibilitychange",wake);
    return ()=>{controller.abort();window.clearTimeout(timer);document.removeEventListener("visibilitychange",wake);};
  },[enabled,revision,publish]);
  useEffect(()=>{if(!notice)return;const timer=window.setTimeout(()=>setNotice(""),6500);return ()=>window.clearTimeout(timer);},[notice]);
  function syncDevice(value:string,rooms:string[]) {
    void syncPushPreferences(value==="mute",rooms).then(()=>setPushError(""))
      .catch(()=>setPushError("Push settings couldn’t sync. Check your connection and try again."));
  }
  function preference(value:string) {
    syncDevice(value,quiet);
    try {localStorage.setItem(prefKey,value);} catch {}
    setMode(value); setNotice("");
  }
  function seen(slug:string){setUnread(prev=>prev.filter(s=>s!==slug));setNotice("");}
  function toggleQuiet(slug:string){
    const next=quiet.includes(slug)?quiet.filter(s=>s!==slug):[slug,...quiet].slice(0,50);
    setQuiet(next); setNotice("");
    syncDevice(mode,next);
    try{localStorage.setItem("dzn.chat.quiet",JSON.stringify(next));}catch{}
  }
  const visibleNotice=typeof notice==="string" || mentions.some(t=>t.id===notice.id) ? notice : "";
  return {quiet,toggleQuiet,pushError,data:enabled?data:empty,notice:enabled?visibleNotice:"",unread,seen,mode,preference,refresh:()=>refresh(v=>v+1)};
}
export function Notice({slug,close,open}:{slug:string|MentionAlert;close:()=>void;open:(slug:string)=>void}) {
  if(!slug)return null;
  return <div role="status" className={ui.notice}>
    {typeof slug==="string" ?
      <button type="button" onClick={()=>open(slug)}><Bell size={17}/>{slug==="requests"?"New chat invitation":slug==="global-chat"?"New message in Global Chat":"New private message"}<ArrowRight size={16}/></button> :
      <MentionButton tag={slug} close={close} className={ui.tagAlert}>
        <AtSign size={21} aria-hidden="true"/>
        <span>You were mentioned in {slug.slug==="global-chat"?"Global Chat":"a private chat"}<strong>Jump to message <ArrowRight size={15}/></strong></span>
      </MentionButton>}
    <button type="button" aria-label="Dismiss notification" onClick={close}><X size={17}/></button>
  </div>;
}
export function SiteAlerts(){
  const router=useRouter();
  const inbox=useInbox(true,"");
  return <><ReleasePing remote={inbox.data.release} muted={inbox.mode==="mute"} blocked={!!inbox.notice}/>
    <Notice slug={inbox.notice} close={()=>inbox.seen("")} open={slug=>{ router.push("/community#"+encodeURIComponent(slug)); }}/></>;
}

export function Conversations({inbox,close,open,initial,group}:{group?:string;inbox:ReturnType<typeof useInbox>;close:()=>void;open:(slug:string)=>void;initial?:{id:string;name:string}}) {
  const [contacts,setContacts]=useState<{id:string;name:string}[]>([]);
  const [picked,setPicked]=useState<Record<string,string>>(initial?{[initial.id]:initial.name}:{});
  const [query,setQuery]=useState("");
  const [name,setName]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    void fetch("/api/comms/conversations?contacts=1",{signal:controller.signal,cache:"no-store",redirect:"error"}).then(r=>r.json()).then(res=>{
      if(Array.isArray(res.contacts))setContacts(res.contacts);
    }).catch(()=>{});
    return ()=>controller.abort();
  },[]);
  const ids=Object.keys(picked);
  const handle="@"+query.trim().replace(/^@/,"");
  function toggle(key:string,label:string) {
    const next={...picked};
    if(Object.hasOwn(next,key)) delete next[key];
    else if(group){setPicked({[key]:label});setQuery("");return;}
    else if(ids.length<9) next[key]=label;
    setPicked(next);setQuery("");setError("");
  }
  async function submit(input:Parameters<typeof updateConversation>[0]){
    if(busy)return;
    setBusy(true);setError("");
    try {
      const result=await updateConversation(input);
      inbox.refresh();
      if(typeof result.slug==="string")open(result.slug);
      else close();
    } catch(e){setError(e instanceof Error?e.message:"Please retry.");}
    finally{setBusy(false);}
  }
  return <Sheet title={group?"Invite a player":"New conversation"} close={close}>
    {!group && inbox.data.requests.length>0 && <div className={ui.requests}><h3>Invitations</h3>{inbox.data.requests.map(i=><div key={i.slug}><strong>{i.sender} · {i.name}</strong>
      <button disabled={busy} onClick={()=>submit({action:"accept",slug:i.slug})}>Accept</button><button disabled={busy} onClick={()=>submit({action:"decline",slug:i.slug})}>Decline</button></div>)}</div>}
    <p>{group?"Choose a player to invite to this group.":"Choose one player for a DM or up to nine for a group."} Invites last seven days.</p>
    <label className={ui.search}><Search size={17}/><input value={query} maxLength={60} onChange={e=>setQuery(e.target.value)} placeholder="Recent player or @public-handle" aria-label="Find a player"/></label>
    <div className={ui.chips}>{ids.map(id=><button key={id} onClick={()=>toggle(id,picked[id])}>{picked[id]} <X size={15}/></button>)}</div>
    <div className={ui.list}>
      {contacts.filter(c=>c.name.toLowerCase().includes(query.toLowerCase())).map(c=><button key={c.id} aria-pressed={!!picked[c.id]} onClick={()=>toggle(c.id,c.name)}>{c.name}{picked[c.id]?<Check size={16}/>:<Plus aria-hidden size={16}/>}</button>)}
      {/^@[a-z0-9_.-]{2,60}$/i.test(handle) && <button onClick={()=>toggle(handle,handle)}>Use DZN handle {handle}</button>}
      {!contacts.length && !query && <p>Enter the handle from a public player profile.</p>}
    </div>
    {ids.length>1 && <input className={ui.input} aria-label="Group name" placeholder="Group name (optional)" maxLength={40} value={name} onChange={e=>setName(e.target.value)}/>}
    <ChatPrivacy/>
    {error && <p role="alert">{error}</p>}
    <button className={ui.primary} disabled={busy||!ids.length} onClick={()=>submit(group?{action:"invite",slug:group,recipients:ids}:{action:"create",name,recipients:ids})}>{busy?"Working…":group?"Send invitation":ids.length>1?"Create group & invite":"Start direct message"}</button>
  </Sheet>;
}

export function Forward({message,channels,source,close,done}:{message:CommsHistoryMessage;channels:CommsChannel[];source:string;close:()=>void;done:(slug:string)=>void}) {
  const [target,setTarget]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [id]=useState(()=>crypto.randomUUID());
  async function send(){
    setBusy(true);setError("");
    try{await sendCommsMessage(target,message.body,id,{forwardFrom:message.id});done(target);}
    catch(e){setError(e instanceof Error?e.message:"Forward failed.");setBusy(false);}
  }
  const choices=channels.filter(c=>c.slug!==source);
  return <Sheet title="Forward message" close={close}>
    <blockquote>{message.body}</blockquote>
    <p>This sends a separate copy. Deleting the original won’t remove the copy.</p>
    <div className={ui.list}>{choices.map(c=><button key={c.slug} disabled={busy} aria-pressed={target===c.slug} onClick={()=>setTarget(c.slug)}>{c.name} {c.slug===target?<Check size={16}/>:null}</button>)}</div>
    {!choices.length && <p>Start a direct message or group to get another destination.</p>}
    {target==="global-chat" && <p role="alert">Everyone in Global Chat will see this private message.</p>}
    {error && <p role="alert">{error}</p>}
    <button disabled={!target||busy} className={ui.primary} onClick={send}>{busy?"Sending…":target==="global-chat"?"Forward publicly":"Forward"}</button>
  </Sheet>;
}
