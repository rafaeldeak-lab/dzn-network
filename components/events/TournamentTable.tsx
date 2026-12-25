import Link from "next/link";
import { eventUrl } from "./competition-view";
import { ArrowUpRight, CalendarDays, Users } from "lucide-react";

import type { CompetitiveEvent } from "./event-data";
import { EventStatusBadge } from "./EventStatusBadge";
import { ServerCategoryBadge } from "./ServerCategoryBadge";
import styles from "./competition.module.css";

const calendar = new Intl.DateTimeFormat("en-GB", {
  month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
});

export function TournamentTable({ events }: { events: CompetitiveEvent[] }) {
  return (
    <div className={styles.listing}>
      {events.map((event) => {
        const ended = event.status === "ended";
        const live = event.status === "live";
        const date = ended || live ? event.ends_at : event.starts_at;
        return (
          <Link key={event.id} href={eventUrl(event.slug)} className={styles.item}>
            <div>
              <p><EventStatusBadge status={event.status} /><ServerCategoryBadge category={event.category} label={event.category_label} compact /></p>
              <h3>{event.name}</h3>
              <p>{event.event_type_label}</p>
            </div>
            <p><CalendarDays size={16} />{ended ? "Ended" : live ? "Ends" : "Starts"}
              {date && Number.isFinite(Date.parse(date))
                ? <time dateTime={date}>{calendar.format(new Date(date))} UTC</time>
                : " · Time to be confirmed"}
            </p>
            <p><Users size={16} />{event.registered_servers} {event.registered_servers === 1 ? "server" : "servers"} · {event.total_participants} {event.total_participants === 1 ? "player" : "players"}</p>
            <span>{ended ? "View results" : live ? "Follow live" : "View event"}<ArrowUpRight size={17} /></span>
          </Link>
        );
      })}
    </div>
  );
}
