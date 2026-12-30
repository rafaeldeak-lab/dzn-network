"use client";

import { AtSign, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { updateConversation } from "./comms-history-client";

export type MentionAlert = { id:string; slug:string; created_at:string };
export type UnreadMention = MentionAlert & { room:string };

export function mentionHash(tag:MentionAlert) {
  return "#" + tag.slug + "/mention/" + tag.id;
}

export function parseMentionHash(fragment:string) {
  const match = /^#(global-chat|(?:dm|group)-[a-f0-9-]{36})\/mention\/([\w-]{1,120})$/.exec(fragment);
  return match ? { slug:match[1], id:match[2] } : null;
}

export function MentionButton({tag,close,className,children}:{
  tag:MentionAlert;close:()=>void;className:string;children:ReactNode;
}) {
  const router=useRouter();
  function open() {
    close();
    const hash = mentionHash(tag);
    if (window.location.pathname.replace(/\/$/,"") !== "/community") {
      router.push("/community"+hash);
    } else if (window.location.hash === hash) {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    } else window.location.hash = hash;
  }
  return <button type="button" className={className} onClick={open}>{children}</button>;
}

// Both bells consume the same authenticated Comms poll. Never persist room
// names, message bodies or account details in browser storage.
const Context = createContext<{
  mentions: UnreadMention[];
  publish: (items:UnreadMention[]) => void;
  markRead: (ids:string[]) => Promise<void>;
  failed: boolean;
}>({mentions:[],publish:()=>{},markRead:async()=>{},failed:false});
export function useMentionAlerts() { return useContext(Context); }

export function MentionProvider({children}:{children:ReactNode}) {
  const [mentions,setMentions] = useState<UnreadMention[]>([]);
  const [failed,setFailed] = useState(false);
  // A poll started before the read request can finish after it. Don't let
  // that older snapshot reinstate badges we have just cleared.
  const acknowledged = useRef<string[]>([]);
  const publish = useCallback((items:UnreadMention[])=>{
    setMentions(items.filter(t=>!acknowledged.current.includes(t.id)));
  },[]);
  const markRead = useCallback(async (messageIds:string[])=>{
    if (!messageIds.length) return;
    try {
      await updateConversation({action:"read-mentions",messageIds});
      acknowledged.current=[...acknowledged.current,...messageIds].slice(-60);
      setMentions(items=>items.filter(item=>!messageIds.includes(item.id)));
      setFailed(false);
    } catch { setFailed(true); }
  },[]);
  return <Context.Provider value={{mentions,publish,markRead,failed}}>{children}</Context.Provider>;
}

export function MentionList({close}:{close:()=>void}) {
  const {mentions,failed,markRead} = useMentionAlerts();
  if (!mentions.length) return null;
  return <section aria-label="Unread mentions" className="mb-2 min-w-0">
    <div className="flex items-center justify-between gap-2">
      <strong className="text-sm text-cyan-100">Mentions ({mentions.length})</strong>
      <button type="button" className="min-h-11 text-xs font-bold text-violet-200 hover:underline" onClick={()=>void markRead(mentions.map(t=>t.id))}>Mark shown as read</button>
    </div>
    {failed && <p role="alert">Couldn’t mark mentions as read. Please try again.</p>}
    <div className="grid max-h-[35dvh] gap-1.5 overflow-y-auto overscroll-contain">
      {mentions.map(tag=><MentionButton key={tag.id} tag={tag} close={close}
        className="flex min-h-14 min-w-0 items-center gap-3 rounded-xl border border-cyan-300/20 bg-cyan-400/[.06] px-3 py-2 text-left text-cyan-100 hover:bg-cyan-400/15 focus-visible:outline-2 focus-visible:-outline-offset-2">
        <AtSign size={19} className="shrink-0 text-cyan-300" aria-hidden="true"/>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-white">{tag.room}</span>
          <time className="block text-xs text-slate-300">{tag.created_at.slice(0,16).replace("T"," ")} UTC</time>
        </span>
        <span className="flex items-center text-xs font-bold">Jump <ChevronRight size={16}/></span>
      </MentionButton>)}
    </div>
  </section>;
}
