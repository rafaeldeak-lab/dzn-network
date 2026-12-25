import { EquippedBanner } from "@/components/store/equipped-banner";
import Link from "next/link";
import { eventUrl } from "./competition-view";
import { ArrowLeft, ArrowRight, Brackets, Lightbulb, ShieldCheck, Trophy } from "lucide-react";

import type { CompetitiveEvent } from "./event-data";
import { eventImageStyle, formatNumber } from "./event-format";
import { BracketFilm, StadiumFilm } from "./CompetitionFilm";
import styles from "./competition.module.css";
import { CountdownTimer } from "./CountdownTimer";
import { EventStatusBadge } from "./EventStatusBadge";
import { ServerCategoryBadge } from "./ServerCategoryBadge";

const headings = {
  overview: ["Competition", "Centre", "Find a tournament, check the rules and follow your server through each round."],
  tournaments: ["Tournament", "schedule", "Browse start times, open registrations and results by game type and server category."],
  challenges: ["Server", "challenges", "Find a kill race for your server category and see which actions count towards the score."],
  ideas: ["Community", "ideas", "Suggest a competition or vote on a favourite. DZN reviews ideas before they become official events."],
};

export function EventHero({ event, detail = false, page = "overview" }: {
  event?: CompetitiveEvent | null; detail?: boolean; page?: keyof typeof headings;
}) {
  if (!detail) {
    const [title, accent, description] = headings[page];
    return (
      <section data-events-hero className={styles.hero} data-compact={page !== "overview"}>
        <StadiumFilm />
        <div className={styles.copy}>
          {page === "overview" && <EquippedBanner type="event_presentation_theme" label="Competition Centre" />}
          <div className={styles.kicker}><Trophy size={16} />DZN Events</div>
          <h1>{title} <span>{accent}</span></h1>
          <p>{description}</p>
          {page !== "ideas" && (
            <div className={styles.actions}>
              {page === "overview" ? (
                <Link href="/events/tournaments" className={styles.primary}>Find tournaments <ArrowRight size={17} /></Link>
              ) : (
                <Link href="/events/suggest" className={styles.primary}><Lightbulb size={17} />Suggest {page === "challenges" ? "a challenge" : "an event"}</Link>
              )}
              <BracketFilm />
            </div>
          )}
        </div>
      </section>
    );
  }

  if (!event) return null;
  return (
    <section className="relative overflow-hidden rounded-xl border border-white/10 bg-cover bg-center p-6 shadow-[0_30px_110px_rgba(0,0,0,0.42)]" style={eventImageStyle(event.banner_url)}>
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_24%_14%,rgba(124,58,237,0.22),transparent_28%),linear-gradient(90deg,rgba(2,6,23,0.88),rgba(2,6,23,0.46),rgba(2,6,23,0.86))]" />
      <div className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div>
          <EquippedBanner type="event_presentation_theme" label={event.name} />
          <Link href="/events" className="inline-flex items-center gap-2 text-xs font-black uppercase text-zinc-400 transition hover:text-white">
            <ArrowLeft className="h-4 w-4" />
            Back to Events
          </Link>
          <div className="mt-5 flex flex-wrap gap-2">
            <EventStatusBadge status={event.status} />
            <ServerCategoryBadge category={event.category} label={event.category_label} />
          </div>
          <h1 className="mt-5 [overflow-wrap:anywhere] text-4xl font-black uppercase tracking-normal text-white sm:text-6xl">{event.name}</h1>
          <p className="mt-4 max-w-3xl text-sm leading-6 text-zinc-300">{event.description}</p>
          <div className="mt-6 grid max-w-3xl grid-cols-2 gap-3 md:grid-cols-4">
            <HeroStat label="Servers" value={formatNumber(event.registered_servers)} />
            <HeroStat label="Groups" value={event.category_label} />
            <HeroStat label="Matches" value={formatNumber(event.match_count)} />
            <HeroStat label="Format" value={event.event_type_label} />
          </div>
        </div>
        <div className="space-y-3">
          {event.status === "ended" ? <p className="rounded-lg bg-black/50 p-4 font-bold">This event has ended.</p> :
          <CountdownTimer target={event.status === "live" ? event.ends_at : event.starts_at} mode={event.status === "live" ? "ends" : "starts"} />}
          <Link href={eventUrl(event.slug, true)} className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-violet-300/35 bg-violet-500/22 px-4 py-3 text-xs font-black uppercase text-white transition hover:bg-violet-500/32">
            <Brackets className="h-4 w-4" />
            View Bracket
          </Link>
          <a href="#event-rules" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-black/30 px-4 py-3 text-xs font-black uppercase text-zinc-200">
            <ShieldCheck className="h-4 w-4" />
            Tournament Rules
          </a>
        </div>
      </div>
    </section>
  );
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/28 p-3">
      <div className="text-[10px] font-black uppercase text-zinc-500">{label}</div>
      <div className="mt-1 [overflow-wrap:anywhere] text-sm font-black uppercase text-white">{value}</div>
    </div>
  );
}
