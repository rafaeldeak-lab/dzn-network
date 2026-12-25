import Link from "next/link";
import { CalendarDays, Crown, LayoutGrid, Lightbulb, Radio, Swords, Target, Trophy } from "lucide-react";
import type { ReactNode } from "react";

import styles from "./competition.module.css";

const tabs = [
  ["Overview", "/events", LayoutGrid],
  ["Tournaments", "/events/tournaments", Trophy],
  ["Server Wars", "/events/server-wars", Swords],
  ["Challenges", "/events/challenges", Target],
  ["Seasons", "/seasons", Crown],
  ["Ideas", "/events/suggest", Lightbulb],
] as const;

export function EventTabs({ active = "Overview", tools }: { active?: string; tools?: ReactNode }) {
  return (
    <div className={styles.bar}>
      <nav className={styles.tabs} aria-label="Competition">
        {tabs.map(([label, href, Icon]) => (
          <Link key={href} href={href} aria-current={active === label ? "page" : undefined}>
            <Icon size={16} aria-hidden="true" />{label}
          </Link>
        ))}
      </nav>
      {tools}
    </div>
  );
}

export function ScheduleLinks() {
  return (
    <nav className={styles.schedule} aria-label="Tournament schedule">
      <Link href="/events/tournaments?status=active"><Radio size={16} />Live</Link>
      <Link href="/events/tournaments?status=upcoming"><CalendarDays size={16} />Upcoming</Link>
      <Link href="/events/tournaments?status=completed"><Trophy size={16} />Results</Link>
    </nav>
  );
}
