"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Bell, BellRing, X } from "lucide-react";
import { DZN_OFFICIAL_UPDATES } from "@/lib/dzn-updates";

const current=DZN_OFFICIAL_UPDATES[0].id;
const setting="dzn.release.follow";
const read="dzn.release.read";
const ping="dzn.release.ping";
const change="dzn:release-change";
function subscribe(wake:()=>void) {
  window.addEventListener("storage",wake);
  window.addEventListener(change,wake);
  return ()=>{window.removeEventListener("storage",wake);window.removeEventListener(change,wake);};
}
function value(key:string){
  try{return localStorage.getItem(key)??"";}catch{return "";}
}
function save(key:string,id:string){
  try{localStorage.setItem(key,id); window.dispatchEvent(new Event(change));return true;}catch{return false;}
}
function useSetting(key:string) {
  return useSyncExternalStore(subscribe,()=>value(key),()=>"");
}

export function markReleaseRead(){save(read,current);save(ping,current);}
export function useFollowedRelease(){
  const fresh=useReleaseBadge();
  return useSetting(setting)==="yes" && fresh;
}
export function FollowUpdates({reading=false}:{reading?:boolean}) {
  const following=useSetting(setting)==="yes";
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    if(reading)markReleaseRead();
  },[reading]);
  return <div>
    <button type="button" className="flex min-h-10 min-w-0 items-center gap-2 rounded-[9px] bg-[#292643] px-[11px] py-2 text-[.8rem] font-[650] text-[#e4deff] hover:brightness-125 aria-pressed:bg-[#173136] aria-pressed:text-[#7ce9d4]" aria-pressed={following} onClick={()=>{
      if(!following){save(read,current);save(ping,current);}
      setFailed(!save(setting,following?"no":"yes"));
    }}>
      {following?<BellRing size={16}/>:<Bell size={16}/>}
      {following?"Following DZN Updates":"Follow DZN Updates"}
    </button>
    {failed && <p role="alert">Enable site storage to save this choice.</p>}
  </div>;
}

export function useReleaseBadge(remote?:string) {
  const seen=useSetting(read);
  return seen!==(remote||current);
}

// One digest per new release on this browser, including releases discovered by a running inbox.
export function ReleasePing({remote,blocked,reading,muted}:{remote?:string;blocked:boolean;reading?:boolean;muted:boolean}){
  const following=useSetting(setting)==="yes";
  const latest=remote||current;
  const fresh=useReleaseBadge(latest);
  const [shown,show]=useState("");
  useEffect(()=>{
    if(!following || muted || blocked || !fresh || (reading && latest===current))return;

    function offer(){
      if(document.hidden || value("dzn.chat.alerts")==="mute" || value(ping)===latest || value(read)===latest || !save(ping,latest))return;
      show(latest);

    }
    offer();
    document.addEventListener("visibilitychange",offer);
    return ()=>document.removeEventListener("visibilitychange",offer);
  },[following,muted,blocked,fresh,reading,latest]);
  useEffect(()=>{
    if(!shown)return;
    const timer=window.setTimeout(()=>show(""),8500);
    return ()=>window.clearTimeout(timer);
  },[shown]);
  if(!following||blocked||muted||!fresh||shown!==latest)return null;
  return <div role="status" className="fixed top-[max(env(safe-area-inset-top),4.5rem)] right-4 z-[115] flex max-w-[calc(100vw-2rem)] items-center rounded-xl border border-[#9784eb87] bg-[#181830] p-1.5 text-sm font-bold text-white shadow-xl">
    <a role="button" className="flex min-h-10 items-center gap-2 px-2" href="/community#dzn-updates" onClick={event=>{
      const href="/community#dzn-updates";
      if(latest!==current && location.pathname==="/community"){
        event.preventDefault();history.replaceState(null,"",href);location.reload();
      }
    }}><BellRing size={17}/>New in DZN Updates</a>
    <button type="button" className="grid size-10 shrink-0 place-items-center rounded-lg hover:bg-white/10" aria-label="Dismiss update" onClick={()=>show("")}><X size={16}/></button>
  </div>;
}
