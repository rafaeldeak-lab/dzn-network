"use client";

import { EquippedBanner } from "@/components/store/equipped-banner";
import Image from "next/image";
import Link from "next/link";
import {
  AtSign, Bookmark, Copy, Mail, UserRound,
  ArrowDown,
  Bot,
  ChevronRight,
  Flag,
  Hash,
  LockKeyhole,
  Menu,
  Megaphone,
  PanelRightOpen,
  Check, MessagesSquare, Users, Bell, MessageCircle, Forward as ForwardIcon, Pencil, Ellipsis,
  Plus,
  Reply,
  Search,
  Send,
  ShieldCheck,
  Smile,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { Picker, Sheet, MessageBody, Conversations, useInbox, Notice, Forward, ChatPrivacy } from "./chat-tools";
import { MentionInput } from "./mention-input";
import { MentionList, parseMentionHash, useMentionAlerts } from "./mention-alerts";
import { PushSettings } from "./push-settings";
import { activeTag, insertTag, isTagName, tagProblem } from "@/lib/comms-mentions";
import { FollowUpdates, ReleasePing, useReleaseBadge } from "./release-alerts";
import { RoomDetails, RoomList } from "./conversation-panel";
import ui from "./chat.module.css";
import { DznAssist } from "./dzn-assist";
import { DznLogo } from "@/components/dzn/dzn-logo";
import { DznCommsNetworkRail } from "./dzn-comms-network-rail";
import { DznUpdatesFeed } from "./dzn-updates-feed";
import { DznLivePresenceCounter } from "./dzn-live-presence-counter";
import { DZN_SUPPORT_EMAIL, DZN_SUPPORT_EMAIL_HREF } from "@/lib/support";
import { CommsMessageTime } from "./comms-message-time";
import { mergeDeletionNotices, type DeletionNotice } from "./deletion-notices";
import {
  addCommsReaction,
  deleteCommsMessage, editCommsMessage, updateConversation,
  loadCommsHistory,
  loadCommsTyping,
  removeCommsReaction,
  reportCommsMessage,
  sendCommsMessage,
  setCommsTyping,
  type CommsHistoryMessage,
  type CommsHistoryPayload,
  type CommsReactionMutation,
} from "./comms-history-client";

type CommsHistoryState =
  | { status: "static"; payload: CommsHistoryPayload; message: string }
  | { status: "loading"; payload: CommsHistoryPayload; message: string }
  | { status: "ready"; payload: CommsHistoryPayload; message: string }
  | { status: "fallback"; payload: CommsHistoryPayload; message: string };

const historyUiEnabled = process.env.NEXT_PUBLIC_DZN_COMMS_MESSAGE_HISTORY_UI_ENABLED === "true";
const liveUiEnabled = process.env.NEXT_PUBLIC_DZN_COMMS_LIVE_UI_ENABLED === "true";
const privateGroupsUiEnabled = process.env.NEXT_PUBLIC_DZN_COMMS_PRIVATE_GROUPS_UI_ENABLED === "true";
const ownerDiscordAccessUiEnabled = process.env.NEXT_PUBLIC_DZN_OWNER_DISCORD_ACCESS_UI_ENABLED === "true";
// A deployed client learns its available Comms controls from the same-origin
// history response. Local development remains explicitly default-off.
const productionRuntimeProbeEnabled = process.env.NODE_ENV === "production";
const historyProbeEnabled = historyUiEnabled || liveUiEnabled || productionRuntimeProbeEnabled;
const DELETED_MESSAGE_NOTICE_MS = 2_000;
const CAPABILITY_PROBE_RETRY_DELAY_MS = 5_000;
const CAPABILITY_PROBE_RETRY_LIMIT = 3;
const MESSAGE_RAIL_BOTTOM_TOLERANCE_PX = 32;
const TYPING_IDLE_TIMEOUT_MS = 5_000;
const TYPING_REFRESH_INTERVAL_MS = 4_000;

type MessageRailMetrics = Pick<HTMLDivElement, "clientHeight" | "scrollHeight" | "scrollTop">;
type MessageRailTimelineItem = Pick<CommsHistoryMessage, "created_at" | "id">;
export type DznCommsMessageRailBoundary = Readonly<{ createdAt: string; messageId: string }>;

export function isDznCommsMessageRailAtBottom({ clientHeight, scrollHeight, scrollTop }: MessageRailMetrics) {
  return scrollHeight - scrollTop - clientHeight <= MESSAGE_RAIL_BOTTOM_TOLERANCE_PX;
}

function compareUtf8Text(left: string, right: string) {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  const length = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    if (leftBytes[index] !== rightBytes[index]) return leftBytes[index] < rightBytes[index] ? -1 : 1;
  }
  return leftBytes.length === rightBytes.length ? 0 : leftBytes.length < rightBytes.length ? -1 : 1;
}

function compareDznCommsMessageRailBoundary(left: DznCommsMessageRailBoundary, right: DznCommsMessageRailBoundary) {
  const timestampOrder = Date.parse(left.createdAt) - Date.parse(right.createdAt);
  return timestampOrder === 0 ? compareUtf8Text(left.messageId, right.messageId) : timestampOrder;
}

export function latestDznCommsMessageRailBoundary(messages: readonly MessageRailTimelineItem[]) {
  let latest: DznCommsMessageRailBoundary | null = null;
  for (const message of messages) {
    if (!message.created_at || !Number.isFinite(Date.parse(message.created_at))) continue;
    const candidate = { createdAt: message.created_at, messageId: message.id };
    if (!latest || compareDznCommsMessageRailBoundary(candidate, latest) > 0) latest = candidate;
  }
  return latest;
}

export function countDznCommsMessagesNewerThanBoundary(
  previousBoundary: DznCommsMessageRailBoundary | null,
  messages: readonly MessageRailTimelineItem[],
) {
  if (!previousBoundary) return 0;
  return messages.filter((message) => {
    if (!message.created_at || !Number.isFinite(Date.parse(message.created_at))) return false;
    return compareDznCommsMessageRailBoundary(
      { createdAt: message.created_at, messageId: message.id },
      previousBoundary,
    ) > 0;
  }).length;
}

const staticPayload: CommsHistoryPayload = {
  ok: true,
  generated_at: "static-preview",
  read_only: true,
  presentation_only: true,
  channel: {
    slug: "global-chat",
    kind: "public",
    name: "Global Chat",
    description: "Public messages appear here when DZN Comms is available.",
    visibility: "public",
  },
  access: {
    public_channel: true,
    private_group_membership_required: false,
    current_user_member_role: null,
  },
  available_channels: [{
    slug: "global-chat",
    kind: "public",
    name: "Global Chat",
    description: "Public DZN community chat.",
    visibility: "public",
    current_user_member_role: null,
  }],
  messages: [],
  page: { next_cursor: null, has_more: false, limit: 30 },
  feature_flags: {
    route_enabled: false,
    sending_enabled: false,
    private_groups_enabled: false,
    reactions_enabled: false,
    reactions_write_enabled: false,
    reactions_custom_emoji_enabled: false,
    reactions_custom_emoji_write_enabled: false,
    typing_enabled: false,
    typing_write_enabled: false,
    report_actions_enabled: false,
    moderation_mutations_enabled: false,
    self_delete_enabled: false,
    ai_assist_runtime_enabled: false,
    durable_objects_or_websockets_enabled: false,
    analytics_or_tracking_enabled: false,
  },
  fairness_boundary: [
    "This Comms surface is read-only.",
    "No chat activity can affect billing, rankings, discovery, reviews, events, XP, awards, Server Wars, CTF, or eligibility.",
  ],
};

