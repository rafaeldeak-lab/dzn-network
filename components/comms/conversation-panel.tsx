"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, Crown, LogOut, Pin, Search, UserPlus, Users } from "lucide-react";
import { ChatPrivacy, Sheet, type useInbox } from "./chat-tools";
import { updateConversation, type CommsChannel } from "./comms-history-client";
import ui from "./chat.module.css";

type Inbox=ReturnType<typeof useInbox>;
type Member={key:string;name:string;role:"member"|"moderator"|"owner"|"pending";self:boolean};
type Mutation=Parameters<typeof updateConversation>[0];

export function RoomList({channels,inbox,current,open}:{channels:CommsChannel[];inbox:Inbox;current:string;open:(slug:string)=>void}){
  const [query,search]=useState("");
  const [pins,setPins]=useState<string[]>(()=>{
    try{const stored=JSON.parse(localStorage.getItem("dzn.pinned.rooms")||"[]");if(Array.isArray(stored))return stored;}catch{}
    return [];
  });
  function pin(id:string) {
    const next=pins.includes(id)?pins.filter(i=>i!==id):[id,...pins].slice(0,20);
    setPins(next);
    try{localStorage.setItem("dzn.pinned.rooms",JSON.stringify(next));}catch{}
  }
  const rooms=inbox.data.rooms.length?inbox.data.rooms.filter(r=>r.slug!=="global-chat")
    :channels.filter(c=>c.kind==="private_group").map(c=>({...c,activity:null,members:"",pending:0}));
  const list=rooms.filter(r=>(r.name+" "+r.members).toLowerCase().includes(query.toLowerCase().trim()))
    .sort((a,b)=>Number(pins.includes(b.slug))-Number(pins.includes(a.slug)) || (b.activity||"").localeCompare(a.activity||""));
  return <div className={ui.rooms}>
    {rooms.length>0 && <label className={ui.search}><Search size={16}/><input placeholder="Find a chat" aria-label="Find a chat" value={query} onChange={e=>search(e.target.value)}/></label>}
    {!list.length && !!query && <p>No conversations found</p>}
    {list.map(room=>{
      const direct=room.slug.startsWith("dm-");
      const pinned=pins.includes(room.slug);
      const fresh=inbox.unread.includes(room.slug);
      return <div key={room.slug} data-current={current===room.slug}>
        <button onClick={()=>open(room.slug)} aria-current={current===room.slug?"page":undefined}>
          <span>{direct?room.name.slice(0,1).toUpperCase():<Users size={16}/>}</span>
          <span><strong>{room.name}</strong><small>{fresh?"● New · ":""}{direct?"DM":"Group"}{room.pending?" · Invited":""}{room.activity?" · "+room.activity.slice(5,16).replace("T"," "):""}</small></span>
        </button>
        <button aria-pressed={pinned} aria-label={(pinned?"Unpin ":"Pin ")+room.name} onClick={()=>pin(room.slug)}><Pin size={15}/></button>
      </div>;
    })}
  </div>;
}

export function RoomDetails({inbox,slug,title,close,invite,leave}:{
  inbox:Inbox;slug:string;title:string;close:()=>void;invite:()=>void;leave:()=>void
}){
  const [list,setList]=useState<Member[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [version,reload]=useState(0);
  const [name,setName]=useState(title);
  const [status,setStatus]=useState("");
  const group=slug.startsWith("group-");
  const role=list.find(m=>m.self)?.role;
  const owner=role==="owner";
  const quiet=inbox.quiet.includes(slug);
  const room=inbox.data.rooms.find(r=>r.slug===slug);
  useEffect(()=>{
    if(!group)return;
    const controller=new AbortController();
    void fetch("/api/comms/conversations?members="+encodeURIComponent(slug),{signal:controller.signal,cache:"no-store",redirect:"error"})
      .then(async r=>{
        if(!r.ok)throw Error();
        const next=await r.json();
        if(!controller.signal.aborted)setList(next.roster);
      }).catch(()=>{if(!controller.signal.aborted){setList([]);setError("Members unavailable. Reopen details to retry.");}});
    return ()=>controller.abort();
  },[group,slug,version]);
  async function change(input:Mutation,question?:string){
    if(busy || (question && !window.confirm(question)))return;
    setBusy(true);setError("");setStatus("");
    try{
      await updateConversation(input);
      setStatus(input.action==="rename"?"Group renamed.":"Group updated.");
      inbox.refresh();reload(n=>n+1);
    }catch(e){setError(e instanceof Error?e.message:"Could not update this group.");}
    finally{setBusy(false);}
  }
  return <Sheet title={room?.name||title} close={close}>
    <div className={ui.list}>
      <button onClick={()=>inbox.toggleQuiet(slug)}>{quiet?"Unmute conversation":"Mute conversation"}{quiet?<Bell size={16}/>:<BellOff size={16}/>}</button>
      {inbox.pushError && <p role="alert">{inbox.pushError}</p>}
      {owner && <button disabled={busy || list.length>=10} onClick={invite}>Invite a player <UserPlus size={18}/></button>}
    </div>
    {owner && <div className={ui.rename}>
      <input className={ui.input} aria-label="Group name" maxLength={40} value={name} onChange={e=>setName(e.target.value)}/>
      <button disabled={busy || !name.trim() || name.trim()===(room?.name||title)} onClick={()=>change({action:"rename",slug,name})}>Rename</button>
    </div>}
    {error && <p role="alert">{error}</p>}{status && <p role="status">{status}</p>}
    <h3>{group?"Group members":"Direct message"}</h3>
    {group ? <div className={ui.people}>{list.map(m=><div key={m.key}>
      <strong>{m.role==="owner" && <Crown size={14}/>} {m.name}{m.self?" (you)":""}</strong><small>{m.role}</small>
      {owner && m.role==="pending" && <button disabled={busy} onClick={()=>change({action:"cancel",slug,target:m.key},"Cancel this invitation?")}>Cancel invite</button>}
      {!m.self && m.role!=="pending" && m.role!=="owner" && (owner||role==="moderator"&&m.role==="member") &&
        <details><summary>Manage</summary>
          {owner && <>
            <button disabled={busy} onClick={()=>change({action:m.role==="moderator"?"demote":"promote",slug,target:m.key})}>{m.role==="moderator"?"Remove moderator role":"Make moderator"}</button>
            <button disabled={busy} onClick={()=>change({action:"transfer",slug,target:m.key},"Transfer ownership to "+m.name+"? You will become a member and pending invitations will be cancelled.")}>Transfer ownership</button>
          </>}
          <button disabled={busy} onClick={()=>change({action:"remove",slug,target:m.key},"Remove "+m.name+"? They cannot rejoin this group.")}>Remove from group</button>
        </details>}
    </div>)}</div>:<p>{room?.members}{room?.pending?" · Invitation pending":""}</p>}
    {owner && <p>Moderators can remove regular members. Transfer ownership before leaving a group with other members.</p>}
    <ChatPrivacy/>
    <button className={ui.leave} disabled={busy} onClick={leave}><LogOut size={15}/> Leave conversation</button>
  </Sheet>;
}
