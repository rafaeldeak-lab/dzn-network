import { EventSuggestionsPage } from "@/components/events/event-suggestions-page";
import { EventTabs } from "@/components/events/EventTabs";
import { IdeasFilm } from "@/components/events/CompetitionFilm";
import "./ideas.css";
import styles from "@/components/events/competition.module.css";

export default function SuggestCompetitionRoute() {
  return (
    <main className={styles.shell} data-community-ideas>
      <div className={styles.wrap}>
        <EventTabs active="Ideas" />
        <EventSuggestionsPage film={<IdeasFilm />} />
      </div>
    </main>
  );
}
