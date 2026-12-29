"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { AtSign, CornerDownLeft } from "lucide-react";
import { activeTag, chatTags, MAX_MENTIONS, suggestedNames } from "@/lib/comms-mentions";
import ui from "./chat.module.css";

type Props = {
  field: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  names: string[];
  disabled: boolean;
  placeholder: string;
  canSend: boolean;
  onChange: (draft: string) => void;
  onChoose: (name: string) => void;
  onEscape: () => void;
};

export function MentionInput({ field, draft, names, disabled, placeholder, canSend, onChange, onChoose, onEscape }: Props) {
  const id = useId();
  const [caret, setCaret] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [composing, setComposing] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const current = !disabled && !dismissed && !composing && caret !== null ? activeTag(draft, caret) : null;
  const taken = current ? chatTags(draft).filter(t => t.start !== current.start).map(t => t.name) : [];
  const choices = current && taken.length < MAX_MENTIONS ? suggestedNames(names, current.query, taken) : [];
  const selected = index < choices.length ? index : 0;
  const option = choices[selected];
  useEffect(() => {
    const box = list.current;
    const item = box?.children[selected] as HTMLElement | undefined;
    if (!box || !item) return;
    if (item.offsetTop < box.scrollTop) box.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = item.offsetTop + item.offsetHeight - box.clientHeight;
  }, [selected, option]);

  function track(input: HTMLTextAreaElement) {
    setIndex(0);
    setCaret(input.selectionStart === input.selectionEnd ? input.selectionStart : null);
  }
  function pick(name: string) {
    setCaret(null);
    onChoose(name);
  }
  return <>
    {current && <div className={ui.tags}>
      <div className={ui.tagHeader}><AtSign size={14} aria-hidden/> Tag someone <span>{taken.length} / {MAX_MENTIONS}</span></div>
      {option ? <div ref={list} role="listbox" id={id} aria-label="People to tag" className={ui.tagList}>
        {choices.map((name, i) => <div key={name} id={id + "-" + i} role="option" aria-selected={i===selected}
          onMouseDown={event=>event.preventDefault()} onClick={()=>pick(name)}
          onMouseEnter={()=>setIndex(i)}>
          <b aria-hidden>{name[0].toUpperCase()}</b><span>@{name}</span>
          {i===selected && <CornerDownLeft aria-hidden size={16}/>}
        </div>)}
      </div> : <p role="status">{taken.length >= MAX_MENTIONS ? "Two tags per message. Remove one to change it."
        : taken.includes(current.query.toLowerCase()) ? "Already tagged in this message."
        : "No matching people in this chat."}</p>}
    </div>}
    <textarea ref={field} aria-label="Message" disabled={disabled} value={draft}
      aria-autocomplete="list" aria-controls={option ? id : undefined}
      aria-activedescendant={option ? id + "-" + selected : undefined}
      onChange={event=>{setDismissed(false);onChange(event.target.value);track(event.target);}}
      onSelect={event=>track(event.currentTarget)} onFocus={event=>{setDismissed(false);track(event.currentTarget);}}
      onClick={event=>{setDismissed(false);track(event.currentTarget);}}
      onBlur={()=>setCaret(null)} onCompositionStart={()=>setComposing(true)}
      onCompositionEnd={event=>{setComposing(false);track(event.currentTarget);}}
      onKeyDown={event=>{
        if (event.nativeEvent.isComposing || composing) return;
        if (event.key==="Escape") {
          if (current) {event.preventDefault();event.stopPropagation();setDismissed(true);}
          else onEscape();
          return;
        }
        if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
        if (option && (event.key==="ArrowDown" || event.key==="ArrowUp")) {
          event.preventDefault();
          setIndex((selected + (event.key==="ArrowDown" ? 1 : -1) + choices.length) % choices.length);
          return;
        }
        if (option && (event.key==="Enter" || event.key==="Tab")) {
          event.preventDefault();pick(option);return;
        }
        if (event.key==="Enter" && canSend) {event.preventDefault();event.currentTarget.form?.requestSubmit();}
      }}
      placeholder={placeholder} rows={1} className="min-h-10 max-h-28 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 text-sm font-semibold leading-5 text-zinc-200 placeholder:text-zinc-600 focus:outline-none" />
  </>;
}
