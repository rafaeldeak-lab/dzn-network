"use client";

import { useRef, useState } from "react";
import { Check, Crown, Server, ShieldCheck, Sparkles } from "lucide-react";

import { useArtPlayback } from "./field-art";
import { ArtworkPreview } from "./artwork-preview";
import { BADGE_RULE_BY_CODE, type BadgeRule } from "@/lib/badges/rules";
import { getBadgeCabinetArtworkUrl, getBadgeVisualConfig } from "@/lib/badges/visuals";

const SERVER_REWARD_CODES = [
  "bronze",
  "silver",
  "gold",
  "platinum",
  "diamond",
  "legendary",
  "verified_server",
  "active_server",
  "death_dealer",
  "long_shot_legend",
  "warlord",
  "trusted_server",
  "veteran",
  "legacy_server",
  "king_of_dzn",
  "winter_champion",
] as const;

const FUTURE_REWARD_CODES = [
  "community_favourite",
  "headhunter",
  "hot_streak",
  "team_player",
  "loot_master",
  "event_champion",
] as const;

export function RewardsCabinet() {
  const [inspecting, setInspecting] = useState(false);
  const [future, setFuture] = useState(false);
  const serverRewards = SERVER_REWARD_CODES.map((code) => BADGE_RULE_BY_CODE[code]).filter(Boolean);
  const futureRewards = FUTURE_REWARD_CODES.map((code) => BADGE_RULE_BY_CODE[code]).filter(Boolean);

  return (
    <section id="rewards" aria-labelledby="rewards-title" className="border-b border-white/10 bg-[#060a14]">
      <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-5 border-b border-white/10 pb-7 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <p className="text-xs font-black uppercase text-violet-200">Server progression</p>
            <h2 id="rewards-title" className="mt-1 text-3xl font-black uppercase sm:text-4xl">Server awards</h2>
            <p className="mt-3 text-sm font-semibold leading-6 text-zinc-300">See how to earn each badge. Select the artwork for a closer look.</p>
          </div>
          <div className="flex items-center gap-3 border border-emerald-300/25 bg-emerald-300/10 px-4 py-3 text-sm font-black uppercase text-emerald-100">
            <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />No paid competitive advantage
          </div>
        </div>

        <div className="dzn-catalogue-tabs" role="group" aria-label="Award availability">
          <button type="button" aria-pressed={!future} onClick={() => setFuture(false)}>Live awards ({serverRewards.length})</button>
          <button type="button" aria-pressed={future} onClick={() => setFuture(true)}>Future designs ({futureRewards.length})</button>
        </div>
        {future ? <section aria-labelledby="reward-blueprints" className="mb-5">
          <h3 id="reward-blueprints" className="text-xl font-black uppercase">Future award blueprints</h3>
          <p className="mt-2 text-sm text-zinc-300">These designs cannot be earned, bought, or assigned today.</p>
        </section> : null}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {(future ? futureRewards : serverRewards).map((rule) => (
            <RewardCard key={rule.badgeCode} rule={rule} inspecting={inspecting} onOpenChange={setInspecting}
              statusOverride={future ? "Concept only" : undefined} />
          ))}
        </div>

        <div className="mt-8">
          <section aria-labelledby="pro-presentation" className="border border-cyan-300/20 bg-[#080d1a] p-5 sm:p-6">
            <div className="flex items-start gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center border border-violet-300/30 bg-violet-300/10 text-violet-100"><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
              <div>
                <p className="text-xs font-black uppercase text-violet-200">Pro visual loadout</p>
                <h3 id="pro-presentation" className="mt-1 text-2xl font-black uppercase">Show earned badges on your server profile</h3>
                <p className="mt-2 max-w-2xl text-sm font-semibold leading-6 text-zinc-300">Your plan controls how many earned badges you can display and how they look.</p>
              </div>
            </div>

            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <PresentationTier title="Starter" accent="border-white/10" values={["Up to 3 showcase badge slots", "Static presentation", "Earned rewards only"]} />
              <PresentationTier title="Pro" accent="border-violet-300/40 bg-violet-300/[0.06]" values={["Up to 8 showcase badge slots", "Badge and frame animation controls", "Expanded frames and theme presentation"]} highlighted />
            </div>
          </section>
        </div>
      </div>
    </section>
  );
}

function AwardFilm({ code, expanded }: { code: string; expanded: boolean }) {
  const frame = useRef<HTMLSpanElement>(null);
  const playing = useArtPlayback(frame, true);
  const [failed, setFailed] = useState(false);

  // Keep the original badge visible until a moving frame is actually available.
  return (
    <span ref={frame} className="dzn-award-film">
      {playing && !failed ? (
        <video src={`/rewards/motion/${code}${expanded ? "" : "-preview"}.mp4`}
          autoPlay muted loop playsInline disablePictureInPicture
          onPlaying={(event) => { event.currentTarget.dataset.playing = "true"; }}
          onError={() => setFailed(true)} />
      ) : null}
    </span>
  );
}

function RewardCard({ rule, statusOverride, inspecting, onOpenChange }: {
  rule: BadgeRule;
  statusOverride?: string;
  inspecting: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const cabinetArtwork = getBadgeCabinetArtworkUrl(rule.badgeCode, rule.category, rule.name);

  const visual = getBadgeVisualConfig(rule.badgeCode, rule.category, rule.name);
  const status = statusOverride ?? rewardStatus(rule);

  return (
    <article className="dzn-reward-card">
      {cabinetArtwork ? (
        <ArtworkPreview title={rule.name} label={status} detail={rule.requirementDescription}
          style={{ "--tone": visual.glowColour }} effect="award" onOpenChange={onOpenChange}
          renderMotion={(expanded) => expanded || !inspecting
            ? <AwardFilm code={rule.badgeCode} expanded={expanded} /> : null}>
          <span className="dzn-reward-card__art" data-award={rule.badgeCode}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={cabinetArtwork} alt="" width={384} height={384} loading="lazy" decoding="async" />
          </span>
        </ArtworkPreview>
      ) : null}
      <div className="dzn-reward-card__copy">
        <p className="text-xs font-black uppercase text-cyan-200">{status}</p>
        <h4 className="mt-1 text-lg font-black uppercase text-white">{rule.name}</h4>
        <p className="mt-2 text-sm leading-5 text-zinc-300">{rule.requirementDescription}</p>
      </div>
      <div className="dzn-reward-card__requirement">{rule.requirementLabel}</div>
    </article>
  );
}

function PresentationTier({ title, accent, values, highlighted = false }: { title: string; accent: string; values: string[]; highlighted?: boolean }) {
  return (
    <div className={`border p-4 ${accent}`}>
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-lg font-black uppercase">{title}</h4>
        {highlighted ? <Crown className="h-5 w-5 text-amber-200" aria-hidden="true" /> : <Server className="h-5 w-5 text-zinc-400" aria-hidden="true" />}
      </div>
      <ul className="mt-4 space-y-3">
        {values.map((value) => <li key={value} className="flex gap-2 text-sm font-semibold leading-5 text-zinc-300"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-200" aria-hidden="true" />{value}</li>)}
      </ul>
    </div>
  );
}

function rewardStatus(rule: BadgeRule) {
  if (rule.isCrown) return "Current leader";
  if (rule.isSeasonal) return "Season award";
  if (rule.manualOnly) return "DZN awarded";
  return rule.isPermanent ? "Permanent" : "Maintained";
}
