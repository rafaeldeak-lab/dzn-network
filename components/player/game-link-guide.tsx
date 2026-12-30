"use client";

import { ChevronDown, CirclePlay, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import s from "./game-link-guide.module.css";

const platforms = { psn: "PlayStation", xbox: "Xbox", steam: "PC · Steam" };
type Platform = keyof typeof platforms;
type Mode = "choose" | "standard" | "xbox" | "pilot" | "pc";
type Step = [seconds: number, title: string, instruction: string];

function instructions(platform: Platform, pilot: boolean, fairPlay: boolean): Step[] {
  const psn = platform === "psn";
  const network = psn ? "PlayStation Network" : platform === "xbox" ? "Xbox" : "Steam";
  const provider = psn ? "PlayStation" : platform === "xbox" ? "Microsoft" : "Steam";
  const steps: Step[] = [
    [0, "Open Discord settings", "Use the same Discord account as DZN. Click the gear by your name. On mobile, tap your picture, then the gear."],
    [13, "Find " + network, "Open Connected Apps or Connections. On mobile, tap Add. Select " + network + ". Use View More if it’s hidden."],
    [24, "Connect your account", "On the official " + provider + " page, sign in with the account you play DayZ on. Approve the connection, then check Discord."],
  ];
  if (psn) return [...steps,
    [40, "Play on your server", "Join your server in DayZ. Choose the same server in Game Stats. Your saved DayZ name must match your PSN online ID."],
    [52, "Confirm PlayStation", fairPlay
      ? "Choose Check PSN with Discord here or Check PlayStation with Discord in Game Stats. Allow DZN to see your connections."
      : "Choose Check PlayStation with Discord below. Allow DZN to see your connections, then return to Game Stats."],
    [63, "Link your stats", "Choose Link my stats once. Waiting for activity? Join that server with the same PSN. DZN will link your stats and notify you when the server syncs a unique match."],
  ];
  if (pilot) return [...steps, [40, "Check your gamertag", "Play on your test server, wait for a sync and choose Check my Xbox connection in Fair Play. This compares your gamertag for 30 minutes without linking stats."]];
  return [...steps, [40, "Check Discord", "Look for " + network + " in your connections. That’s all you can do for now."]];
}

function time(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export function GameLinkGuide({mode, fairPlay = false, confirmed = false, pending = false}: {
  mode: Mode; fairPlay?: boolean; confirmed?: boolean; pending?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Platform>("psn");
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  const platform = mode === "choose" ? choice : mode === "standard" ? "psn" : mode === "pc" ? "steam" : "xbox";

  return <div className={s.guide} data-link-guide-open={open}>
    <button type="button" ref={toggle} className={s.toggle} aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
      <CirclePlay aria-hidden="true"/>
      <span>{mode === "choose" ? "How to link your stats" : platform === "psn" ? "How to link PlayStation stats" : platforms[platform] + " setup in Discord"}
        <span className={s.sub}>Steps and video · Desktop and mobile</span>
      </span>
      <ChevronDown aria-hidden="true"/>
    </button>
    <div id={id} hidden={!open}>
      {open && <>
        {mode === "choose" && <div role="group" aria-label="Choose a guide" className={s.options}>
          {(Object.keys(platforms) as Platform[]).map(key =>
            <button key={key} type="button" aria-pressed={platform === key} onClick={() => setChoice(key)}>{platforms[key]}</button>)}
        </div>}
        <Tutorial key={platform} platform={platform} steps={instructions(platform, mode === "pilot", fairPlay)}
          hint={platform === "psn"
            ? pending ? "Request pending? Skip to step 6. You don’t need a second request."
              : confirmed ? "PlayStation confirmed. Start at step 4 to match your server stats."
              : "Already connected your PSN to Discord? Start at step 4. You don’t need to share your handle."
            : mode === "pilot" ? "Private Xbox test only. Already connected? Go to step 4."
            : platform === "xbox" ? "Discord setup only. Public Xbox stats linking is paused during testing."
            : "Discord setup only. PC stats are coming soon. Connecting Steam won’t link your DZN stats."}/>
        <button type="button" className={s.close} onClick={() => {
          setOpen(false);
          toggle.current?.focus({preventScroll: true});
          toggle.current?.scrollIntoView({block: "start", behavior: "instant"});
        }}>Close guide and return to {fairPlay ? "Fair Play" : "Game Stats"}</button>
      </>}
    </div>
  </div>;
}

function Tutorial({platform, steps, hint}: {platform: Platform; steps: Step[]; hint: string}) {
  const video = useRef<HTMLVideoElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const [active, setActive] = useState<number>();
  const [failed, setFailed] = useState(false);
  const source = "/guides/link-" + platform;

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const pauseHidden = () => { if (document.hidden) player?.pause(); };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && !document.fullscreenElement) player.pause();
    });
    observer.observe(player);
    document.addEventListener("visibilitychange", pauseHidden);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", pauseHidden);
      player.pause();
    };
  }, []);

  function jump(start: number) {
    const player = video.current;
    if (!player) return;
    if (player.readyState === 0) pendingSeek.current = start;
    else player.currentTime = start;
    void player.play().catch(() => { if (player.error) setFailed(true); });
    player.scrollIntoView({block: "center", behavior: "instant"});
  }

  return <div className={s.content}>
    <div className={s.media}>
      <video ref={video} controls playsInline muted preload="metadata" width="1088" height="900"
        poster={source + ".webp"} src={source + ".mp4"} aria-label={platforms[platform] + " walkthrough, fictional example"}
        onLoadedMetadata={({currentTarget}) => {
          if (pendingSeek.current !== null) currentTarget.currentTime = pendingSeek.current;
          pendingSeek.current = null;
        }}
        onTimeUpdate={({currentTarget}) => setActive(steps.findLastIndex(([at]) => at <= currentTarget.currentTime))}
        onError={() => setFailed(true)}>
        Follow the numbered instructions to connect your account.
      </video>
      {failed && <div role="status">Video unavailable. Follow the written steps instead.</div>}
      <div className={s.safety}><ShieldCheck aria-hidden="true"/>Example only. Never enter your gaming password on DZN or send it to anyone.</div>
    </div>
    <div className={s.chapters}>
      <div className={s.hint}>{hint}</div>
      {!failed && <div className={s.tip}>Select a step to play it.</div>}
      <ol>{steps.map(([at, title, copy], i) => {
        const description = <>
          <span className={s.number}>{i + 1}</span>
          <span><strong>{title}</strong>{copy}</span>
          {!failed && <span className={s.time}>{time(at)}</span>}
        </>;
        return <li key={at}>{failed ? <div className={s.step}>{description}</div> :
          <button className={s.step} type="button" aria-current={active === i ? "step" : undefined} onClick={() => jump(at)}>{description}</button>}</li>;
      })}</ol>
    </div>
  </div>;
}