export function DznCommsShell() {
  const [selectedChannel, setSelectedChannel] = useState("global-chat");
  const selectedChannelRef = useRef("global-chat");
  const historyRequestGenerationRef = useRef(0);
  const privateAccessRequestGenerationRef = useRef(0);
  const messageLogRef = useRef<HTMLDivElement | null>(null);
  const messageLogChannelRef = useRef<string | null>(null);
  const messageLogBoundaryRef = useRef<DznCommsMessageRailBoundary | null>(null);
  const followLatestMessagesRef = useRef(true);
  const deletionNoticeTimeoutsRef = useRef(new Map<string, number>());
  const [deletionNotices, setDeletionNotices] = useState<ReadonlyMap<string, DeletionNotice>>(() => new Map());
  const [deletedMessageIds, setDeletedMessageIds] = useState<ReadonlySet<string>>(() => new Set());
  const composerRef=useRef<HTMLTextAreaElement>(null);
  const [searchOpen,setSearchOpen]=useState(false);
  const [tool,setTool]=useState<"emoji"|"gif"|"alerts"|"new"|"members"|"safety"|"assist"|"invite"|null>(null);
  const [thread,setThread]=useState<{slug:string;id:string}>();
  const [away,setAway]=useState(false);
  const [saved,setSaved]=useState<string[]>([]);
  const [marks,setMarks]=useState<Record<string,string>>({});
  const surface=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const v=window.visualViewport;
    function fit(){
      if(!surface.current || !v || v.scale!==1)return;
      const keypad=window.innerHeight-v.height>105;
      if (window.innerWidth > 900) {
        const top = surface.current.getBoundingClientRect().top + window.scrollY;
        surface.current.style.setProperty("--chat-top", top + "px");
      }
      surface.current.style.setProperty("--visible-chat",v.height+"px");
      surface.current.style.setProperty("--chat-inset",(keypad?v.offsetTop:48)+"px");
      surface.current.toggleAttribute("data-keyboard",keypad);
      if(followLatestMessagesRef.current && messageLogRef.current)messageLogRef.current.scrollTop=messageLogRef.current.scrollHeight;
    }
    const banner = document.querySelector('aside[aria-label="DZN Network beta status"]');
    const observer = new ResizeObserver(fit);
    if (banner) observer.observe(banner);
    fit(); v?.addEventListener("resize",fit);v?.addEventListener("scroll",fit);
    return ()=>{observer.disconnect();v?.removeEventListener("resize",fit);v?.removeEventListener("scroll",fit);};
  },[]);
  function bookmark(id:string) {
    const next=saved.includes(id)?saved.filter(s=>s!==id):[id,...saved].slice(0,100);
    setSaved(next);
  }
  const [initial,setInitial]=useState<{id:string;name:string}>();
  const [replyId,setReplyId]=useState("");
  const [forwardId,setForwardId]=useState("");
  const [draft, setDraft] = useState("");
  const draftsByChannelRef = useRef<Record<string, string>>({});
  const messageRailByChannelRef = useRef<Record<string, { scrollTop: number; followLatest: boolean }>>({});
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const roomsTrigger = useRef<HTMLButtonElement>(null);
  const activityTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (tool || (!leftDrawerOpen && !rightDrawerOpen)) return;
    const trigger = leftDrawerOpen ? roomsTrigger.current : activityTrigger.current;
    const panel = document.getElementById(leftDrawerOpen ? "comms-rooms" : "comms-activity");
    const desktop = window.matchMedia("(min-width: 1280px)");
    function resize() {
      if (desktop.matches && leftDrawerOpen) setLeftDrawerOpen(false);
    }
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || !panel) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setLeftDrawerOpen(false);
        setRightDrawerOpen(false);
      } else if (event.key === "Tab") {
        const controls = Array.from(panel.querySelectorAll<HTMLElement>(
          'a[href],button:enabled,input:enabled,textarea:enabled,select:enabled,summary,[tabindex="0"]'
        )).filter(item => item.getClientRects().length && item.tabIndex >= 0);
        const first = controls[0], last = controls[controls.length - 1];
        if (!first || !last) return;
        if (!panel.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    }
    panel?.querySelector("button")?.focus({ preventScroll: true });
    desktop.addEventListener("change", resize);
    document.addEventListener("keydown", handleKey);
    return () => {
      desktop.removeEventListener("change", resize);
      document.removeEventListener("keydown", handleKey);
      trigger?.focus({ preventScroll: true });
    };
  }, [leftDrawerOpen, rightDrawerOpen, tool]);
  const [messageSearch, setMessageSearch] = useState("");
  const [messageFilter, setMessageFilter] = useState<"all" | "mentions" | "saved">("all");
  const [sending, setSending] = useState(false);
  const [composerMessage, setComposerMessage] = useState("");
  const [loadingEarlierMessages, setLoadingEarlierMessages] = useState(false);
  const [historyPageMode, setHistoryPageMode] = useState<"latest" | "earlier">("latest");
  const [target,setTarget] = useState<ReturnType<typeof parseMentionHash>>(null);
  const focusedTarget = useRef<typeof target>(null);
  const [missingMention,setMissingMention] = useState(false);
  const {mentions,markRead} = useMentionAlerts();
  const [unseenMessageCount, setUnseenMessageCount] = useState(0);
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const sendAttemptRef = useRef<{ channelSlug: string; draft: string; replyId?:string; requestId: string } | null>(null);
  const typingSessionChannelRef = useRef<string | null>(null);
  const typingLastInputAtRef = useRef(0);
  const [history, setHistory] = useState<CommsHistoryState>(() => ({
    status: historyProbeEnabled ? "loading" : "static",
    payload: staticPayload,
    message: historyProbeEnabled
      ? "Checking whether DZN Global Chat is available."
      : "Message history is not active here. No messages are shown.",
  }));
  const isUpdatesChannel = selectedChannel === "dzn-updates";
  const liveHistoryRuntimeEnabled = history.status === "ready" && history.payload.feature_flags.sending_enabled;

  useEffect(() => {
    if (!historyProbeEnabled || selectedChannel === "dzn-updates") return;
    // Public history pauses while the visitor reads a selected page. Private groups keep
    // polling their authorization and controls so access revocations take effect promptly.
    if (historyPageMode === "earlier" && selectedChannel === "global-chat") return;
    const retainPrivateEarlierPage = historyPageMode === "earlier" && selectedChannel !== "global-chat";

    const controller = new AbortController();
    let poller: number | undefined;
    let retryTimer: number | undefined;
    let capabilityProbeRetries = 0;
    const refresh = () => {
      // Private access checks must not invalidate an in-flight earlier-page request.
      // They only refresh membership and capabilities while preserving that page.
      const requestGeneration = retainPrivateEarlierPage
        ? ++privateAccessRequestGenerationRef.current
        : ++historyRequestGenerationRef.current;
      const isCurrentRequest = () => retainPrivateEarlierPage
        ? privateAccessRequestGenerationRef.current === requestGeneration
        : historyRequestGenerationRef.current === requestGeneration;
      const page = target
        ? loadCommsHistory(controller.signal, { channelSlug: selectedChannel, mention:target.id })
        : loadCommsHistory(controller.signal, { channelSlug: selectedChannel });
      return page
      .then((payload) => {
        if (
          controller.signal.aborted
          || !isCurrentRequest()
          || selectedChannelRef.current !== selectedChannel
          || payload.channel.slug !== selectedChannel
        ) return;
        if (target && !payload.messages.some(m=>m.id===target.id && m.mentioned_me && m.visibility_state==="visible")) {
          throw new Error("Mention unavailable");
        }
        setHistory((current) => ({
          status: "ready",
          payload: retainPrivateEarlierPage && current.status === "ready" && current.payload.channel.slug === selectedChannel
            ? { ...payload, messages: current.payload.messages, page: current.payload.page }
            : payload,
          message: payload.feature_flags.sending_enabled ? `${payload.channel.name} is live. English only. Keep it respectful and report abuse.` : "Message history is available. Sending is not enabled yet.",
        }));
      })
      .catch(() => {
        if (
          controller.signal.aborted
          || !isCurrentRequest()
          || selectedChannelRef.current !== selectedChannel
        ) return;
        if (target) {
          // Do not leave stale private content visible on a failed jump.
          setTarget(null);
          setMissingMention(true);
          setHistoryPageMode("latest");
          setLoadingEarlierMessages(false);
          setHistory({status:"loading",payload:staticPayload,message:"Checking chat access…"});
          window.history.replaceState(null,"","#"+selectedChannel);
          return;
        }
        if (selectedChannel !== "global-chat") {
          setLoadingEarlierMessages(false);
          setHistoryPageMode("latest");
          setHistory({
            status: "loading",
            payload: staticPayload,
            message: "Private group access changed. Returning to Global Chat.",
          });
          setTool(null);setInitial(undefined);setForwardId("");setReplyId("");setDraft(draftsByChannelRef.current["global-chat"] ?? "");
          delete draftsByChannelRef.current[selectedChannel];
          window.history.replaceState(null,"","#global-chat");
          selectedChannelRef.current = "global-chat";
          setSelectedChannel("global-chat");
          return;
        }
        setHistory((current) => current.status === "ready"
          ? { ...current, message: `${current.payload.channel.name} could not refresh. Showing the last received messages while DZN reconnects.` }
          : {
              status: "fallback",
              payload: staticPayload,
              message: "Message history is temporarily unavailable. No old or fabricated messages are shown.",
            });
        if (poller === undefined && capabilityProbeRetries < CAPABILITY_PROBE_RETRY_LIMIT) {
          capabilityProbeRetries += 1;
          retryTimer = window.setTimeout(() => void refresh(), CAPABILITY_PROBE_RETRY_DELAY_MS);
        }
      });
    };
    void refresh();
    if (liveHistoryRuntimeEnabled || selectedChannel !== "global-chat") {
      poller = window.setInterval(() => void refresh(), 5_000);
    }

    return () => {
      controller.abort();
      if (poller !== undefined) window.clearInterval(poller);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [selectedChannel, historyPageMode, liveHistoryRuntimeEnabled, target]);

  useEffect(() => {
    const selectChannelFromHash = () => {
      const tag=parseMentionHash(window.location.hash);
      const fragment=tag?.slug ?? window.location.hash.slice(1);
      setMissingMention(false);
      setTarget(tag);
      setThread(undefined);
      if(fragment==="dzn-assist"){setTool("assist");return;}
      if(fragment==="requests")setTool("new");
      else {setTool(null);setInitial(undefined);}
      const nextChannel = /^(dm|group)-[a-f0-9-]{36}$/.test(fragment) ? fragment : window.location.hash === "#dzn-updates" ? "dzn-updates" : "global-chat";
      if (!tag && selectedChannelRef.current === nextChannel && !focusedTarget.current) return;
      focusedTarget.current=null;
      setLeftDrawerOpen(false);
      setRightDrawerOpen(false);
      historyRequestGenerationRef.current += 1;
      setDraft(draftsByChannelRef.current[nextChannel] ?? "");
      setComposerMessage("");
      setLoadingEarlierMessages(false);
      setHistoryPageMode("latest");
      messageLogChannelRef.current = null;
      messageLogBoundaryRef.current = null;
      followLatestMessagesRef.current = !tag;
      setUnseenMessageCount(0);
      selectedChannelRef.current = nextChannel;
      setReplyId("");setForwardId("");setMessageSearch("");setMessageFilter("all");setSearchOpen(false);
      if (nextChannel !== "dzn-updates") {
        setHistory({
          status: historyProbeEnabled ? "loading" : "static",
          payload: staticPayload,
          message: historyProbeEnabled ? "Opening Global Chat." : "Message history is not active here. No messages are shown.",
        });
      }
      setSelectedChannel(nextChannel);
    };
    selectChannelFromHash();
    function openPush(event: MessageEvent) {
      if (event.origin !== location.origin || event.data?.type !== "dzn-open-mention" ||
          typeof event.data.hash !== "string" || !parseMentionHash(event.data.hash)) return;
      // Apply the target synchronously. A preceding "Jump to latest" may still
      // be settling when the OS hands us a new notification click.
      window.history.replaceState(window.history.state, "", event.data.hash);
      selectChannelFromHash();
      event.ports[0]?.postMessage(true);
    }
    navigator.serviceWorker?.addEventListener("message", openPush);
    window.addEventListener("hashchange", selectChannelFromHash);
    return () => {
      navigator.serviceWorker?.removeEventListener("message", openPush);
      window.removeEventListener("hashchange", selectChannelFromHash);
    };
  }, []);

  useEffect(()=>{if(isUpdatesChannel)window.scrollTo(0,0);},[isUpdatesChannel]);

  useEffect(() => () => {
    for (const timeout of deletionNoticeTimeoutsRef.current.values()) window.clearTimeout(timeout);
    deletionNoticeTimeoutsRef.current.clear();
  }, []);

  const payload = history.payload;
  const visibleMessages = useMemo(
    () => mergeDeletionNotices(payload.messages, deletionNotices, deletedMessageIds, payload.channel.slug),
    [deletedMessageIds, deletionNotices, payload.channel.slug, payload.messages],
  );
  const root=thread?.slug===selectedChannel && !isUpdatesChannel ? visibleMessages.find(m=>m.id===thread.id && m.visibility_state==="visible"):undefined;
  const displayedMessages = useMemo(() => {
    const query = messageSearch.trim().toLocaleLowerCase();
    return visibleMessages.filter((message) => {
      if(messageFilter==="saved" && (!saved.includes(message.id)||message.visibility_state!=="visible"))return false;
      if (messageFilter === "mentions" && (!message.mentioned_me || message.visibility_state!=="visible")) return false;
      if (!query) return true;
      return [message.author_display_name, message.author_role_label, message.body]
        .some((value) => value.toLocaleLowerCase().includes(query));
    });
  }, [messageFilter, messageSearch, visibleMessages, saved]);
  const historyReady = history.status === "ready";
  const recentSpeakers = useMemo(() => historyReady ? recentVisibleSpeakers(visibleMessages) : [], [historyReady, visibleMessages]);
  const sendingEnabled = historyReady && payload.feature_flags.sending_enabled;
  const privateUiActive = (privateGroupsUiEnabled || productionRuntimeProbeEnabled) && (payload.feature_flags.private_groups_enabled || isUpdatesChannel);
  const inbox=useInbox(privateUiActive, selectedChannel);
  const hasRelease=useReleaseBadge(inbox.data.release);
  const canChatPrivately=privateUiActive && (inbox.data.rooms.length>0 || payload.available_channels.some(c=>c.kind==="private_group"));
  const room=inbox.data.rooms.find(r=>r.slug===selectedChannel);
  const tagNames = useMemo(() => {
    if (payload.channel.slug !== selectedChannel) return [];
    const names = payload.channel.kind === "private_group"
      ? (room?.members ?? "").split(", ")
      : [...visibleMessages].reverse().filter(m=>m.visibility_state==="visible" && !m.can_delete && m.author_role_label!=="System")
          .map(m=>m.author_display_name);
    return names.filter(name=>name && name.toLowerCase()!==inbox.data.me?.toLowerCase());
  }, [payload.channel, selectedChannel, room?.members, visibleMessages, inbox.data.me]);
  const reply=visibleMessages.find(m=>m.id===replyId && m.visibility_state==="visible");
  const forward=visibleMessages.find(m=>m.id===forwardId && m.visibility_state==="visible");
  const reportActionsEnabled = historyReady && payload.feature_flags.report_actions_enabled;
  const selfDeleteUiEnabled = historyReady && payload.feature_flags.self_delete_enabled;
  const reactionsEnabled = historyReady && payload.feature_flags.reactions_enabled;
  const reactionsWriteEnabled = historyReady && payload.feature_flags.reactions_write_enabled;
  const customEmojiReactionsEnabled = historyReady && payload.feature_flags.reactions_custom_emoji_enabled;
  const customEmojiReactionsWriteEnabled = historyReady && payload.feature_flags.reactions_custom_emoji_write_enabled;
  const typingReadEnabled = historyReady && payload.feature_flags.typing_enabled && payload.channel.slug === "global-chat";
  const typingWriteEnabled = historyReady && payload.feature_flags.typing_write_enabled && payload.channel.slug === "global-chat";
  const statusLabel = useMemo(() => statusCopy(history.status, sendingEnabled), [history.status, sendingEnabled]);
  useEffect(() => {
    if (!typingReadEnabled) return;
    const controller = new AbortController();
    const refresh = () => {
      void loadCommsTyping(controller.signal, payload.channel.slug)
        .then((response) => {
          if (!controller.signal.aborted && selectedChannelRef.current === response.channel_slug) {
            setTypingNames(response.typers.map((typer) => typer.display_name));
          }
        })
        .catch(() => { if (!controller.signal.aborted) setTypingNames([]); });
    };
    refresh();
    const interval = window.setInterval(refresh, 3_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [payload.channel.slug, typingReadEnabled]);

  const hasDraft = draft.trim().length > 0;
  useEffect(() => {
    const activeChannel = typingSessionChannelRef.current;
    if (!typingWriteEnabled || !hasDraft || sending) {
      if (activeChannel) {
        typingSessionChannelRef.current = null;
        void setCommsTyping(activeChannel, false).catch(() => undefined);
      }
      return;
    }
    const channel = payload.channel.slug;
    let cancelled = false;
    let lastRefreshAt = 0;
    const stop = () => {
      if (typingSessionChannelRef.current !== channel) return;
      typingSessionChannelRef.current = null;
      void setCommsTyping(channel, false).catch(() => undefined);
    };
    const refresh = () => {
      if (cancelled) return;
      const now = Date.now();
      if (now - typingLastInputAtRef.current > TYPING_IDLE_TIMEOUT_MS) {
        stop();
        return;
      }
      if (typingSessionChannelRef.current === channel && now - lastRefreshAt < TYPING_REFRESH_INTERVAL_MS) return;
      lastRefreshAt = now;
      typingSessionChannelRef.current = channel;
      void setCommsTyping(channel, true).catch(() => undefined);
    };
    refresh();
    const interval = window.setInterval(refresh, 1_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      stop();
    };
  }, [hasDraft, payload.channel.slug, sending, typingWriteEnabled]);

  useEffect(() => {
    if (!historyReady || isUpdatesChannel) return;
    const log = messageLogRef.current;
    if (!log) return;

    const channelChanged = messageLogChannelRef.current !== payload.channel.slug;
    const previousBoundary = messageLogBoundaryRef.current;
    messageLogChannelRef.current = payload.channel.slug;
    messageLogBoundaryRef.current = latestDznCommsMessageRailBoundary(visibleMessages);

    if (target && payload.channel.slug===target.slug) {
      if (focusedTarget.current===target) return;
      const row = document.getElementById("chat-"+target.id);
      if (!row || !log.contains(row) || !row.hasAttribute("data-mention-target")) return;
      const frame = requestAnimationFrame(()=>{
        if (!row.isConnected || selectedChannelRef.current!==target.slug) return;
        focusedTarget.current=target;
        followLatestMessagesRef.current=false;
        row.focus({preventScroll:true});
        const bounds=row.getBoundingClientRect();
        log.scrollTop+=bounds.top-log.getBoundingClientRect().top-Math.max(0,(log.clientHeight-bounds.height)/2);
        void markRead([target.id]);
      });
      return ()=>cancelAnimationFrame(frame);
    }

    const rememberedRail = channelChanged ? messageRailByChannelRef.current[payload.channel.slug] : undefined;
    if (channelChanged && rememberedRail) {
      followLatestMessagesRef.current = rememberedRail.followLatest;
      window.requestAnimationFrame(() => {
        const currentLog = messageLogRef.current;
        if (currentLog) currentLog.scrollTop = Math.min(rememberedRail.scrollTop, currentLog.scrollHeight);
      });
      setUnseenMessageCount((count) => count === 0 ? count : 0);
      return;
    }

    if (channelChanged || followLatestMessagesRef.current) {
      setAway(false);
      window.requestAnimationFrame(() => {
        const currentLog = messageLogRef.current;
        if (currentLog) currentLog.scrollTo({ top: currentLog.scrollHeight, behavior: "auto" });
      });
      setUnseenMessageCount((count) => count === 0 ? count : 0);
      return;
    }

    if (historyPageMode === "earlier") return;
    const newlyLoadedMessageCount = countDznCommsMessagesNewerThanBoundary(previousBoundary, visibleMessages);
    if (newlyLoadedMessageCount > 0) setUnseenMessageCount((count) => count + newlyLoadedMessageCount);
  }, [historyReady, historyPageMode, isUpdatesChannel, payload.channel.slug, visibleMessages, target, markRead]);

  const canSend = sendingEnabled && (!replyId || !!reply) && draft.trim().length > 0 && !sending;
  const selectedChannelAccessLabel = isUpdatesChannel
    ? "Official updates"
    : sendingEnabled
    ? "Live now"
    : history.status === "ready"
      ? "Read-only history"
      : history.status === "loading"
        ? "Checking access"
        : "Preview only";

  function selectUpdatesChannel() {
    selectCommsChannel("dzn-updates");
  }

  function selectCommsChannel(nextChannel: string) {
    setThread(undefined);
    setMissingMention(false);
    if (selectedChannelRef.current === nextChannel) {
      if (target) returnToLatestMessages();
      setLeftDrawerOpen(false);
      setRightDrawerOpen(false);
      return;
    }
    setReplyId(""); setForwardId(""); setSearchOpen(false); setMessageSearch(""); setMessageFilter("all");
    inbox.seen(nextChannel);
    setTarget(null);
    focusedTarget.current=null;
    rememberCurrentChannelWorkspace();
    historyRequestGenerationRef.current += 1;
    setDraft(draftsByChannelRef.current[nextChannel] ?? "");
    setComposerMessage("");
    setLoadingEarlierMessages(false);
    setHistoryPageMode("latest");
    prepareMessageRailForChannelChange();
    selectedChannelRef.current = nextChannel;
    setSelectedChannel(nextChannel);
    setLeftDrawerOpen(false);
    setRightDrawerOpen(false);
    if (nextChannel === "dzn-updates") {
      if (window.location.hash !== "#dzn-updates") window.history.replaceState(null, "", "#dzn-updates");
      return;
    }
    window.history.replaceState(null, "", "#"+nextChannel);
    setHistory({
      status: historyProbeEnabled ? "loading" : "static",
      payload: staticPayload,
      message: nextChannel === "global-chat"
        ? historyProbeEnabled ? "Opening Global Chat." : "Message history is not active here. No messages are shown."
        : "Opening the selected DZN Comms channel.",
    });
  }

  const updateDraft = useCallback((nextDraft: string) => {
    setComposerMessage("");
    const bounded = [...nextDraft].slice(0, 2_000).join("");
    draftsByChannelRef.current[selectedChannelRef.current] = bounded;
    typingLastInputAtRef.current = Date.now();
    setDraft(bounded);
  }, []);

  function closeTools(){
    setThread(undefined);
    if(window.location.hash==="#dzn-assist")window.history.replaceState(null,"","#"+selectedChannel);
    setTool(null);setInitial(undefined);setForwardId("");}
  function openRoom(slug:string){closeTools();selectCommsChannel(slug);}
  async function leave(){
    if(!window.confirm("Leave this conversation? You will lose access to its messages."))return;
    try{
      await updateConversation({action:"leave",slug:selectedChannel});
      inbox.refresh();
      openRoom("global-chat");
      delete draftsByChannelRef.current[selectedChannel];
    } catch(e){closeTools();setComposerMessage(e instanceof Error?e.message:"Could not leave.");}
  }
  function appendEmoji(symbol: string) {
    if (!sendingEnabled || sending) return;
    const field=composerRef.current;
    const pos=field?.selectionStart??draft.length;
    updateDraft(draft.slice(0,pos)+symbol+draft.slice(field?.selectionEnd??pos));
    closeTools();
    requestAnimationFrame(()=>{field?.focus();field?.setSelectionRange(pos+symbol.length,pos+symbol.length);});
  }
  function replyToMessage(message:CommsHistoryMessage){
    setReplyId(message.id); setComposerMessage(""); composerRef.current?.focus();
  }
  function chooseTag(name: string) {
    const field = composerRef.current;
    if (!field || !sendingEnabled || sending || selectedChannelRef.current !== payload.channel.slug) return;
    const range = field.selectionStart === field.selectionEnd ? activeTag(draft,field.selectionStart) : null;
    const next = insertTag(draft, range?.start ?? field.selectionStart, range?.end ?? field.selectionEnd, name);
    const issue = tagProblem(next.text);
    if (issue || [...next.text].length > 2000) {
      setComposerMessage(issue || "Shorten the message to fit this tag.");
      return;
    }
    updateDraft(next.text);
    requestAnimationFrame(()=>{
      if (field !== composerRef.current) return;
      field.focus();field.setSelectionRange(next.caret,next.caret);
    });
  }
  function applyEdit(id:string,body:string){
    if(selectedChannelRef.current!==payload.channel.slug)return;
    historyRequestGenerationRef.current++;
    setHistory(current=>({...current,payload:{...current.payload,messages:current.payload.messages.map(m=>m.id===id?{...m,body,edited_at:new Date().toISOString()}:m)}}));
  }

  async function handleSend(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    const issue = tagProblem(draft);
    if (issue) {setComposerMessage(issue);return;}
    const targetChannel = payload.channel.slug;
    if (selectedChannelRef.current !== targetChannel) {
      setComposerMessage("The selected channel changed. Review the channel and send again.");
      return;
    }
    const pendingAttempt = sendAttemptRef.current?.channelSlug === targetChannel && sendAttemptRef.current.draft === draft && sendAttemptRef.current.replyId===reply?.id
      ? sendAttemptRef.current
      : { channelSlug: targetChannel, draft, replyId:reply?.id, requestId: crypto.randomUUID() };
    sendAttemptRef.current = pendingAttempt;
    setSending(true);
    setComposerMessage("");
    try {
      if(reply) await sendCommsMessage(targetChannel,draft,pendingAttempt.requestId,{replyTo:reply.id});
      else await sendCommsMessage(targetChannel, draft, pendingAttempt.requestId);
      sendAttemptRef.current = null;
      // A completed request can resolve after the reader has changed rooms.
      // Clear the sent room's cache even when its composer is not visible so a
      // return visit cannot accidentally submit the same message twice.
      draftsByChannelRef.current[targetChannel] = "";
      if (selectedChannelRef.current === targetChannel) {
        setDraft("");
        setReplyId("");setComposerMessage("");setMessageSearch("");setMessageFilter("all");requestAnimationFrame(()=>composerRef.current?.focus());
      }
      if (selectedChannelRef.current !== targetChannel) return;
      setLoadingEarlierMessages(false);
      setHistoryPageMode("latest");
      scrollMessageRailToLatest();
      const requestGeneration = ++historyRequestGenerationRef.current;
      try {
        const refreshed = await loadCommsHistory(new AbortController().signal, { channelSlug: targetChannel });
        if (
          historyRequestGenerationRef.current === requestGeneration
          && selectedChannelRef.current === targetChannel
          && refreshed.channel.slug === targetChannel
        ) {
          setHistory({ status: "ready", payload: refreshed, message: `Message sent to ${refreshed.channel.name}.` });
        }
      } catch {
        if (historyRequestGenerationRef.current === requestGeneration && selectedChannelRef.current === targetChannel) {
          setHistory((current) => ({ ...current, message: "Message sent. Chat history will refresh shortly." }));
        }
      }
    } catch (error) {
      if (selectedChannelRef.current === targetChannel) {
        setComposerMessage(error instanceof Error ? error.message : "Message could not be sent.");
      }
    } finally {
      setSending(false);
    }
  }

  function applyReactionMutation(messageId: string, mutation: CommsReactionMutation) {
    const targetChannel = payload.channel.slug;
    if (!historyReady || selectedChannelRef.current !== targetChannel) return;
    setHistory((current) => {
      if (current.status !== "ready" || current.payload.channel.slug !== targetChannel) return current;
      return {
        ...current,
        payload: {
          ...current.payload,
          messages: current.payload.messages.map((message) => {
            if (message.id !== messageId) return message;
            const reactions = message.reactions ?? { revision: mutation.revision, available_reactions: [], counts: [] };
            const counts = reactions.counts.filter((reaction) => reaction.key !== mutation.reaction.key);
            if (mutation.reaction.count > 0) counts.push(mutation.reaction);
            return { ...message, reactions: { ...reactions, revision: mutation.revision, counts } };
          }),
        },
      };
    });
  }

  async function loadEarlierMessages() {
    const targetChannel = payload.channel.slug;
    const cursor = payload.page.next_cursor;
    if (!historyReady || !cursor || loadingEarlierMessages || selectedChannelRef.current !== targetChannel) return;

    const scrollPosition = messageLogRef.current
      ? { height: messageLogRef.current.scrollHeight, top: messageLogRef.current.scrollTop }
      : null;
    const requestGeneration = ++historyRequestGenerationRef.current;
    followLatestMessagesRef.current = false;
    setUnseenMessageCount(0);
    setLoadingEarlierMessages(true);
    setHistoryPageMode("earlier");
    try {
      const earlier = await loadCommsHistory(new AbortController().signal, { channelSlug: targetChannel, cursor });
      if (
        historyRequestGenerationRef.current !== requestGeneration
        || selectedChannelRef.current !== targetChannel
        || earlier.channel.slug !== targetChannel
      ) return;
      setHistory((current) => {
        if (current.status !== "ready" || current.payload.channel.slug !== targetChannel) return current;
        const currentIds = new Set(current.payload.messages.map((message) => message.id));
        const unseenEarlier = earlier.messages.filter((message) => !currentIds.has(message.id));
        return {
          ...current,
          payload: {
            ...earlier,
            messages: [...unseenEarlier, ...current.payload.messages],
          },
          message: unseenEarlier.length > 0 ? "Earlier messages loaded. Return to latest messages to refresh this channel." : "No additional earlier messages are available.",
        };
      });
      if (scrollPosition) {
        window.requestAnimationFrame(() => {
          const log = messageLogRef.current;
          if (log) log.scrollTop = scrollPosition.top + (log.scrollHeight - scrollPosition.height);
        });
      }
    } catch {
      if (historyRequestGenerationRef.current === requestGeneration && selectedChannelRef.current === targetChannel) {
        setHistory((current) => ({ ...current, message: "Earlier messages could not load. Showing the messages already received." }));
        setHistoryPageMode("latest");
      }
    } finally {
      if (historyRequestGenerationRef.current === requestGeneration && selectedChannelRef.current === targetChannel) {
        setLoadingEarlierMessages(false);
      }
    }
  }

  function returnToLatestMessages() {
    if (historyPageMode !== "earlier" && !target) return;
    historyRequestGenerationRef.current += 1;
    setLoadingEarlierMessages(false);
    setHistoryPageMode("latest");
    scrollMessageRailToLatest();
    setHistory((current) => ({ ...current, message: `Returning to the latest ${current.payload.channel.name} messages.` }));
  }

  function prepareMessageRailForChannelChange() {
    messageLogChannelRef.current = null;
    messageLogBoundaryRef.current = null;
    followLatestMessagesRef.current = true;
    setUnseenMessageCount(0);
  }

  function rememberCurrentChannelWorkspace() {
    const currentChannel = selectedChannelRef.current;
    draftsByChannelRef.current[currentChannel] = draft;
    const log = messageLogRef.current;
    if (log && currentChannel !== "dzn-updates") {
      messageRailByChannelRef.current[currentChannel] = {
        scrollTop: log.scrollTop,
        followLatest: followLatestMessagesRef.current,
      };
    }
  }

  function scrollMessageRailToLatest() {
    if (target) {
      setTarget(null);
      focusedTarget.current=null;
      window.history.replaceState(null,"","#"+selectedChannel);
    }
    setAway(false);
    followLatestMessagesRef.current = true;
    setUnseenMessageCount(0);
    window.requestAnimationFrame(() => {
      const log = messageLogRef.current;
      if (log) log.scrollTo({ top: log.scrollHeight, behavior: "auto" });
    });
  }

  function handleMessageLogScroll() {
    const log = messageLogRef.current;
    if (!log) return;
    const atBottom = isDznCommsMessageRailAtBottom(log);
    setAway(!atBottom);
    followLatestMessagesRef.current = atBottom;
    messageRailByChannelRef.current[payload.channel.slug] = { scrollTop: log.scrollTop, followLatest: atBottom };
    if (atBottom) setUnseenMessageCount(0);
  }

  function handleMessageDeleted(messageId: string, deletedChannelSlug: string) {
    const deletedMessage = visibleMessages.find((item) => item.id === messageId);
    if (!deletedMessage) return;
    const notice: CommsHistoryMessage = {
      ...deletedMessage,
      author_display_name: "DZN Safety",
      author_role_label: "System",
      body: "Message deleted.",
      visibility_state: "deleted",
      can_delete: false,
      reactions: undefined,
    };
    setDeletedMessageIds((current) => {
      if (current.has(messageId)) return current;
      const next = new Set(current);
      next.add(messageId);
      return next;
    });
    // A newer deletion replaces any earlier placeholder, while the tombstones
    // continue to hide every deleted row from the public chat.
    for (const timeout of deletionNoticeTimeoutsRef.current.values()) window.clearTimeout(timeout);
    deletionNoticeTimeoutsRef.current.clear();

    setDeletionNotices(new Map([[messageId, { channelSlug: deletedChannelSlug, message: notice }]]));
    setHistory((current) => ({
      ...current,
      payload: {
        ...current.payload,
        messages: current.payload.messages.map((item) => item.id === messageId
          ? notice
          : item),
      },
    }));

    const timeout = window.setTimeout(() => {
      deletionNoticeTimeoutsRef.current.delete(messageId);
      setDeletionNotices((current) => current.has(messageId) ? new Map() : current);
      setHistory((current) => {
        if (current.payload.channel.slug !== deletedChannelSlug) return current;
        return {
          ...current,
          payload: {
            ...current.payload,
            messages: current.payload.messages.filter((item) => item.visibility_state !== "deleted"),
          },
        };
      });
    }, DELETED_MESSAGE_NOTICE_MS);
    deletionNoticeTimeoutsRef.current.set(messageId, timeout);
  }

  return (
    <main data-dzn-chat="" className="min-h-screen overflow-hidden bg-[#03050d] pb-24 pt-4 text-zinc-100 sm:pt-6">
      <section className="mx-auto flex w-full max-w-[100rem] flex-col gap-4 px-3 sm:px-5 lg:px-7">
        <div ref={surface} id="global-chat" className={`${ui.surface} max-[901px]:scroll-mt-[78px] relative overflow-hidden rounded-2xl border border-violet-300/20 bg-[radial-gradient(circle_at_45%_-18%,rgba(139,92,246,0.18),transparent_34%),linear-gradient(180deg,#070b17,#03050d)] shadow-[0_28px_94px_rgba(0,0,0,0.48)]`}>
          <header className={ui.bar}>
            <button type="button" ref={roomsTrigger} aria-controls="comms-rooms" aria-expanded={leftDrawerOpen} onClick={() => setLeftDrawerOpen(true)} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.035] text-violet-100 xl:hidden" aria-label="Open chat rooms"><Menu className="h-5 w-5" aria-hidden="true" />{(inbox.unread.length>0 || !!inbox.data.requests.length || hasRelease) && <i/>}</button>
            <div className={ui.brand}><span className={ui.wave}><MessagesSquare size={21}/></span>DZN <strong>Comms</strong></div>
            <div className={ui.title}>
              {isUpdatesChannel?<Megaphone size={21}/>:payload.channel.kind==="private_group"?<LockKeyhole size={20}/>:<Hash size={22}/>}
              <h1>{isUpdatesChannel?"DZN Updates":payload.channel.name}</h1>
              <span className="sr-only">Chat access: {selectedChannelAccessLabel}</span>
              {!isUpdatesChannel && <small className={sendingEnabled?ui.live:""}>{statusLabel}</small>}
            </div>
            <div className={ui.presence}>{!isUpdatesChannel ? <DznLivePresenceCounter /> : null}</div>
            {!isUpdatesChannel && <button aria-label="Search messages" aria-pressed={searchOpen} onClick={()=>{setSearchOpen(!searchOpen);setMessageSearch("");setMessageFilter("all");}}><Search size={18}/></button>}
            <button aria-label="Notification settings" onClick={()=>setTool("alerts")}><Bell size={18}/>{(inbox.unread.length+inbox.data.requests.length+mentions.length>0 || hasRelease) && <i/>}</button>
            <button type="button" ref={activityTrigger} aria-controls="comms-activity" aria-expanded={rightDrawerOpen} onClick={()=>setRightDrawerOpen(true)} title="Events and servers" aria-label="Open event and server panel"><PanelRightOpen size={19}/></button>
          </header>

          {leftDrawerOpen || rightDrawerOpen ? <button type="button" aria-label="Close open chat panel" onClick={() => { setLeftDrawerOpen(false); setRightDrawerOpen(false); }} className="fixed inset-0 z-[110] bg-black/65 backdrop-blur-sm" /> : null}

          <div className={ui.workspace}>
            <aside id="comms-rooms" aria-label="Chat rooms and groups" className={`fixed inset-y-0 left-0 z-[111] flex w-[min(86vw,22rem)] flex-col overflow-y-auto border-r border-white/10 bg-[#070b17] shadow-[28px_0_80px_rgba(0,0,0,0.55)] transition-transform duration-200 xl:static xl:z-auto xl:w-auto xl:translate-x-0 xl:shadow-none ${leftDrawerOpen ? "translate-x-0" : "invisible -translate-x-full xl:visible"}`}>
              <div className="flex items-center justify-between border-b border-white/8 p-4 xl:hidden"><DznLogo compact /><button type="button" onClick={() => setLeftDrawerOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 text-zinc-300" aria-label="Close chat rooms"><X className="h-4 w-4" aria-hidden="true" /></button></div>
              <div className="p-3">
                <div className="flex items-center justify-between px-2 py-2"><PanelTitle icon={Hash} label="Chat rooms" /><span className="h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_12px_rgba(110,231,183,0.8)]" aria-label="Chat connection status" /></div>
                <div className="mt-2 space-y-1">
                  {payload.available_channels.filter((channel) => channel.kind === "public").map((channel) => <ChannelButton key={channel.slug} active={!isUpdatesChannel && channel.slug === payload.channel.slug} icon={Hash} label={channel.name} meta={sendingEnabled ? "Live" : "Read only"} onSelect={() => selectCommsChannel(channel.slug)} />)}
                  <ChannelButton active={isUpdatesChannel} icon={Megaphone} label="DZN Updates" meta={hasRelease?"New":"Official"} onSelect={selectUpdatesChannel} />
                </div>
              </div>

              {canChatPrivately && <div className="border-t border-white/8 p-3">
                <div className="px-2 py-2"><PanelTitle icon={LockKeyhole} label="Private messages" /></div>
                <button className={ui.primary} onClick={()=>{setInitial(undefined);setTool("new");}}><Plus size={17}/>New conversation</button>
                {inbox.data.requests.length>0 && <button className={ui.invites} onClick={()=>setTool("new")}>{inbox.data.requests.length} pending invitations</button>}
                <RoomList inbox={inbox} channels={payload.available_channels} current={selectedChannel} open={openRoom}/>
              </div>}
              {!isUpdatesChannel && recentSpeakers.length>0 && <div className={ui.recent}><PanelTitle icon={Users} label="Recently active"/><p>{recentSpeakers.map(m=>m.author_display_name).join(" · ")}</p></div>}

              <div className="mt-auto border-t border-white/8 p-3">
                <button onClick={()=>{setLeftDrawerOpen(false);setTool("assist");}} className={ui.support}><Bot size={17}/> DZN Assist <ChevronRight size={16}/></button>
                <button className={ui.support} onClick={()=>{setLeftDrawerOpen(false);setTool("safety");}}><ShieldCheck size={16}/> Chat privacy &amp; safety</button>
                {inbox.data.platformOwner && <Link className={ui.support} href="/owner/comms"><Flag size={16}/> Owner moderation</Link>}
                {ownerDiscordAccessUiEnabled ? <Link href="/login?returnTo=%2Fdiscord-owner-access" onClick={() => setLeftDrawerOpen(false)} className="mt-2 flex min-h-11 items-center gap-2 rounded-lg border border-amber-300/20 bg-amber-300/8 px-3 text-[10px] font-black uppercase tracking-[0.1em] text-amber-100"><ShieldCheck className="h-4 w-4" aria-hidden="true" /> Owner access</Link> : null}
              </div>
            </aside>

            <section className={ui.room}>
              {isUpdatesChannel ? <div className={ui.updates} tabIndex={0}><DznUpdatesFeed /></div> : <>
                <EquippedBanner type={payload.channel.kind === "private_group" ? "group_branding_pack" : "chat_cosmetic_pack"} label={payload.channel.name} />
                {searchOpen && <div className={ui.searchRow}>
                    <div className="flex shrink-0 rounded-lg border border-white/10 bg-black/25 p-1" role="tablist" aria-label="Message view">
                      <button type="button" onClick={() => setMessageFilter("all")} role="tab" aria-selected={messageFilter === "all"} className={`min-h-8 rounded-md px-3 text-xs font-black ${messageFilter === "all" ? "bg-violet-500/26 text-white" : "text-zinc-500 hover:text-zinc-200"}`}>Everyone</button>
                      <button type="button" onClick={() => setMessageFilter("mentions")} role="tab" aria-selected={messageFilter === "mentions"} className={`flex min-h-8 items-center gap-1 rounded-md px-3 text-xs font-black ${messageFilter === "mentions" ? "bg-violet-500/26 text-white" : "text-zinc-500 hover:text-zinc-200"}`}><AtSign className="h-3.5 w-3.5" aria-hidden="true" /> Mentions</button>
                      <button type="button" role="tab" aria-selected={messageFilter==="saved"} className={ui.saved} onClick={()=>setMessageFilter("saved")}><Bookmark size={14}/> Saved</button>
                    </div>
                    <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/10 bg-black/22 px-3 text-zinc-500 focus-within:border-violet-300/60"><Search className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="sr-only">Search messages</span><input value={messageSearch} onChange={(event) => setMessageSearch([...event.target.value].slice(0, 80).join(""))} placeholder="Search messages" className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-zinc-100 outline-none placeholder:text-zinc-600" />{messageSearch ? <button type="button" onClick={() => setMessageSearch("")} className="text-[10px] font-black uppercase text-violet-200 hover:text-white">Clear</button> : null}</label>
                </div>}
                {messageFilter==="saved" && <small className={ui.status}>Bookmarks in this session for loaded messages. Load earlier messages for older bookmarks.</small>}
                {payload.channel.kind==="private_group" && <div className={ui.meta}>
                  <button onClick={()=>setTool("members")}><Users size={16}/> {room?.members || "Members"} {room?.pending?" · "+room.pending+" invited":""}</button>
                  <button onClick={()=>setTool("members")}>Details</button>
                </div>}
                {(!sendingEnabled || history.message.includes("could not refresh")) && <div role="status" className={ui.status}>{history.message}</div>}
                {missingMention && <div className={ui.mentionBar} role="status">Couldn’t open that mention. It may no longer be available.<button aria-label="Dismiss mention notice" onClick={()=>setMissingMention(false)}><X size={17}/></button></div>}
                {target && historyReady && <div className={ui.mentionBar}>
                  <span role="status">Viewing your mention</span>
                  <button type="button" onClick={returnToLatestMessages}>Jump to latest <ArrowDown size={16}/></button>
                </div>}

                <div className={ui.messageWrap}>
                  <div ref={messageLogRef} role="log" aria-live="polite" aria-relevant="additions text" onScroll={handleMessageLogScroll} className={ui.log}>
                    {historyReady && !displayedMessages.length && !payload.page.has_more && !searchOpen && <div className={ui.start}>
                      <span>{payload.channel.kind==="private_group"?<LockKeyhole size={26}/>:<Hash size={29}/>}</span>
                      <h2>{payload.channel.kind==="private_group"?"Your private conversation":"Welcome, survivors"}</h2>
                      <p>{payload.channel.kind==="private_group"?"Only invited members can join.":"Find a squad, share a story or say hello. Keep it respectful and chat in English."}</p>
                    </div>}
                    {historyReady && (payload.page.has_more || historyPageMode === "earlier") ? <div className="flex items-center justify-center gap-2 border-b border-white/8 py-3">{historyPageMode === "earlier" ? <button type="button" onClick={returnToLatestMessages} className="min-h-8 rounded-md border border-white/12 bg-white/[0.035] px-3 text-xs font-bold text-zinc-300 transition hover:border-violet-300/35 hover:bg-violet-300/10 hover:text-white">Latest messages</button> : null}{payload.page.has_more ? <button type="button" onClick={() => void loadEarlierMessages()} disabled={loadingEarlierMessages} className="min-h-8 rounded-md border border-violet-300/25 bg-violet-300/8 px-3 text-xs font-bold text-violet-100 transition hover:border-violet-200 hover:bg-violet-300/15 disabled:cursor-wait disabled:opacity-60">{loadingEarlierMessages ? "Loading history..." : "Load earlier messages"}</button> : null}</div> : null}
                    {displayedMessages.length > 0 ? displayedMessages.map((message) => <MessageRow key={message.id} message={message} saved={saved.includes(message.id)} onSave={()=>bookmark(message.id)}
                      targeted={target?.id===message.id && message.mentioned_me && message.visibility_state==="visible"}
                      onThread={()=>setThread({slug:selectedChannel,id:message.id})}
                      marked={marks[selectedChannel]===message.id} mark={()=>setMarks(old=>({...old,[selectedChannel]:old[selectedChannel]===message.id?"":message.id}))}
                      onMention={sendingEnabled && !message.can_delete && isTagName(message.author_display_name)
                        && tagNames.includes(message.author_display_name) ? ()=>chooseTag(message.author_display_name) : undefined}
                      reportEnabled={reportActionsEnabled} deleteEnabled={selfDeleteUiEnabled} reactionsEnabled={reactionsEnabled} reactionsWriteEnabled={reactionsWriteEnabled} customEmojiReactionsEnabled={customEmojiReactionsEnabled} customEmojiReactionsWriteEnabled={customEmojiReactionsWriteEnabled} onReactionChanged={(mutation) => applyReactionMutation(message.id, mutation)} onMessageDeleted={(messageId) => handleMessageDeleted(messageId, payload.channel.slug)} onReply={()=>replyToMessage(message)}
                      parent={visibleMessages.find(m=>m.id===message.reply_to && m.visibility_state==="visible")}
                      onEdit={applyEdit} onForward={()=>setForwardId(message.id)}
                      onDirect={canChatPrivately && payload.channel.kind==="public" && !message.can_delete ? ()=>{setInitial({id:message.id,name:message.author_display_name});setTool("new");}:undefined} />) : <div className="grid min-h-44 place-items-center px-4 py-7 text-center"><div><p className="text-sm font-black text-zinc-100">{visibleMessages.length > 0 ? "No messages match this view" : payload.channel.kind==="public"?"No public messages yet":"No messages yet"}</p><p className="mt-1 text-xs font-semibold leading-5 text-zinc-400">{visibleMessages.length > 0 ? "Try another search or switch back to everyone." : history.status === "ready" ? "Send the first message below." : history.status === "static" ? "No placeholder conversation is displayed." : "DZN will reconnect automatically when message history returns."}</p></div></div>}
                  </div>
                  {!target && away && !unseenMessageCount && !searchOpen && <button onClick={scrollMessageRailToLatest} aria-label="Jump to latest" className={ui.jump}><ArrowDown size={18}/></button>}
                  {unseenMessageCount > 0 ? <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center px-3" aria-live="polite"><button type="button" onClick={scrollMessageRailToLatest} className="pointer-events-auto inline-flex min-h-9 items-center gap-2 rounded-full border border-violet-200/55 bg-[#14112b]/95 px-3 text-xs font-black text-violet-50 shadow-[0_10px_28px_rgba(0,0,0,0.45)] transition hover:border-violet-100 hover:bg-violet-500/24" aria-label={`Jump to the latest message. ${unseenMessageCount} unread ${unseenMessageCount === 1 ? "message" : "messages"}.`}><ArrowDown className="h-4 w-4" aria-hidden="true" />{unseenMessageCount === 1 ? "1 new message" : `${unseenMessageCount} new messages`}</button></div> : null}
                </div>

                <div className={ui.footer}>
                  {replyId && !reply && <button className={ui.reply} onClick={()=>setReplyId("")}>Original unavailable · Cancel reply <X size={15}/></button>}
                  {reply && <div className={ui.reply}><Reply size={15}/><span>Replying to <strong>{reply.author_display_name}</strong> · {reply.body}</span><button aria-label="Cancel reply" onClick={()=>setReplyId("")}><X size={18}/></button></div>}
                  {typingReadEnabled && typingNames.length > 0 ? <p role="status" aria-live="polite" className="mb-2 min-h-5 px-1 text-xs font-semibold text-violet-200">{typingCopy(typingNames)}</p> : null}
                  <form onSubmit={handleSend} className={ui.composer} aria-label="DZN Comms message composer">
                    <button type="button" disabled={!sendingEnabled||sending} title="Emoji" aria-label="Choose emoji" onClick={()=>setTool("emoji")}><Smile size={22}/></button>
                    <button type="button" disabled={!sendingEnabled||sending} aria-label="Choose GIF" onClick={()=>setTool("gif")}><b>GIF</b></button>
                    <MentionInput key={payload.channel.slug} field={composerRef} draft={draft} onChange={updateDraft}
                      names={tagNames} onChoose={name=>chooseTag(name)} disabled={!sendingEnabled || sending} canSend={canSend}
                      onEscape={()=>setReplyId("")} placeholder={sendingEnabled ? `Message ${payload.channel.name} · @ to tag` : "Sending unavailable"} />
                    <button type="submit" disabled={!canSend} className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-black uppercase transition ${canSend ? "border-violet-300/50 bg-violet-500/65 text-white hover:bg-violet-500/80" : "border-white/8 bg-white/[0.03] text-zinc-600"}`} aria-label={sendingEnabled ? "Send message" : "Send is unavailable"}><Send className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Send</span></button>
                  </form>
                  <div className={ui.hint}><span>Enter to send · Shift + Enter for a new line</span><button onClick={()=>setTool("safety")}><ShieldCheck size={13}/> Chat safety</button></div>
                  {composerMessage ? <p role="alert" className="mt-2 text-sm font-bold text-amber-200">{composerMessage}</p> : null}
                </div>
              </>}
            </section>

            <aside id="comms-activity" aria-label="Events and connected servers" className={`fixed inset-y-0 right-0 z-[111] flex w-[min(88vw,24rem)] flex-col overflow-y-auto border-l border-white/10 bg-[#070b17] shadow-[-28px_0_80px_rgba(0,0,0,0.55)] transition-transform duration-200 ${rightDrawerOpen ? "translate-x-0" : "invisible translate-x-full"}`}>
              <div className="flex items-center justify-between border-b border-white/8 p-3"><p className="text-xs font-black uppercase tracking-[0.16em] text-violet-100">Network activity</p><button type="button" onClick={() => setRightDrawerOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 text-zinc-300" aria-label="Close event and server panel"><X className="h-4 w-4" aria-hidden="true" /></button></div>
              <DznCommsNetworkRail onNavigate={() => setRightDrawerOpen(false)} />
              <div className="border-t border-white/8 p-3"><details className="rounded-xl border border-violet-300/16 bg-violet-500/[0.06] p-3"><summary className="cursor-pointer text-xs font-black uppercase tracking-[0.14em] text-violet-200">Community safety</summary><p className="mt-3 text-xs font-semibold leading-5 text-zinc-400">English only. No abuse, invites, external links, email addresses, phone numbers, passwords, tokens or threats. Everyday mild wording such as “damn” is allowed. Report abuse instead of replying to it.</p><ul className="mt-3 space-y-2 text-xs font-semibold leading-5 text-zinc-400">{payload.fairness_boundary.slice(0, 3).map((line) => <li key={line}>{line}</li>)}</ul></details></div>
            </aside>
          </div>
        </div>
        {root && <Sheet title="Replies" close={closeTools}>
          <blockquote><strong>{root.author_display_name}</strong><MessageBody body={root.body}/></blockquote>
          <p>Replies in the messages loaded for this chat</p>
          <div className={ui.thread}>{visibleMessages.filter(m=>m.reply_to===root.id && m.visibility_state==="visible").map(m=>
            <div key={m.id}><strong>{m.author_display_name}</strong> <CommsMessageTime value={m.created_at}/><MessageBody body={m.body}/></div>
          )}</div>
          <button className={ui.primary} onClick={()=>{closeTools();requestAnimationFrame(()=>replyToMessage(root));}}><Reply size={17}/>Reply in this chat</button>
        </Sheet>}
        {tool==="new" && canChatPrivately && <Conversations inbox={inbox} initial={initial} close={closeTools} open={openRoom}/>}
        {tool==="invite" && canChatPrivately && <Conversations group={selectedChannel} inbox={inbox} close={closeTools} open={openRoom}/>}
        {tool==="members" && payload.channel.kind==="private_group" && <RoomDetails key={selectedChannel} slug={selectedChannel} title={payload.channel.name} inbox={inbox} close={closeTools} invite={()=>setTool("invite")} leave={leave}/>}
        {tool==="assist" && <Sheet title="DZN Assist" close={closeTools}><DznAssist /></Sheet>}
        {tool==="safety" && <Sheet title="Chat safety" close={closeTools}><p>Global Chat is public. Direct messages and private groups are visible to their members. DZN checks message text and displayed chat names for abuse, threats, spam, external links, contact details and obvious secrets. A short built-in list of greetings is translated into English. Mild wording such as “damn” is allowed.</p><p>Certain severe threats can pause sending for 10 minutes. A filter can make mistakes. If harmless wording or a chat name is blocked, rephrase it or contact <a className="font-bold text-cyan-200 underline underline-offset-4" href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a>.</p><p>To report abuse, open the message menu and select <strong>Report this message</strong>. Read the <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/terms#chat">chat rules</Link> and <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/privacy#chat">chat privacy details</Link>.</p><ChatPrivacy/></Sheet>}
        {tool==="alerts" && <Sheet title="Notifications" close={closeTools}>
          <MentionList close={closeTools}/>
          {privateUiActive && <PushSettings muted={inbox.mode==="mute"} quiet={inbox.quiet}/>}
          {inbox.pushError && <p role="alert">{inbox.pushError}</p>}
          <FollowUpdates/>
          {hasRelease && <button className={ui.support} onClick={()=>openRoom("dzn-updates")}><Megaphone size={18}/> What’s new in DZN</button>}
          <p>Show pop-ups on this device while you’re browsing DZN. Message text stays private.</p>
          <div className={ui.list}>{[["all","All new messages"],["priority","Mentions, replies & private chats"],["mute","Mute all pop-ups"]].map(([key,label])=><button key={key} aria-pressed={inbox.mode===key} onClick={()=>inbox.preference(key)}>{label}{inbox.mode===key && <Check size={18}/>}</button>)}</div>
          {inbox.data.requests.length>0 && <button className={ui.primary} onClick={()=>setTool("new")}>View invitations ({inbox.data.requests.length})</button>}
          <div className={ui.list}>{payload.available_channels.filter(c=>inbox.unread.includes(c.slug)).map(c=><button key={c.slug} onClick={()=>openRoom(c.slug)}>New · {c.name}</button>)}</div>
        </Sheet>}
        {(tool==="emoji"||tool==="gif") && <Picker mode={tool} close={closeTools} pick={appendEmoji}/>}
        {forward && <Forward key={forward.id} message={forward} source={payload.channel.slug} channels={payload.available_channels} close={closeTools} done={openRoom}/>}
        <Notice slug={inbox.notice} close={()=>inbox.seen("")} open={slug=>slug==="requests"?setTool("new"):openRoom(slug)}/>
        <ReleasePing remote={inbox.data.release} reading={isUpdatesChannel} muted={inbox.mode==="mute"} blocked={!!inbox.notice || !!tool}/>
      </section>
    </main>
  );
}

export function recentVisibleSpeakers(messages: readonly CommsHistoryMessage[]) {
  const seen = new Set<string>();
  const newestDistinct = [...messages]
    .reverse()
    .filter((message) => message.visibility_state === "visible")
    .filter((message) => {
      const key = `${message.author_display_name}:${message.author_role_label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5);

  // Keep the compact rail chronological after selecting the five latest speakers.
  return newestDistinct.reverse();
}

function MessageRow({ message, targeted, onThread, saved, onSave, marked, mark, onMention, reportEnabled, deleteEnabled, reactionsEnabled, reactionsWriteEnabled, customEmojiReactionsEnabled, customEmojiReactionsWriteEnabled, onReactionChanged, onMessageDeleted, onReply, onForward, onDirect, onEdit, parent }: {
  message: CommsHistoryMessage;
  targeted?:boolean;
  onThread:()=>void;
  saved:boolean;
  onSave:()=>void;
  marked:boolean;
  mark:()=>void;
  onMention?:()=>void;
  reportEnabled: boolean;
  deleteEnabled: boolean;
  reactionsEnabled: boolean;
  reactionsWriteEnabled: boolean;
  customEmojiReactionsEnabled: boolean;
  customEmojiReactionsWriteEnabled: boolean;
  onReactionChanged: (mutation: CommsReactionMutation) => void;
  onMessageDeleted: (messageId: string) => void;
  onReply: () => void;
  onForward:()=>void;
  onDirect? :()=>void;
  onEdit:(id:string,body:string)=>void;
  parent?:CommsHistoryMessage;
}) {
  const muted = message.visibility_state !== "visible";
  const canDelete = deleteEnabled && message.can_delete;
  const [reportState, setReportState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [deleteState, setDeleteState] = useState<"idle" | "deleting" | "error">("idle");
  const [reactionInputOpen, setReactionInputOpen] = useState(false);
  const [editing,setEditing]=useState(false);
  const [edit,setEdit]=useState("");
  const [editError,setEditError]=useState("");
  const [saving,setSaving]=useState(false);
  const [more,setMore]=useState(false);
  const [profile,setProfile]=useState(false);
  const [copyStatus,setCopyStatus]=useState("");
  async function copy(){
    try{await navigator.clipboard.writeText(message.body);setCopyStatus("Copied");}
    catch{setCopyStatus("Select the message above to copy it.");}
  }
  const hold=useRef<number|undefined>(undefined);
  const lastTap=useRef(0);
  useEffect(()=>()=>window.clearTimeout(hold.current),[]);
  async function save(){
    if(!edit.trim()||saving)return;
    setSaving(true);
    try{onEdit(message.id,await editCommsMessage(message.id,edit));setEditing(false);}
    catch(e){setEditError(e instanceof Error?e.message:"Edit failed.");}
    finally{setSaving(false);}
  }
  const [reactionState, setReactionState] = useState<"idle" | "saving" | "error">("idle");

  async function submitReport() {
    if (reportState === "sending" || reportState === "sent") return;
    setReportState("sending");
    try {
      await reportCommsMessage(message.id);
      setReportState("sent");
    } catch {
      setReportState("error");
    }
  }

  async function deleteMessage() {
    if (!canDelete || deleteState === "deleting" || !window.confirm("Delete this message from chat? An archived copy may remain for up to 30 days from sending.")) return;
    setDeleteState("deleting");
    try {
      await deleteCommsMessage(message.id);
      onMessageDeleted(message.id);
    } catch {
      setDeleteState("error");
    }
  }

  async function changeReaction(reactionKey: string, reacted: boolean, addReactionKey = reactionKey) {
    if (!reactionsWriteEnabled || reactionState === "saving") return;
    setReactionState("saving");
    try {
      const mutation = reacted
        ? await removeCommsReaction(message.id, reactionKey, crypto.randomUUID())
        : await addCommsReaction(message.id, addReactionKey, crypto.randomUUID());
      setReactionInputOpen(false);
      setReactionState("idle");
      onReactionChanged(mutation);
    } catch {
      setReactionState("error");
    }
  }

  function react(symbol:string){
    const current=message.reactions?.counts.find(r=>r.emoji===symbol);
    const entry=message.reactions?.available_reactions.find(r=>r.emoji===symbol);
    void changeReaction(current?.key??symbol,!!current?.current_user_reacted,entry?.key??symbol);
  }
  function startEdit(){setMore(false);setEdit(message.body);setEditError("");setEditing(true);}
  const canReact=reactionsEnabled && reactionsWriteEnabled;
  const canEdit=canDelete && !message.forwarded;
  const quick=["😂","🔥","💜","👍","🫡"].filter(symbol=>customEmojiReactionsEnabled && customEmojiReactionsWriteEnabled || message.reactions?.available_reactions.some(r=>r.emoji===symbol));
  return (
    <article id={"chat-"+message.id} data-mention-target={targeted || undefined} tabIndex={-1} className={ui.message}
      onContextMenu={e=>{if(!muted && !editing && !(e.target as HTMLElement).closest("a,input,textarea,button")){e.preventDefault();setMore(true);}}}
      onTouchStart={e=>{if(!muted && !editing && !(e.target as HTMLElement).closest("a,input,textarea,button"))hold.current=window.setTimeout(()=>setMore(true),500);}}
      onTouchMove={()=>{window.clearTimeout(hold.current);hold.current=undefined;}}
      onTouchEnd={()=>{
        if(hold.current && canReact && quick.length && !more) {
          const now=Date.now();
          if(now-lastTap.current<300){react(quick.includes("🔥")?"🔥":quick[0]);lastTap.current=0;}
          else lastTap.current=now;
        }
        window.clearTimeout(hold.current);hold.current=undefined;
      }}
      onTouchCancel={()=>{window.clearTimeout(hold.current);hold.current=undefined;}}>
      {marked && <button className={ui.marker} onClick={mark}>Unread from here · Clear</button>}
      {message.reply_to && <button className={ui.quote} disabled={!parent} onClick={()=>{const el=document.getElementById("chat-"+parent?.id);el?.focus();el?.scrollIntoView({block:"nearest"});}}><Reply size={14}/><span>{parent?<><strong>{parent.author_display_name}</strong> {parent.body}</>:"Original message unavailable in this view"}</span></button>}
      {message.forwarded && <span className={ui.quote}><ForwardIcon size={14}/>Forwarded</span>}
      <div className="flex items-start gap-2.5">
        <button className={ui.avatar} aria-label={"Player details for "+message.author_display_name} disabled={muted} onClick={()=>setProfile(true)}><MessageAvatar message={message} muted={muted} /></button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {message.author_public_profile_url ? <Link href={message.author_public_profile_url} className="text-sm font-black leading-5 text-white [overflow-wrap:anywhere] hover:text-violet-200 hover:underline" aria-label={`View public profile for ${message.author_display_name}`}>{message.author_display_name}</Link> : <h3 className="text-sm font-black leading-5 text-white [overflow-wrap:anywhere]">{message.author_display_name}</h3>}
            <span className="rounded border border-violet-300/24 bg-violet-500/10 px-1.5 py-px text-[9px] font-black uppercase tracking-[0.08em] text-violet-100">
              {message.author_role_label}
            </span>
            <CommsMessageTime value={message.created_at} />
            {saved && <Bookmark aria-label="Saved" size={12}/>}
            {message.edited_at && !muted && <span className="text-xs text-zinc-400">(edited)</span>}
          </div>
          {editing && !muted?<div className={ui.edit}>
            <textarea aria-label="Edit message" autoFocus value={edit} maxLength={2000} disabled={saving} onChange={e=>setEdit(e.target.value)}
              onKeyDown={e=>{if(e.key==="Escape")setEditing(false);if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void save();}}}/>
            <button disabled={saving||!edit.trim()} onClick={save}>Save changes</button>
            <button onClick={()=>setEditing(false)}>Cancel</button>
            {editError && <p role="alert">{editError}</p>}
          </div>:<MessageBody body={message.body} tagged={message.tagged} personal={message.mentioned_me}/>}
          {!muted && !editing && <div className={ui.actions}>
            {canReact && <button aria-label="Add an emoji reaction" title="Add an emoji reaction" onClick={()=>setReactionInputOpen(true)}><Smile size={18}/></button>}
            <button title="Reply" aria-label={`Reply to ${message.author_display_name}`} onClick={onReply}><Reply size={18}/></button>
            <button className={ui.wide} title="Forward" aria-label="Forward message" onClick={onForward}><ForwardIcon size={18}/></button>
            {canEdit && <button className={ui.wide} aria-label="Edit your message" title="Edit your message" onClick={startEdit}><Pencil size={16}/></button>}
            {canDelete && <button className={ui.wide} disabled={deleteState==="deleting"} aria-label="Delete your message" title="Delete your message" onClick={deleteMessage}><Trash2 size={16}/></button>}
            <button aria-label="More message actions" title="More actions" onClick={()=>setMore(true)}><Ellipsis size={19}/></button>
          </div>}
          {profile && !muted && <Sheet title={message.author_display_name} close={()=>setProfile(false)}>
            <div className={ui.identity}><MessageAvatar message={message} muted={false}/><strong>{message.author_role_label}</strong></div>
            {message.author_public_profile_url && <Link className={ui.support} href={message.author_public_profile_url}><UserRound size={16}/>View public profile</Link>}
            <div className={ui.list}>
              {onDirect && <button onClick={()=>{setProfile(false);onDirect();}}>Send a direct message<MessageCircle size={16}/></button>}
              {onMention && <button onClick={()=>{setProfile(false);onMention();}}>Mention<AtSign size={16}/></button>}
              <button onClick={()=>{setProfile(false);setMore(true);}}>Message actions<Ellipsis size={16}/></button>
            </div>
          </Sheet>}
          {more && !muted && <Sheet title="Message actions" close={()=>setMore(false)}>
            {canReact && quick.length>0 && <div className={ui.quick}>{quick.map(symbol=><button key={symbol} aria-label={"React with "+symbol} aria-pressed={!!message.reactions?.counts.some(c=>c.emoji===symbol && c.current_user_reacted)} onClick={()=>{setMore(false);react(symbol);}}>{symbol}</button>)}</div>}
            {canReact && quick.length>0 && <p className={ui.tapHint}>Double-tap a message to toggle {quick.includes("🔥")?"🔥":quick[0]}</p>}
            <blockquote>{message.body}</blockquote>
            {copyStatus && <p role="status">{copyStatus}</p>}
            <div className={ui.list}>
              {canReact && <button onClick={()=>{setMore(false);setReactionInputOpen(true);}}><Smile size={18}/>React</button>}
              <button onClick={()=>{setMore(false);onReply();}}><Reply size={18}/>Reply</button>
              <button onClick={()=>{setMore(false);onForward();}}><ForwardIcon size={18}/>Forward</button>
              <button onClick={()=>{setMore(false);onThread();}}><MessagesSquare size={17}/>View replies</button>
              <button onClick={copy}><Copy size={17}/>Copy text</button>
              <button onClick={()=>{setMore(false);onSave();}}><Bookmark size={17}/>{saved?"Remove bookmark":"Bookmark for this session"}</button>
              <button onClick={()=>{setMore(false);mark();}}><Mail size={17}/>{marked?"Clear unread marker":"Mark unread from here"}</button>
              {onDirect && <button onClick={()=>{setMore(false);onDirect();}}><MessageCircle size={18}/>Message {message.author_display_name}</button>}
              {canEdit && <button onClick={startEdit}><Pencil size={16}/>Edit your message</button>}
              {canDelete && <button onClick={()=>{setMore(false);void deleteMessage();}}><Trash2 size={16}/>Delete your message</button>}
              {reportEnabled && !canDelete && <button disabled={reportState==="sent" || reportState==="sending"} onClick={()=>{setMore(false);void submitReport();}}><Flag size={16}/>Report this message</button>}
            </div>
          </Sheet>}
          {reactionInputOpen && canReact && !muted && <Picker mode="react" close={()=>setReactionInputOpen(false)} pick={react}
            allowed={customEmojiReactionsEnabled && customEmojiReactionsWriteEnabled?undefined:(message.reactions?.available_reactions??[]).map(r=>r.emoji)}
            chosen={message.reactions?.counts.filter(r=>r.current_user_reacted).map(r=>r.emoji)}/>}
          {reactionsEnabled && !muted && !!message.reactions?.counts.length ? <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {message.reactions?.counts.map((reaction) => (
              <button
                key={reaction.key} aria-pressed={reaction.current_user_reacted}
                type="button"
                disabled={!reactionsWriteEnabled || reactionState === "saving"}
                onClick={() => void changeReaction(
                  reaction.key,
                  reaction.current_user_reacted,
                  reaction.key.startsWith("emoji:") ? reaction.emoji : reaction.key,
                )}
                className={`inline-flex min-h-7 items-center gap-1 rounded-md border px-1.5 text-xs font-bold transition disabled:cursor-default disabled:opacity-75 ${reaction.current_user_reacted ? "border-cyan-200/60 bg-cyan-300/15 text-cyan-50" : "border-white/10 bg-white/[0.03] text-zinc-300 hover:border-cyan-300/40 hover:bg-cyan-300/10"}`}
                aria-label={`${reaction.current_user_reacted ? "Remove" : "Add"} ${reaction.emoji} reaction`}
                title={reaction.current_user_reacted ? "Remove your reaction" : "Add this reaction"}
              >
                <span aria-hidden="true">{reaction.emoji}</span><span>{reaction.count}</span>
              </button>
            ))}
          </div> : null}
          {reactionState === "error" ? <p role="alert" className="mt-1 text-xs font-bold text-amber-200">Reaction could not be saved. Try one emoji.</p> : null}
          {deleteState === "error" ? <p role="alert" className="mt-1 text-xs font-bold text-amber-200">Message could not be deleted. Try again.</p> : null}
          {reportState === "sent" ? <p role="status" className="mt-1 text-xs font-bold text-cyan-200">Report received.</p> : null}
          {reportState === "error" ? <p role="alert" className="mt-1 text-xs font-bold text-amber-200">Report failed. Try again.</p> : null}
        </div>
      </div>
    </article>
  );
}

function MessageAvatar({ message, muted }: { message: CommsHistoryMessage; muted: boolean }) {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const avatarUrl = !muted && failedAvatarUrl !== message.author_avatar_url ? message.author_avatar_url : null;

  return (
    <span className={`grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full border text-xs font-black ${muted ? "border-amber-200/25 bg-amber-300/10 text-amber-100" : "border-cyan-300/20 bg-cyan-300/10 text-cyan-100"}`}>
      {avatarUrl ? <Image src={avatarUrl} alt="" width={32} height={32} unoptimized className="h-full w-full object-cover" onError={() => setFailedAvatarUrl(message.author_avatar_url ?? null)} /> : initials(message.author_display_name)}
    </span>
  );
}

function PanelTitle({ icon: Icon, label }: { icon: typeof Hash; label: string }) {
  return (
    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-zinc-300">
      <Icon className="h-4 w-4 text-cyan-200" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

function ChannelButton({ active = false, icon: Icon, label, meta, onSelect }: { active?: boolean; icon: typeof Hash; label: string; meta: string; onSelect?: () => void }) {
  return (
    <button
      type="button"
      disabled={!onSelect || active}
      onClick={onSelect}
      aria-current={active ? "page" : undefined}
      className={`flex w-full items-center justify-between gap-2 rounded-lg border-l-2 px-3 py-3 text-left ${
        active ? "border-cyan-300 bg-cyan-400/12 text-white" : "border-transparent bg-white/[0.025] text-zinc-400"
      } disabled:cursor-default enabled:hover:border-cyan-300/55 enabled:hover:bg-cyan-300/6 enabled:hover:text-white`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="truncate text-sm font-bold leading-5">{label}</span>
      </span>
      <span className="text-[10px] font-black uppercase tracking-[0.12em] text-zinc-500">{meta}</span>
    </button>
  );
}

function statusCopy(status: CommsHistoryState["status"], sendingEnabled: boolean) {
  if (status === "ready") return sendingEnabled ? "Live" : "History";
  if (status === "loading") return "Checking";
  return "Unavailable";
}

function typingCopy(names: readonly string[]) {
  if (names.length === 1) return `${names[0]} is typing...`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing...`;
  return `${names.slice(0, 2).join(", ")} and others are typing...`;
}

function initials(value: string) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "D";
}
